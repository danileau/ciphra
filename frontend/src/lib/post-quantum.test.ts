/**
 * Post-quantum readiness - the claims in docs/SECURITY_MODEL.md
 * ("Post-quantum readiness") held to the code (audit 2026-12-06).
 *
 * 1. User data is protected by symmetric cryptography only (Argon2id,
 *    AES-256-GCM, SHA-256). That is WHY it is quantum-resistant: there is no
 *    key pair for a quantum computer to break. Adding public-key crypto
 *    (ECDH, RSA, Ed25519, ...) to the browser would silently void that claim,
 *    so this fails until the change is made hybrid post-quantum (ML-KEM) and
 *    the security model is updated in the same PR.
 * 2. The Cloudflare -> origin TLS hop prefers hybrid ML-KEM key exchange.
 *    OpenSSL 3.5 offers it by default; nginx pins it so it cannot drop out
 *    silently.
 *
 * Lives in the frontend suite because it already reads files across the repo
 * (see nginx-scanner-sink.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const REPO_ROOT = join(__dirname, '..', '..', '..');
const SRC = join(REPO_ROOT, 'frontend', 'src');
const NGINX = readFileSync(join(REPO_ROOT, 'nginx', 'ciphra.conf'), 'utf8');
const SECURITY = readFileSync(join(REPO_ROOT, 'docs', 'SECURITY_MODEL.md'), 'utf8');
const PKG = JSON.parse(readFileSync(join(REPO_ROOT, 'frontend', 'package.json'), 'utf8'));

function walk(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const p = join(dir, name);
		return statSync(p).isDirectory() ? walk(p) : [p];
	});
}

/** App source the browser runs - tests excluded (they may name algorithms). */
const SOURCES = walk(SRC).filter((p) => /\.(ts|js|svelte)$/.test(p) && !/\.(test|spec)\.ts$/.test(p));

/** WebCrypto public-key algorithm names and the APIs that only exist for key pairs. */
const ASYMMETRIC = [
	/['"`](ECDH|ECDSA|Ed25519|Ed448|X25519|X448|RSA-OAEP|RSA-PSS|RSASSA-PKCS1-v1_5)['"`]/,
	/\bnamedCurve\b/,
	/\bpublicExponent\b/
];

/** npm packages that bring classical public-key crypto into the bundle. */
const ASYMMETRIC_PACKAGES = [
	'tweetnacl',
	'libsodium-wrappers',
	'libsodium-wrappers-sumo',
	'@noble/curves',
	'@noble/ed25519',
	'@stablelib/x25519',
	'@stablelib/ed25519',
	'elliptic',
	'node-forge',
	'openpgp',
	'jsencrypt'
];

describe('post-quantum readiness', () => {
	it('browser code uses no public-key cryptography', () => {
		const hits = SOURCES.flatMap((file) =>
			readFileSync(file, 'utf8')
				.split('\n')
				.flatMap((line, i) =>
					ASYMMETRIC.some((re) => re.test(line)) ? [`${relative(REPO_ROOT, file)}:${i + 1}: ${line.trim()}`] : []
				)
		);
		expect(hits, 'public-key crypto found - make it hybrid ML-KEM and update SECURITY_MODEL.md').toEqual([]);
	});

	it('no classical public-key crypto library is a dependency', () => {
		const deps = { ...PKG.dependencies, ...PKG.devDependencies };
		expect(ASYMMETRIC_PACKAGES.filter((p) => p in deps)).toEqual([]);
	});

	it('origin TLS prefers hybrid ML-KEM key exchange', () => {
		const m = NGINX.match(/^\s*ssl_ecdh_curve\s+([^;]+);/m);
		expect(m, 'nginx/ciphra.conf must pin ssl_ecdh_curve').not.toBeNull();
		expect(m![1].trim().split(':')[0]).toBe('X25519MLKEM768');
	});

	it('the security model documents the post-quantum stance', () => {
		expect(SECURITY).toMatch(/^### Post-quantum readiness$/m);
		expect(SECURITY).toContain('X25519MLKEM768');
		expect(SECURITY).toContain('ML-KEM-768');
	});
});
