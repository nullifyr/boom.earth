import { useEffect, useState } from 'react'
import { useFeed } from '@/data/feed'
import { verifiedAsset } from '@/data/snapshot'
import s from './BoomDetail.module.css'

interface Report {
  status: string
  tracks: number
  evaluated: number
  truncated: boolean
  matchedPicks: number
  directPicks: number
  hex: string | null
  utc: string
  radiusKm: number
  halfWindowS: number
  checked: string
}

export function conclusion(r: Report) {
  if (r.truncated) return 'Partial flight search. No aircraft identified.'
  if (r.status === 'NO_ADSB_COVERAGE' || !r.tracks) return 'No usable ADS-B positions for this time and area.'
  if (r.status === 'SUBSONIC_COINCIDENCE') return 'A subsonic flight passed nearby. It did not explain the boom.'
  if (r.status === 'PROBABLE_ADSB_MATCH') return 'A flight may fit these arrivals. The association is uncertain.'
  if (r.status === 'CONFIRMED_SUPERSONIC_ADSB' && r.matchedPicks > 0 && r.hex && /^[0-9a-f]{6}$/.test(r.hex))
    return 'The measured arrivals support a match to ADS-B hex ' + r.hex.toUpperCase() + '.'
  return r.evaluated ? 'No evaluated flight fit the boom.' : 'Too few usable track points to test a match.'
}

export function FlightCheck({ id, utc }: { id: string; utc: string }) {
  const digest = useFeed((st) => st.head?.status.flightIndex)
  const [value, setValue] = useState<{ key: string; report?: Report; failed?: boolean } | null>(null)
  const key = id + '/' + digest
  useEffect(() => {
    if (!digest) return
    let current = true
    verifiedAsset('/observations', digest, 'json')
      .then((bytes) => {
        const report: Report | undefined = JSON.parse(new TextDecoder().decode(bytes))[id]
        if (
          report &&
          (!(Math.abs(Date.parse(report.utc) - Date.parse(utc)) <= 2) ||
            report.halfWindowS !== 300 ||
            report.radiusKm !== 100 ||
            typeof report.truncated !== 'boolean' ||
            ![report.tracks, report.evaluated, report.matchedPicks, report.directPicks].every(
              (n) => Number.isSafeInteger(n) && n >= 0,
            ))
        )
          throw Error('Inconsistent comparison')
        if (current) setValue({ key, report })
      })
      .catch(() => {
        if (current) setValue({ key, failed: true })
      })
    return () => {
      current = false
    }
  }, [id, digest, key, utc])
  const state = value?.key === key ? value : null
  const report = state?.report
  if (!report)
    return (
      <p className={s.footnote}>
        {state?.failed
          ? 'Flight comparison unavailable.'
          : digest && !state
            ? 'Loading flight comparison…'
            : 'No ADS-B comparison has been published for this event yet.'}
      </p>
    )
  return (
    <div className={s.flightCheck}>
      <p>{conclusion(report)}</p>
      <p className={s.footnote}>
        {report.tracks} tracks within {report.radiusKm} km · {report.halfWindowS / 60} min either side of the event.{' '}
        {report.evaluated} evaluated.
        {report.evaluated > 0 && (
          <>
            {' '}
            {report.matchedPicks} of {report.directPicks} direct arrivals matched.
          </>
        )}
      </p>
      <p className={s.footnote}>
        Checked {report.checked.slice(0, 10)} UTC. Flight data from{' '}
        <a href="https://www.adsb.lol/docs/open-data/historical" target="_blank" rel="noreferrer">
          adsb.lol
        </a>{' '}
        via{' '}
        <a href="https://adsb.aero/" target="_blank" rel="noreferrer">
          adsb.aero
        </a>{' '}
        under{' '}
        <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">
          ODbL 1.0
        </a>
        . Coverage can be incomplete.
      </p>
    </div>
  )
}
