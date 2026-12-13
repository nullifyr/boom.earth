export interface Anchor {
  x: number
  y: number
  visible: boolean
  title: string
  meta: string
  tone: 'bone' | 'signal' | 'ice'
}

export function createAnchor(): Anchor {
  return { x: 0, y: 0, visible: false, title: '', meta: '', tone: 'bone' }
}

export type BoomSeqPhase = 'idle' | 'arm' | 'chase' | 'sweep' | 'settle' | 'manual'

export const AIRCRAFT_ANCHOR_ID = 'aircraft:active'
export interface GlobeRuntime {
  anchors: Map<string, Anchor>
  anchorListeners: Set<() => void>
}
