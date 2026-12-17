export const ADDRESSED_ISSUES: readonly number[] = [1708,1709,1710,1711]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
