import { expect, it } from 'vitest'
import { getDemoStore } from '@/data/demoFixture'
import { replayClock } from '@/state/replayClock'
import { playback } from './playback'

const event = getDemoStore().bundlesByRelPath['v1/days/region=tucson/2026-11-05-g000001.json'].events[0]
const clock = { eventId: event.id, eventEpochMs: Date.parse(event.t_utc), minS: -500, maxS: 500, startRelS: 0, playing: true }

it('does not launch a chase for an unresolved supersonic fit, even when the clock is playing', () => {
  const step = playback()
  const signal = { ...event, verdict: 'unresolved' as const }
  replayClock.configure({ ...clock, manualOverride: true })
  expect(step(signal, 1, true, .03)).toMatchObject({ playing: false, cameraActive: false, coneOpacity: 0 })
  replayClock.setPlaying(true)
  expect(step(signal, 1, true, .03)).toMatchObject({ playing: true, phase: 'manual', carpetOpacity: 0 })
  expect(step(signal, 2, false, .03).relS).toBeGreaterThan(0)
})

it('lets a manual seek own the replay until an explicit restart and parks on reduced motion', () => {
  const step = playback()
  replayClock.configure(clock)
  expect(step(event, 1, false, .01).phase).toBe('arm')
  replayClock.seek(8)
  expect(step(event, 1, false, 0)).toMatchObject({
    phase: 'manual', relS: 8, coneOpacity: 1, liveGlow: 1,
  })
  replayClock.configure(clock)
  expect(step(event, 2, false, .01).phase).toBe('arm')
  expect(step(event, 2, true, .01)).toMatchObject({ phase: 'settle', cameraActive: false, playing: false })
})
