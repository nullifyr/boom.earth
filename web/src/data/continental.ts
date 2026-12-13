import tzLookup from '@photostructure/tz-lookup'
import { haversineKm } from '@/lib/geo'
import type { NamedPlace } from './places'
import type { CatalogEventSummary } from './types'

export const continent: NamedPlace = {
  id: 'all',
  name: 'North America',
  region: 'na',
  lat: 40,
  lon: -100,
  tz: 'UTC',
  radiusKm: 0,
}

export interface SurveyDay {
  key: string
  reporting: number
  pressure: number
  first: string
  through: string
  events: number
  booms: number
}
export interface SurveyIndex {
  schema: 'boom.survey/1'
  days: Record<string, SurveyDay>
}

export function parseSurvey(text: string): SurveyIndex {
  const result: SurveyIndex = JSON.parse(text)
  const dates = Object.entries(result.days)
  if (
    result.schema !== 'boom.survey/1' ||
    !dates.length ||
    dates.some(
      ([date, entry]) =>
        !/^\d{4}-\d\d-\d\d(?:T[01][02468]|T2[02])?$/.test(date) ||
        !/^[a-f0-9]{64}$/.test(entry.key) ||
        ![entry.reporting, entry.pressure, entry.events, entry.booms].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) ||
        entry.pressure > entry.reporting ||
        entry.booms > entry.events ||
        !entry.first.startsWith(date.slice(0, 10)) ||
        !entry.first.endsWith('Z') ||
        !entry.through.endsWith('Z') ||
        !(Date.parse(entry.through) <= Date.parse(date.slice(0, 10) + 'T00:00:00Z') + 86400000) ||
        !(Date.parse(entry.through) > Date.parse(entry.first)),
    )
  )
    throw Error('Invalid survey dates')
  return result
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
  return e.region === 'na' && place.id === 'all' ? tzLookup(e.anchor_lat, e.anchor_lon) : place.tz
}
