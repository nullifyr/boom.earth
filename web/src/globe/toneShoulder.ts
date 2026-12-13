/**
 * Hue-preserving shoulder tone curve: keeps the exact --ink-0 and --bone palette untouched
 * below KNEE (0.82) while compressing HDR city lights, Mach wavefronts, and station flashes.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { BlendFunction, Effect } from 'postprocessing'

const fragment = /* glsl */ `
  const float KNEE = 0.82;
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec3 c = max(inputColor.rgb, vec3(0.0));
    float m = max(max(c.r, c.g), c.b);
    if (m > KNEE) {
      float over = (m - KNEE) / (1.0 - KNEE);
      float mm = KNEE + (1.0 - KNEE) * (1.0 - exp(-over));
      vec3 r = c * (mm / m);
      float t = clamp((m - 1.0) / 4.0, 0.0, 1.0);
      c = mix(r, vec3(mm), t * 0.3);
    }
    outputColor = vec4(c, inputColor.a);
  }
`

export class ToneShoulderEffect extends Effect {
  constructor() {
    super('ToneShoulderEffect', fragment, { blendFunction: BlendFunction.SRC })
  }
}
