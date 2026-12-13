/**
 * WebGL context-restore listener (remounts the canvas stage cleanly on recovery).
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
type Listenable = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

export function onContextRestored(canvas: Listenable, restored: () => void): () => void {
  const onLost = (ev: Event) => {
    ev.preventDefault()
  }
  const onRestored = () => restored()
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)
  return () => {
    canvas.removeEventListener('webglcontextlost', onLost)
    canvas.removeEventListener('webglcontextrestored', onRestored)
  }
}
