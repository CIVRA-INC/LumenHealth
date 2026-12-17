export function isNonEmpty(value: string): boolean {
  return value.trim().length > 0
}

export function isInRange(value: number, min: number, max: number): boolean {
  return value >= min && value <= max
}
