import { haversineKm } from '@/lib/geo'
import type { NamedPlace } from './places'
import type { CatalogEventSummary } from './types'
import { cachedTimezone, loadTimezoneLookup } from './timezone'
import { parseSurvey, validateSurvey, type SurveyDay, type SurveyIndex } from './validation'

export { parseSurvey, validateSurvey }
export type { SurveyDay, SurveyIndex }

export const continent: NamedPlace = {
  id: 'all',
  name: 'North America',
  region: 'na',
  lat: 40,
  lon: -100,
  tz: 'UTC',
  radiusKm: 0,
}

export function chooseSurvey(index: SurveyIndex, when?: number, block?: string) {
  if (when != null && !Number.isFinite(when)) throw Error('Enter a valid local date and time.')
  if (block && Object.hasOwn(index.days, block)) return block
  const dates = Object.keys(index.days).sort().reverse()
  if (when == null) return dates.find((d) => index.days[d].events > 0) ?? dates[0]
  return (
    dates.find((d) => Date.parse(index.days[d].first) <= when && when < Date.parse(index.days[d].through)) ??
    dates.find((d) => d.slice(0, 10) === new Date(when).toISOString().slice(0, 10)) ??
    dates[0]
  )
}
export function inNorthAmerica({ lat, lon }: NamedPlace) {
  return lat >= 20 && lat <= 72 && Math.abs(lon) <= 180 && (lon >= 170 || lon <= -50)
}
export function usesContinentalSurvey(p: NamedPlace) {
  return p.id !== 'all' && inNorthAmerica(p) && haversineKm(p, { lat: 32.2217, lon: -110.9265 }) > 415
}
export function coordinates(e: Pick<CatalogEventSummary, 'anchor_lat' | 'anchor_lon'>) {
  return (
    Math.abs(e.anchor_lat).toFixed(2) +
    '°' +
    (e.anchor_lat >= 0 ? 'N' : 'S') +
    ' ' +
    Math.abs(e.anchor_lon).toFixed(2) +
    '°' +
    (e.anchor_lon >= 0 ? 'E' : 'W')
  )
}
export function atAnchor(e: CatalogEventSummary, place: NamedPlace) {
  return e.region === 'na' && place.id === 'all'
    ? cachedTimezone(e.anchor_lat, e.anchor_lon, place.tz)
    : place.tz
}

/** The HUD and event list resolve anchors synchronously once a survey opens. */
export async function primeAnchorTimezones(events: readonly CatalogEventSummary[]) {
  if (events.some(event => event.region === 'na')) await loadTimezoneLookup()
}
