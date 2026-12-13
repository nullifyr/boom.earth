import { expect, it } from 'vitest'
import { conclusion } from './FlightCheck'

it('separates a nearby subsonic track, an incomplete search, and a supported association', () => {
  const data = {
    status: 'SUBSONIC_COINCIDENCE',
    tracks: 4,
    evaluated: 2,
    matchedPicks: 0,
    directPicks: 5,
    hex: '123abc',
    truncated: false,
    utc: '2020-01-01T12:00:00Z',
    checked: '2020-02-01T12:00:00Z',
    radiusKm: 100,
    halfWindowS: 300,
  }
  expect(conclusion(data)).toContain('subsonic')
  expect(conclusion(data)).not.toContain('123ABC')
  expect(conclusion({ ...data, tracks: 0 })).toContain('No usable')
  const match = { ...data, status: 'CONFIRMED_SUPERSONIC_ADSB', matchedPicks: 5 }
  expect(conclusion(match)).toContain('123ABC')
  expect(conclusion({ ...match, truncated: true })).not.toContain('123ABC')
})
