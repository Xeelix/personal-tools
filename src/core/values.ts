export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function hasControl(text: string): boolean {
  return Array.from(text).some(char => char.charCodeAt(0) < 32);
}
