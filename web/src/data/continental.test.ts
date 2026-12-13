import { describe, expect, it } from 'vitest'
import { atAnchor, primeAnchorTimezones, chooseSurvey, continent, inNorthAmerica, parseSurvey, usesContinentalSurvey } from './continental'
import { parseWeek } from './week'

const date = '2026-11-05'
const first = date + 'T14:00:00Z'
const through = date + 'T15:00:00Z'
const sample = { first, through, reporting: 7, pressure: 2 }
const early = { ...sample, key: 'a'.repeat(64), events: 1, booms: 1 }
const later = {
  ...early,
  key: 'b'.repeat(64),
  first: date + 'T16:00:00Z',
  through: date + 'T18:00:00Z',
  events: 0,
  booms: 0,
}
const index = { schema: 'boom.survey/1', days: { [date + 'T14']: early, [date + 'T16']: later } } as const
const day = {
  day: date,
  start: date + 'T00:00:00Z',
  end: '2026-11-06T00:00:00Z',
  reporting: 7,
  status: 'preliminary',
  coverage: null,
  events: [],
  survey: { ...sample, windows: [[840, 900]], hours: 6.5, cells: [[36, -110, 7, 2, 6.5]] },
}
const packet = {
  schema: 'boom.week/1',
  kind: 'public',
  region: 'na',
  engine: 'test',
  revision: 1,
  issued: through,
  days: [day],
  sites: [],
}

describe('North American observations', () => {
  it('includes both sides of the date line, outside the Southwest search area', () => {
    for (const lon of [-180, -151, -95, -50, 170, 180])
      expect(usesContinentalSurvey({ ...continent, id: 'local', lat: 54, lon })).toBe(true)
    expect(usesContinentalSurvey({ ...continent, id: 'local', lat: 32, lon: -111 })).toBe(false)
    expect(inNorthAmerica({ ...continent, lat: 19 })).toBe(false)
    expect(inNorthAmerica({ ...continent, lon: 1 })).toBe(false)
  })
  it('chooses the requested UTC interval even when quiet and permits an explicit older sample', () => {
    const parsed = parseSurvey(JSON.stringify(index))
    expect(chooseSurvey(parsed)).toBe(date + 'T14')
    expect(chooseSurvey(parsed, Date.parse(later.first))).toBe(date + 'T16')
    expect(chooseSurvey(parsed, Date.parse(later.first), date + 'T14')).toBe(date + 'T14')
  })
  it('rejects a malformed digest, cross-day coverage or inflated totals', () => {
    for (const change of [{ key: 'bad' }, { through: '2026-11-06T01:00:00Z' }, { pressure: 8 }, { booms: 3 }])
      expect(() => parseSurvey(JSON.stringify({ ...index, days: { [date]: { ...early, ...change } } }))).toThrow()
  })
  it('keeps empty observations distinct from a missing time window', () => {
    expect(parseWeek(JSON.stringify(packet)).days[0].survey?.windows).toEqual([[840, 900]])
    for (const change of [{ windows: [[840, 820]] }, { cells: [[36, -110, 3, 2, 2.5]] }, { pressure: 10 }])
      expect(() =>
        parseWeek(JSON.stringify({ ...packet, days: [{ ...day, survey: { ...day.survey, ...change } }] })),
      ).toThrow()
  })

  it('resolves an NA anchor lazily and keeps the synchronous renderer API cached', async () => {
    const event = { region: 'na', anchor_lat: 21.31, anchor_lon: -157.86 } as Parameters<typeof atAnchor>[0]
    await primeAnchorTimezones([event])
    expect(atAnchor(event, continent)).toBe('Pacific/Honolulu')
  })
})
