export const ADDRESSED_ISSUES: readonly number[] = [1668,1669,1670,1671]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
