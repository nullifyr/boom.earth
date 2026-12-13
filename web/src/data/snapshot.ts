import { adaptWeek, parseWeek, type Week } from './week'

export type Snapshot = ReturnType<typeof adaptWeek>
export const baseDigest = import.meta.env.VITE_OVERVIEW_DIGEST as string | undefined
const maxBytes = 1048576
const maxCacheEntries = 32

type Pending<T> = Promise<T>
const verifiedCache = new Map<string, Pending<Uint8Array>>()
const jsonCache = new Map<string, Pending<unknown>>()
const snapshotCache = new Map<string, Pending<Week>>()

function cloneJson<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value)) as T
}

function recent<T>(cache: Map<string, Pending<T>>, key: string) {
  const pending = cache.get(key)
  if (pending) {
    cache.delete(key)
    cache.set(key, pending)
  }
  return pending
}

function remember<T>(cache: Map<string, Pending<T>>, key: string, pending: Pending<T>) {
  cache.set(key, pending)
  while (cache.size > maxCacheEntries) cache.delete(cache.keys().next().value!)
  pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key)
  })
}

export async function readBounded(res: Response, max = maxBytes) {
  if (!res.ok || !res.body) throw Error('Unavailable data')
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > max) throw Error('Data exceeds size limit')
      parts.push(value)
    }
  } finally {
    await reader.cancel()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}

export async function verifiedAsset(directory: string, digest: string, extension: 'json' | 'bin') {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw Error('Missing or invalid snapshot reference')
  const key = digest + '.' + extension
  let pending = recent(verifiedCache, key)
  if (!pending) {
    pending = (async () => {
      const res = await fetch(directory + '/' + digest + '.' + extension, {
        signal: AbortSignal.timeout(10000), credentials: 'same-origin', referrerPolicy: 'no-referrer',
      })
      const mime = extension === 'json' ? 'application/json' : 'application/octet-stream'
      if (res.headers.get('content-type')?.split(';')[0] !== mime) throw Error('Unexpected data type')
      const bytes = await readBounded(res)
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      if (Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') !== digest) throw Error('Digest mismatch')
      return bytes
    })()
    remember(verifiedCache, key, pending)
  }
  const bytes = await pending
  return bytes.slice()
}

export async function verifiedJson<T = unknown>(directory: string, digest: string): Promise<T> {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw Error('Missing or invalid snapshot reference')
  let pending = recent(jsonCache, digest)
  if (!pending) {
    pending = verifiedAsset(directory, digest, 'json').then((raw) =>
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) as unknown,
    )
    remember(jsonCache, digest, pending)
  }
  // Keep the parsed value private to the deduplicated promise. Consumers can
  // annotate or reshape their copy without corrupting later readers.
  return cloneJson(await pending) as T
}

export async function loadSnapshot(digest: string, directory='/assets'): Promise<Snapshot> {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw Error('Missing or invalid snapshot reference')
  let pending = recent(snapshotCache, digest)
  if (!pending) {
    pending = verifiedAsset(directory, digest, 'json').then((raw) => {
      const week = parseWeek(new TextDecoder('utf-8', { fatal: true }).decode(raw))
      if (week.kind === 'research') throw Error('Private packet')
      return week
    })
    remember(snapshotCache, digest, pending)
  }
  // The view holds mutable Maps and lazy entry builders. Construct those
  // from an isolated copy while reusing the validated packet and its hash.
  return adaptWeek(cloneJson(await pending), digest)
}

export function initialSnapshot() {
  return loadSnapshot(baseDigest ?? '')
}
