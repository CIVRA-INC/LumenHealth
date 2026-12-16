import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import type { BatchAnchorResult } from "@lumen/types";

/**
 * `submitting`: the transaction is signed and about to be sent, so we don't
 * yet know whether it landed. `anchored`: it landed and still needs writing
 * back to apps/api.
 */
export type OutboxRecord = {
  state: "submitting" | "anchored";
  result: BatchAnchorResult;
  recordedAt: string;
};

export type OutboxData = {
  records: OutboxRecord[];
  /** Transaction hashes already written back, used to spot orphaned anchors. */
  completed: string[];
};

export interface AnchorOutbox {
  load(): OutboxData;
  save(data: OutboxData): void;
}

export class MemoryOutbox implements AnchorOutbox {
  private data: OutboxData = { records: [], completed: [] };
  load(): OutboxData {
    return structuredClone(this.data);
  }
  save(data: OutboxData): void {
    this.data = structuredClone(data);
  }
}

/** JSON file outbox. Writes go to a temp file, are fsynced, then renamed into place. */
export class FileOutbox implements AnchorOutbox {
  constructor(private readonly path: string) {}

  load(): OutboxData {
    if (!existsSync(this.path)) return { records: [], completed: [] };
    // A corrupt file throws: silently starting empty would re-anchor entries.
    return JSON.parse(readFileSync(this.path, "utf8")) as OutboxData;
  }

  save(data: OutboxData): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    const fd = openSync(tmp, "w", 0o600);
    try {
      writeSync(fd, JSON.stringify(data));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.path);
  }
}
