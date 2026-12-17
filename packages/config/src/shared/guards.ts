export function assertDefined<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message)
  return value
}

export function firstOrThrow<T>(items: readonly T[], message: string): T {
  const value = items[0]
  if (value === undefined) throw new Error(message)
  return value
}
