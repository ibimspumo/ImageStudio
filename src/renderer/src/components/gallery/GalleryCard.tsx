import { memo, useEffect, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { Copy, Crop, Download, FolderInput, Layers, MoreHorizontal, Star, Trash2, WandSparkles, X, Youtube } from 'lucide-react'
import { PromptText } from '../shared/PromptText'
import { FormingField, Thinking } from '../shared/FormingField'
import { ComposerPopover } from '../input/ComposerPopover'
import { useDismissOnEscape } from '../input/useDismissOnEscape'
import { useGalleryStore, type GalleryImage, toDisplayUrl } from '../../stores/gallery-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { useThumbnailProjectsStore } from '../../stores/thumbnail-projects-store'
import { useUiRecentsStore } from '../../stores/ui-recents-store'
import { useSettingsStore } from '../../stores/settings-store'
import { requireExportSuccess } from '../../lib/export-result'
import { logger } from '../../lib/logger'
import { neutralImageName } from '../../lib/anti-detection'
import { cancelImageJob } from '../../hooks/useImageGeneration'
import { derivationLabel } from '../shared/derivation'

interface GalleryCardProps {
  image: GalleryImage
  onClick: (imageId: string, filePath: string) => void
  onCreateVariant?: (imageId: string) => void
  onCropImage?: (imageId: string, filePath: string) => void
  /** Thumbnail mode: offers the YouTube preview and files the image under a video instead of a folder. */
  onPreviewThumbnail?: (imageId: string) => void
  /** Results made from this image: layers, maps, cutouts, upscales and edits. */
  derivedCount?: number
  style?: CSSProperties
}

const MENU_ITEM = 'option w-full !min-h-[38px] !justify-start gap-3'

/** Everything beyond the three actions on the card: one menu, with the move targets as its second page. */
function CardMenu({ image, thumbnail, onCopy, onCrop, onPreview, onOpenChange }: { image: GalleryImage; thumbnail: boolean; onCopy: () => void; onCrop?: () => void; onPreview?: () => void; onOpenChange: (open: boolean) => void }) {
  const [page, setPage] = useState<'closed' | 'actions' | 'move'>('closed')
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const open = page !== 'closed'
  const close = (): void => { setPage('closed'); setConfirming(false); setQuery('') }
  useDismissOnEscape(open, close)
  useEffect(() => { onOpenChange(open) }, [open, onOpenChange])
  useEffect(() => {
    if (!open) return
    // The panel is rendered outside the card, so "outside" is neither of the two.
    const dismiss = (event: PointerEvent): void => {
      const target = event.target as Node
      if (!root.current?.contains(target) && !panel.current?.contains(target)) close()
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  const workspaces = useWorkspaceStore(state => state.workspaces)
  const projects = useThumbnailProjectsStore(state => state.projects)
  const recents = useUiRecentsStore(state => (thumbnail ? state.recentProjectIds : state.recentWorkspaceIds))
  const targets = thumbnail ? projects.map(project => ({ id: project.id, name: project.title })) : workspaces.map(folder => ({ id: folder.id, name: folder.name }))
  const current = thumbnail ? image.projectId : image.workspaceId
  const search = query.trim().toLocaleLowerCase('de')
  // Recently used targets lead the list until a search narrows it.
  const ordered = search
    ? targets.filter(target => target.name.toLocaleLowerCase('de').includes(search))
    : [...recents.flatMap(id => targets.filter(target => target.id === id)), ...targets.filter(target => !recents.includes(target.id))]
  const move = (id: string | undefined): void => {
    const gallery = useGalleryStore.getState()
    const used = useUiRecentsStore.getState()
    if (thumbnail) { gallery.moveToProject(image.id, id); if (id) used.bumpProject(id) }
    else { gallery.moveToWorkspace(image.id, id); if (id) used.bumpWorkspace(id) }
    close()
  }
  const item = (label: string, icon: ReactNode, action: () => void) => <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => { close(); action() }}>{icon}{label}</button>

  return <div ref={root} className="relative" onClick={event => event.stopPropagation()}>
    <button type="button" className="round-btn on-picture" aria-label="Weitere Aktionen" aria-haspopup="menu" aria-expanded={open} onClick={() => (open ? close() : setPage('actions'))}><MoreHorizontal className="h-[18px] w-[18px]" /></button>
    <ComposerPopover open={open} className="popover w-[236px]">
      <div ref={panel} role="menu" aria-label="Weitere Aktionen" className="flex flex-col gap-0.5">
        {page === 'move' ? <>
          {targets.length > 5 && <input autoFocus aria-label={thumbnail ? 'Video suchen' : 'Ordner suchen'} className="field mb-1 !py-2 !text-[13px]" value={query} placeholder="Suchen" onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && ordered[0]) move(ordered[0].id) }} />}
          {!search && <button type="button" role="menuitemradio" aria-checked={!current} className={`${MENU_ITEM} ${current ? '' : 'is-selected'}`} onClick={() => move(undefined)}>{thumbnail ? 'Kein Video' : 'Kein Ordner'}</button>}
          {ordered.map(target => <button key={target.id} type="button" role="menuitemradio" aria-checked={current === target.id} className={`${MENU_ITEM} ${current === target.id ? 'is-selected' : ''}`} onClick={() => move(target.id)}><span className="truncate">{target.name}</span></button>)}
          {!ordered.length && <p className="px-3 py-2 text-[12.5px] text-text-muted">Nichts gefunden</p>}
        </> : <>
          {item('Bild kopieren', <Copy className="h-4 w-4" />, onCopy)}
          {onCrop && item('Ausschnitt als Referenz', <Crop className="h-4 w-4" />, onCrop)}
          {onPreview && item('YouTube-Vorschau', <Youtube className="h-4 w-4" />, onPreview)}
          {targets.length > 0 && <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => setPage('move')}><FolderInput className="h-4 w-4" />{thumbnail ? 'In Video verschieben' : 'In Ordner verschieben'}</button>}
          <button type="button" role="menuitem" className={`${MENU_ITEM} ${confirming ? 'is-set' : ''}`} onClick={() => (confirming ? useGalleryStore.getState().removeImage(image.id) : setConfirming(true))}>
            <Trash2 className="h-4 w-4" />{confirming ? 'Wirklich löschen' : 'Löschen'}
          </button>
        </>}
      </div>
    </ComposerPopover>
  </div>
}

