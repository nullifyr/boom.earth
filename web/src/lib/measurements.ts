/** Preserve the measured SI value in packets and use three significant digits on screen. */
export function formatAmplitude(value: number, unit: string) {
  const magnitude = Math.abs(value)
  if (unit === 'm/s' && magnitude > 0 && magnitude < 1e-3) {
    const micro = magnitude >= 1e-6
    const scaled = value * (micro ? 1e6 : 1e9)
    return { value: scaled.toPrecision(3), unit: micro ? 'µm/s' : 'nm/s' }
  }
  return { value: value === 0 ? '0' : value.toPrecision(3), unit }
}
