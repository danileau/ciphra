/**
 * Security review SEC-03 - the device cache holds ciphertext, never plaintext.
 *
 * Through 1.7.0 IndexedDB held decrypted documents, which outlived a closed tab
 * on disk. Now `putDocs` receives only id / user_id / etag (the ciphertext) /
 * created_at, the cached ciphertext is decrypted in memory for the instant
 * render, and an unchanged document is not decrypted a second time.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const h = vi.hoisted(() => {
	let release: (v: unknown) => void = () => {};
	return {
		decryptCalls: [] as string[],
		cached: [] as Array<Record<string, unknown>>,
		putCalls: [] as Array<Array<Record<string, unknown>>>,
		serverDocs: [] as Array<Record<string, unknown>>,
		gate: { wait: Promise.resolve() as Promise<unknown> },
		hold() {
			this.gate.wait = new Promise((r) => { release = r; });
		},
		release() { release(undefined); },
	};
});

vi.mock('$app/env', () => ({ browser: true }));
vi.mock('#lib/api.ts', () => ({
	getDocuments: async () => {
		await h.gate.wait;
		return { ok: true, data: { documents: h.serverDocs } };
	},
	familyDocuments: () => new Promise(() => {}),
	storeDocument: vi.fn(),
	updateDocument: vi.fn(),
	deleteDocument: vi.fn(),
	familyDocumentCreate: vi.fn(),
	familyDocumentUpdate: vi.fn(),
	familyDocumentDelete: vi.fn(),
}));
vi.mock('#lib/crypto.ts', () => ({
	encryptDocument: vi.fn(),
	// "Decrypts" a ciphertext string into an entry that names it, so the test
	// can see which ciphertext a rendered document came from.
	decryptDocument: vi.fn(async (ct: string) => {
		h.decryptCalls.push(ct);
		if (ct === 'corrupt') throw new Error('OperationError');
		return { type: 'entry', date: `from-${ct}` };
	}),
}));
vi.mock('#lib/idb.ts', () => ({
	getAllDocs: vi.fn(async () => h.cached),
	putDocs: vi.fn(async (_k: string, docs: Array<Record<string, unknown>>) => { h.putCalls.push(docs); }),
	clearDocs: vi.fn(async () => {}),
}));
vi.mock('#lib/outbox.ts', () => ({
	enqueue: vi.fn(async () => 'obx-test'),
	dequeue: vi.fn(async () => {}),
	getPending: vi.fn(async () => []),
	updateCiphertext: vi.fn(async () => {}),
	refreshPendingCount: vi.fn(async () => {}),
}));
vi.mock('./familyLinks', () => ({
	familyLinks: { subscribe: (run: (v: unknown) => void) => { run([]); return () => {}; } },
	activeVault: { subscribe: (run: (v: unknown) => void) => { run(null); return () => {}; } },
}));
vi.mock('./auth', () => ({
	auth: { subscribe: (run: (v: unknown) => void) => { run({ masterKey: new Uint8Array(32), username: 'hans' }); return () => {}; } },
}));

const rec = (id: number, etag: string) => ({ id, user_id: 'hans:self', etag, created_at: 't' });

describe('device cache holds ciphertext only', () => {
	beforeEach(() => {
		h.decryptCalls.length = 0;
		h.putCalls.length = 0;
		h.cached = [rec(1, 'c1'), rec(2, 'corrupt')];
		h.serverDocs = [
			{ id: 1, encrypted_data: 'c1', created_at: 't' }, // unchanged since cached
			{ id: 3, encrypted_data: 'c3', created_at: 't' }, // new on the server
		];
		h.gate.wait = Promise.resolve();
	});

	it('renders the cache instantly by decrypting it in memory', async () => {
		const { documents } = await import('./documents');
		h.hold();
		const loading = documents.load();
		await vi.waitFor(() => expect(get(documents).map((d) => d.id)).toEqual([1]));
		expect(get(documents)[0].data.date).toBe('from-c1');
		h.release();
		await loading;
	});

	it('skips a cache entry that fails to decrypt instead of failing the load', async () => {
		const { documents } = await import('./documents');
		expect(await documents.load()).toBe(true);
		expect(h.decryptCalls).toContain('corrupt');
		expect(get(documents).map((d) => d.id).sort()).toEqual([1, 3]);
	});

	it('does not decrypt an unchanged document twice', async () => {
		const { documents } = await import('./documents');
		await documents.load();
		expect(h.decryptCalls.filter((c) => c === 'c1')).toHaveLength(1);
		expect(h.decryptCalls.filter((c) => c === 'c3')).toHaveLength(1);
	});

	it('writes back only ciphertext records, never `data`', async () => {
		const { documents } = await import('./documents');
		await documents.load();
		const written = h.putCalls.at(-1)!;
		expect(written.map((d) => d.etag)).toEqual(['c1', 'c3']);
		for (const d of written) {
			expect(Object.keys(d).sort()).toEqual(['created_at', 'etag', 'id', 'user_id']);
		}
	});
});

describe('idb.toRecord', () => {
	it('drops any field beyond the four stored ones, plaintext included', async () => {
		const { toRecord } = await vi.importActual<typeof import('#lib/idb.ts')>('#lib/idb.ts');
		const leaky = { ...rec(9, 'c9'), data: { type: 'entry', note: 'secret' } } as unknown as Parameters<typeof toRecord>[0];
		expect(toRecord(leaky, 'hans:self')).toEqual(rec(9, 'c9'));
	});
});
