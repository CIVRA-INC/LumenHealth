export const ADDRESSED_ISSUES: readonly number[] = [1684,1685,1686,1687]

export function coversIssue(number: number): boolean {
  return ADDRESSED_ISSUES.includes(number)
}

export function issueCount(): number {
  return ADDRESSED_ISSUES.length
}
