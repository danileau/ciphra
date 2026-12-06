#!/usr/bin/env bash
# test-patch-gate - prove scripts/patch-gate.mjs only lets a rebuild deploy
# when it fixes something and introduces nothing, and fails closed on a
# missing report. The gate is what stands between a nightly rebuild and prod
# (lane 1, .github/workflows/auto-patch.yml), so its rules are pinned here.
#
#   scripts/test-patch-gate.sh
#
# Wired into CI as part of the version-guard job.
set -euo pipefail

GATE="$(cd "$(dirname "$0")" && pwd)/patch-gate.mjs"
export IMAGES="ciphra-a ciphra-b"
PASS=0
FAIL=0
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT

# report <dir> <image> <findings...>: each finding is class:pkg:cve[:severity[:fixed]]
report() {
	local dir="$1" image="$2"; shift 2
	mkdir -p "$dir"
	node -e '
		const [file, ...fs] = process.argv.slice(1);
		const byClass = {};
		for (const f of fs) {
			const [cls, pkg, id, sev = "HIGH", fixed = "9.9"] = f.split(":");
			(byClass[cls] ||= []).push({ VulnerabilityID: id, PkgName: pkg, InstalledVersion: "1.0", FixedVersion: fixed === "-" ? "" : fixed, Severity: sev });
		}
		const Results = Object.entries(byClass).map(([Class, Vulnerabilities]) => ({ Target: "x", Class, Vulnerabilities }));
		require("fs").writeFileSync(file, JSON.stringify({ Results }));
	' "$dir/trivy-$image.json" "$@"
}

# expect <name> <want-substring> <cmd...>: run the gate, check a key=value line
expect() {
	local name="$1" want="$2"; shift 2
	local out
	out="$(node "$GATE" "$@" 2>&1)" || true
	if grep -qx -- "$want" <<<"$out"; then
		PASS=$((PASS + 1))
	else
		FAIL=$((FAIL + 1))
		echo "FAIL: $name - wanted '$want', got:"
		sed 's/^/    /' <<<"$out"
	fi
}

# --- need -------------------------------------------------------------------
report "$T/n1" ciphra-a os-pkgs:libssl3:CVE-1
report "$T/n1" ciphra-b
expect "need: OS finding → build" "need=true" need "$T/n1"

report "$T/n2" ciphra-a lang-pkgs:dompurify:CVE-2
report "$T/n2" ciphra-b
expect "need: only a language package → no build" "need=false" need "$T/n2"

report "$T/n3" ciphra-a os-pkgs:libssl3:CVE-1:MEDIUM
report "$T/n3" ciphra-b os-pkgs:busybox:CVE-3:HIGH:-
expect "need: MEDIUM and unfixed findings do not count" "need=false" need "$T/n3"

report "$T/n4" ciphra-a os-pkgs:libssl3:CVE-1
expect "need: a missing report fails closed" "patch-gate: missing report $T/n4/trivy-ciphra-b.json - refusing to decide on a partial scan" need "$T/n4"

# --- decide -----------------------------------------------------------------
report "$T/l1" ciphra-a os-pkgs:libssl3:CVE-1 lang-pkgs:dompurify:CVE-2
report "$T/l1" ciphra-b os-pkgs:busybox:CVE-3
report "$T/r1" ciphra-a lang-pkgs:dompurify:CVE-2
report "$T/r1" ciphra-b
expect "decide: fixes OS, leaves the lockfile finding → deploy" "deploy=true" decide "$T/l1" "$T/r1"
expect "decide: names what is left" "remaining_summary=a: dompurify (CVE-2)" decide "$T/l1" "$T/r1"

report "$T/r2" ciphra-a lang-pkgs:dompurify:CVE-2
report "$T/r2" ciphra-b os-pkgs:busybox:CVE-3 os-pkgs:zlib:CVE-9
expect "decide: introduces a new finding → no deploy, even if it fixes one" "deploy=false" decide "$T/l1" "$T/r2"
expect "decide: names the introduced finding" "introduced_summary=b: zlib 1.0 (CVE-9)" decide "$T/l1" "$T/r2"

report "$T/r3" ciphra-a os-pkgs:libssl3:CVE-1 lang-pkgs:dompurify:CVE-2
report "$T/r3" ciphra-b os-pkgs:busybox:CVE-3
expect "decide: fixes nothing → no deploy" "deploy=false" decide "$T/l1" "$T/r3"

# The same CVE moving from one image to another is a new finding there.
report "$T/r4" ciphra-a lang-pkgs:dompurify:CVE-2
report "$T/r4" ciphra-b os-pkgs:libssl3:CVE-1
expect "decide: a CVE that moves image counts as introduced" "deploy=false" decide "$T/l1" "$T/r4"

expect "decide: a missing new report fails closed" "patch-gate: missing report $T/nope/trivy-ciphra-a.json - refusing to decide on a partial scan" decide "$T/l1" "$T/nope"

echo "test-patch-gate: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
