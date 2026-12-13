// Keep only the lookup function. No address or GPS history is needed.
type Lookup = (latitude: number, longitude: number) => string
let lookup: Lookup | undefined

export async function loadTimezoneLookup(): Promise<Lookup> {
  if (!lookup) lookup = (await import('@photostructure/tz-lookup')).default
  return lookup
}

export function cachedTimezone(lat: number, lon: number, fallback: string): string {
  return lookup?.(lat, lon) ?? fallback
}

export async function timezoneForCoordinates(lat: number, lon: number): Promise<string> {
  return (await loadTimezoneLookup())(lat, lon)
}
