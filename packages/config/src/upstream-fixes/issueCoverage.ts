export const ADDRESSED_ISSUES: readonly number[] = [1728,1729,1730,1731]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
