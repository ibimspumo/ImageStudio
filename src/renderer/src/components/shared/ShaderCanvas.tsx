import { useEffect, useRef } from 'react'
import { logger } from '../../lib/logger'

const VERTEX = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }`

interface ShaderRun {
  /** GLSL ES 3.00 fragment shader with `uniform vec2 resolution; uniform float time;` and `out vec4 color;`. */
  fragment: string
  /** Device pixels to render at, read every frame. */
  size: () => [number, number]
  /** Extra float uniforms, read every frame. */
  uniforms?: () => Record<string, number> | undefined
  /** How fast `time` runs, read every frame. Changing it bends the pace without a jump in the picture. */
  speed?: () => number
  /** Runs right after a frame is drawn, while its pixels can still be copied. */
  onFrame?: () => void
}

/**
 * Runs a fragment shader on a canvas until stopped. Pauses while the window is hidden and holds
 * still under reduced motion. Returns null when WebGL 2 or the shader is unavailable.
 */
export function runShader(canvas: HTMLCanvasElement, { fragment, size, uniforms, speed, onFrame }: ShaderRun): { wake: () => void; stop: () => void } | null {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false })
  if (!gl) return null
  let frame = 0
  const compile = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader failed')
    return shader
  }
  try {
    const program = gl.createProgram()!
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Program failed')
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const position = gl.getAttribLocation(program, 'position')
    gl.enableVertexAttribArray(position)
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
    const resolution = gl.getUniformLocation(program, 'resolution')
    const time = gl.getUniformLocation(program, 'time')
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let last = performance.now()
    let elapsed = 0
    const draw = (): void => {
      const now = performance.now()
      // Time that passed while hidden is dropped, so the field resumes where it stopped.
      elapsed += Math.min(0.1, (now - last) / 1000) * (speed?.() ?? 1)
      last = now
      const [width, height] = size()
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
      gl.viewport(0, 0, width, height)
      gl.uniform2f(resolution, width, height)
      gl.uniform1f(time, still ? 3.0 : elapsed)
      for (const [name, value] of Object.entries(uniforms?.() ?? {})) gl.uniform1f(gl.getUniformLocation(program, name), value)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      onFrame?.()
      if (!still && !document.hidden) frame = requestAnimationFrame(draw)
    }
    const wake = (): void => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw) }
    draw()
    document.addEventListener('visibilitychange', wake)
    return {
      wake,
      stop: () => {
        cancelAnimationFrame(frame)
        document.removeEventListener('visibilitychange', wake)
        gl.getExtension('WEBGL_lose_context')?.loseContext()
      },
    }
  } catch (error) {
    logger.warn('ShaderCanvas', 'Shader unavailable; showing the static stand-in', error)
    cancelAnimationFrame(frame)
    return null
  }
}

/** Device pixels per CSS pixel that the fields render at. */
export const fieldPixelRatio = (): number => Math.min(2, window.devicePixelRatio || 1)

interface Props {
  fragment: string
  /** Extra float uniforms, read every frame; mutate the object to animate them. */
  uniforms?: Record<string, number>
  /** Render size relative to CSS pixels; soft fields look the same at a fraction of the cost. */
  scale?: number
  speed?: number
  /** Class of the static stand-in when WebGL 2 is unavailable. */
  fallbackClass?: string
  className?: string
}

/** A full-size animated fragment shader with its own WebGL context. */
export function ShaderCanvas({ fragment, uniforms, scale = 1, speed = 1, fallbackClass = '', className = '' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const live = useRef(uniforms)
  live.current = uniforms
  const pace = useRef(speed)
  pace.current = speed
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ratio = fieldPixelRatio() * scale
    const shader = runShader(canvas, {
      fragment,
      size: () => [Math.max(1, Math.round(canvas.clientWidth * ratio)), Math.max(1, Math.round(canvas.clientHeight * ratio))],
      uniforms: () => live.current,
      speed: () => pace.current,
    })
    if (!shader) { if (fallbackClass) canvas.classList.add(fallbackClass); return }
    const observer = new ResizeObserver(shader.wake)
    observer.observe(canvas)
    return () => { observer.disconnect(); shader.stop() }
  }, [fragment, scale, fallbackClass])
  return <canvas ref={canvasRef} aria-hidden="true" className={`block h-full w-full ${className}`} />
}
