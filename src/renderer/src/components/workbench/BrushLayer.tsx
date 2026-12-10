import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react'

export interface BrushHandle {
  clear: () => void
  undo: () => void
  /** Binary mask in the exact pixel size of the source: white may change, black stays. */
  exportMask: (width: number, height: number) => string
}

interface Stroke { points: [number, number][]; width: number }

const PREVIEW = 'rgb(255 210 63 / 50%)'

function draw(context: CanvasRenderingContext2D, strokes: Stroke[], width: number, height: number, color: string): void {
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.strokeStyle = color
  const unit = Math.min(width, height)
  for (const stroke of strokes) {
    context.lineWidth = stroke.width * unit
    context.beginPath()
    stroke.points.forEach(([x, y], index) => (index ? context.lineTo(x * width, y * height) : context.moveTo(x * width, y * height)))
    if (stroke.points.length === 1) context.lineTo(stroke.points[0][0] * width + 0.01, stroke.points[0][1] * height)
    context.stroke()
  }
}

/** Paint over the part of the picture that may change. `size` is a fraction of the shorter edge. */
export const BrushLayer = forwardRef<BrushHandle, { size: number; onChange?: (painted: boolean) => void }>(function BrushLayer({ size, onChange }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const active = useRef<Stroke | null>(null)

  useEffect(() => { onChange?.(strokes.length > 0) }, [strokes, onChange])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const render = (): void => {
      const rect = canvas.getBoundingClientRect()
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.round(rect.width * ratio))
      canvas.height = Math.max(1, Math.round(rect.height * ratio))
      const context = canvas.getContext('2d')
      if (!context) return
      context.clearRect(0, 0, canvas.width, canvas.height)
      // Overlapping strokes stay one even tint instead of adding up.
      context.globalCompositeOperation = 'source-over'
      draw(context, active.current ? [...strokes, active.current] : strokes, canvas.width, canvas.height, '#ffd23f')
      context.globalCompositeOperation = 'source-in'
      context.fillStyle = PREVIEW
      context.fillRect(0, 0, canvas.width, canvas.height)
    }
    render()
    const observer = new ResizeObserver(render)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [strokes])

  useImperativeHandle(ref, () => ({
    clear: () => setStrokes([]),
    undo: () => setStrokes(current => current.slice(0, -1)),
    exportMask: (width, height) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas not supported')
      context.fillStyle = '#000'
      context.fillRect(0, 0, width, height)
      draw(context, strokes, width, height, '#fff')
      // Anti-aliased edges would be neither kept nor changed; the provider reads the mask at a threshold of 127.
      const pixels = context.getImageData(0, 0, width, height)
      for (let i = 0; i < pixels.data.length; i += 4) {
        const value = pixels.data[i] > 127 ? 255 : 0
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value
        pixels.data[i + 3] = 255
      }
      context.putImageData(pixels, 0, 0)
      return canvas.toDataURL('image/png')
    },
  }), [strokes])

  const point = (event: React.PointerEvent): [number, number] => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]
  }
  const repaint = (): void => setStrokes(current => [...current])

  return <canvas
    ref={canvasRef}
    aria-label="Bereich übermalen, der entfernt oder ersetzt werden soll"
    className="absolute inset-0 h-full w-full cursor-crosshair touch-none rounded-[inherit]"
    onPointerDown={event => {
      event.currentTarget.setPointerCapture(event.pointerId)
      active.current = { points: [point(event)], width: size }
      repaint()
    }}
    onPointerMove={event => {
      if (!active.current) return
      active.current.points.push(point(event))
      repaint()
    }}
    onPointerUp={() => {
      const stroke = active.current
      active.current = null
      if (stroke) setStrokes(current => [...current, stroke])
    }}
    onPointerCancel={() => { active.current = null; repaint() }}
  />
})
