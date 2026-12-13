import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BoomDetail } from '@/ui/results/BoomDetail'
import { catalogWindow, coverageStatus } from '@/ui/results/Timeline'
import * as store from '@/state/store'
import { extractWavefrontIsochrone, interpolateTrackAt } from '@/globe/carpetMesh'
import type { DayBundle } from './types'
import { PublishClient } from './client'
import { getDemoStore } from './demoFixture'
import { BMSN_PREFIX_BYTES, decodeSnippetPack, encodeSnippetPack, SnippetDecodeError } from './snippets'

// Shared with the Rust encoder test, including the header length, JSON and int16 payload.
const goldenBmsnHex = '424d534e01000000510100007b22747261636573223a5b7b226576656e745f6964223a372c226e736c63223a2241222c226b696e64223a22736569736d6963222c22756e6974223a226d2f73222c2273616d706c655f726174655f687a223a34302c22745f73746172745f72656c5f73223a2d32352c22745f6f6e7365745f72656c5f73223a302c226e5f73616d706c6573223a322c227363616c655f70687973223a302e3030303030312c22627974655f6f6666736574223a307d2c7b226576656e745f6964223a372c226e736c63223a2242222c226b696e64223a22736569736d6963222c22756e6974223a226d2f73222c2273616d706c655f726174655f687a223a34302c22745f73746172745f72656c5f73223a2d32352c22745f6f6e7365745f72656c5f73223a302c226e5f73616d706c6573223a342c227363616c655f70687973223a312c22627974655f6f6666736574223a347d5d7d00000000ff7fffff0100feff'

describe('BMSN v1 binary snippet codec', () => {
  it('matches the Rust golden pack for silence, signed ties and integer metadata', () => {
    const meta = { event_id: 7, kind: 'seismic', unit: 'm/s', sample_rate_hz: 40, t_start_rel_s: -25, t_onset_rel_s: 0 }
    const bytes = encodeSnippetPack([
      { ...meta, nslc: 'A', samples: [0, 0] },
      { ...meta, nslc: 'B', samples: [32767, -0.5, 0.5, -1.5] },
    ])
    expect(Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('')).toBe(goldenBmsnHex)
  })

  it('encodes exact byte-for-byte BMSN v1 wire layout and roundtrips multi-trace samples', () => {
    const s0 = new Float32Array([0, 0.5, 2.4, -2.4, -0.3, 0.1])
    const s1 = new Float32Array([-12.5, 0, 18.75, 4.25])

    const buf = encodeSnippetPack([
      {
        event_id: 1,
        nslc: 'IU.TUC.00.BDF',
        kind: 'pressure',
        unit: 'Pa',
        sample_rate_hz: 40,
        t_start_rel_s: -15.0,
        t_onset_rel_s: 3.25,
        samples: s0,
      },
      {
        event_id: 1,
        nslc: 'IU.TUC.00.BHZ',
        kind: 'seismic',
        unit: 'µm/s',
        sample_rate_hz: 40,
        t_start_rel_s: -14.5,
        t_onset_rel_s: 3.5,
        samples: s1,
      },
    ])

    // Verify raw wire header bytes explicitly
    const view = new DataView(buf)
    expect(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))).toBe('BMSN')
    expect(view.getUint16(4, true)).toBe(1) // version LE
    expect(view.getUint16(6, true)).toBe(0) // reserved LE
    const headerLen = view.getUint32(8, true)
    expect(headerLen).toBeGreaterThan(20)
    expect(buf.byteLength).toBe(BMSN_PREFIX_BYTES + headerLen + (s0.length + s1.length) * 2)

    const decoded = decodeSnippetPack(buf)
    expect(decoded.version).toBe(1)
    expect(decoded.traces).toHaveLength(2)

    expect(decoded.traces[0].nslc).toBe('IU.TUC.00.BDF')
    expect(decoded.traces[0].byte_offset).toBe(0)
    expect(decoded.traces[0].n_samples).toBe(s0.length)
    for (let i = 0; i < s0.length; i++) {
      expect(Math.abs(decoded.traces[0].samples[i] - s0[i])).toBeLessThanOrEqual(decoded.traces[0].scale_phys + 1e-6)
    }

    expect(decoded.traces[1].nslc).toBe('IU.TUC.00.BHZ')
    expect(decoded.traces[1].byte_offset).toBe(s0.length * 2)
    for (let i = 0; i < s1.length; i++) {
      expect(Math.abs(decoded.traces[1].samples[i] - s1[i])).toBeLessThanOrEqual(decoded.traces[1].scale_phys + 1e-6)
    }
  })

  it('rejects bad magic, unsupported version, non-zero reserved, and out-of-bounds offsets', () => {
    const valid = encodeSnippetPack([
      {
        event_id: 7,
        nslc: 'AM.R3154.00.HDF',
        kind: 'pressure',
        unit: 'Pa',
        sample_rate_hz: 40,
        t_start_rel_s: -10,
        t_onset_rel_s: 0,
        samples: [0, 1, -1],
      },
    ])

    // Bad magic
    const badMagic = valid.slice(0)
    new Uint8Array(badMagic)[0] = 0x58
    expect(() => decodeSnippetPack(badMagic)).toThrow(SnippetDecodeError)

    // Bad version
    const badVer = valid.slice(0)
    new DataView(badVer).setUint16(4, 2, true)
    expect(() => decodeSnippetPack(badVer)).toThrow(SnippetDecodeError)

    // Non-zero reserved
    const badRes = valid.slice(0)
    new DataView(badRes).setUint16(6, 1, true)
    expect(() => decodeSnippetPack(badRes)).toThrow(SnippetDecodeError)

    // Truncated payload
    const trunc = valid.slice(0, valid.byteLength - 2)
    expect(() => decodeSnippetPack(trunc)).toThrow(SnippetDecodeError)
  })
})

