import { useEffect, useRef } from 'react'
import { ShaderCanvas } from './ShaderCanvas'

/*
 * Drops of liquid colour that drift, touch and flow into one another. One of
 * them is drawn to the pointer and pulls its neighbours along. The shape is a
 * metaball field; the colour inside is the same ink as the fluid field.
 */
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform float pointerX;
uniform float pointerY;
out vec4 color;

vec3 ink(float t) {
  t = fract(t) * 5.0;
  vec3 c0 = vec3(0.22, 0.16, 0.86), c1 = vec3(0.60, 0.30, 1.0), c2 = vec3(1.0, 0.26, 0.64), c3 = vec3(1.0, 0.58, 0.28), c4 = vec3(0.16, 0.86, 1.0);
  vec3 c = mix(c0, c1, smoothstep(0.0, 1.0, t));
  c = mix(c, c2, smoothstep(1.0, 2.0, t));
  c = mix(c, c3, smoothstep(2.0, 3.0, t));
  c = mix(c, c4, smoothstep(3.0, 4.0, t));
  return mix(c, c0, smoothstep(4.0, 5.0, t));
}

void main() {
  float scale = min(resolution.x, resolution.y);
  vec2 p = (gl_FragCoord.xy - 0.5 * resolution) / scale;
  vec2 pointer = (vec2(pointerX, 1.0 - pointerY) - 0.5) * resolution / scale;
  float t = time * 0.09;
  float field = 0.0;
  vec3 tint = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float k = float(i);
    vec2 home = 0.42 * vec2(sin(t * (0.50 + 0.11 * k) + k * 2.4), cos(t * (0.38 + 0.09 * k) + k * 1.7)) * vec2(1.5, 0.75);
    // Every drop leans toward the pointer; the nearer it is, the harder it is pulled.
    vec2 pull = pointer - home;
    vec2 c = home + pull * (0.38 / (1.0 + 5.0 * dot(pull, pull)));
    float r = 0.15 + 0.045 * sin(t * 0.9 + k * 1.3);
    float w = r * r / (dot(p - c, p - c) + 0.0006);
    field += w;
    tint += w * ink(k * 0.19 + t * 0.07);
  }
  // The drop that is the pointer itself.
  float wp = 0.012 / (dot(p - pointer, p - pointer) + 0.0006);
  field += wp;
  tint += wp * vec3(1.0);
  tint /= field;
  float body = smoothstep(0.95, 1.25, field);
  float core = smoothstep(1.2, 3.2, field);
  vec3 c = tint * (0.55 + 0.6 * core) * body;
  // A rim of light where the surface curves away.
  c += 0.5 * smoothstep(0.95, 1.05, field) * (1.0 - smoothstep(1.05, 1.5, field)) * mix(tint, vec3(1.0), 0.5);
  color = vec4(c, 1.0);
}`

/** Fills its parent. The pointer is tracked over the whole window so the drops react before it arrives. */
export function BlobField({ className = '' }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null)
  const uniforms = useRef({ pointerX: 0.5, pointerY: 0.5 })
  useEffect(() => {
    let frame = 0
    const target = { x: 0.5, y: 0.5 }
    const onMove = (event: PointerEvent): void => {
      const rect = host.current?.getBoundingClientRect()
      if (!rect?.width) return
      target.x = (event.clientX - rect.left) / rect.width
      target.y = (event.clientY - rect.top) / rect.height
    }
    // The drop follows with a little weight instead of sticking to the cursor.
    const ease = (): void => {
      uniforms.current.pointerX += (target.x - uniforms.current.pointerX) * 0.045
      uniforms.current.pointerY += (target.y - uniforms.current.pointerY) * 0.045
      frame = requestAnimationFrame(ease)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    frame = requestAnimationFrame(ease)
    return () => { window.removeEventListener('pointermove', onMove); cancelAnimationFrame(frame) }
  }, [])
  return <div ref={host} className={`h-full w-full ${className}`}><ShaderCanvas fragment={FRAGMENT} uniforms={uniforms.current} scale={0.5} fallbackClass="fluid-fallback" /></div>
}
