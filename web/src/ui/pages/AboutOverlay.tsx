/**
 * About / Methodology / Licensing overlay (`data-overlay="about"` pauses globe frameloop).
 */
import { Fragment, useEffect } from 'react'
import { useApp } from '@/state/store'
import { Button, Glyph, Rule, VERDICT_META, Wordmark } from '@/ui/system'
import s from './AboutOverlay.module.css'

export function AboutOverlay() {
  const open = useApp((st) => st.aboutOpen)
  const setAboutOpen = useApp((st) => st.setAboutOpen)

  useEffect(() => {
    if (!open) return
    document.documentElement.dataset.overlay = 'about'
    return () => {
      if (document.documentElement.dataset.overlay === 'about') {
        delete document.documentElement.dataset.overlay
      }
    }
  }, [open])

  if (!open) return null

  return (
    <div className={s.backdrop} role="dialog" aria-modal="true" aria-label="How boom works">
      <div className={s.inner}>
        <div className={s.topBar}>
          <Wordmark size={26} />
          <Button size="sm" onClick={() => setAboutOpen(false)}>
            <Glyph name="close" size={12} /> CLOSE <span className={s.shortcut}>[ESC]</span>
          </Button>
        </div>

        <h1 className={s.hero}>
          How we hear the <em className={s.accent}>shockwave</em>.
        </h1>

        <section className={s.section}>
          <Rule index="00">THE SHORT VERSION</Rule>
          <p className={s.p}>
            A supersonic object can send a pressure wave across the ground. We compare the timing of signals
            recorded by regional barometers and seismometers. A good fit can explain a sound without identifying its source.
          </p>
        </section>

        <section className={s.section}>
          <Rule index="01">METHOD</Rule>
          <p className={s.p}>
            We compare a moving shock wave, a localized sound and seismic motion. The browser reconstructs the
            estimated wavefront using temperature and wind layers from NOAA GFS. The map uses the elevation of each model’s origin. Your terrain and local weather can shift the arrival. Selected recordings are filtered,
            50 seconds long and played at 12 times their recorded speed. Playback of ground motion is a sonification.
          </p>
          <p className={s.p}>
            The browser checks known places and coordinates locally. An unmatched search goes to Photon on submission.
            Browser location is opt-in. The globe is an illustrative, dated model rather than real-time imagery.
            Aligned Sentinel-2 context tiles come from Terrascope, and Terrarium elevation tiles come from AWS Terrain
            Tiles via <code>s3.amazonaws.com</code>. Those requests use standard tile bounds only; no address leaves
            the browser. Bundled NASA-derived textures and the night-light detail are visual context, not live sensing.
            Share links identify an event revision and omit your search.
          </p>
        </section>

        <section className={s.section}>
          <Rule index="02">WHAT THE LABELS MEAN</Rule>
          <p className={s.p}>
            We group nearby tracks using timing, heading and shared station arrivals. You can inspect every fit.
            A track without a direct pressure reading, or near the limits of the model, stays unresolved.
            Its dashed line shows a hypothesis. North America is experimental.
            Its boom count requires at least five direct picks, pressure at two sites at least 2.5 km apart,
            and a log likelihood ratio of 25 or more. If most direct picks come from the Alaska Volcano
            Observatory, both pressure sites must be outside that network. These filters can miss real booms.
          </p>
          <div className={s.verdictGrid}>
            {Object.values(VERDICT_META).map((m) => (
              <div key={m.verdict} className={s.verdictCard}>
                <div className={s.verdictHead}>
                  <Glyph name={m.glyph} size={13} color={m.colorVar} />
                  <span>{m.title}</span>
                </div>
                <p className={s.verdictDesc}>{m.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section className={s.section}>
          <Rule index="03">COVERAGE &amp; LIMITS</Rule>
          <p className={s.p}>
            Absence of a detection does not guarantee silence. Station outages, high surface winds, temperature
            inversions, and grazing stratospheric ray paths can hide real booms or shift their lateral cutoff. We plot
            quiet stations inside every predicted boom carpet explicitly as negative evidence (○) and show 68% / 95%
            uncertainty fans as dashed hairlines.
          </p>
        </section>

        <section className={s.section}>
          <Rule index="04">CREDITS &amp; LICENSES</Rule>
          <ul className={s.credits}>
            <li>
              <strong>WebGL2 globe by LANScapes.</strong> Interface adapted from{' '}
              <a href="https://github.com/dev-Armaan/satellites" target="_blank" rel="noreferrer">
                dev-Armaan/satellites
              </a>{' '}
              (Copyright © 2026 Armaan Gupta, MIT License). See <code>THIRD_PARTY_NOTICES.md</code> for the full license
              notice.
            </li>
            <li>
              <strong>Earth Textures:</strong> NASA-derived Earth day, night, cloud, and elevation/ocean maps ©{' '}
              <a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noreferrer">
                Solar System Scope
              </a>
              , licensed{' '}
              <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
                CC BY 4.0
              </a>
              . Resized and repacked as AVIF and WebP.
            </li>
            <li>
              <strong>Regional context imagery:</strong> aligned Sentinel-2 true-colour tiles from{' '}
              <a href="https://terrascope.be/" target="_blank" rel="noreferrer">Terrascope</a>. They are dated
              visual context and do not represent conditions at the time of a detection.
            </li>
            <li>
              <strong>Elevation:</strong> Terrarium tiles from{' '}
              <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noreferrer">AWS Terrain Tiles</a>{' '}
              via <code>s3.amazonaws.com</code>. Mapzen receives no address. The browser requests standard tiles.{' '}
              <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">Terrain credits</a>.
              Coastlines from <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">Natural Earth</a>.
            </li>
            <li>
              <strong>Close-up imagery:</strong>{' '}<a href="https://esa-worldcover.org/en/data-access" target="_blank" rel="noreferrer">
                © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium
              </a>. The globe shades this composite for daylight and night, with static night-light detail for legibility. It predates the events.
            </li>
            <li>
              <strong>Typography:</strong> Instrument Sans Variable, Instrument Serif, and Martian Mono Variable —
              self-hosted under the SIL Open Font License 1.1 via <code>@fontsource</code>.
            </li>
            <li>
              <strong>Starfield:</strong> Hipparcos bright star catalog (V ≤ 4.6) via <code>d3-celestial</code>{' '}
              (Copyright © 2015 Olaf Frohn, BSD-3-Clause).
            </li>
            <li>
              <strong>Geophysical Arrays:</strong> Public infrasound and seismic observations courtesy of EarthScope
              Consortium (IRIS FDSNWS), Raspberry Shake community operators and the Southern California Earthquake Data Center
              (<a href="https://doi.org/10.7909/C3WD3xH1" target="_blank" rel="noreferrer">SCEDC</a> / <a href="https://doi.org/10.7914/SN/CI" target="_blank" rel="noreferrer">SCSN</a>).
              Network citations{' '}
              {['AE','AM','BC','CI','IU','NP','RE','SC','US'].map((n,i) => (
                <Fragment key={n}>{i > 0 && ' · '}
                  <a href={'https://www.fdsn.org/networks/detail/'+n+'/'} target="_blank" rel="noreferrer">{n}</a>
                </Fragment>
              ))}
            </li>
          </ul>
        </section>

        <section className={s.section}>
          <Rule index="05">KEYBOARD</Rule>
          <div className={s.keys}>
            <div className={s.keyRow}>
              <span className={s.kbd}>/</span>
              <span>Focus search</span>
            </div>
            <div className={s.keyRow}>
              <span className={s.kbd}>SPACE</span>
              <span>Play / pause replay</span>
            </div>
            <div className={s.keyRow}>
              <span className={s.kbd}>← / →</span>
              <span>Previous / next event</span>
            </div>
            <div className={s.keyRow}>
              <span className={s.kbd}>ESC</span>
              <span>Back / close overlay</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
