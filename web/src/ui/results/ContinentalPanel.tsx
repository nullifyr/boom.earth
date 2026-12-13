import { browseContinent, useFeed } from '@/data/feed'
import { continent } from '@/data/continental'
import { useApp } from '@/state/store'
import { fmtLocalClock, fmtLocalDayShort } from '@/lib/time'
import s from './ContinentalPanel.module.css'

function utc(minute: number) {
  return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0')
}

export function ContinentalPanel() {
  const snapshot = useApp((st) => st.snapshot)
  const active = snapshot?.week.days[0]
  const updated = useFeed(
    (st) => !!st.head?.status.northAmerica && st.surveyDigest !== st.head.status.northAmerica,
  )
  const place = useApp((st) => st.selectedPlace)
  const index = useFeed((st) => st.survey)
  const sample = active?.survey
  if (!sample || !active) return null
  const selected = Object.entries(index?.days ?? {}).find(([, entry]) => entry.key === snapshot?.digest)?.[0]
  const t = place.when
  const minute = t === undefined ? null : (t - Date.parse(active.start)) / 60000
  const sampled = minute === null || sample.windows.some(([a, b]) => minute >= a && minute < b)
  return (
    <section className={s.survey} aria-label="North America survey">
      <div className={s.top}>
        <strong>NORTH AMERICA</strong>
        {index && selected && (
          <select
            aria-label="Observation window in UTC"
            value={selected}
            onChange={(e) => void browseContinent({ ...place, when: undefined }, e.target.value)}
          >
            {Object.entries(index.days)
              .sort(([a], [b]) => b.localeCompare(a))
              .map(([day, entry]) => (
                <option value={day} key={day}>
                  {entry.first.slice(0, 16).replace('T', ' ')} · {entry.events}{' '}
                  {entry.events === 1 ? 'event' : 'events'}
                </option>
              ))}
          </select>
        )}
      </div>
      {updated && (
        <button
          className={s.refresh}
          type="button"
          onClick={() => void browseContinent(place.id === 'all' ? continent : place)}
        >
          Load updated survey
        </button>
      )}
      <div className={s.hours}>
        {active.day} · {sample.windows.map(([a, b]) => utc(a) + '–' + utc(b)).join(', ')} UTC
      </div>
      <div className={s.metrics}>
        <span>
          <b>{sample.reporting.toLocaleString()}</b> reporting sites
        </span>
        <span>
          <b>{sample.pressure.toLocaleString()}</b> pressure sites
        </span>
      </div>
      {t !== undefined && (
        <p role="status">
          {place.name} · {fmtLocalDayShort(t, place.tz)} {fmtLocalClock(t, place.tz, false)}.{' '}
          {!sampled
            ? 'This time has no published coverage yet. Showing the available sample.'
            : 'The network sampled this period. Coverage at your location can vary.'}
        </p>
      )}
      <p>
        Dots mark one-degree cells with recordings. Select an event to replay it. Sparse coverage can hide a boom.
      </p>
      <details>
        <summary>How to read this sample</summary>
        <p>
          {Math.round(sample.hours).toLocaleString()} station-hours across {sample.cells.length.toLocaleString()}{' '}
          cells. Each displayed minute has a recording at its midpoint at five or more sites across the survey.
          Stations are unevenly distributed. A group of detections alone cannot establish its cause.
        </p>
        <p>
          Regional results are preliminary. North America covers 20°–72° N from the western Aleutians to 50° W. The
          Southwest archive is analyzed separately.
        </p>
      </details>
    </section>
  )
}
