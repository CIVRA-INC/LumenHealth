export const ADDRESSED_ISSUES: readonly number[] = [1696,1697,1698,1699]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
