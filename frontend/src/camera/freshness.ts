/** Keep the last observation for two inference intervals on a slow device.
 * Empty observations never extend this window, and tracking stops within one second. */
export class Freshness {
  private start = 0
  private hold = 450
  observe(now: number) {
    if (this.start) {
      const elapsed = now - this.start
      this.hold = Math.max(450, Math.min(1000, Math.max(elapsed * 2.1, this.hold * 0.9)))
    }
    this.start = now
  }
  recent(now: number) {
    return this.start > 0 && now - this.start < this.hold
  }
  clear() {
    this.start = 0
    this.hold = 450
  }
}
