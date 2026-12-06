#!/usr/bin/env node
// Auto-patch gate (lane 1, .github/workflows/auto-patch.yml).
//
// Decides, from Trivy JSON reports, whether a rebuild of the LIVE commit is
// worth building and then whether it may be deployed. Fails closed: a missing
// or unreadable report is an error, never "nothing to do".
//
//   node scripts/patch-gate.mjs need   <live-dir>
//     need=true when a live image has a fixable HIGH/CRITICAL finding in an
//     OS package. Language packages (npm, Python) are NOT fixed by a rebuild:
//     the lockfile and the pinned Python set are unchanged, so building for
//     them would only burn a runner.
//
//   node scripts/patch-gate.mjs decide <live-dir> <new-dir>
//     deploy=true when the rebuild fixes at least one live finding and
//     introduces none. Anything the rebuild leaves open is listed, so the
//     alert says what still needs a human.
//
// Reports are named trivy-<image>.json (what the workflow uploads). Expected
// images: ciphra-frontend, ciphra-api, ciphra-nginx (override with IMAGES for
// tests). Outputs go to $GITHUB_OUTPUT when set, and to stdout always.
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const IMAGES = (process.env.IMAGES || 'ciphra-frontend ciphra-api ciphra-nginx').split(/\s+/).filter(Boolean);
const SEVERITIES = new Set(['HIGH', 'CRITICAL']);

function die(msg) {
	console.error(`patch-gate: ${msg}`);
	process.exit(2);
}

/** Fixable HIGH/CRITICAL findings of every expected image in `dir`, keyed by
 *  image|class|package|cve so the same CVE in two images counts twice. */
function load(dir) {
	const out = new Map();
	for (const image of IMAGES) {
		const file = join(dir, `trivy-${image}.json`);
		if (!existsSync(file)) die(`missing report ${file} - refusing to decide on a partial scan`);
		let report;
		try {
			report = JSON.parse(readFileSync(file, 'utf8'));
		} catch (e) {
			die(`unreadable report ${file}: ${e.message}`);
		}
		for (const r of report.Results || []) {
			for (const v of r.Vulnerabilities || []) {
				if (!v.FixedVersion || !SEVERITIES.has(v.Severity)) continue;
				const key = `${image}|${r.Class || '?'}|${v.PkgName}|${v.VulnerabilityID}`;
				out.set(key, { image, cls: r.Class || '?', pkg: v.PkgName, id: v.VulnerabilityID, installed: v.InstalledVersion, fixed: v.FixedVersion });
			}
		}
	}
	return out;
}

const fmt = (f) => `${f.image.replace('ciphra-', '')}: ${f.pkg} ${f.installed} (${f.id})`;
// One line per package, not per CVE, so an ntfy message stays readable.
function summarise(list) {
	const byPkg = new Map();
	for (const f of list) {
		const k = `${f.image.replace('ciphra-', '')}: ${f.pkg}`;
		byPkg.set(k, [...(byPkg.get(k) || []), f.id]);
	}
	return [...byPkg].map(([k, ids]) => `${k} (${ids.join(', ')})`).join('; ');
}

function emit(pairs) {
	const lines = Object.entries(pairs).map(([k, v]) => `${k}=${String(v).replace(/\n/g, ' ')}`);
	for (const l of lines) console.log(l);
	if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n');
}

const [mode, a, b] = process.argv.slice(2);

if (mode === 'need') {
	if (!a) die('usage: patch-gate.mjs need <live-dir>');
	const live = [...load(a).values()];
	const os = live.filter((f) => f.cls === 'os-pkgs');
	const lang = live.filter((f) => f.cls !== 'os-pkgs');
	emit({
		need: os.length > 0,
		os_count: os.length,
		lang_count: lang.length,
		os_summary: summarise(os) || 'none',
		lang_summary: summarise(lang) || 'none',
	});
} else if (mode === 'decide') {
	if (!a || !b) die('usage: patch-gate.mjs decide <live-dir> <new-dir>');
	const live = load(a);
	const next = load(b);
	const fixed = [...live.keys()].filter((k) => !next.has(k)).map((k) => live.get(k));
	const introduced = [...next.keys()].filter((k) => !live.has(k)).map((k) => next.get(k));
	const remaining = [...next.keys()].filter((k) => live.has(k)).map((k) => next.get(k));
	const deploy = fixed.length > 0 && introduced.length === 0;
	let reason;
	if (introduced.length) reason = `rebuild introduces ${introduced.length} finding(s) the live images do not have - not deploying`;
	else if (!fixed.length) reason = 'rebuild fixes nothing - not deploying';
	else reason = `rebuild fixes ${fixed.length} finding(s), introduces none`;
	emit({
		deploy,
		reason,
		fixed_count: fixed.length,
		remaining_count: remaining.length,
		introduced_count: introduced.length,
		fixed_summary: summarise(fixed) || 'none',
		remaining_summary: summarise(remaining) || 'none',
		introduced_summary: introduced.map(fmt).join('; ') || 'none',
	});
} else {
	die('usage: patch-gate.mjs need <live-dir> | decide <live-dir> <new-dir>');
}
