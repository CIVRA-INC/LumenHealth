import { Operation, TransactionBuilder, BASE_FEE } from "@stellar/stellar-sdk";
import type { Keypair, Horizon } from "@stellar/stellar-sdk";
import type { AnchorMode, BatchAnchorResult } from "@lumen/types";
import type { StellarClient } from "./client.js";
import { buildMerkleTree, getMerkleProof } from "./merkle.js";
import { withRetry, type RetryOptions } from "./retry.js";
import { MemoryOutbox, type AnchorOutbox, type OutboxRecord } from "./outbox.js";
import { collectSignatures, InsufficientSignaturesError, type Cosigner } from "./multisig.js";

export type UnanchoredEntry = {
  auditId: string;
  sha256Hash: string;
  /** Lets a reconciliation pass tell a freshly-unanchored entry apart from one that's been stuck for hours. */
  createdAt: string;
};

export type FetchUnanchoredEntries = () => Promise<UnanchoredEntry[]>;
export type PersistAnchorResult = (result: BatchAnchorResult) => Promise<void>;

export type AnchoringServiceOptions = {
  /** Retry policy around submitting the anchor transaction to Horizon. */
  submitRetry?: RetryOptions;
  /** Retry policy around persisting a completed anchor result back to apps/api. */
  persistRetry?: RetryOptions;
  /** Durable record of in-flight anchors. Defaults to memory, which does not survive a restart. */
  outbox?: AnchorOutbox;
};

/** A submission older than this that Horizon doesn't know about will never land (tx timeout is 30s). */
const SUBMIT_GRACE_MS = 90_000;
const MAX_COMPLETED = 1000;

/** Stellar `manageData` entry names have a 64-byte limit; keep this stable. */
export const MERKLE_ROOT_DATA_NAME = "audit_merkle_root";

export class AnchoringService {
  private readonly submitRetry: RetryOptions;
  private readonly persistRetry: RetryOptions;
  private readonly outbox: AnchorOutbox;

  constructor(
    private readonly client: StellarClient,
    /** The shared multisig account anchor transactions are submitted from — not any one cosigner's own account. */
    private readonly anchorAccountPublicKey: string,
    private readonly cosigners: Cosigner[],
    /** Combined cosigner weight required to submit — matches the account's on-chain threshold. */
    private readonly requiredWeight: number,
    private readonly fetchUnanchoredEntries: FetchUnanchoredEntries,
    private readonly persistAnchorResult: PersistAnchorResult,
    options: AnchoringServiceOptions = {},
  ) {
    // A short-of-threshold signature set will never be fixed by retrying
    // against the same cosigners, so it's excluded from retry by default —
    // unlike a Horizon network blip, retrying it would only waste attempts.
    this.submitRetry = {
      isRetryable: (error) => !(error instanceof InsufficientSignaturesError),
      ...options.submitRetry,
    };
    this.persistRetry = options.persistRetry ?? {};
    this.outbox = options.outbox ?? new MemoryOutbox();
  }

  /**
   * Chains every submission-affecting call (runBatch, flushPendingPersists)
   * onto a single promise queue, so two overlapping invocations — e.g. a
   * scheduled tick that's still running when the next interval fires
   * because Horizon was slow — never build and submit transactions
   * concurrently. Concurrent submissions against the same account race on
   * its sequence number (`tx_bad_seq`) and, worse, can each independently
   * fetch the same "unanchored" entries before either has persisted a
   * result, anchoring them twice under two different transactions. Once
   * everything that submits to this account shares one `AnchoringService`
   * instance (true after this process also serves any immediate-anchor
   * path — see the anchoring-scheduler/internal-API process consolidation),
   * this queue is what actually guarantees "one submission at a time" for
   * the whole account, not just within a single call.
   */
  private serialQueue: Promise<unknown> = Promise.resolve();

  private async serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.serialQueue.then(fn, fn);
    this.serialQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Anchored batches still waiting to be persisted back to apps/api. */
  get pendingPersistCount(): number {
    return this.outbox.load().records.length;
  }

  /** Transaction hashes this service knows about, written back or still pending. */
  knownTxHashes(): Set<string> {
    const data = this.outbox.load();
    return new Set([...data.completed, ...data.records.map((r) => r.result.stellarTxHash)]);
  }

  /**
   * Pulls all currently unanchored audit entry hashes and anchors them as
   * one routine batch. Returns `null` if there was nothing to anchor.
   *
   * Queued behind any other in-flight `runBatch`/`flushPendingPersists`
   * call on this instance (see `serialize`), and always drains any
   * previously-stuck persist-backs first — so a batch that anchored
   * successfully but failed to persist doesn't get re-fetched and
   * re-anchored a second time, whether by an overlapping call or by this
   * same call's own retry.
   */
  async runBatch(): Promise<BatchAnchorResult | null> {
    return this.serialize(() => this.runBatchLocked());
  }

  private async runBatchLocked(): Promise<BatchAnchorResult | null> {
    await this.flushPendingPersistsLocked();

    // Entries already covered by a pending record must not be anchored again.
    const inFlight = new Set(
      this.outbox.load().records.flatMap((r) => r.result.entries.map((e) => e.auditId)),
    );
    const unanchored = (await this.fetchUnanchoredEntries()).filter((e) => !inFlight.has(e.auditId));
    if (unanchored.length === 0) {
      return null;
    }

    return this.anchorEntries(unanchored, "batched");
  }

