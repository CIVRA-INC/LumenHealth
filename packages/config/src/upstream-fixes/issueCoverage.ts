export const ADDRESSED_ISSUES: readonly number[] = [1736,1737,1738,1739]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
