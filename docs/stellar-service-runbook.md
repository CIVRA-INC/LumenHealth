# Stellar service runbook

## First-time account setup

Testnet: run `npm run bootstrap:testnet` in `apps/stellar-service`. It funds a
new account through Friendbot, adds the cosigners and sets the master weight to
0. Mainnet has no script: create and fund the account manually and apply the
operations from `buildMultisigSetupOperations`.

`STELLAR_ANCHOR_REQUIRED_WEIGHT` must equal the account's medium threshold.

## Funding

Each anchor costs a transaction fee, and the account must keep its minimum XLM
reserve (higher with each signer). Watch the balance on a Horizon explorer.

## Key rotation

See [stellar-key-rotation.md](stellar-key-rotation.md).

## Alerts

### `reconciliation: N entries unanchored`

The oldest entry has waited longer than `ANCHOR_RECONCILE_STALE_THRESHOLD_MS`.

1. Check the preceding `batch attempt failed` line.
2. Check Horizon status and the account balance.
3. Check the API is reachable at `NEXT_PUBLIC_API_BASE_URL`.

### `[ALERT] N consecutive batch failures`

Same checks as above. `InsufficientSignaturesError` means the configured
cosigners do not reach the required weight. `tx_bad_auth` means they do not
match the signers on the account.

### `tx_bad_seq`

Submissions are serialised inside one process, so this points to a second
process using the same account. Run exactly one instance. A retry reloads the
sequence number. See [stellar-anchoring-concurrency.md](stellar-anchoring-concurrency.md).

### Write-back keeps failing

Anchored results wait in memory and are retried each tick. Do not restart the
service until `pendingPersistCount` in the health report is 0, or those results
are lost and the entries will be anchored again.

## Deploy checklist

- One instance only.
- `INTERNAL_SERVICE_TOKEN` set to a random value of 32 characters or more.
- Export signing key differs from every cosigner.
- `STELLAR_NETWORK` and `STELLAR_HORIZON_URL` agree.
