import { z } from "zod";

const hex64 = z.string().regex(/^[0-9a-f]{64}$/, "must be 64 lowercase hex characters");

export const unanchoredEntrySchema = z.object({
  auditId: z.string().min(1).max(128),
  sha256Hash: hex64,
  createdAt: z.iso.datetime({ offset: true }),
});

export const anchorImmediateSchema = z.object({
  entries: z
    .array(unanchoredEntrySchema)
    .min(1)
    .max(100)
    .superRefine((entries, ctx) => {
      const seen = new Set<string>();
      entries.forEach((entry, index) => {
        if (seen.has(entry.auditId)) {
          ctx.addIssue({ code: "custom", path: [index, "auditId"], message: "duplicate auditId" });
        }
        seen.add(entry.auditId);
      });
    }),
});

/** Contents are judged by `verifyExportBundle`; this only rejects garbage. */
export const verifyExportSchema = z.object({
  bundle: z.looseObject({
    signature: z.string().max(200),
    signingPublicKey: z.string().max(100),
    entries: z.array(z.unknown()).max(10_000),
    manifest: z.looseObject({ clinicId: z.string(), entriesDigest: z.string() }),
  }),
});

export const signSchema = z.object({ payload: z.string().min(1).max(64 * 1024) });

export const txParamsSchema = z.object({ txHash: hex64 });
