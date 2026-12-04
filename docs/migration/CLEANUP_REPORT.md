# Cleanup Report

Every candidate was checked with repository-wide searches (source, tests,
configs, docs, CI, scripts) and, for assets, for dynamic path construction.
Removed items were committed in Git so they can be restored with
`git checkout baseline-pre-migration -- <path>` (paths as they were then).

## Removed (tracked files)

| File | Reason | Evidence |
| --- | --- | --- |
| `main.md` | Stray 2-byte file containing `dd` | No references anywhere |
| `apps/api/1` (now `server/services/core-api/1`) | Empty stray file | 0 bytes, no references |
| `frontend/public/6.png`, `7 (1).png`, `8.png` (about 0.95 MB) | Unreferenced images | No reference in `src`, CSS, docs, README, tests |
| `frontend/public/file.svg`, `globe.svg`, `next.svg`, `vercel.svg`, `window.svg` | Unused `create-next-app` defaults | No references |
| `AGENTS.md` (repository root) | Byte-identical duplicate of the copy Next.js regenerates in `frontend/` | SHA-256 identical; `frontend/AGENTS.md` kept |

## Removed (generated, untracked)

`.next/` and `tsconfig.tsbuildinfo` at the old root. Both are build output
(ignored by `.gitignore`) and are regenerated under `frontend/`.

## Moved, not deleted

| From | To | Reason |
| --- | --- | --- |
| `INTEGRATION_PLAN.md` | `docs/migration/INTEGRATION_PLAN.md` | Earlier conversion plan; kept as history, superseded by [`MIGRATION_REPORT.md`](MIGRATION_REPORT.md) |

## Reviewed and kept

- `LeadPilot-CRM-Module-Guide.pdf` (2.9 MB): product documentation.
- `.myr-pg-local.log`, `crm-dev.log`: untracked local logs (ignored by `*.log`); left for the owner.
- All migrations, `seed.ts`, lockfile, `.env.example`, `.nvmrc`, `.vscode/tasks.json`.
- Dependencies: every runtime dependency of the core API (`nodemailer`, `rxjs`, `pg`, `dotenv`, Nest packages, Prisma adapter) is imported or required by the framework; `@next/swc-wasm-nodejs` is a deliberate Next.js fallback. No dependency was removed.
- Dated audit documents under `docs/` keep their original path wording.

## Dead references found (not changed)

`frontend/src/proxy.test.ts` and the billing receipt page refer to
`/advance-solution-logo.svg`, `/leadpilot-advance-solution.svg` and
`/advance-solution-receipt.svg`, which are not in `frontend/public`. This
pre-dates the migration and may be a missing asset rather than dead code, so it
needs a product decision.
