export const ADDRESSED_ISSUES: readonly number[] = [1720,1721,1722,1723]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
