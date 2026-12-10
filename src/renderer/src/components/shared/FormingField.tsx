import { useEffect, useRef } from 'react'
import { FLUID_FRAGMENT } from './FluidField'
import { runShader } from './ShaderCanvas'

/*
 * Every picture that is still forming is a window onto one sheet of liquid colour spanning the app
 * window: the flow passes from card to card, and a wall can hold more of them than a browser allows
 * WebGL contexts. The sheet is rendered small; the blur in `.forming` is what makes it glass.
 */
const SCALE = 0.2
const windows = new Set<HTMLCanvasElement>()
let sheet: { canvas: HTMLCanvasElement; shader: NonNullable<ReturnType<typeof runShader>> } | null = null

function paintWindows(): void {
  if (!sheet) return
  for (const target of windows) {
    const rect = target.getBoundingClientRect()
    const width = Math.round(rect.width * SCALE), height = Math.round(rect.height * SCALE)
    if (!width || !height || rect.bottom < 0 || rect.right < 0 || rect.top > window.innerHeight || rect.left > window.innerWidth) continue
    if (target.width !== width || target.height !== height) { target.width = width; target.height = height }
    target.getContext('2d')?.drawImage(sheet.canvas, Math.round(rect.left * SCALE), Math.round(rect.top * SCALE), width, height, 0, 0, width, height)
  }
}

function join(target: HTMLCanvasElement): () => void {
  windows.add(target)
  if (!sheet) {
    const canvas = document.createElement('canvas')
    const shader = runShader(canvas, {
      fragment: FLUID_FRAGMENT,
      size: () => [Math.max(1, Math.round(window.innerWidth * SCALE)), Math.max(1, Math.round(window.innerHeight * SCALE))],
      uniforms: () => ({ energy: 0.5 }),
      speed: () => 2,
      onFrame: paintWindows,
    })
    if (shader) sheet = { canvas, shader }
  }
  if (!sheet) target.classList.add('fluid-fallback')
  // Under reduced motion the sheet is drawn once; a window that opens later still needs its piece.
  sheet?.shader.wake()
  return () => {
    windows.delete(target)
    if (!windows.size) { sheet?.shader.stop(); sheet = null }
  }
}

/** The picture that is not there yet: liquid colour moving behind frosted glass. Fills its `position: relative` parent. */
export function FormingField() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => (ref.current ? join(ref.current) : undefined), [])
  return <div className="forming" aria-hidden="true"><canvas ref={ref} /></div>
}

/** What the model is doing right now, with the three breathing dots in front. */
export function Thinking({ children }: { children: React.ReactNode }) {
  return <p className="thinking" role="status"><span className="thinking-dots" aria-hidden="true"><i /><i /><i /></span>{children}</p>
}
