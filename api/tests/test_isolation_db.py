"""
Security review SEC-10 / SEC-11 / SEC-12 - against a REAL PostgreSQL.

The rest of the suite runs on `mock_db`, which proves which SQL a route sends,
not what that SQL does to someone else's rows. These tests register two real
accounts and have the second one try to read, change and delete the first
one's data by guessing ids - the horizontal-privilege (IDOR) test the review
asked for. They also prove that logout revokes the token it was called with.

Each run builds the full schema in a throwaway PostgreSQL schema (search_path),
so it never touches tables a developer's database already has. Skipped when no
DATABASE_URL is set; CI sets one (the `api` job's postgres service).
"""
import base64
import hashlib
import os
import secrets

import pytest

pytestmark = pytest.mark.skipif(
    not os.environ.get('DATABASE_URL'),
    reason='needs a real PostgreSQL (DATABASE_URL)',
)


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


@pytest.fixture
def real_client():
    import psycopg2
    import server

    base = os.environ['DATABASE_URL']
    schema = f"isolation_{secrets.token_hex(4)}"
    admin = psycopg2.connect(base)
    admin.autocommit = True
    with admin.cursor() as cur:
        cur.execute(f'CREATE SCHEMA "{schema}"')

    saved_url, saved_limiter = server.DATABASE_URL, server.limiter.enabled
    sep = '&' if '?' in base else '?'
    server.DATABASE_URL = f"{base}{sep}options=-csearch_path%3D{schema}"
    server.limiter.enabled = False
    try:
        server.init_db()
        yield server.app.test_client()
    finally:
        server.DATABASE_URL, server.limiter.enabled = saved_url, saved_limiter
        with admin.cursor() as cur:
            cur.execute(f'DROP SCHEMA "{schema}" CASCADE')
        admin.close()


def _account(client, name):
    """Register + log in. Returns (user_id, token)."""
    auth_key = secrets.token_bytes(32)
    r = client.post('/api/register', json={
        'username': name,
        'auth_hash': _b64(hashlib.sha256(auth_key).digest()),
        'auth_params': 'test-auth-params',
        'vault_params': 'test-vault-params',
        'encrypted_master': 'test-encrypted-master',
    })
    assert r.status_code in (200, 201), r.get_json()
    r = client.post('/api/login', json={'username': name, 'auth_key': _b64(auth_key)})
    assert r.status_code == 200, r.get_json()
    token = r.get_json()['token']
    # The login response carries no id; the token does.
    import jwt
    return jwt.decode(token, options={'verify_signature': False})['user_id'], token


def _h(token):
    return {'Authorization': f'Bearer {token}'}


def _own_docs(client, token):
    r = client.get('/api/documents', headers=_h(token))
    assert r.status_code == 200
    return {d['id']: d['encrypted_data'] for d in r.get_json()['documents']}


def test_another_account_cannot_read_change_or_delete_my_documents(real_client):
    c = real_client
    _alice_id, alice = _account(c, 'alice_iso')
    _bob_id, bob = _account(c, 'bob_iso')

    r = c.post('/api/documents', json={'encrypted_data': 'alice-ciphertext-v1'}, headers=_h(alice))
    assert r.status_code in (200, 201), r.get_json()
    doc_id = r.get_json()['id']

    # Read: Bob's own list never contains it.
    assert doc_id not in _own_docs(c, bob)

    # Change: the id is Alice's, so for Bob it does not exist.
    r = c.put(f'/api/documents/{doc_id}', json={'encrypted_data': 'bob-was-here'}, headers=_h(bob))
    assert r.status_code == 404

    # Delete: same.
    r = c.delete(f'/api/documents/{doc_id}', headers=_h(bob))
    assert r.status_code == 404

    # And Alice's row is untouched by both attempts.
    assert _own_docs(c, alice) == {doc_id: 'alice-ciphertext-v1'}


def test_another_account_cannot_reach_my_vault_through_the_family_api(real_client):
    c = real_client
    alice_id, alice = _account(c, 'alice_fam')
    _bob_id, bob = _account(c, 'bob_fam')
    r = c.post('/api/documents', json={'encrypted_data': 'alice-private'}, headers=_h(alice))
    doc_id = r.get_json()['id']

    # No grant was ever claimed by Bob: every family route refuses.
    r = c.get(f'/api/family/documents?source_user_id={alice_id}', headers=_h(bob))
    assert r.status_code == 403
    r = c.post('/api/family/documents', headers=_h(bob),
               json={'source_user_id': alice_id, 'encrypted_data': 'planted-by-bob'})
    assert r.status_code == 403
    r = c.put(f'/api/family/documents/{doc_id}', headers=_h(bob),
              json={'source_user_id': alice_id, 'encrypted_data': 'bob-was-here'})
    assert r.status_code == 403
    r = c.delete(f'/api/family/documents/{doc_id}?source_user_id={alice_id}', headers=_h(bob))
    assert r.status_code == 403

    assert _own_docs(c, alice) == {doc_id: 'alice-private'}


def test_another_account_cannot_revoke_or_rescope_my_family_grant(real_client):
    c = real_client
    _alice_id, alice = _account(c, 'alice_grant')
    _bob_id, bob = _account(c, 'bob_grant')
    r = c.post('/api/family/grants', headers=_h(alice), json={
        'label': 'Mum',
        'grant_params': 'test-grant-params',
        'grant_verifier': _b64(hashlib.sha256(b'family-key').digest()),
        'wrapped_master': 'test-wrapped-master',
    })
    assert r.status_code in (200, 201), r.get_json()
    grant_id = r.get_json().get('id') or r.get_json()['grant']['id']

    r = c.delete(f'/api/family/grants/{grant_id}', headers=_h(bob))
    assert r.status_code == 404
    r = c.post(f'/api/family/grants/{grant_id}/scope', headers=_h(bob), json={'share_mask': 3})
    assert r.status_code in (403, 404)

    # Alice's grant is still active and unchanged.
    r = c.get('/api/family/grants', headers=_h(alice))
    grants = r.get_json().get('grants', r.get_json())
    mine = [g for g in grants if g['id'] == grant_id]
    assert mine and not mine[0].get('revoked_at')


def test_logout_revokes_exactly_that_token(real_client):
    c = real_client
    name = 'carol_logout'
    auth_key = secrets.token_bytes(32)
    c.post('/api/register', json={
        'username': name,
        'auth_hash': _b64(hashlib.sha256(auth_key).digest()),
        'auth_params': 'p', 'vault_params': 'v', 'encrypted_master': 'm' * 8,
    })
    login = lambda: c.post('/api/login', json={'username': name, 'auth_key': _b64(auth_key)}).get_json()['token']  # noqa: E731
    laptop, phone = login(), login()
    assert laptop != phone

    assert c.get('/api/documents', headers=_h(laptop)).status_code == 200
    r = c.post('/api/logout', headers=_h(laptop))
    assert r.status_code == 200 and r.get_json()['revoked'] is True

    # The logged-out token is dead at once, not after JWT_EXPIRATION_HOURS.
    assert c.get('/api/documents', headers=_h(laptop)).status_code == 401
    # The other device's session is untouched.
    assert c.get('/api/documents', headers=_h(phone)).status_code == 200
    # Logging out twice is harmless (the second call is already refused).
    assert c.post('/api/logout', headers=_h(laptop)).status_code == 401
