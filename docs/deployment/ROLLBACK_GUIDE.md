# Rollback Guide

The migration is reversible at three levels. **No database change was made**,
so no data rollback is needed at any level.

## Git checkpoints

| Tag / commit | State |
| --- | --- |
| `baseline-pre-migration` | Original layout (`src/`, `apps/api/`), exactly as received |
| first commit after it | Only aligns two stale `OrgGuard` tests |
| later commits | `frontend/`+`server/` split, notification service, gateway, scripts, docs |

The repository was not under Git before this work; `baseline-pre-migration` was
created from the files as received (`.env`, `node_modules`, build output
excluded).

## Level 1 - route notifications back to the core API (fastest)

Not available as a flag: the core API no longer serves `/notifications`. Use
Level 2.

## Level 2 - revert the extraction only

1. `git revert` the commits that added the notification service, gateway and
   `tenant-context` (or check out the commit before them).
2. Set `API_PROXY_URL` back to the core API and redeploy the web app (it is
   baked in at build time).
3. Restart. The core API serves notifications from its own controller again.

No data is moved by the extraction, so notifications created or read in
between are preserved.

## Level 3 - full rollback to the original layout

```sh
git checkout baseline-pre-migration     # or: git switch -c rollback baseline-pre-migration
npm install
npm run db:generate
npm run api:build && npm run build
npm start
```

Restore `API_PROXY_URL=http://localhost:4000/api/v1` in `.env`. The database
schema is identical in both layouts, so no migration down-step exists or is
needed.

## Render

Redeploy the previous successful deploy from the Render dashboard (or the commit
tagged `baseline-pre-migration`) and restore the previous build command and
`API_PROXY_URL=http://127.0.0.1:4000/api/v1`.

## Symptoms that justify rolling back

- Notification routes returning 5xx while the gateway `/health/ready` is
  `degraded` for more than a few minutes after a deploy.
- Rate limiting misbehaving after `TRUST_PROXY_HOPS` changes (fix the value
  first; roll back only if it cannot be corrected).
