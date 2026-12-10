import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronsLeftRight, X } from 'lucide-react'
import { type GalleryImage, toDisplayUrl } from '../../stores/gallery-store'
import { LiquidTabs } from './LiquidTabs'

interface ImageCompareProps {
  imageA: GalleryImage
  imageB: GalleryImage
  onClose: () => void
}

type CompareMode = 'slider' | 'side-by-side'

export function ImageCompare({ imageA, imageB, onClose }: ImageCompareProps) {
  const [mode, setMode] = useState<CompareMode>('slider')
  const [position, setPosition] = useState(50)
  const [dragging, setDragging] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const before = toDisplayUrl(imageA.previewPath ?? imageA.filePath)
  const after = toDisplayUrl(imageB.previewPath ?? imageB.filePath)

  const follow = useCallback((event: MouseEvent) => {
    const rect = container.current?.getBoundingClientRect()
    if (rect) setPosition(Math.max(2, Math.min(98, ((event.clientX - rect.left) / rect.width) * 100)))
  }, [])
  useEffect(() => {
    if (!dragging) return
    const stop = (): void => setDragging(false)
    document.addEventListener('mousemove', follow)
    document.addEventListener('mouseup', stop)
    return () => { document.removeEventListener('mousemove', follow); document.removeEventListener('mouseup', stop) }
  }, [dragging, follow])
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const tag = (image: GalleryImage, label: string, side: string) => <span className={`kind-badge absolute top-3 z-20 ${side}`}>{label} · {image.resolution}</span>

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-5 backdrop-blur-xl animate-overlay-in" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Vergleich" className="surface flex max-h-full flex-col gap-4 rounded-[30px] p-5 animate-scale-in" onClick={event => event.stopPropagation()}>
        <div className="flex items-center gap-3">
          <LiquidTabs label="Darstellung" className="mr-auto" value={mode} onChange={setMode} tabs={[{ value: 'slider', label: 'Schieber' }, { value: 'side-by-side', label: 'Nebeneinander' }]} />
          <button type="button" className="round-btn" aria-label="Vergleich schließen" onClick={onClose}><X className="h-5 w-5" /></button>
        </div>

        {mode === 'slider'
          ? <div ref={container} className="relative select-none self-center overflow-hidden rounded-[14px]" style={{ cursor: dragging ? 'col-resize' : undefined }}>
            {/* The lower image gives the frame its size; the upper one is stretched onto it and clipped. */}
            <img src={after} alt="Ergebnis" className="block max-h-[70vh] max-w-[80vw] object-contain" draggable={false} />
            <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}><img src={before} alt="Ausgangsbild" className="absolute inset-0 h-full w-full object-fill" draggable={false} /></div>
            <div className="absolute inset-y-0 z-10 w-0.5 cursor-col-resize bg-white shadow-[0_0_10px_rgb(255_255_255/60%)]" style={{ left: `${position}%` }}
              role="slider" tabIndex={0} aria-label="Vergleichsposition" aria-valuemin={2} aria-valuemax={98} aria-valuenow={Math.round(position)}
              onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setPosition(value => Math.max(2, Math.min(98, value + (event.key === 'ArrowRight' ? 2 : -2)))) } }}
              onMouseDown={() => setDragging(true)}>
              <span className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-accent-ink shadow-[0_8px_24px_-6px_rgb(0_0_0/70%)]"><ChevronsLeftRight className="h-4 w-4" /></span>
            </div>
            {tag(imageA, 'Vorher', 'left-3')}
            {tag(imageB, 'Nachher', 'right-3')}
          </div>
          : <div className="flex min-h-0 items-center gap-3">
            {([[imageA, before, 'Vorher'], [imageB, after, 'Nachher']] as const).map(([image, url, label]) => <div key={label} className="relative min-w-0 flex-1">
              <img src={url} alt={label} className="max-h-[70vh] max-w-full rounded-[14px] object-contain" draggable={false} />
              {tag(image, label, 'left-3')}
            </div>)}
          </div>}
      </div>
    </div>,
    document.body,
  )
}
