import { ShaderCanvas } from './ShaderCanvas'

/*
 * Liquid colour: a flow field folds a noise pattern back into itself twice
 * (domain warping), so bands of colour stretch, curl and merge like ink in
 * water. `energy` brightens it; the pace comes from the canvas clock.
 */
export const FLUID_FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform float energy;
out vec4 color;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = m * p * 2.02; a *= 0.5; }
  return v;
}
// Five inks on a loop: indigo, violet, magenta, coral, cyan.
vec3 ink(float t) {
  t = fract(t) * 5.0;
  vec3 c0 = vec3(0.16, 0.12, 0.62), c1 = vec3(0.52, 0.26, 0.98), c2 = vec3(1.0, 0.24, 0.62), c3 = vec3(1.0, 0.54, 0.26), c4 = vec3(0.14, 0.86, 1.0);
  vec3 c = mix(c0, c1, smoothstep(0.0, 1.0, t));
  c = mix(c, c2, smoothstep(1.0, 2.0, t));
  c = mix(c, c3, smoothstep(2.0, 3.0, t));
  c = mix(c, c4, smoothstep(3.0, 4.0, t));
  return mix(c, c0, smoothstep(4.0, 5.0, t));
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * resolution) / min(resolution.x, resolution.y);
  float t = time * 0.024;
  vec2 q = vec2(fbm(p * 0.85 + vec2(0.0, t)), fbm(p * 0.85 + vec2(5.2, -t * 0.8)));
  vec2 r = vec2(fbm(p * 0.75 + 3.4 * q + vec2(1.7, 9.2) + t * 0.6), fbm(p * 0.75 + 3.4 * q + vec2(8.3, 2.8) - t * 0.5));
  float f = fbm(p * 0.7 + 3.0 * r);
  vec3 c = ink(f * 0.9 + 0.35 * r.x + t * 0.25);
  c = mix(c, ink(r.y * 0.8 + 0.5 + t * 0.2), 0.35 * q.x);
  // Folds in the flow fall to near black, so the colour reads as light moving through liquid.
  float body = smoothstep(0.18, 0.75, f + 0.35 * length(r - 0.5));
  c *= 0.12 + 0.88 * body;
  // A thin bright seam where two currents meet.
  c += 0.35 * pow(smoothstep(0.42, 0.5, f) * smoothstep(0.58, 0.5, f), 2.0) * vec3(1.0, 0.95, 1.0);
  color = vec4(c * (0.9 + 0.45 * energy), 1.0);
}`

/** The colour of the app: a slow, liquid field. Fills its parent. `energy` runs from 0 (resting) to 1 (working). */
export function FluidField({ energy = 0, className = '' }: { energy?: number; className?: string }) {
  return <ShaderCanvas fragment={FLUID_FRAGMENT} uniforms={{ energy }} speed={1 + 0.8 * energy} scale={0.3} fallbackClass="fluid-fallback" className={className} />
}

/** The glow that lives behind a glass surface. Put it first inside a `position: relative` parent. */
export function Aura({ energy = 0 }: { energy?: number }) {
  return <div className="aura" data-working={energy > 0.5} aria-hidden="true"><FluidField energy={energy} /></div>
}