export const GalleryCard = memo(function GalleryCard({ image, onClick, onCreateVariant, onCropImage, onPreviewThumbnail, derivedCount = 0, style }: GalleryCardProps) {
  const antiDetection = useSettingsStore(state => state.antiDetection)
  const [error, setError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)

  if (image.isLoading) return <div className="relative h-full w-full overflow-hidden rounded-[20px]" style={style}>
    <FormingField />
    <div className="kind-badge absolute left-2.5 top-2.5 z-[1] max-w-[calc(100%-20px)] !py-1.5 [&_.thinking]:!gap-2 [&_.thinking]:!text-[12px]"><Thinking>{image.statusText ?? 'Das Bild entsteht …'}</Thinking></div>
    {image.requestId && <button type="button" className="chip on-picture absolute bottom-2.5 right-2.5 z-10 !h-8 !text-[12px]" disabled={image.cancelRequested}
      title="Bricht alle laufenden Bilder dieses Auftrags ab. Fertige bleiben erhalten; Kosten können trotzdem anfallen."
      onClick={() => { setError(''); void cancelImageJob(image.id).catch(cause => setError(cause instanceof Error ? cause.message : 'Das Abbrechen hat nicht geklappt.')) }}>
      {image.cancelRequested ? 'Wird abgebrochen …' : 'Abbrechen'}
    </button>}
    {error && <p role="alert" className="notice absolute inset-x-2.5 bottom-14 z-10">{error}</p>}
  </div>

  if (image.error) return <div role="alert" className="notice flex h-full w-full items-start gap-2 !rounded-[20px]" style={style}>
    <p className="min-w-0 flex-1 overflow-hidden">{image.error}</p>
    <button type="button" className="icon-btn -mr-1.5 -mt-1 shrink-0" aria-label="Fehlgeschlagenen Auftrag entfernen" onClick={() => useGalleryStore.getState().removeImage(image.id)}><X className="h-4 w-4" /></button>
  </div>

  const guarded = (action: () => Promise<void>) => (event?: MouseEvent): void => {
    event?.stopPropagation()
    setError('')
    void action().catch(cause => { setError(cause instanceof Error ? cause.message : 'Das hat nicht geklappt.'); logger.error('GalleryCard', 'Operation failed', cause) })
  }
  const save = guarded(async () => {
    const extension = image.filePath.split('.').pop()?.toLowerCase() || 'png'
    const name = antiDetection ? neutralImageName(extension) : `imagestudio-${image.id}.${extension}`
    requireExportSuccess(image.filePath.startsWith('data:') ? await window.api.exportImage(image.filePath, name) : await window.api.exportImageFile(image.filePath, name))
  })
  const copy = guarded(async () => {
    const result = await window.api.readImage(image.filePath)
    if (!result.success || !result.base64DataUrl) throw new Error(result.error || 'Das Bild konnte nicht gelesen werden.')
    const blob = await (await fetch(result.base64DataUrl)).blob()
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
  })
  const dragStart = (event: DragEvent): void => {
    event.dataTransfer.setData('text/plain', image.filePath)
    event.dataTransfer.setData('application/x-imagestudio', image.filePath)
    event.dataTransfer.effectAllowed = 'copy'
  }
  const shown = menuOpen ? '!opacity-100' : ''

  return <div
    // Without a ground behind it a transparent picture reads as a hole.
    className={`img-card group relative h-full w-full cursor-pointer overflow-hidden ${image.hasAlpha ? 'alpha-checker' : ''}`}
    style={style} tabIndex={0} role="group" data-media-id={image.id} aria-label={image.prompt || 'Bild öffnen'} draggable onDragStart={dragStart}
    onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onClick(image.id, image.filePath) } }}
    onClick={() => onClick(image.id, image.filePath)}>
    {/* A logo is designed with its margin; cropping it would cut the mark. */}
    <img src={toDisplayUrl(image.previewPath ?? image.filePath)} alt={image.prompt} loading="lazy" draggable={false} className={`block h-full w-full ${image.hasAlpha ? 'object-contain' : 'object-cover'}`} />

    {(image.derivation || image.svgPath || derivedCount > 0) && <div className={`pointer-events-none absolute right-2.5 top-2.5 flex items-center gap-1 transition-opacity duration-200 group-focus-within:opacity-0 group-hover:opacity-0 ${menuOpen ? 'opacity-0' : ''}`}>
      {image.derivation && image.derivation.kind !== 'vector' && <span className="kind-badge max-w-[140px] truncate">{derivationLabel(image.derivation)}</span>}
      {image.svgPath && <span className="kind-badge">SVG</span>}
      {derivedCount > 0 && <span className="kind-badge tabular-nums" aria-label={`${derivedCount} abgeleitete Ergebnisse`}><Layers className="h-3 w-3" />{derivedCount}</span>}
    </div>}

    <div className={`img-overlay pointer-events-none absolute inset-0 opacity-0 ${shown}`}>
      <div className="gallery-card-caption absolute inset-x-0 bottom-0 flex items-end gap-1.5 px-3 pb-3 pt-14">
        <p className="min-w-0 flex-1 truncate pb-2 text-[13px] font-medium"><PromptText text={image.prompt || 'Ohne Beschreibung'} compact /></p>
        <button type="button" className="round-btn on-picture pointer-events-auto" aria-label="Exportieren" title="Exportieren" onClick={save}><Download className="h-4 w-4" /></button>
        {onCreateVariant && <button type="button" className="round-btn on-picture pointer-events-auto" aria-label="Variante erstellen" title="Als Ausgangsbild für ein neues Bild" onClick={event => { event.stopPropagation(); onCreateVariant(image.id) }}><WandSparkles className="h-4 w-4" /></button>}
      </div>
      <div className="pointer-events-auto absolute right-2.5 top-2.5">
        <CardMenu image={image} thumbnail={!!onPreviewThumbnail} onOpenChange={setMenuOpen} onCopy={copy}
          onCrop={onCropImage && (() => onCropImage(image.id, image.filePath))} onPreview={onPreviewThumbnail && (() => onPreviewThumbnail(image.id))} />
      </div>
    </div>

    {/* A favourite keeps its star on the picture; on every other card it is the third action. */}
    <button type="button" className={`round-btn on-picture !absolute left-2.5 top-2.5 transition-opacity ${image.isFavorite ? '' : `opacity-0 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 ${shown}`}`}
      aria-label={image.isFavorite ? 'Favorit entfernen' : 'Als Favorit merken'} aria-pressed={!!image.isFavorite}
      onClick={event => { event.stopPropagation(); useGalleryStore.getState().toggleFavorite(image.id) }}><Star className="h-4 w-4" fill={image.isFavorite ? 'currentColor' : 'none'} /></button>

    {error && <p role="alert" className="notice absolute inset-x-2.5 top-14 z-10 flex items-start gap-2" onClick={event => event.stopPropagation()}>
      <span className="min-w-0 flex-1">{error}</span>
      <button type="button" className="icon-btn -my-1.5 -mr-2 shrink-0" aria-label="Fehlermeldung schließen" onClick={() => setError('')}><X className="h-4 w-4" /></button>
    </p>}
  </div>
})
