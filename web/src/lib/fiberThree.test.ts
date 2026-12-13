import { expect, it, vi } from 'vitest'
import { Clock, Vector3 } from './fiberThree'
import * as THREE from 'three'

it('advances the renderer in seconds, pauses, and starts a fresh replay without replacing global Three classes', () => {
  const now = vi.spyOn(performance,'now').mockReturnValue(170)
  try {
    const timer = new Clock()
    expect(THREE.Vector3).toBe(Vector3)
    expect(THREE.Clock).not.toBe(Clock)
    expect(timer.getDelta()).toBe(0)
    now.mockReturnValue(186)
    expect(timer.getDelta()).toBeCloseTo(.016)
    now.mockReturnValue(202)
    timer.stop()
    now.mockReturnValue(350)
    expect(timer.getElapsedTime()).toBeCloseTo(.032)
    timer.start()
    now.mockReturnValue(370)
    expect(timer.getElapsedTime()).toBeCloseTo(.020)
  } finally {
    now.mockRestore()
  }
})
