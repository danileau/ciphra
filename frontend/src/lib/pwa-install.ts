/**
 * ciphra - PWA install offer + persistent storage (PWA hardening, after 1.6.1).
 *
 * Install offer. Chromium fires `beforeinstallprompt` whenever ITS heuristics
 * say the site is installable - at a moment ciphra does not choose. Showing our
 * banner on that event made it pop up at random, and a cancelled browser dialog
 * was never recorded, so it came back on the next load. Now:
 *   - the captured event is only stashed (`installPrompt`);
 *   - the banner is offered right after a save, never on page load
 *     (the layout calls `shouldOfferInstall` from its save handlers);
 *   - a "Later" or a cancelled browser dialog counts as a decline: 30 days of
 *     quiet, and after MAX_DECLINES no banner ever again;
 *   - an install, or running as the installed app, ends it for good;
 *   - Settings -> App always offers install for whoever wants it, including
 *     the Share -> Add to Home Screen steps on iPhone, which has no event.
 *
 * Persistent storage. Without `navigator.storage.persist()` the browser may
 * clear ciphra's IndexedDB (cache + the offline outbox of unsent, encrypted
 * writes) under storage pressure. We ask once, after the first successful
 * save, and remember that we asked: Firefox shows a permission prompt, so we
 * must not ask on every visit.
 */
import { writable } from 'svelte/store';

export const INSTALL_STATE_KEY = 'ciphra_pwa_install';
/** Pre-hardening key: a dismissal timestamp. Read once as one decline. */
export const LEGACY_DISMISS_KEY = 'ciphra_pwa_install_dismissed_at';
export const PERSIST_ASKED_KEY = 'ciphra_storage_persist_asked';

export const MAX_DECLINES = 2;
export const DECLINE_COOLOFF_MS = 30 * 24 * 60 * 60 * 1000;

export interface InstallState {
	declines: number;
	lastDeclinedAt: number;
	installed: boolean;
}

export const EMPTY_STATE: InstallState = { declines: 0, lastDeclinedAt: 0, installed: false };

/** Minimal shape of the Chromium BeforeInstallPromptEvent we use. */
export interface InstallPromptEvent {
	prompt: () => Promise<unknown> | void;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** The stashed `beforeinstallprompt` event, shared by the banner and Settings. */
export const installPrompt = writable<InstallPromptEvent | null>(null);

function storage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

export function parseState(raw: string | null, legacyRaw: string | null): InstallState {
	if (raw) {
		try {
			const v = JSON.parse(raw);
			return {
				declines: Number.isFinite(v?.declines) ? Math.max(0, Math.floor(v.declines)) : 0,
				lastDeclinedAt: Number.isFinite(v?.lastDeclinedAt) ? v.lastDeclinedAt : 0,
				installed: v?.installed === true,
			};
		} catch {
			/* fall through */
		}
	}
	const legacyTs = legacyRaw ? parseInt(legacyRaw, 10) : 0;
	if (Number.isFinite(legacyTs) && legacyTs > 0) {
		return { declines: 1, lastDeclinedAt: legacyTs, installed: false };
	}
	return { ...EMPTY_STATE };
}

export function loadState(): InstallState {
	const s = storage();
	if (!s) return { ...EMPTY_STATE };
	try {
		return parseState(s.getItem(INSTALL_STATE_KEY), s.getItem(LEGACY_DISMISS_KEY));
	} catch {
		return { ...EMPTY_STATE };
	}
}

/** Returns false when the state could not be stored (private mode etc.). */
export function saveState(state: InstallState): boolean {
	const s = storage();
	if (!s) return false;
	try {
		s.setItem(INSTALL_STATE_KEY, JSON.stringify(state));
		s.removeItem(LEGACY_DISMISS_KEY);
		return true;
	} catch {
		return false;
	}
}

/** True when localStorage accepts a write. Without it a "no" would be forgotten. */
export function storageWritable(): boolean {
	const s = storage();
	if (!s) return false;
	try {
		s.setItem('ciphra_storage_probe', '1');
		s.removeItem('ciphra_storage_probe');
		return true;
	} catch {
		return false;
	}
}

export function withDecline(state: InstallState, now: number): InstallState {
	return { ...state, declines: state.declines + 1, lastDeclinedAt: now };
}

export function withInstalled(state: InstallState): InstallState {
	return { ...state, installed: true };
}

export interface OfferContext {
	now: number;
	/** A `beforeinstallprompt` event is stashed. */
	hasPrompt: boolean;
	/** Running as the installed app (display-mode standalone). */
	standalone: boolean;
	/** The quick-add sheet or another composer is open - never interrupt it. */
	busy: boolean;
	/** The state can be persisted; if not, a decline would be forgotten. */
	storageWorks: boolean;
}

/** Whether to show the install banner right now (called after a save). */
export function shouldOfferInstall(state: InstallState, ctx: OfferContext): boolean {
	if (!ctx.hasPrompt || ctx.standalone || ctx.busy || !ctx.storageWorks) return false;
	if (state.installed) return false;
	if (state.declines >= MAX_DECLINES) return false;
	if (state.declines > 0 && ctx.now - state.lastDeclinedAt < DECLINE_COOLOFF_MS) return false;
	return true;
}

export function isStandalone(): boolean {
	if (typeof window === 'undefined') return false;
	try {
		if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
	} catch {
		/* ignore */
	}
	return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** iPhone / iPad (iPadOS reports itself as a Mac with touch). */
export function isIos(ua: string, platform: string, maxTouchPoints: number): boolean {
	if (/iPad|iPhone|iPod/.test(ua)) return true;
	return platform === 'MacIntel' && maxTouchPoints > 1;
}

/**
 * Shows the browser's install dialog for a stashed event. Resolves to the
 * outcome; 'unavailable' when there is no event or the browser threw.
 */
export async function runInstallPrompt(
	evt: InstallPromptEvent | null,
): Promise<'accepted' | 'dismissed' | 'unavailable'> {
	if (!evt) return 'unavailable';
	try {
		await evt.prompt();
		const choice = await evt.userChoice;
		return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
	} catch {
		return 'unavailable';
	}
}

/**
 * Asks once per browser for persistent storage. Safe to call after every
 * save: it returns early once asked, already persisted, or unsupported.
 */
export async function requestPersistentStorage(): Promise<'granted' | 'denied' | 'skipped'> {
	const s = storage();
	try {
		if (s?.getItem(PERSIST_ASKED_KEY)) return 'skipped';
	} catch {
		return 'skipped';
	}
	const st = typeof navigator !== 'undefined' ? navigator.storage : undefined;
	if (!st?.persist) return 'skipped';
	try {
		if (st.persisted && (await st.persisted())) {
			try { s?.setItem(PERSIST_ASKED_KEY, 'granted'); } catch { /* ignore */ }
			return 'skipped';
		}
		const granted = await st.persist();
		try { s?.setItem(PERSIST_ASKED_KEY, granted ? 'granted' : 'denied'); } catch { /* ignore */ }
		return granted ? 'granted' : 'denied';
	} catch {
		return 'skipped';
	}
}
