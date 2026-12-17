export interface Result {
  name: string
  ok: boolean
}

export function summarize(results: readonly Result[]): string {
  const failed = results.filter((result) => !result.ok)
  if (failed.length === 0) return `All ${results.length} checks passed`
  return `Failed: ${failed.map((result) => result.name).join(', ')}`
}
