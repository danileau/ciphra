/**
 * The vendored Argon2 bundle must be the registry's file, byte for byte.
 *
 * `static/argon2-bundled.min.js` is what hashes every password in the browser,
 * loaded with an SRI pin (`ARGON2_SRI` in crypto.ts). The `argon2-browser`
 * dependency is not imported anywhere: it exists so the lockfile's integrity
 * hash vouches for where that file came from. This test ties the two together,
 * so a cleanup that drops the "unused" dependency, or a hand-edited bundle,
 * fails here instead of silently losing the provenance.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const FRONTEND = join(__dirname, '..', '..');

describe('argon2 bundle provenance', () => {
	it('static/argon2-bundled.min.js is identical to argon2-browser/dist', () => {
		const vendored = readFileSync(join(FRONTEND, 'static', 'argon2-bundled.min.js'));
		const registry = readFileSync(join(FRONTEND, 'node_modules', 'argon2-browser', 'dist', 'argon2-bundled.min.js'));
		expect(vendored.equals(registry)).toBe(true);
	});

	it('the SRI pin in crypto.ts matches the vendored file', () => {
		const vendored = readFileSync(join(FRONTEND, 'static', 'argon2-bundled.min.js'));
		const sri = 'sha384-' + createHash('sha384').update(vendored).digest('base64');
		const cryptoSrc = readFileSync(join(FRONTEND, 'src', 'lib', 'crypto.ts'), 'utf8');
		expect(cryptoSrc).toContain(`const ARGON2_SRI = '${sri}'`);
	});
});
