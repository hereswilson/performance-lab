export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export function toJsonValue(value: unknown): JsonValue {
  if (value === null) return null
  if (typeof value === "boolean" || typeof value === "number" || typeof value === "string") return value
  if (Array.isArray(value)) return value.map(toJsonValue)
  if (typeof value !== "object") return String(value)
  return Object.fromEntries(
    Object.entries(value)
      .filter((entry) => entry[1] !== undefined)
      .map((entry) => [entry[0], toJsonValue(entry[1])]),
  )
}
