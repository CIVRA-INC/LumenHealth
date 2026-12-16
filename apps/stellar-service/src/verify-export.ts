/**
 * Standalone compliance-export verifier.
 *
 * Takes ONLY an exported bundle file (see `AuditExportBundle` in
 * `@lumen/types`) — no LumenHealth API access, no auth, no database. It
 * recomputes each entry's hash, walks its Merkle proof, and cross-checks
 * the result against public Stellar testnet state (the `manageData`
 * operation an anchoring transaction actually wrote on-chain). It also
 * verifies the manifest's ed25519 signature against the stated signing key.
 *
 * Usage (from apps/stellar-service):
 *   npm run verify-export -- path/to/export.json [path/to/signing-key-registry.json] [--anchor-account G...]
 *
 * The sender of each anchor transaction is checked against --anchor-account
 * and the registry's anchor-cosigner keys. With neither, it is not checked
 * and the report says so (`anchorSourceChecked: false`).
 *
 * The optional second argument is a `SigningKeyRecord[]` JSON file (see
 * `docs/key-rotation.md`) — when given, the bundle's signing key is also
 * checked against it, not just its cryptographic signature.
 *
 * Exit code is 0 only if the signature, the entries digest, every entry's
 * status, and (when checked) the signing key authorization are all clean;
 * otherwise 1.
 */
import { readFileSync } from "node:fs";
import { Horizon } from "@stellar/stellar-sdk";
import {
  anchoringImplausibility,
  anchoringState,
  canonicalize,
  detectSequenceGaps,
  hashAuditEntry,
  isAuthorizedSigningKey,
  sha256Hash,
  verifyMerkleProof,
  type AuditEntry,
  type AuditExportBundle,
  type AuditExportVerifyEntryResult,
  type AuditExportVerifyReport,
  type SigningKeyRecord,
} from "@lumen/types";
import { MERKLE_ROOT_DATA_NAME } from "./anchoring.js";
import { verifyPayloadSignature } from "./signing.js";
import { lookupAnchor, type OnChainAnchor } from "./anchor-lookup.js";

/** A bare string means the lookup cannot say who sent the transaction. */
export type GetOnChainMerkleRoot = (txHash: string) => Promise<OnChainAnchor | string | null>;

/** @deprecated use `AuditExportVerifyEntryResult` from `@lumen/types` */
export type ExportEntryResult = AuditExportVerifyEntryResult;

/** @deprecated use `AuditExportVerifyReport` from `@lumen/types` */
export type ExportVerificationReport = AuditExportVerifyReport;

function recomputeEntryHash(entry: AuditEntry): string {
  const { sha256Hash: _sha256Hash, stellarTxHash: _tx, merkleRoot: _root, anchoredAt: _at, merkleProof: _proof, ...hashable } = entry;
  return hashAuditEntry(hashable);
}

function recomputeEntriesDigest(entries: AuditEntry[]): string {
  const sorted = entries
    .map((entry) => ({ auditId: entry.auditId, sha256Hash: entry.sha256Hash }))
    .sort((a, b) => a.auditId.localeCompare(b.auditId));
  return sha256Hash(sorted);
}

/**
 * Pure verification core, independent of how the on-chain root is fetched —
 * `getOnChainMerkleRoot` is injected so this can be unit-tested without a
 * live Horizon connection, and reused by the real CLI against testnet.
 *
 * `signingKeyRegistry` is optional and additive: when supplied, the
 * bundle's `signingPublicKey` is also checked against it for the
 * `export-signing` role at `manifest.generatedAt`, catching a signature
 * that's cryptographically valid but from a key that was never actually
 * authorized (or was authorized only outside this time window, e.g. after
 * rotation). Omitting it preserves the older signature-only behavior.
 */
