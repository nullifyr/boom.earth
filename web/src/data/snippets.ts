/**
 * BMSN v1 binary snippet pack encoder & decoder.
 *
 * Wire format (matches `boom-engine export-publish` byte-for-byte):
 *   Bytes 0..4               ASCII "BMSN"
 *   Bytes 4..6               u16 LE version = 1
 *   Bytes 6..8               u16 LE reserved = 0
 *   Bytes 8..12              u32 LE header_json_len
 *   Bytes 12..(12+len)       UTF-8 JSON `{ "traces": SnippetTraceMeta[] }`
 *   Bytes (12+len)..end      concatenated int16 LE samples (`sample_phys = i16 * scale_phys`)
 */
import type { DecodedSnippetPack, DecodedSnippetTrace, SnippetHeader, SnippetTraceMeta } from './types'

export const BMSN_MAGIC = 'BMSN'
export const BMSN_VERSION = 1
export const BMSN_PREFIX_BYTES = 12

export class SnippetDecodeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SnippetDecodeError'
  }
}

export interface EncodeSnippetInput {
  event_id: number
  nslc: string
  kind: string
  unit: string
  sample_rate_hz: number
  t_start_rel_s: number
  t_onset_rel_s: number
  samples: ArrayLike<number>
}

/**
 * Decode a `BMSN` v1 binary snippet pack into physical-unit Float32Arrays.
 */
export function decodeSnippetPack(buffer: ArrayBuffer): DecodedSnippetPack {
  if (buffer.byteLength < BMSN_PREFIX_BYTES) {
    throw new SnippetDecodeError(`BMSN buffer too small (${buffer.byteLength} bytes)`)
  }
  const view = new DataView(buffer)
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
  if (magic !== BMSN_MAGIC) {
    throw new SnippetDecodeError(`Invalid BMSN magic: "${magic}"`)
  }
  const version = view.getUint16(4, true)
  if (version !== BMSN_VERSION) {
    throw new SnippetDecodeError(`Unsupported BMSN version: ${version}`)
  }
  const reserved = view.getUint16(6, true)
  if (reserved !== 0) {
    throw new SnippetDecodeError(`Non-zero BMSN reserved field: ${reserved}`)
  }
  const headerLen = view.getUint32(8, true)
  const payloadStart = BMSN_PREFIX_BYTES + headerLen
  if (payloadStart > buffer.byteLength) {
    throw new SnippetDecodeError(
      `BMSN header length (${headerLen}) exceeds buffer length (${buffer.byteLength})`,
    )
  }

  const headerBytes = new Uint8Array(buffer, BMSN_PREFIX_BYTES, headerLen)
  let header: SnippetHeader
  try {
    header = JSON.parse(new TextDecoder('utf-8').decode(headerBytes)) as SnippetHeader
  } catch (err) {
    throw new SnippetDecodeError(`Invalid BMSN JSON header: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (!header || !Array.isArray(header.traces)) {
    throw new SnippetDecodeError('BMSN header missing "traces" array')
  }

  const traces: DecodedSnippetTrace[] = header.traces.map((meta, idx) => {
    if (![meta.sample_rate_hz,meta.scale_phys,meta.t_start_rel_s,meta.t_onset_rel_s].every(Number.isFinite)
      || meta.sample_rate_hz <= 0 || meta.scale_phys <= 0) throw new SnippetDecodeError('Invalid timing or scale')
    const n = meta.n_samples
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new SnippetDecodeError(`Trace ${idx} has invalid n_samples=${n}`)
    }
    const byteStart = payloadStart + meta.byte_offset
    const byteEnd = byteStart + n * 2
    if (!Number.isSafeInteger(meta.byte_offset) || meta.byte_offset < 0 || byteEnd > buffer.byteLength) {
      throw new SnippetDecodeError(
        `Trace ${idx} (${meta.nslc}) out of bounds: [${byteStart}, ${byteEnd}) > ${buffer.byteLength}`,
      )
    }
    const scale = meta.scale_phys
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      out[i] = view.getInt16(byteStart + i * 2, true) * scale
      if (!Number.isFinite(out[i])) throw new SnippetDecodeError('Nonfinite physical value')
    }
    return { ...meta, samples: out }
  })

  return { version, traces }
}

/**
 * Encode physical-unit traces into a compact `BMSN` v1 binary pack (quantized to int16 LE).
 */
export function encodeSnippetPack(inputs: readonly EncodeSnippetInput[]): ArrayBuffer {
  const metas: SnippetTraceMeta[] = []
  const quantized: Int16Array[] = []
  let byteOffset = 0

  for (const inp of inputs) {
    if (![inp.sample_rate_hz, inp.t_start_rel_s, inp.t_onset_rel_s].every(Number.isFinite)) {
      throw new RangeError('BMSN metadata must be finite')
    }
    const n = inp.samples.length
    let maxAbs = 0
    for (let i = 0; i < n; i++) {
      const a = Math.abs(inp.samples[i])
      if (!Number.isFinite(a)) throw new RangeError('BMSN samples must be finite')
      if (a > maxAbs) maxAbs = a
    }
    const scalePhys = maxAbs > 0 ? maxAbs / 32767 : 1e-6
    const q = new Int16Array(n)
    for (let i = 0; i < n; i++) {
      // Match Rust f64::round, including negative half steps.
      const sample = inp.samples[i] / scalePhys
      const raw = Math.sign(sample) * Math.round(Math.abs(sample))
      q[i] = Math.max(-32767, Math.min(32767, raw))
    }
    metas.push({
      event_id: inp.event_id,
      nslc: inp.nslc,
      kind: inp.kind,
      unit: inp.unit,
      sample_rate_hz: inp.sample_rate_hz,
      t_start_rel_s: inp.t_start_rel_s,
      t_onset_rel_s: inp.t_onset_rel_s,
      n_samples: n,
      scale_phys: scalePhys,
      byte_offset: byteOffset,
    })
    quantized.push(q)
    byteOffset += n * 2
  }

  const headerJson = JSON.stringify({ traces: metas })
  const headerBytes = new TextEncoder().encode(headerJson)
  const totalBytes = BMSN_PREFIX_BYTES + headerBytes.byteLength + byteOffset
  const buf = new ArrayBuffer(totalBytes)
  const view = new DataView(buf)
  const u8 = new Uint8Array(buf)

  // Magic "BMSN"
  u8[0] = 0x42
  u8[1] = 0x4d
  u8[2] = 0x53
  u8[3] = 0x4e
  view.setUint16(4, BMSN_VERSION, true)
  view.setUint16(6, 0, true)
  view.setUint32(8, headerBytes.byteLength, true)
  u8.set(headerBytes, BMSN_PREFIX_BYTES)

  const payloadStart = BMSN_PREFIX_BYTES + headerBytes.byteLength
  for (let t = 0; t < quantized.length; t++) {
    const q = quantized[t]
    const off = payloadStart + metas[t].byte_offset
    for (let i = 0; i < q.length; i++) {
      view.setInt16(off + i * 2, q[i], true)
    }
  }
  return buf
}
