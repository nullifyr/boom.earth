/** Fiber 9 still constructs a Clock internally. Keep its mutable clock interface local to
 * the renderer and advance Three's Timer exactly once per delta request. */
import { Timer, type Clock as ClockInterface } from 'three'
export * from 'three'

export class Clock implements ClockInterface {
  autoStart: boolean
  startTime = 0
  oldTime = 0
  elapsedTime = 0
  running = false
  private readonly timer = new Timer()

  constructor(autoStart = true) {
    this.autoStart = autoStart
  }

  start() {
    this.timer.reset()
    this.startTime = this.oldTime = performance.now()
    this.elapsedTime = 0
    this.running = true
  }

  stop() {
    if (this.running) this.getDelta()
    this.autoStart = this.running = false
  }

  getDelta() {
    if (!this.running) {
      if (this.autoStart) this.start()
      return 0
    }
    this.oldTime = performance.now()
    const delta = this.timer.update(this.oldTime).getDelta()
    this.elapsedTime += delta
    return delta
  }

  getElapsedTime() {
    this.getDelta()
    return this.elapsedTime
  }
}
