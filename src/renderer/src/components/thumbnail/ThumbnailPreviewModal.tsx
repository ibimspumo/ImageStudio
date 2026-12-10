import { useState, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { X, Download, ChevronLeft, ChevronRight } from 'lucide-react'
import { useGalleryStore, isBuildingBlock, type GalleryImage, toDisplayUrl } from '../../stores/gallery-store'
import { useThumbnailProjectsStore } from '../../stores/thumbnail-projects-store'
import { ThumbnailFrame, type FrameChecks } from './ThumbnailFrame'
import { useSettingsStore } from '../../stores/settings-store'
import { renderThumbnailExport } from '../../lib/image-export'
import { neutralImageName } from '../../lib/anti-detection'
import { requireExportSuccess } from '../../lib/export-result'
import { logger } from '../../lib/logger'
import { LiquidTabs } from '../shared/LiquidTabs'

interface ThumbnailPreviewModalProps {
  images: GalleryImage[]
  index: number
  onNavigate: (index: number) => void
  onClose: () => void
}

/** YouTube's own surface colours — deliberately not the app's tokens. */
const YT = {
  light: { bg: '#ffffff', text: '#0f0f0f', sub: '#606060', chip: '#f2f2f2' },
  dark: { bg: '#0f0f0f', text: '#f1f1f1', sub: '#aaaaaa', chip: '#272727' },
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

export function ThumbnailPreviewModal({ images, index, onNavigate, onClose }: ThumbnailPreviewModalProps) {
  const image = images[index]
  const allImages = useGalleryStore((s) => s.images)
  const projects = useThumbnailProjectsStore((s) => s.projects)
  const antiDetection = useSettingsStore((s) => s.antiDetection)

  const [theme, setTheme] = useState<'light' | 'dark'>('dark')
  const [checks, setChecks] = useState<FrameChecks>({ safeZones: true })
  const [exportState, setExportState] = useState<{ busy: boolean; note?: string }>({ busy: false })

  const project = image?.projectId ? projects.find((p) => p.id === image.projectId) : undefined
  const [title, setTitle] = useState(() => project?.title || truncate(image?.prompt ?? '', 70))

  // Follow the image when navigating, but never overwrite a title being typed.
  useEffect(() => {
    setTitle(project?.title || truncate(image?.prompt ?? '', 70))
    setExportState({ busy: false })
  }, [image?.id, project?.title, image?.prompt])

  const src = image ? toDisplayUrl(image.previewPath ?? image.filePath) : ''
  const c = YT[theme]
  const shownTitle = title || 'Ohne Titel'

  /** Two other finished thumbnails, so the feed shows real competition. */
  const competitors = useMemo(() => {
    const pool = allImages.filter(
      (i) => i.id !== image?.id && !i.isLoading && !i.error && i.filePath && !isBuildingBlock(i)
    )
    const sameProject = pool.filter((i) => i.projectId && i.projectId === image?.projectId)
    const others = pool.filter((i) => !sameProject.includes(i))
    return [...sameProject, ...others].slice(0, 2)
  }, [allImages, image?.id, image?.projectId])

  const toggle = useCallback((key: keyof FrameChecks) => {
    setChecks((prev) => ({ ...prev, [key]: !prev[key] }))
  }, [])

  const handleExport = useCallback(async () => {
    if (!image?.filePath) return
    setExportState({ busy: true })
    try {
      const read = await window.api.readImage(image.filePath)
      if (!read.success || !read.base64DataUrl) throw new Error('Bild konnte nicht gelesen werden')

      const rendered = await renderThumbnailExport(read.base64DataUrl)

      // The project title is the user's own wording and gives nothing away; the
      // generic fallback does, so with anti-detection on it becomes a neutral name.
      const slug = (project?.title || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40)
      const name = slug
        ? `${slug}-1920x1080.jpg`
        : antiDetection
          ? neutralImageName('jpg')
          : 'thumbnail-1920x1080.jpg'
      if (!requireExportSuccess(await window.api.exportImage(rendered.dataUrl, name))) {
        setExportState({ busy: false })
        return
      }

      setExportState({
        busy: false,
        note: `Gesichert: 1920 × 1080 · ${(rendered.bytes / 1024 / 1024).toFixed(2)} MB`,
      })
    } catch (err) {
      logger.error('ThumbnailPreview', 'Export failed', err)
      setExportState({ busy: false, note: 'Der Export hat nicht geklappt.' })
    }
  }, [image?.filePath, project?.title, antiDetection])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if ((e.target as HTMLElement)?.closest('input, textarea, [contenteditable=true]')) return
      if (e.key === 'ArrowLeft' && index > 0) onNavigate(index - 1)
      if (e.key === 'ArrowRight' && index < images.length - 1) onNavigate(index + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, onNavigate, index, images.length])

  if (!image) return null

  const checkButtons: { key: keyof FrameChecks; label: string; title: string }[] = [
    { key: 'safeZones', label: 'Ränder', title: 'Der 5-%-Rand, in den manche Ansichten schneiden, und die Ecke, die der Zeitstempel verdeckt' },
    { key: 'thirds', label: 'Drittel', title: 'Drittel-Raster' },
    { key: 'grayscale', label: 'Grau', title: 'Trägt das Bild ohne Farbe?' },
    { key: 'squint', label: 'Unscharf', title: 'Übersteht es den schnellen Blick?' },
  ]
  const other = (competitor: GalleryImage): string => toDisplayUrl(competitor.previewPath ?? competitor.filePath)

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="YouTube-Vorschau" className="fixed inset-0 z-[80] isolate flex flex-col bg-surface-0 animate-overlay-in">
      <div className="editor-backdrop" aria-hidden="true"><img src={src} alt="" /></div>
      <div className="editor-top h-[var(--top)] flex-none">
        <LiquidTabs label="Hintergrund" value={theme} onChange={setTheme} tabs={[{ value: 'dark', label: 'Dunkel' }, { value: 'light', label: 'Hell' }]} />
        <div role="group" aria-label="Prüfungen" className="ml-2 flex gap-1">
          {checkButtons.map(check => <button key={check.key} type="button" className="option is-chip" aria-pressed={!!checks[check.key]} title={check.title} onClick={() => toggle(check.key)}>{check.label}</button>)}
        </div>
        <span role="status" className="cost-note ml-auto mr-2">{exportState.note}</span>
        <button type="button" className="send-btn !px-5" onClick={handleExport} disabled={exportState.busy} title="Als JPEG in 1920 × 1080 unter 2 MB, so wie YouTube es annimmt"><Download className="h-4 w-4" />{exportState.busy ? 'Rendert …' : 'Exportieren'}</button>
        <button type="button" className="round-btn" aria-label="Vorschau schließen" onClick={onClose}><X className="h-5 w-5" /></button>
      </div>

      <div className="flex min-h-0 flex-1 gap-4 px-4 pb-4">
        <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-6 px-14">
          <button type="button" className="round-btn !absolute left-1 top-1/2 -translate-y-1/2" aria-label="Vorheriges Thumbnail" onClick={() => onNavigate(index - 1)} disabled={index === 0}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" className="round-btn !absolute right-1 top-1/2 -translate-y-1/2" aria-label="Nächstes Thumbnail" onClick={() => onNavigate(index + 1)} disabled={index >= images.length - 1}><ChevronRight className="h-5 w-5" /></button>
          <ThumbnailFrame key={image.id} src={src} alt={image.prompt} checks={checks} rounded="rounded-[14px]" className="w-full max-w-[820px] shadow-[0_60px_130px_-40px_rgb(0_0_0/95%)] animate-scale-in" />
          {/* The smallest sizes YouTube shows: what cannot be read here does not exist in the feed. */}
          <div className="flex items-end gap-4" title="So klein zeigt YouTube das Thumbnail in Listen und Benachrichtigungen">
            {[120, 88, 64].map(width => <ThumbnailFrame key={width} src={src} checks={checks} style={{ width }} />)}
          </div>
        </div>

        <aside aria-label="YouTube-Ansichten" className="stagger flex w-[340px] shrink-0 flex-col gap-7 overflow-y-auto rounded-[30px] p-5 transition-colors duration-500 xl:w-[420px]" style={{ backgroundColor: c.bg, color: c.text }}>
          {/* Thumbnail and title are read together, so the title can be tried out here. */}
          <input aria-label="Videotitel" value={title} onChange={event => setTitle(event.target.value)} placeholder="Videotitel" className="w-full bg-transparent text-[16px] font-semibold outline-none" />

          <div className="flex gap-3" title="Suchergebnis">
            <div className="w-[200px] shrink-0"><ThumbnailFrame src={src} duration="12:04" checks={checks} /></div>
            <div className="min-w-0">
              <div className="text-[13px] font-medium leading-tight">{shownTitle}</div>
              <div className="mt-1 text-[11px]" style={{ color: c.sub }}>84 Tsd. Aufrufe · vor 2 Tagen</div>
              <div className="mt-1.5 text-[11px]" style={{ color: c.sub }}>Dein Kanal</div>
            </div>
          </div>

          <div className="flex flex-col gap-3" title="Im Feed, zwischen anderen">
            {competitors[0] && <FeedRow c={c} src={other(competitors[0])} title={truncate(competitors[0].prompt, 46)} dim />}
            <FeedRow c={c} src={src} title={shownTitle} checks={checks} />
            {competitors[1] && <FeedRow c={c} src={other(competitors[1])} title={truncate(competitors[1].prompt, 46)} dim />}
          </div>

          <div title="Mobil">
            <ThumbnailFrame src={src} duration="12:04" checks={checks} watched rounded="rounded-lg" />
            <div className="mt-2 flex gap-2.5">
              <div className="h-8 w-8 shrink-0 rounded-full" style={{ backgroundColor: c.chip }} />
              <div className="min-w-0">
                <div className="text-[13px] font-medium leading-tight">{shownTitle}</div>
                <div className="mt-0.5 text-[11px]" style={{ color: c.sub }}>Dein Kanal · 84 Tsd. Aufrufe · vor 2 Tagen</div>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>,
    document.body,
  )
}

function FeedRow({ c, src, title, checks, dim }: { c: typeof YT.light; src: string; title: string; checks?: FrameChecks; dim?: boolean }) {
  return (
    <div className="flex gap-2.5" style={{ opacity: dim ? 0.45 : 1 }}>
      <div className="w-[160px] shrink-0"><ThumbnailFrame src={src} duration="12:04" checks={checks} /></div>
      <div className="min-w-0">
        <div className="text-[12px] font-medium leading-tight">{title}</div>
        <div className="mt-1 text-[10px]" style={{ color: c.sub }}>{dim ? 'Anderer Kanal' : 'Dein Kanal'} · 84 Tsd.</div>
      </div>
    </div>
  )
}
