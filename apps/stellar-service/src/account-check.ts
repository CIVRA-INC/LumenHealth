export type AccountSigners = {
  signers: { key: string; weight: number }[];
  thresholds: { med_threshold: number };
};

/**
 * Compares the live anchor account with local config. Returns one line per
 * difference (public keys only), empty when they agree.
 */
export function findAccountMismatches(
  accountPublicKey: string,
  account: AccountSigners,
  cosigners: { publicKey: string; weight: number }[],
  requiredWeight: number,
  expectedMasterWeight = 0,
): string[] {
  const problems: string[] = [];
  const weights = new Map(account.signers.map((signer) => [signer.key, signer.weight]));
  let available = 0;

  for (const cosigner of cosigners) {
    const onChain = weights.get(cosigner.publicKey) ?? 0;
    if (onChain !== cosigner.weight) {
      problems.push(`cosigner ${cosigner.publicKey}: weight ${onChain} on chain, ${cosigner.weight} configured`);
    }
    available += Math.min(onChain, cosigner.weight);
  }

  const threshold = account.thresholds.med_threshold;
  if (available < threshold) problems.push(`local cosigner weight ${available} is below med_threshold ${threshold}`);
  if (requiredWeight < threshold) problems.push(`required weight ${requiredWeight} is below med_threshold ${threshold}`);

  const master = weights.get(accountPublicKey) ?? 0;
  if (master !== expectedMasterWeight) problems.push(`master weight is ${master}, expected ${expectedMasterWeight}`);
  return problems;
}
