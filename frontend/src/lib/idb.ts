/**
 * ciphra - IndexedDB cache of ENCRYPTED documents (security review SEC-03).
 *
 * Holds each document's ciphertext exactly as the server sent it, never its
 * plaintext. On load the ciphertexts are decrypted in memory (AES-GCM, a few
 * ms for thousands of entries; Argon2 is not involved) for the instant render,
 * and the server pass reuses those in-memory results when a document's
 * ciphertext is unchanged.
 *
 * Until this change the store held decrypted JSON ("decrypted_documents"),
 * which outlived a closed tab on disk until ciphra was next opened. The v4
 * upgrade deletes that store, plaintext and all.
 *
 * Logout and vault-switch still wipe the whole database (clearAllPartitions).
 */

const DB_NAME = 'ciphra_cache';
const DB_VERSION = 4;
const STORE_NAME = 'encrypted_documents';
/** Earlier stores; both held PLAINTEXT. Deleted on upgrade. */
const LEGACY_STORES = ['documents', 'decrypted_documents'];

/** One cached document. No plaintext field, by design. */
export interface CachedDoc {
	id: number;
	user_id: string;
	/** The server's `encrypted_data`: the ciphertext, also used as an etag. */
	etag: string;
	created_at: string;
}

function openDB(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);

		req.onupgradeneeded = () => {
			const db = req.result;
			for (const legacy of LEGACY_STORES) {
				if (db.objectStoreNames.contains(legacy)) db.deleteObjectStore(legacy);
			}
			// v3 - composite [user_id, id] key. Document ids are per-user server
			// sequences, so a bare `id` key collided across vaults (a caregiver's
			// own doc id=5 and a linked patient's doc id=5), letting putDocs for
			// one vault overwrite the other's cached plaintext. Recreate the store
			// with a partition-scoped key; it rebuilds from the server on next load
			// (the cache is non-authoritative, so dropping it is safe).
			if (db.objectStoreNames.contains(STORE_NAME)) {
				db.deleteObjectStore(STORE_NAME);
			}
			const store = db.createObjectStore(STORE_NAME, { keyPath: ['user_id', 'id'] });
			store.createIndex('user_id', 'user_id', { unique: false });
		};

		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

export async function getAllDocs(userId: string): Promise<CachedDoc[]> {
	if (typeof indexedDB === 'undefined') return [];

	const db = await openDB();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readonly');
		const store = tx.objectStore(STORE_NAME);
		const index = store.index('user_id');
		const req = index.getAll(userId);

		req.onsuccess = () => resolve(req.result as CachedDoc[]);
		req.onerror = () => reject(req.error);
		tx.oncomplete = () => db.close();
	});
}

/** The exact on-disk shape. Exported for the test that pins it. */
export function toRecord(doc: CachedDoc, userId: string): CachedDoc {
	return { id: doc.id, user_id: userId, etag: doc.etag, created_at: doc.created_at };
}

/**
 * Replace all cached documents for a user with the given set.
 */
export async function putDocs(userId: string, docs: CachedDoc[]): Promise<void> {
	if (typeof indexedDB === 'undefined') return;

	const db = await openDB();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		const store = tx.objectStore(STORE_NAME);
		const index = store.index('user_id');

		const cursorReq = index.openCursor(userId);
		cursorReq.onsuccess = () => {
			const cursor = cursorReq.result;
			if (cursor) {
				cursor.delete();
				cursor.continue();
			} else {
				for (const doc of docs) {
					// Only these four fields, never a spread: an object with a
					// plaintext `data` field must not reach the disk by accident.
					store.put(toRecord(doc, userId));
				}
			}
		};

		tx.oncomplete = () => { db.close(); resolve(); };
		tx.onerror = () => { db.close(); reject(tx.error); };
	});
}

export async function clearDocs(userId: string): Promise<void> {
	if (typeof indexedDB === 'undefined') return;

	const db = await openDB();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		const store = tx.objectStore(STORE_NAME);
		const index = store.index('user_id');

		const cursorReq = index.openCursor(userId);
		cursorReq.onsuccess = () => {
			const cursor = cursorReq.result;
			if (cursor) {
				cursor.delete();
				cursor.continue();
			}
		};

		tx.oncomplete = () => { db.close(); resolve(); };
		tx.onerror = () => { db.close(); reject(tx.error); };
	});
}

/**
 * Wipe the ENTIRE IndexedDB cache regardless of user/vault partition.
 * Called on logout so cached ciphertext from linked-account vaults a
 * caregiver has visited doesn't survive the session. Closing all callers must
 * happen first - IndexedDB blocks deletion while connections are open.
 *
 * Security review LB-3 (PI v13): the previous `clearDocs(currentCacheKey)`
 * only wiped the active partition, leaving plaintext from every linked
 * patient on disk after caregiver logout.
 */
export async function clearAllPartitions(): Promise<void> {
	if (typeof indexedDB === 'undefined') return;
	return new Promise((resolve, reject) => {
		const req = indexedDB.deleteDatabase(DB_NAME);
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
		req.onblocked = () => {
			// Connection still open somewhere - try to wipe the contents
			// of the live store as a fallback so the cache doesn't sit
			// at rest even if the file deletion is deferred.
			openDB()
				.then((db) => {
					const tx = db.transaction(STORE_NAME, 'readwrite');
					tx.objectStore(STORE_NAME).clear();
					tx.oncomplete = () => {
						db.close();
						resolve();
					};
					tx.onerror = () => {
						db.close();
						reject(tx.error);
					};
				})
				.catch(reject);
		};
	});
}