describe('Zone C v1 demo fixture & PublishClient', () => {
  it('conforms to Zone C v1 manifest, catalog, bundles, and BMSN v1 snippets', () => {
    const demo = getDemoStore()
    expect(demo.manifest.schema_version).toBe(1)
    expect(demo.manifest.catalog_index?.rel_path).toBeTruthy()
    expect(demo.catalog.schema_version).toBe(1)
    expect(demo.catalog.events.length).toBeGreaterThanOrEqual(4)
    expect(demo.stationsByRegion.tucson.stations.length).toBeGreaterThanOrEqual(20)

    for (const evSum of demo.catalog.events) {
      const bundle = demo.bundlesByRelPath[evSum.bundle_rel_path]
      expect(bundle).toBeDefined()
      expect(bundle.schema_version).toBe(1)
      const fullEv = bundle.events.find((e) => e.id === evSum.id)
      expect(fullEv).toBeDefined()
      expect(fullEv!.picks.length).toBe(evSum.n_picks)

      if (evSum.snippets_rel_path) {
        const raw = demo.snippetsByRelPath[evSum.snippets_rel_path]
        expect(raw).toBeInstanceOf(ArrayBuffer)
        const pack = decodeSnippetPack(raw)
        expect(pack.version).toBe(1)
        expect(pack.traces.length).toBeGreaterThan(0)
        for (const p of fullEv!.picks) {
          if (p.snippet_index !== null && p.snippet_index !== undefined) {
            expect(pack.traces[p.snippet_index]?.nslc).toBe(p.nslc)
          }
        }
      }
    }
  })

  it('falls back cleanly to demo fixture when live PUBLISH.json is unavailable', async () => {
    const client = new PublishClient('http://127.0.0.1:9/nonexistent')
    const boot = await client.boot()
    expect(boot.source).toBe('demo')
    expect(boot.catalog.events.length).toBeGreaterThan(0)

    const first = boot.catalog.events[0]
    const bundle = await client.loadDayBundle(first.bundle_rel_path)
    expect(bundle.events.some((e) => e.id === first.id)).toBe(true)

    if (first.snippets_rel_path) {
      const snips = await client.loadSnippets(first.snippets_rel_path)
      expect(snips.traces.length).toBeGreaterThan(0)
    }
  })
})

describe('Published event replay', () => {
  it('loads a nullable four-pick diagnostic through PublishClient and renders its confidence panel', async () => {
    const demo = getDemoStore()
    const summary = demo.catalog.events.find((e) => e.n_picks >= 4)!
    const source = demo.bundlesByRelPath[summary.bundle_rel_path]
    const ev = source.events.find((e) => e.id === summary.id)!
    const diagnostic: DayBundle = {
      ...source,
      events: [{
        ...ev, n_picks: 4, loo_max_resid_s: null, llr: 4, verdict: 'likely_boom',
        picks: ev.picks.slice(0, 4).map((p) => ({ ...p, kind: 'seismic', c_nu: null, snippet_index: null })),
      }],
    }
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(diagnostic))
    try {
      const bundle = await new PublishClient('/data').loadDayBundle(summary.bundle_rel_path)
      expect(bundle.events[0].picks[0].c_nu).toBeNull()
      const state = {
        ...store.useApp.getInitialState(), selectedEventId: summary.id,
        catalog: demo.catalog, bundlesByRelPath: { [summary.bundle_rel_path]: bundle },
      }
      const hook = vi.spyOn(store, 'useApp').mockImplementation((selector) => selector(state))
      try {
        const html = renderToStaticMarkup(createElement(BoomDetail))
        expect(html).toMatch(/LOO MAX RESID[^]*?—/)
      } finally {
        hook.mockRestore()
      }
    } finally {
      fetcher.mockRestore()
    }
  })

  it('distinguishes unknown uptime from a measured outage and a healthy day', () => {
    expect(coverageStatus(null)).toBe('unknown')
    expect(coverageStatus(0)).toBe('degraded')
    expect(coverageStatus(0.85)).toBe('healthy')
  })

  it('includes the final UTC morning of an MST catalog and its last millisecond', () => {
    const { t0, t1 } = catalogWindow({ ...getDemoStore().catalog, window_start_day: '2026-11-05', window_end_day: '2026-11-06' })
    const event = Date.parse('2026-11-06T02:00:00Z')
    expect(t0).toBeLessThan(event)
    expect(t1).toBeGreaterThan(event)
    expect(t1).toBe(Date.parse('2026-11-07T00:00:00Z'))
  })

  it('interpolates wrapped legacy tracks and wavefronts over the short arc', () => {
    const pose = interpolateTrackAt([
      { t_rel_s: 0, lat: 52, lon: 179.95, alt_km: 10 },
      { t_rel_s: 1, lat: 52, lon: -179.9044, alt_km: 10 },
    ], 0.5)
    expect(pose?.lon).toBeCloseTo(180.0228)
    const front = extractWavefrontIsochrone({
      s_km: [0, 1], y_km: [-1, 1], half_width_km: 1, secondary_half_width_km: 2,
      lat: [[52, 52], [52, 52]], lon: [[179.95, 179.95], [-179.9044, -179.9044]],
      t_arrive_rel_s: [[0, 0], [1, 1]],
    }, 0.5)
    expect(front).toHaveLength(2)
    expect(front[0].lon).toBeCloseTo(180.0228)
  })
})
