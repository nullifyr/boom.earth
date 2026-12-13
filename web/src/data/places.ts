import { cachedTimezone, timezoneForCoordinates } from './timezone'
/**
 * Named quick-filter places with IANA time zones (supports Tucson/AZ and continental expansion).
 */

export interface NamedPlace {
  id: string
  name: string
  region: string
  lat: number
  lon: number
  /** IANA time zone for local clock & timeline midnight ticks */
  tz: string
  /** Filter radius in km (0 = show all events regardless of distance) */
  radiusKm: number
  accuracyM?: number
  elevationM?: number
  when?: number
}

const REGION_TZ: Record<string, string> = {
  tucson: 'America/Phoenix',
  arizona: 'America/Phoenix',
  'west-us': 'America/Los_Angeles',
  california: 'America/Los_Angeles',
  nevada: 'America/Los_Angeles',
  utah: 'America/Denver',
  'new-mexico': 'America/Denver',
  colorado: 'America/Denver',
  texas: 'America/Chicago',
  na: 'America/Denver',
}

export function timeZoneForRegion(region: string): string {
  return REGION_TZ[region.toLowerCase()] ?? 'America/Phoenix'
}

export const PRESET_PLACES: readonly NamedPlace[] = [
  { id: 'tucson', name: 'Tucson', region: 'tucson', lat: 32.2226, lon: -110.9747, tz: 'America/Phoenix', radiusKm: 130 },
  { id: 'vail', name: 'Vail', region: 'tucson', lat: 32.0479, lon: -110.712, tz: 'America/Phoenix', radiusKm: 110 },
  { id: 'benson', name: 'Benson', region: 'tucson', lat: 31.9679, lon: -110.2945, tz: 'America/Phoenix', radiusKm: 120 },
  { id: 'sierra-vista', name: 'Sierra Vista', region: 'tucson', lat: 31.5455, lon: -110.2773, tz: 'America/Phoenix', radiusKm: 130 },
  { id: 'phoenix', name: 'Phoenix', region: 'tucson', lat: 33.4484, lon: -112.074, tz: 'America/Phoenix', radiusKm: 240 },
  { id: 'all', name: 'All Events', region: 'all', lat: 32.2226, lon: -110.9747, tz: 'America/Phoenix', radiusKm: 0 },
]

export function matchPlaceQuery(raw: string): NamedPlace | null {
  const q = raw.trim().toLowerCase().replace(/,? +(?:az|arizona)$/, '')
  if (!q) return null

  const exact = PRESET_PLACES.find((p) => p.name.toLowerCase() === q || p.id === q)
  if (exact) return exact

  const partial = q.length >= 3 && PRESET_PLACES.find((p) => p.name.toLowerCase().includes(q))
  if (partial) return partial

  const extra: NamedPlace[] = [
    { id: 'oro-valley', name: 'Oro Valley', region: 'tucson', lat: 32.3909, lon: -110.9665, tz: 'America/Phoenix', radiusKm: 130 },
    { id: 'marana', name: 'Marana', region: 'tucson', lat: 32.4367, lon: -111.2254, tz: 'America/Phoenix', radiusKm: 140 },
    { id: 'green-valley', name: 'Green Valley', region: 'tucson', lat: 31.8543, lon: -110.9937, tz: 'America/Phoenix', radiusKm: 120 },
    { id: 'gila-bend', name: 'Gila Bend', region: 'tucson', lat: 32.9479, lon: -112.7168, tz: 'America/Phoenix', radiusKm: 160 },
    { id: 'safford', name: 'Safford', region: 'tucson', lat: 32.834, lon: -109.7076, tz: 'America/Phoenix', radiusKm: 140 },
    { id: 'nogales', name: 'Nogales', region: 'tucson', lat: 31.3404, lon: -110.9343, tz: 'America/Phoenix', radiusKm: 140 },
    { id: 'casa-grande', name: 'Casa Grande', region: 'tucson', lat: 32.8795, lon: -111.7574, tz: 'America/Phoenix', radiusKm: 160 },
    { id:'yuma', name:'Yuma', region:'tucson', lat:32.6927, lon:-114.6277, tz:'America/Phoenix', radiusKm:140 },
    { id:'mexicali', name:'Mexicali', region:'tucson', lat:32.6245, lon:-115.4523, tz:'America/Tijuana', radiusKm:140 },
    { id:'hermosillo', name:'Hermosillo', region:'tucson', lat:29.073, lon:-110.955, tz:'America/Hermosillo', radiusKm:140 },
    { id: 'las-vegas', name: 'Las Vegas', region: 'west-us', lat: 36.1699, lon: -115.1398, tz: 'America/Los_Angeles', radiusKm: 220 },
    { id: 'los-angeles', name: 'Los Angeles', region: 'west-us', lat: 34.0522, lon: -118.2437, tz: 'America/Los_Angeles', radiusKm: 220 },
    { id: 'albuquerque', name: 'Albuquerque', region: 'west-us', lat: 35.0844, lon: -106.6504, tz: 'America/Denver', radiusKm: 220 },
  ]
  const foundExtra = q.length >= 3 && extra.find((p) => p.name.toLowerCase().includes(q))
  if (foundExtra) return foundExtra

  const m = q.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/)
  if (m) {
    const lat = Number(m[1])
    const lon = Number(m[2])
    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      return {
        id: 'point',
        name: `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`,
        region: 'all',
        lat,
        lon,
        // Coordinate searches resolve this value through resolvePlaceTimeZone
        // before they interpret a local wall time. Keep the sync API usable for
        // renderers that only need the point immediately.
        tz: cachedTimezone(lat, lon, 'America/Phoenix'),
        radiusKm: 160,
      }
    }
  }
  return null
}

/** Resolve a coordinate place before using its local wall-clock fields. */
export async function resolvePlaceTimeZone(place: NamedPlace): Promise<NamedPlace> {
  if (place.id !== 'point' && place.id !== 'area') return place
  const tz = await timezoneForCoordinates(place.lat, place.lon)
  return tz === place.tz ? place : { ...place, tz }
}
