import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
	parseState, shouldOfferInstall, withDecline, withInstalled, isIos, runInstallPrompt,
	requestPersistentStorage, loadState, saveState,
	EMPTY_STATE, MAX_DECLINES, DECLINE_COOLOFF_MS,
	INSTALL_STATE_KEY, LEGACY_DISMISS_KEY, PERSIST_ASKED_KEY,
	type OfferContext,
} from './pwa-install';

const NOW = 1_800_000_000_000;
const ctx = (over: Partial<OfferContext> = {}): OfferContext => ({
	now: NOW, hasPrompt: true, standalone: false, busy: false, storageWorks: true, ...over,
});

describe('shouldOfferInstall', () => {
	it('offers on a fresh profile with an install event', () => {
		expect(shouldOfferInstall(EMPTY_STATE, ctx())).toBe(true);
	});

	it.each([
		['no install event', { hasPrompt: false }],
		['running as the installed app', { standalone: true }],
		['quick-add open', { busy: true }],
		['storage cannot remember a no', { storageWorks: false }],
	])('never offers when %s', (_label, over) => {
		expect(shouldOfferInstall(EMPTY_STATE, ctx(over))).toBe(false);
	});

	it('never offers after an install', () => {
		expect(shouldOfferInstall(withInstalled(EMPTY_STATE), ctx())).toBe(false);
	});

	it('stays quiet for 30 days after a decline, then asks once more', () => {
		const once = withDecline(EMPTY_STATE, NOW);
		expect(shouldOfferInstall(once, ctx({ now: NOW + DECLINE_COOLOFF_MS - 1 }))).toBe(false);
		expect(shouldOfferInstall(once, ctx({ now: NOW + DECLINE_COOLOFF_MS }))).toBe(true);
	});

	it(`stops for good after ${MAX_DECLINES} declines`, () => {
		let s = EMPTY_STATE;
		for (let i = 0; i < MAX_DECLINES; i++) s = withDecline(s, NOW);
		expect(shouldOfferInstall(s, ctx({ now: NOW + 10 * DECLINE_COOLOFF_MS }))).toBe(false);
	});
});

describe('parseState', () => {
	it('reads the stored state', () => {
		const raw = JSON.stringify({ declines: 1, lastDeclinedAt: 5, installed: false });
		expect(parseState(raw, null)).toEqual({ declines: 1, lastDeclinedAt: 5, installed: false });
	});
	it('turns the pre-hardening dismissal timestamp into one decline', () => {
		expect(parseState(null, '1234')).toEqual({ declines: 1, lastDeclinedAt: 1234, installed: false });
	});
	it('survives garbage', () => {
		expect(parseState('{not json', 'nope')).toEqual(EMPTY_STATE);
		expect(parseState(JSON.stringify({ declines: 'x', installed: 'yes' }), null)).toEqual(EMPTY_STATE);
	});
});

describe('state storage', () => {
	beforeEach(() => localStorage.clear());
	it('round-trips and drops the legacy key', () => {
		localStorage.setItem(LEGACY_DISMISS_KEY, '99');
		expect(loadState().declines).toBe(1);
		expect(saveState(withDecline(loadState(), 100))).toBe(true);
		expect(localStorage.getItem(LEGACY_DISMISS_KEY)).toBeNull();
		expect(JSON.parse(localStorage.getItem(INSTALL_STATE_KEY)!)).toEqual({ declines: 2, lastDeclinedAt: 100, installed: false });
	});
});

describe('runInstallPrompt', () => {
	it('reports a cancelled browser dialog as dismissed', async () => {
		const evt = { prompt: vi.fn(), userChoice: Promise.resolve({ outcome: 'dismissed' as const }) };
		expect(await runInstallPrompt(evt)).toBe('dismissed');
		expect(evt.prompt).toHaveBeenCalledOnce();
	});
	it('reports accepted', async () => {
		const evt = { prompt: vi.fn(), userChoice: Promise.resolve({ outcome: 'accepted' as const }) };
		expect(await runInstallPrompt(evt)).toBe('accepted');
	});
	it('is unavailable without an event or when the browser throws', async () => {
		expect(await runInstallPrompt(null)).toBe('unavailable');
		const evt = { prompt: () => { throw new Error('used'); }, userChoice: new Promise<never>(() => {}) };
		expect(await runInstallPrompt(evt)).toBe('unavailable');
	});
});

