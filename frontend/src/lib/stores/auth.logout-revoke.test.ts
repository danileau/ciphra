/**
 * Security review SEC-12 - logout revokes the session token on the server.
 *
 * Before, logout only cleared the browser and the token stayed valid until it
 * expired (up to 24 h). Now auth.logout() hands the token it is forgetting to
 * api.revokeSession(), which calls POST /api/logout. The API side is covered
 * against a real database in api/tests/test_isolation_db.py.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const revokeSession = vi.fn(async (_t: string) => true);
vi.mock('$app/env', () => ({ browser: true }));
vi.mock('#lib/idb.ts', () => ({ clearAllPartitions: vi.fn(async () => {}) }));
vi.mock('#lib/api.ts', () => ({ revokeSession }));

describe('auth.logout revokes the token', () => {
	beforeEach(() => {
		localStorage.clear();
		sessionStorage.clear();
		revokeSession.mockClear();
		vi.resetModules();
	});

	it('sends the token it is forgetting, and still wipes the browser', async () => {
		localStorage.setItem('ciphra_auth', JSON.stringify({ token: 'tok-laptop', username: 'hans' }));
		const { auth } = await import('./auth');
		await auth.logout();
		await vi.waitFor(() => expect(revokeSession).toHaveBeenCalledWith('tok-laptop'));
		expect(localStorage.getItem('ciphra_auth')).toBeNull();
	});

	it('does not call the server when there is no session', async () => {
		const { auth } = await import('./auth');
		await auth.logout();
		await new Promise((r) => setTimeout(r, 0));
		expect(revokeSession).not.toHaveBeenCalled();
	});

	it('does not wait for the network before wiping', async () => {
		localStorage.setItem('ciphra_auth', JSON.stringify({ token: 'tok-slow', username: 'hans' }));
		revokeSession.mockImplementationOnce(() => new Promise(() => {})); // never answers
		const { auth } = await import('./auth');
		await auth.logout();
		expect(localStorage.getItem('ciphra_auth')).toBeNull();
	});
});

describe('api.revokeSession', () => {
	const realFetch = globalThis.fetch;
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	it('POSTs /api/logout with that token and never raises the session-expired event', async () => {
		const { revokeSession: real } = await vi.importActual<typeof import('#lib/api.ts')>('#lib/api.ts');
		const calls: Array<[string, RequestInit]> = [];
		globalThis.fetch = vi.fn(async (url: string, init: RequestInit) => {
			calls.push([url, init]);
			return new Response('{"error":"Token invalid or expired"}', { status: 401 });
		}) as unknown as typeof fetch;
		const events: string[] = [];
		const onEvt = (e: Event) => events.push(e.type);
		window.addEventListener('ciphra:unauthorized', onEvt);

		expect(await real('tok-dead')).toBe(false);
		window.removeEventListener('ciphra:unauthorized', onEvt);

		expect(calls[0][0]).toBe('/api/logout');
		expect(calls[0][1].method).toBe('POST');
		expect((calls[0][1].headers as Record<string, string>).Authorization).toBe('Bearer tok-dead');
		// A 401 here must not loop back into logout via the global handler.
		expect(events).toEqual([]);
	});

	it('swallows a network error', async () => {
		const { revokeSession: real } = await vi.importActual<typeof import('#lib/api.ts')>('#lib/api.ts');
		globalThis.fetch = vi.fn(async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
		expect(await real('tok')).toBe(false);
	});
});
