export const ADDRESSED_ISSUES: readonly number[] = [1716,1717,1718,1719]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
