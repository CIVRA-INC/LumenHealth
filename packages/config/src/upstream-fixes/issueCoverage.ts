export const ADDRESSED_ISSUES: readonly number[] = [1704,1705,1706,1707]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
