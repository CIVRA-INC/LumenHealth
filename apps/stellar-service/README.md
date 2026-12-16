# stellar-service

Anchors audit-entry hashes to Stellar and signs compliance-export manifests.

> This service was restored from the pre-revamp prototype. It calls
> `/internal/audit/unanchored` and `/internal/audit/anchor-result`, which the
> current NestJS API does not provide yet, so the scheduler cannot complete a
> batch against it.

## How it works

The scheduler fetches unanchored entries, builds a Merkle tree over their
hashes and writes the root to the anchor account with one `manageData`
operation, signed by the cosigners. Each entry's proof is written back to the
API. One process serves the HTTP API and runs the scheduler.

## Run locally

From the repo root:

```bash
pnpm install
pnpm build:shared
cd apps/stellar-service
npm run bootstrap:testnet -- --out .env.stellar
```

Copy the printed values into the repo root `.env` (all variables are listed in
[.env.example](.env.example)), then:

```bash
npm run dev:server
```

## Scripts

| Script | Purpose |
| --- | --- |
| `dev:server` | HTTP API and scheduler (port `STELLAR_SERVICE_PORT`, default 4100) |
| `dev` | Horizon connectivity diagnostics |
| `dev -- anchor` | One-shot batch anchor |
| `verify-export -- <bundle.json> [registry.json]` | Offline export verification |
| `bootstrap:testnet` | Create and fund a testnet multisig account |
| `build`, `typecheck`, `test` | Compile, type-check, unit tests |

## Endpoints

All require the `x-internal-service-token` header.

| Method and path | Purpose |
| --- | --- |
| `POST /internal/anchor-immediate` | Anchor the given entries now |
| `GET /internal/anchoring/health` | Scheduler and queue health |
| `GET /internal/tx/:txHash/merkle-root` | Root written by a transaction |
| `POST /internal/verify-export` | Verify an export bundle |
| `POST /internal/sign` | Sign an export manifest |

See the [runbook](../../docs/stellar-service-runbook.md) for operations.
