import { describe, expect, it } from 'vitest'
import { Color, OrthographicCamera, Vector3 } from 'three'
import { Hairline } from './hairline'

describe('Hairline', () => {
  it('uses projected pixel dashes without dropping polyline segments', () => {
    const hairline = new Hairline({ capacity: 3, color: new Color('#fff'), uPx: { value: 1 } })
    const points = [new Vector3(0, 0, 0), new Vector3(1, 0, 0), new Vector3(2, 0, 0)]

    hairline.setPoints(points, undefined, points.length, true)

    expect(hairline.geometry.instanceCount).toBe(2)
    expect(hairline.material.uniforms.uDashLength.value).toBeGreaterThan(0)
    expect(hairline.material.uniforms.uDashGap.value).toBeGreaterThan(0)

    const camera = new OrthographicCamera(0, 2, 1, -1, 0, 10)
    camera.position.z = 2
    camera.updateMatrixWorld()
    hairline.setResolution(44, 10, camera)
    const phase = hairline.geometry.getAttribute('aPhase')
    expect(phase.getX(1)).toBeCloseTo(7) // 22 projected pixels modulo a 15 px period
    hairline.material.uniforms.uPx.value = 2
    hairline.setResolution(88, 20, camera)
    expect(phase.getX(1)).toBeCloseTo(7)
    hairline.setPoints(points)
    expect(hairline.geometry.instanceCount).toBe(2)
    expect(hairline.material.uniforms.uDashLength.value).toBe(0)
    expect(hairline.material.uniforms.uDashGap.value).toBe(0)

    hairline.dispose()
  })
})
