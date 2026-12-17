export const ADDRESSED_ISSUES: readonly number[] = [1676,1677,1678,1679]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
