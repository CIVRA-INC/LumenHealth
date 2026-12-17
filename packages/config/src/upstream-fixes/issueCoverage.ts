export const ADDRESSED_ISSUES: readonly number[] = [1688,1689,1690,1691]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
