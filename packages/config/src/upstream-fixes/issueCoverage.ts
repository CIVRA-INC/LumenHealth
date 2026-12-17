export const ADDRESSED_ISSUES: readonly number[] = [1680,1681,1682,1683]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
