import { adaptWeek, parseWeek } from './week'

export type Snapshot = ReturnType<typeof adaptWeek>
export const baseDigest = import.meta.env.VITE_OVERVIEW_DIGEST as string | undefined
const maxBytes = 1048576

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
  const res = await fetch(directory + '/' + digest + '.' + extension, {
    signal: AbortSignal.timeout(10000), credentials: 'same-origin', referrerPolicy: 'no-referrer',
  })
  const mime = extension === 'json' ? 'application/json' : 'application/octet-stream'
  if (res.headers.get('content-type')?.split(';')[0] !== mime) throw Error('Unexpected data type')
  const bytes = await readBounded(res)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(hash, n => n.toString(16).padStart(2,'0')).join('') !== digest) throw Error('Digest mismatch')
  return bytes
}

export async function loadSnapshot(digest: string, directory='/assets'): Promise<Snapshot> {
  const raw = await verifiedAsset(directory,digest,'json')
  const week = parseWeek(new TextDecoder('utf-8',{fatal:true}).decode(raw))
  if (week.kind === 'research') throw Error('Private packet')
  return adaptWeek(week,digest)
}

let initial: Promise<Snapshot> | undefined
export function initialSnapshot() {
  return initial ??= loadSnapshot(baseDigest ?? '').catch(err => {
    initial = undefined
    throw err
  })
}
