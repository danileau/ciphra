# legacy/

Retired code and documentation, kept for provenance. **Nothing in this
directory is built, tested, type-checked, bundled or shipped.**

- `frontend/` builds only `frontend/src` (svelte-check, vitest
  `src/**/*.test.ts`, `tsconfig.json` `include: ["src", ...]`), and the `/docs`
  in-app viewer ships only the explicit allowlist in
  `frontend/src/lib/docs-manifest.ts`.
- `api/` runs `pytest tests/` and the image imports only `server.py` (+
  `seed_guardrail.py`); `legacy/api/` is outside the `api/` build context.
- No workflow, Dockerfile, compose file or nginx config references `legacy/`.

Files keep their original repository path under `legacy/` (for example
`docs/archive/PDF_TEMPLATE.md` is now `legacy/docs/archive/PDF_TEMPLATE.md`), so
`git log --follow` still finds their history.

If something here turns out to be needed again, `git mv` it back to its
original path - do not import from `legacy/`.

## What moved, and why (cleanup 2026-12-06)

Only items scored 90 or higher (confidence that they are unused and safe to
move) were moved. The full green gate (svelte-check, vitest, build, pytest) was
run after the move.

| Item | Score | Evidence |
|---|---|---|
| `api/e2e_encryption.py` | 95 | Server-side Argon2/AES-GCM module "ported from epi-2 PoC", predating the zero-knowledge refactor (the server never sees keys or plaintext now). No `import`/`importlib` of it anywhere in `api/` (server.py, tests, entrypoint.sh, seed_guardrail.py); no workflow, Dockerfile or doc references it except the PI v21 repair notes, which already record that `server.py` does not import it. pytest: 293 passed / 5 skipped after the move. |
| `docs/archive/ADMIN_AUDIT.md` | 95 | Self-marked ARCHIVED 2026-08-22; point-in-time audit of `/admin`, superseded. No references outside `docs/archive/`. |
| `docs/archive/FRONTEND_SECURITY_NOTES.md` | 95 | Self-marked ARCHIVED 2026-08-22; premise (Svelte 4 CVEs) resolved. No references outside `docs/archive/`. |
| `docs/archive/REPAIR_NOTES_pi21.md` | 95 | Self-marked historical record of a one-off PI v21 test repair. No references outside `docs/archive/`. |
| `docs/archive/CALENDAR_V3.md` | 92 | PI v18 design proposal ("not a PR"); shipped long ago. No references outside `docs/archive/`. |
| `docs/archive/DESIGN.md` | 90 | Early design-system spec; the maintained reference is `frontend/src/lib/components/README.md` (linked from the root README). No references outside `docs/archive/`. |
| `docs/archive/start.md`, `docs/archive/start-de.md` | 90 | Origin/pitch documents. No references outside `docs/archive/`. |
| `docs/archive/CLINICAL_HANDOFF.md` | 90 | Self-marked RETIRED 2026-05-22. Cited as history by `docs/ARCHITECTURE.md`, `reports/reportWindow.ts` and `i18n/no-relative-window.test.ts` comments - those paths were updated to `legacy/docs/archive/`. Not read by any test or build. |
| `docs/archive/PDF_DESIGN_SPEC.md`, `docs/archive/PDF_TEMPLATE.md` | 90 | Self-marked SUPERSEDED 2026-05-21. Still cited by name (`PDF_DESIGN_SPEC §14` etc.) in `pdf.ts` comments as the rationale for live layout rules; content is unchanged here, so those citations still resolve by file name. Not read by any test or build. |
| `docs/archive/PDF_REWRITE.md` | 90 | PI v18 design memo; cited by name in `pdf.ts` / `cohortSections.ts` comments (rationale only). Not read by any test or build. |

## Looked at and deliberately left in place

These scored below 90 (or are on the operator's keep-list) and stay where they
are. Listed so the next cleanup does not redo the analysis.

| Item | Score | Why it stays |
|---|---|---|
| `frontend/src/routes/stream/+page.svelte` | 40 | Redirect stub (`/stream` -> `/journal`). Unlinked in-app, but keeps old bookmarks and installed-PWA history working. |
| `frontend/src/routes/protocol/+page.svelte` | 40 | Redirect stub (`/protocol?view=&date=` -> `/reports` or `/log/...`). Same reason. |
| `frontend/src/routes/conditions/+page.ts` | 30 | 308 redirect to `/#conditions` for external backlinks; also live parent of `/conditions/[id]`. |
| `frontend/src/lib/contrast.ts`, `spacingTokens.ts`, `typographyTokens.ts` | 10 | Imported only by tests, but they ARE test infrastructure (WCAG contrast + token-discipline guards). |
| `frontend/src/env.ts` | 5 | Unimported by design: SvelteKit 3 env-var declaration file (`$app/env/public`). |
| knip "unused files" (51 Svelte components/routes) | 0 | False positives: knip ran without Svelte support. A hand-built import graph over `.svelte`/`.ts` found every component imported. |
| `frontend/src/lib/i18n/dynamic-keys.ts` `ORPHAN_AUDIT_BACKLOG` | 20 | Documented as "NOT dead": keys return with a real consumer. |
| Legacy data-shape readers (`seizures` shape, `episodeNotes`, `ciphra_vital_targets:` localStorage, IDB `documents` store drop, `mode_legacy`) | 0 | Read existing encrypted user data; removing them breaks old documents. |
| `scripts/repro-inc-001.sh`, `unblock-migrant.sh`, `verify-migration-*.sh` | 30 | Referenced by `docs/incidents/INC-001*.md` and `e2e/migrate-apex-redirect.spec.ts`; epilepc migration is live until end of 2026. |
| All other `scripts/*` | 0 | Each is called by a workflow, `deploy-wizard.sh` or `docs/OPERATIONS.md`. |
| `docs/incidents/`, `docs/backlog.md`, `docs/INCIDENT_RESPONSE.md`, `docs/THREAT_MODEL.md` | 0 | Current; classified in `docs-manifest.ts` (`docs-manifest.test.ts` requires it). |
| `frontend/src/lib/labels-audit.md` | 0 | Read by `blueprint/labels-audit-doc.test.ts`. |
| Keep-list: `legacy-cleanup.ts`, raw-key proof fields, `conditionId 'pcos'`, epilepc migration code, release/version scripts, CHANGELOG/VERSION/changelog.d, SECURITY_MODEL/OPERATIONS/VERSIONING | n/a | Deliberate, per operator. |
