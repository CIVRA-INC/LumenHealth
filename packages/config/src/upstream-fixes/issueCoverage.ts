export const ADDRESSED_ISSUES: readonly number[] = [1724,1725,1726,1727]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
