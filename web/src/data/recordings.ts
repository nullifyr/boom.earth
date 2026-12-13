import { verifiedAsset } from './snapshot'
import { decodeSnippetPack } from './snippets'
import type { DecodedSnippetTrace, EventPick } from './types'

const cache = new Map<string, Promise<DecodedSnippetTrace>>()
export async function recording(pick: EventPick, eventId: number): Promise<DecodedSnippetTrace> {
  const id = pick.clip
  if (!id) throw Error('No published recording')
  let pending = cache.get(id)
  if (!pending) {
    pending = verifiedAsset('/observations',id,'bin').then(bytes => {
      const { traces } = decodeSnippetPack(bytes.buffer)
      const t=traces[0]
      if (traces.length !== 1 || t.event_id !== 0 || t.byte_offset !== 0 || t.n_samples !== 2000 || t.sample_rate_hz !== 40 ||
          bytes.byteLength !== 12 + new DataView(bytes.buffer).getUint32(8,true) + 4000) throw Error('Invalid recording')
      return t
    })
    cache.set(id,pending)
    if (cache.size>32) cache.delete(cache.keys().next().value!)
    pending.catch(()=>{ if (cache.get(id)===pending) cache.delete(id) })
  }
  const t=await pending
  if (t.nslc!==pick.nslc || t.kind!==pick.kind || t.unit!==pick.unit || Math.abs(t.t_onset_rel_s-pick.t_rel_s)>.001 ||
      Math.abs(t.t_onset_rel_s-t.t_start_rel_s-25)>.001) throw Error('Station or arrival mismatch')
  return {...t,event_id:eventId}
}
