export const ADDRESSED_ISSUES: readonly number[] = [1692,1693,1694,1695]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
