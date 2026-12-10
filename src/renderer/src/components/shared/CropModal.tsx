import { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cropReference } from '../../lib/image-editing'

interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

type DragMode =
  | 'none'
  | 'draw'
  | 'move'
  | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

interface CropModalProps {
  imageSrc: string
  sourceImageId: string
  onCrop: (base64: string, sourceImageId: string) => void
  onClose: () => void
}

const MIN_SIZE = 20

function clamp(val: number, min: number, max: number) {
  return Math.max(min, Math.min(max, val))
}

export function CropModal({ imageSrc, sourceImageId, onCrop, onClose }: CropModalProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)

  const [imgLoaded, setImgLoaded] = useState(false)
  // Image rect relative to the container (not viewport)
  const [imgRect, setImgRect] = useState({ x: 0, y: 0, w: 0, h: 0 })
  const [naturalDims, setNaturalDims] = useState({ w: 0, h: 0 })

  // Crop rect in image-relative coordinates (0..imgRect.w, 0..imgRect.h)
  const [crop, setCrop] = useState<CropRect | null>(null)
  const [dragMode, setDragMode] = useState<DragMode>('none')
  const dragStart = useRef({ mx: 0, my: 0, rect: { x: 0, y: 0, w: 0, h: 0 } })

  // Measure image position relative to container
  const measureImage = useCallback(() => {
    const img = imgRef.current
    const container = containerRef.current
    if (!img || !container) return
    const imgR = img.getBoundingClientRect()
    const contR = container.getBoundingClientRect()
    setImgRect({
      x: imgR.left - contR.left,
      y: imgR.top - contR.top,
      w: imgR.width,
      h: imgR.height,
    })
    setNaturalDims({ w: img.naturalWidth, h: img.naturalHeight })
  }, [])

  useEffect(() => {
    if (imgLoaded) measureImage()
    window.addEventListener('resize', measureImage)
    return () => window.removeEventListener('resize', measureImage)
  }, [imgLoaded, measureImage])

  // Keyboard
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Enter' && crop && crop.w >= MIN_SIZE && crop.h >= MIN_SIZE) handleConfirm()
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  })

  // Convert mouse event to image-relative coords (0..imgRect.w, 0..imgRect.h)
  const toImgCoords = useCallback((e: React.MouseEvent) => {
    const container = containerRef.current
    if (!container) return { x: 0, y: 0 }
    const contR = container.getBoundingClientRect()
    const mouseInContainer = {
      x: e.clientX - contR.left,
      y: e.clientY - contR.top,
    }
    return {
      x: clamp(mouseInContainer.x - imgRect.x, 0, imgRect.w),
      y: clamp(mouseInContainer.y - imgRect.y, 0, imgRect.h),
    }
  }, [imgRect])

  // Check if mouse is within the image area
  const isInsideImage = useCallback((e: React.MouseEvent) => {
    const container = containerRef.current
    if (!container) return false
    const contR = container.getBoundingClientRect()
    const mx = e.clientX - contR.left
    const my = e.clientY - contR.top
    return mx >= imgRect.x && mx <= imgRect.x + imgRect.w &&
           my >= imgRect.y && my <= imgRect.y + imgRect.h
  }, [imgRect])

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return
    e.preventDefault()

    if (!isInsideImage(e)) return
    const pos = toImgCoords(e)

    if (!crop) {
      setDragMode('draw')
      dragStart.current = { mx: pos.x, my: pos.y, rect: { x: pos.x, y: pos.y, w: 0, h: 0 } }
      setCrop({ x: pos.x, y: pos.y, w: 0, h: 0 })
      return
    }

    // Check resize handles
    const hSize = 10
    const c = crop
    const handles: { mode: DragMode; cx: number; cy: number }[] = [
      { mode: 'nw', cx: c.x, cy: c.y },
      { mode: 'n',  cx: c.x + c.w / 2, cy: c.y },
      { mode: 'ne', cx: c.x + c.w, cy: c.y },
      { mode: 'e',  cx: c.x + c.w, cy: c.y + c.h / 2 },
      { mode: 'se', cx: c.x + c.w, cy: c.y + c.h },
      { mode: 's',  cx: c.x + c.w / 2, cy: c.y + c.h },
      { mode: 'sw', cx: c.x, cy: c.y + c.h },
      { mode: 'w',  cx: c.x, cy: c.y + c.h / 2 },
    ]

    for (const h of handles) {
      if (Math.abs(pos.x - h.cx) < hSize && Math.abs(pos.y - h.cy) < hSize) {
        setDragMode(h.mode)
        dragStart.current = { mx: pos.x, my: pos.y, rect: { ...c } }
        return
      }
    }

    // Inside crop — move
    if (pos.x >= c.x && pos.x <= c.x + c.w && pos.y >= c.y && pos.y <= c.y + c.h) {
      setDragMode('move')
      dragStart.current = { mx: pos.x, my: pos.y, rect: { ...c } }
      return
    }

    // Outside crop — draw new
    setDragMode('draw')
    dragStart.current = { mx: pos.x, my: pos.y, rect: { x: pos.x, y: pos.y, w: 0, h: 0 } }
    setCrop({ x: pos.x, y: pos.y, w: 0, h: 0 })
  }, [crop, isInsideImage, toImgCoords])

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (dragMode === 'none') return
    e.preventDefault()
    const pos = toImgCoords(e)
    const { mx, my, rect } = dragStart.current
    const dx = pos.x - mx
    const dy = pos.y - my
    const maxW = imgRect.w
    const maxH = imgRect.h

    if (dragMode === 'draw') {
      setCrop({
        x: Math.min(mx, pos.x),
        y: Math.min(my, pos.y),
        w: Math.abs(pos.x - mx),
        h: Math.abs(pos.y - my),
      })
      return
    }

    if (dragMode === 'move') {
      setCrop({
        x: clamp(rect.x + dx, 0, maxW - rect.w),
        y: clamp(rect.y + dy, 0, maxH - rect.h),
        w: rect.w,
        h: rect.h,
      })
      return
    }

    // Resize
    let { x, y, w, h } = rect
    const applyDx = (side: 'left' | 'right') => {
      if (side === 'left') {
        const newX = clamp(x + dx, 0, x + w - MIN_SIZE)
        w = w - (newX - x)
        x = newX
      } else {
        w = clamp(w + dx, MIN_SIZE, maxW - x)
      }
    }
    const applyDy = (side: 'top' | 'bottom') => {
      if (side === 'top') {
        const newY = clamp(y + dy, 0, y + h - MIN_SIZE)
        h = h - (newY - y)
        y = newY
      } else {
        h = clamp(h + dy, MIN_SIZE, maxH - y)
      }
    }

    switch (dragMode) {
      case 'nw': applyDx('left'); applyDy('top'); break
      case 'n': applyDy('top'); break
      case 'ne': applyDx('right'); applyDy('top'); break
      case 'e': applyDx('right'); break
      case 'se': applyDx('right'); applyDy('bottom'); break
      case 's': applyDy('bottom'); break
      case 'sw': applyDx('left'); applyDy('bottom'); break
      case 'w': applyDx('left'); break
    }
    setCrop({ x, y, w, h })
  }, [dragMode, imgRect, toImgCoords])

  const handleMouseUp = useCallback(() => {
    if (dragMode === 'draw' && crop && crop.w < MIN_SIZE && crop.h < MIN_SIZE) {
      setCrop(null)
    }
    setDragMode('none')
  }, [dragMode, crop])

  const handleConfirm = useCallback(() => {
    if (!crop || crop.w < MIN_SIZE || crop.h < MIN_SIZE) return
    const img = imgRef.current
    if (!img) return

    const scaleX = naturalDims.w / imgRect.w
    const scaleY = naturalDims.h / imgRect.h
    const sx = Math.round(crop.x * scaleX)
    const sy = Math.round(crop.y * scaleY)
    const sw = Math.round(crop.w * scaleX)
    const sh = Math.round(crop.h * scaleY)

    const base64 = cropReference(img, { x: sx, y: sy, width: Math.min(sw, img.naturalWidth - sx), height: Math.min(sh, img.naturalHeight - sy) })
    onCrop(base64, sourceImageId)
  }, [crop, imgRect, naturalDims, sourceImageId, onCrop])

  const getCursor = (): string => {
    if (dragMode === 'draw') return 'crosshair'
    if (dragMode === 'move') return 'grabbing'
    if (dragMode !== 'none') return `${dragMode}-resize`
    return 'crosshair'
  }

  const cropPixels = crop && imgRect.w > 0 ? {
    w: Math.round(crop.w * (naturalDims.w / imgRect.w)),
    h: Math.round(crop.h * (naturalDims.h / imgRect.h)),
  } : null

  const hasCrop = crop && crop.w >= MIN_SIZE && crop.h >= MIN_SIZE

  const dimmed = 'pointer-events-none absolute bg-black/60'

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-5 backdrop-blur-xl animate-overlay-in">
      <div role="dialog" aria-modal="true" aria-label="Ausschnitt als Referenz" className="surface flex max-h-full flex-col gap-4 rounded-[30px] p-5 animate-fade-up">
        <div className="flex items-center gap-3 pl-2">
          <h2 className="mr-auto text-[22px] font-semibold tracking-tight">Ausschnitt wählen</h2>
          <button type="button" className="round-btn" onClick={onClose} aria-label="Ausschnitt schließen"><X className="h-5 w-5" /></button>
        </div>

        {/* The coordinate reference for the image and everything drawn over it. The dialog enters without scaling, so the first measurement is already true. */}
        <div ref={containerRef} className="relative flex min-h-0 select-none items-center justify-center" style={{ cursor: getCursor() }} onMouseDown={handleMouseDown} onMouseMove={handleMouseMove} onMouseUp={handleMouseUp}>
          <img ref={imgRef} src={imageSrc} alt="Ausschnitt auswählen" className="max-h-[66vh] max-w-[80vw] rounded-[14px] object-contain" draggable={false} onLoad={() => setImgLoaded(true)} />

          {hasCrop && imgLoaded && <>
            <div className={dimmed} style={{ left: imgRect.x, top: imgRect.y, width: imgRect.w, height: crop!.y }} />
            <div className={dimmed} style={{ left: imgRect.x, top: imgRect.y + crop!.y + crop!.h, width: imgRect.w, height: imgRect.h - crop!.y - crop!.h }} />
            <div className={dimmed} style={{ left: imgRect.x, top: imgRect.y + crop!.y, width: crop!.x, height: crop!.h }} />
            <div className={dimmed} style={{ left: imgRect.x + crop!.x + crop!.w, top: imgRect.y + crop!.y, width: imgRect.w - crop!.x - crop!.w, height: crop!.h }} />
            <div className="pointer-events-none absolute shadow-[0_0_0_1.5px_var(--color-text-primary)]" style={{ left: imgRect.x + crop!.x, top: imgRect.y + crop!.y, width: crop!.w, height: crop!.h }} />
            {[
              { mode: 'nw', x: 0, y: 0 }, { mode: 'n', x: crop!.w / 2, y: 0 }, { mode: 'ne', x: crop!.w, y: 0 }, { mode: 'e', x: crop!.w, y: crop!.h / 2 },
              { mode: 'se', x: crop!.w, y: crop!.h }, { mode: 's', x: crop!.w / 2, y: crop!.h }, { mode: 'sw', x: 0, y: crop!.h }, { mode: 'w', x: 0, y: crop!.h / 2 },
            ].map(handle => <div key={handle.mode} className="absolute h-3 w-3 rounded-full bg-text-primary shadow-[0_2px_8px_rgb(0_0_0/60%)]"
              style={{ left: imgRect.x + crop!.x + handle.x - 6, top: imgRect.y + crop!.y + handle.y - 6, cursor: `${handle.mode}-resize` }} />)}
          </>}
        </div>

        <div className="flex flex-wrap items-center gap-2 pl-2">
          <p className="cost-note mr-auto">{cropPixels && hasCrop ? `${cropPixels.w} × ${cropPixels.h} px` : 'Ziehe einen Rahmen über das Bild.'}</p>
          <button type="button" className="btn-quiet" onClick={onClose}>Abbrechen</button>
          <button type="button" className="send-btn !px-5" onClick={handleConfirm} disabled={!hasCrop}>Als Referenz verwenden</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
