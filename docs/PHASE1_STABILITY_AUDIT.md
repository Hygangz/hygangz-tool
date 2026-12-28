# HYGANGZ Phase 1 – Stability and safety audit

Audit baseline: `main` commit `115ecbf62efadb0244934d8b0e74ddaa45d7d45f` (2026-12-28).

## Scope and safety boundary

- This phase is read-only against Firebase and production application data.
- Do not change or migrate Firebase paths used by accounts, keys, orders, customer profiles, or licenses.
- Do not change authentication, payment, key issuance, Telegram bot behavior, or tool HTML during the initial stability pass.
- Render production currently deploys from `main`; the staging branch is intentionally not connected to the production service.
- Smoke checks use GET requests only and do not write application data.

## Repository and deployment facts observed

- Node.js service, Node engine `>=20`; start command `npm start` -> `node server.js`.
- Render service is on the Free plan in Singapore, deploys automatically from `main`, health path is `/healthz`.
- Runtime health endpoint currently returns plain `ok` without checking Firebase or upstream APIs. This is suitable as a process liveness check, but not a full dependency readiness check.
- The service polls the Tài Xỉu source every 2.5 seconds and tests the BCR primary every 60 minutes.
- BCR configuration is written to `data/bcr-config.json`; Render's ephemeral filesystem must not be treated as durable storage.
- BCR session signing secret falls back to a randomly generated value when `SESSION_SECRET` is absent; restarts can invalidate existing BCR admin cookies.
- Firebase Admin initialization is performed in API handlers and uses `FIREBASE_SERVICE_ACCOUNT_JSON` and `FIREBASE_DATABASE_URL`.
- Several public endpoints are read-only and suitable for GET smoke checks: `/api/public-notice`, `/api/public-pricing`, and `/api/tool-settings`.

## Findings to address in Phase 1

### P1 – Durable configuration and stable secrets
1. Confirm `SESSION_SECRET` is set as a persistent Render secret. Do not rotate it during this phase.
2. Move BCR configuration persistence away from the ephemeral instance filesystem only after designing a backward-compatible migration and validating the existing configuration. No migration is included in this audit commit.

### P1 – Health and observability
1. Keep `/healthz` as a fast liveness endpoint for Render.
2. Add a separate, bounded diagnostic/readiness endpoint that reports dependency state without exposing credentials, tokens, raw Firebase errors, or user data.
3. Add structured request/error logging with secret redaction; do not log request bodies, authorization headers, cookies, or service-account JSON.

### P1 – Runtime resilience
1. Review polling overlap, timeout, and retry behavior so a slow upstream request cannot create concurrent polling backlogs.
2. Add graceful shutdown for timers, HTTP connections, and Telegram polling without changing bot business logic.
3. Add process-level error reporting only after confirming safe behavior; do not silently continue after an unknown corrupted state.

### P2 – Regression checks
1. Run the read-only smoke test in `scripts/phase1-smoke.js` against staging/local first.
2. Add automated tests for authentication and key/order flows using isolated test credentials and a separate Firebase project before touching those flows.
3. Verify desktop and mobile rendering after any UI change.

## Backup status

- Source snapshot: branch `backup/production-2026-12-28`, created from the exact production `main` commit above.
- Staging branch: `staging/phase1-2026-12-28`, created from the same commit.
- Firebase RTDB export: NOT performed by this workflow. The connected tools do not provide an authorized database export operation. An Admin must export the production RTDB JSON from Firebase Console and store it securely before any data-affecting change. Never commit the export or service-account credentials to Git.

## Smoke test

Run locally or in a dedicated staging service:

```bash
npm run test:smoke
```

To target a non-production staging URL:

```bash
BASE_URL=https://YOUR-STAGING-URL npm run test:smoke
```

The script performs GET-only checks and does not modify Firebase or application records.
