import { describe, expect, it, vi } from 'vitest'
import { loadSnapshot, verifiedAsset, verifiedJson } from './snapshot'

const encoder = new TextEncoder()
async function digest(bytes: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer))]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
}

function response(bytes: Uint8Array) {
  return new Response(bytes.buffer as ArrayBuffer, { headers: { 'Content-Type': 'application/json' } })
}

const emptyWeek = {
  schema: 'boom.week/1',
  kind: 'synthetic',
  region: 'tucson',
  engine: 'test',
  revision: 1,
  issued: '2026-11-30T09:00:00Z',
  sites: [],
  days: [
    {
      day: '2026-11-29',
      start: '2026-11-29T07:00:00Z',
      end: '2026-11-30T07:00:00Z',
      status: 'refined',
      reporting: 0,
      coverage: null,
      events: [],
    },
  ],
}

describe('verified snapshot cache', () => {
  it('deduplicates pending verification and does not expose cached bytes for mutation', async () => {
    const bytes = encoder.encode('{"cache":"dedupe"}')
    const key = await digest(bytes)
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(bytes))
    try {
      const [first, second] = await Promise.all([
        verifiedAsset('/observations', key, 'json'),
        verifiedAsset('/observations', key, 'json'),
      ])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      first[0] = 0
      expect(second).toEqual(bytes)
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('returns isolated parsed JSON copies while sharing one verified parse', async () => {
    const bytes = encoder.encode('{"nested":{"value":1}}')
    const key = await digest(bytes)
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(bytes))
    try {
      const first = await verifiedJson<{ nested: { value: number } }>('/observations', key)
      first.nested.value = 9
      const second = await verifiedJson<{ nested: { value: number } }>('/observations', key)
      expect(second).toEqual({ nested: { value: 1 } })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('keeps a frequently reused asset when the oldest cold entry is evicted', async () => {
    const values = await Promise.all(Array.from({length:33}, async (_, i) => {
      const bytes = encoder.encode(JSON.stringify({ i }))
      return [await digest(bytes), bytes] as const
    }))
    const assets = new Map(values)
    const mock = vi.spyOn(globalThis,'fetch').mockImplementation(async url => {
      const key = String(url).split('/').at(-1)!.split('.')[0]
      return response(assets.get(key)!)
    })
    const load = (i: number) => verifiedAsset('/observations',values[i][0],'json')
    try {
      for (let i=0; i<32; ++i) await load(i)
      await load(0)
      await load(32)
      await load(0)
      expect(mock).toHaveBeenCalledTimes(33)
      await load(1)
      expect(mock).toHaveBeenCalledTimes(34)
    } finally {
      mock.mockRestore()
    }
  })

  it('removes rejected pending work so a later verified load can recover', async () => {
    const bytes = encoder.encode('{"cache":"recovery"}')
    const key = await digest(bytes)
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response(bytes))
    try {
      await expect(verifiedJson('/observations', key)).rejects.toThrow('offline')
      await expect(verifiedJson('/observations', key)).resolves.toEqual({ cache: 'recovery' })
      expect(fetchMock).toHaveBeenCalledTimes(2)
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('deduplicates parsed snapshots while preserving the normal week validation boundary', async () => {
    const bytes = encoder.encode(JSON.stringify(emptyWeek))
    const key = await digest(bytes)
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(bytes))
    try {
      const [first, second] = await Promise.all([loadSnapshot(key), loadSnapshot(key)])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(first.digest).toBe(key)
      expect(second.kind).toBe('synthetic')
      first.week.days[0].reporting = 99
      first.refs.set('fake', key)
      const third = await loadSnapshot(key)
      expect(third.week.days[0].reporting).toBe(0)
      expect(third.refs.size).toBe(0)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      fetchMock.mockRestore()
    }
  })
})
