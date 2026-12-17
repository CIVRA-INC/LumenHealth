export const ADDRESSED_ISSUES: readonly number[] = [1740,1741,1742,1743]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