  /**
   * Anchors exactly the given entries immediately, as a single-entry (or
   * few-entry) transaction of their own — bypassing the routine batch
   * queue entirely. Used for governance-critical actions that shouldn't
   * sit in an un-anchored window until the next scheduled tick. `entries`
   * must be non-empty.
   */
  async anchorImmediate(entries: UnanchoredEntry[]): Promise<BatchAnchorResult> {
    if (entries.length === 0) {
      throw new Error("anchorImmediate requires at least one entry");
    }
    return this.anchorEntries(entries, "immediate");
  }

  /**
   * Builds a Merkle tree over `entries`, writes the root to Stellar via a
   * single `manageData` operation (retried with backoff on transient
   * failure), and persists the resulting tx hash + each entry's inclusion
   * proof, tagged with `mode` so a verifier can tell an immediately-anchored
   * critical action apart from one that waited for the routine batch.
   */
  private async anchorEntries(entries: UnanchoredEntry[], mode: AnchorMode): Promise<BatchAnchorResult> {
    const tree = buildMerkleTree(entries.map((entry) => entry.sha256Hash));
    const proofs = entries.map((entry, index) => ({
      auditId: entry.auditId,
      merkleProof: getMerkleProof(tree, index),
    }));
    const toResult = (stellarTxHash: string): BatchAnchorResult => ({
      merkleRoot: tree.root,
      stellarTxHash,
      anchoredAt: new Date().toISOString(),
      mode,
      entries: proofs,
    });

    // Every signed attempt is recorded before it is sent, so a crash at any
    // point leaves enough to find out whether it landed.
    const attempted: string[] = [];
    const response = await withRetry(
      () =>
        this.submitMerkleRoot(tree.root, (hash) => {
          attempted.push(hash);
          this.put({ state: "submitting", result: toResult(hash), recordedAt: new Date().toISOString() });
        }),
      this.submitRetry,
    );

    const result = toResult(response.hash);
    this.remove(attempted);
    this.put({ state: "anchored", result, recordedAt: result.anchoredAt });
    await this.tryPersist(result);
    return result;
  }

  /**
   * Retries persisting every queued result, including ones left over from
   * before a restart. Results that still fail stay queued. Queued like
   * `runBatch`, so it never runs concurrently with an in-flight batch.
   */
  async flushPendingPersists(): Promise<void> {
    return this.serialize(() => this.flushPendingPersistsLocked());
  }

  private async flushPendingPersistsLocked(): Promise<void> {
    for (const record of this.outbox.load().records) {
      const { stellarTxHash } = record.result;
      if (record.state === "submitting") {
        const landed = await this.lookupTransaction(stellarTxHash);
        if (landed === undefined) continue; // Horizon unreachable: decide later.
        if (!landed) {
          if (Date.now() - Date.parse(record.recordedAt) > SUBMIT_GRACE_MS) this.remove([stellarTxHash]);
          continue;
        }
        this.put({ ...record, state: "anchored" });
      }
      await this.tryPersist(record.result);
    }
  }

  /** `true`/`false` when Horizon answered, `undefined` when it could not be asked. */
  private async lookupTransaction(hash: string): Promise<boolean | undefined> {
    try {
      await this.client.raw().transactions().transaction(hash).call();
      return true;
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response?.status;
      return status === 404 ? false : undefined;
    }
  }

  private async tryPersist(result: BatchAnchorResult): Promise<void> {
    try {
      await withRetry(() => this.persistAnchorResult(result), this.persistRetry);
    } catch (error) {
      console.error(`[anchoring] write-back failed for tx ${result.stellarTxHash}, left in outbox:`, error);
      return;
    }
    const data = this.outbox.load();
    this.outbox.save({
      records: data.records.filter((r) => r.result.stellarTxHash !== result.stellarTxHash),
      completed: [...data.completed, result.stellarTxHash].slice(-MAX_COMPLETED),
    });
  }

  private put(record: OutboxRecord): void {
    const data = this.outbox.load();
    const others = data.records.filter((r) => r.result.stellarTxHash !== record.result.stellarTxHash);
    this.outbox.save({ ...data, records: [...others, record] });
  }

  private remove(hashes: string[]): void {
    const data = this.outbox.load();
    this.outbox.save({ ...data, records: data.records.filter((r) => !hashes.includes(r.result.stellarTxHash)) });
  }

  private async submitMerkleRoot(
    merkleRoot: string,
    onSigned: (txHash: string) => void,
  ): Promise<Horizon.HorizonApi.SubmitTransactionResponse> {
    const account = await this.client.loadAccount(this.anchorAccountPublicKey);

    const transaction = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.client.network.networkPassphrase,
    })
      .addOperation(
        Operation.manageData({
          name: MERKLE_ROOT_DATA_NAME,
          value: merkleRoot,
        }),
      )
      .setTimeout(30)
      .build();

    // Fails fast, before ever touching Horizon, if the cosigners we have on
    // hand don't add up to the account's required signing weight.
    await collectSignatures(transaction, this.cosigners, this.requiredWeight);

    onSigned(transaction.hash().toString("hex"));
    return this.client.raw().submitTransaction(transaction);
  }
}