export async function verifyExportBundle(
  bundle: AuditExportBundle,
  getOnChainMerkleRoot: GetOnChainMerkleRoot,
  signingKeyRegistry?: SigningKeyRecord[],
  /** Accounts allowed to send anchor transactions. Empty or omitted skips the sender check. */
  anchorAccounts: readonly string[] = [],
): Promise<ExportVerificationReport> {
  const signatureValid = verifyPayloadSignature(
    bundle.signingPublicKey,
    canonicalize(bundle.manifest),
    bundle.signature,
  );

  const signingKeyAuthorized = signingKeyRegistry
    ? isAuthorizedSigningKey(
        signingKeyRegistry,
        "export-signing",
        bundle.signingPublicKey,
        bundle.manifest.generatedAt,
      )
    : undefined;

  const entriesDigestValid = recomputeEntriesDigest(bundle.entries) === bundle.manifest.entriesDigest;

  // Per-clinic hash chain (#1326): verify every entry still links to its
  // predecessor, and report the completeness of the sequenced range (#1327).
  const sequenced = bundle.entries
    .filter((e): e is AuditEntry & { sequence: number } => typeof e.sequence === "number")
    .sort((a, b) => a.sequence - b.sequence);
  const bySequence = new Map(sequenced.map((e) => [e.sequence, e]));
  const sequenceGaps = detectSequenceGaps(sequenced.map((e) => e.sequence));

  const rootCache = new Map<string, OnChainAnchor | string | null>();
  const results: ExportEntryResult[] = [];

  for (const entry of bundle.entries) {
    const recomputedHash = recomputeEntryHash(entry);

    if (recomputedHash !== entry.sha256Hash) {
      results.push({
        auditId: entry.auditId,
        action: entry.action,
        status: "tampered",
        reason: "stored content no longer matches its recorded hash",
      });
      continue;
    }

    // Chain-link check: a deleted predecessor shows up as a gap, a reordered
    // entry as a prevHash that no longer matches its predecessor.
    if (typeof entry.sequence === "number") {
      if (entry.sequence === 1 && entry.prevHash !== undefined) {
        results.push({
          auditId: entry.auditId,
          action: entry.action,
          status: "tampered",
          reason: "first entry in clinic chain must have no prevHash",
        });
        continue;
      }
      if (entry.sequence > 1) {
        const predecessor = bySequence.get(entry.sequence - 1);
        if (!predecessor) {
          results.push({
            auditId: entry.auditId,
            action: entry.action,
            status: "tampered",
            reason: `predecessor with sequence ${entry.sequence - 1} is missing — entry deleted from the chain`,
          });
          continue;
        }
        if (entry.prevHash !== predecessor.sha256Hash) {
          results.push({
            auditId: entry.auditId,
            action: entry.action,
            status: "tampered",
            reason: "prevHash does not match its predecessor — entries were reordered or relinked",
          });
          continue;
        }
      }
    }

    const report = (status: AuditExportVerifyEntryResult["status"], reason?: string) =>
      results.push({ auditId: entry.auditId, action: entry.action, status, reason });

    const state = anchoringState(entry);
    if (state === "unanchored") {
      report("unanchored");
      continue;
    }
    if (state === "inconsistent" || !entry.stellarTxHash || !entry.merkleRoot || !entry.merkleProof) {
      report("tampered", "inconsistent anchoring fields");
      continue;
    }
    const implausible = anchoringImplausibility(entry, bundle.manifest.generatedAt);
    if (implausible) {
      report("tampered", implausible);
      continue;
    }

    let found = rootCache.get(entry.stellarTxHash);
    if (found === undefined) {
      try {
        found = await getOnChainMerkleRoot(entry.stellarTxHash);
      } catch (error) {
        // Not cached: a later entry from the same transaction retries.
        report("unverifiable", `on-chain lookup failed: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      rootCache.set(entry.stellarTxHash, found);
    }

    const chainRoot = typeof found === "string" ? found : (found?.value ?? null);
    if (chainRoot === null || chainRoot !== entry.merkleRoot) {
      report("tampered", "on-chain root does not match the stored merkle root");
      continue;
    }
    if (
      anchorAccounts.length > 0 &&
      (found === null || typeof found === "string" || !anchorAccounts.includes(found.sourceAccount))
    ) {
      report("tampered", "anchor transaction was not sent by an authorized anchor account");
      continue;
    }

    if (!verifyMerkleProof(recomputedHash, entry.merkleProof, chainRoot)) {
      results.push({
        auditId: entry.auditId,
        action: entry.action,
        status: "tampered",
        reason: "merkle proof does not resolve to the on-chain root",
      });
      continue;
    }

    results.push({ auditId: entry.auditId, action: entry.action, status: "verified" });
  }

  const verifiedCount = results.filter((r) => r.status === "verified").length;
  const unanchoredCount = results.filter((r) => r.status === "unanchored").length;
  const tamperedCount = results.filter((r) => r.status === "tampered").length;

  const unverifiableCount = results.filter((r) => r.status === "unverifiable").length;

  // Gap/completeness reporting (#1327): auditors can see the exact sequenced
  // range covered and whether anything inside it is missing.
  const firstSequence = sequenced.length ? sequenced[0].sequence : undefined;
  const lastSequence = sequenced.length ? sequenced[sequenced.length - 1].sequence : undefined;

  return {
    clinicId: bundle.manifest.clinicId,
    signatureValid,
    entriesDigestValid,
    results,
    verifiedCount,
    unanchoredCount,
    tamperedCount,
    unverifiableCount,
    anchorSourceChecked: anchorAccounts.length > 0,
    signingKeyAuthorized,
    // signingKeyAuthorized !== false: passes when unchecked (undefined) or explicitly authorized (true).
    ok: signatureValid && entriesDigestValid && tamperedCount === 0 && unverifiableCount === 0 && signingKeyAuthorized !== false,
    sequenceGaps,
    firstSequence,
    lastSequence,
    completeRange: sequenceGaps.length === 0,
  };
}

async function runCli() {
  const args = process.argv.slice(2);
  const flag = args.indexOf("--anchor-account");
  const anchorFlag = flag === -1 ? undefined : args.splice(flag, 2)[1];
  const filePath = args[0];
  if (!filePath) {
    console.error("Usage: verify-export <bundle.json> [signing-key-registry.json] [--anchor-account G...]");
    process.exitCode = 1;
    return;
  }

  const bundle = JSON.parse(readFileSync(filePath, "utf8")) as AuditExportBundle;
  const registryPath = args[1];
  const signingKeyRegistry = registryPath
    ? (JSON.parse(readFileSync(registryPath, "utf8")) as SigningKeyRecord[])
    : undefined;
  const server = new Horizon.Server("https://horizon-testnet.stellar.org");

  const getOnChainMerkleRoot: GetOnChainMerkleRoot = (txHash) =>
    lookupAnchor(server, txHash, MERKLE_ROOT_DATA_NAME);

  const anchorAccounts = [
    ...(anchorFlag ? [anchorFlag] : []),
    ...(signingKeyRegistry ?? []).filter((r) => r.role === "anchor-cosigner").map((r) => r.publicKey),
  ];
  const report = await verifyExportBundle(bundle, getOnChainMerkleRoot, signingKeyRegistry, anchorAccounts);
  if (!report.anchorSourceChecked) {
    console.warn("WARNING: no anchor account given, so the sender of anchor transactions is NOT checked");
  }

  console.log(`Clinic: ${report.clinicId}`);
  console.log(`Manifest signature: ${report.signatureValid ? "VALID" : "INVALID"}`);
  if (report.signingKeyAuthorized !== undefined) {
    console.log(`Signing key authorized: ${report.signingKeyAuthorized ? "YES" : "NO"}`);
  }
  console.log(`Entries digest: ${report.entriesDigestValid ? "MATCH" : "MISMATCH"}`);
  console.log("");

  for (const result of report.results) {
    const label = { verified: "PASS", unanchored: "SKIP", tampered: "FAIL", unverifiable: "????" }[result.status];
    const detail = result.reason ? ` — ${result.reason}` : "";
    console.log(`[${label}] ${result.auditId} (${result.action}): ${result.status}${detail}`);
  }

  console.log("");
  console.log(
    `${report.verifiedCount} verified, ${report.unanchoredCount} unanchored, ${report.tamperedCount} tampered, ${report.unverifiableCount} unverifiable, ${report.results.length} total`,
  );

  process.exitCode = report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  runCli().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