describe('isIos', () => {
	it('detects iPhone and iPadOS, not Mac or Android', () => {
		expect(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5)).toBe(true);
		expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true);
		expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false);
		expect(isIos('Mozilla/5.0 (Linux; Android 15)', 'Linux armv8l', 5)).toBe(false);
	});
});

describe('requestPersistentStorage', () => {
	beforeEach(() => localStorage.clear());
	const withStorage = (st: Partial<StorageManager> | undefined) =>
		vi.stubGlobal('navigator', { ...navigator, storage: st });

	it('asks once and remembers the answer', async () => {
		const persist = vi.fn().mockResolvedValue(false);
		withStorage({ persist, persisted: vi.fn().mockResolvedValue(false) });
		expect(await requestPersistentStorage()).toBe('denied');
		expect(await requestPersistentStorage()).toBe('skipped');
		expect(persist).toHaveBeenCalledOnce();
		expect(localStorage.getItem(PERSIST_ASKED_KEY)).toBe('denied');
		vi.unstubAllGlobals();
	});
	it('does not ask when already persisted', async () => {
		const persist = vi.fn();
		withStorage({ persist, persisted: vi.fn().mockResolvedValue(true) });
		expect(await requestPersistentStorage()).toBe('skipped');
		expect(persist).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});
	it('skips when the API is missing', async () => {
		withStorage(undefined);
		expect(await requestPersistentStorage()).toBe('skipped');
		vi.unstubAllGlobals();
	});
});

describe('wiring', () => {
	const layout = readFileSync(join(__dirname, '../routes/+layout.svelte'), 'utf8');
	it('the layout only stashes beforeinstallprompt - no banner on page load', () => {
		const handler = layout.slice(layout.indexOf('const onBeforeInstall'), layout.indexOf("window.addEventListener('beforeinstallprompt'"));
		expect(handler).toContain('installPrompt.set(');
		expect(handler).not.toContain('pwaInstallVisible');
	});
	it('a cancelled browser dialog is recorded as a decline', () => {
		const accept = layout.slice(layout.indexOf('async function acceptPwaInstall'), layout.indexOf('function dismissPwaInstall'));
		expect(accept).toMatch(/outcome === 'dismissed'\) saveState\(withDecline/);
	});
	it('settings offers install on every platform', () => {
		const settings = readFileSync(join(__dirname, '../routes/settings/+page.svelte'), 'utf8');
		for (const k of ['pwa.settings_installed', 'pwa.settings_ios', 'pwa.settings_other', 'pwa.install_cta']) {
			expect(settings).toContain(`$t('${k}')`);
		}
	});
});

describe('manifest icons', () => {
	const staticDir = join(__dirname, '../../static');
	const manifest = JSON.parse(readFileSync(join(staticDir, 'manifest.json'), 'utf8'));
	const pngSize = (f: string) => {
		const b = readFileSync(join(staticDir, f));
		return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
	};
	it('every PNG icon is the size it claims', () => {
		for (const icon of manifest.icons.filter((i: { type: string }) => i.type === 'image/png')) {
			expect(pngSize(icon.src.replace(/^\//, '')), icon.src).toBe(icon.sizes);
		}
	});
	it('has a 192 px and a separate maskable icon', () => {
		const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
		expect(sizes).toContain('192x192');
		const maskable = manifest.icons.filter((i: { purpose?: string }) => i.purpose?.includes('maskable'));
		expect(maskable).toHaveLength(1);
		expect(maskable[0].purpose).toBe('maskable');
	});
	it('apple-touch-icon is a real 180 px file', () => {
		const html = readFileSync(join(__dirname, '../app.html'), 'utf8');
		expect(html).toContain('apple-touch-icon.png');
		expect(statSync(join(staticDir, 'apple-touch-icon.png')).size).toBeGreaterThan(0);
		expect(pngSize('apple-touch-icon.png')).toBe('180x180');
	});
});
