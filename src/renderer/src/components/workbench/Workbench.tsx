import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Box, Eraser, Layers, MapPin, Maximize2, MoreHorizontal, Redo2, Undo2, type LucideIcon } from 'lucide-react'
import { toDisplayUrl, useGalleryStore, isBuildingBlock, type GalleryImage } from '../../stores/gallery-store'
import { WORKBENCH_TOOL_LABELS, familyOf, rootOf, type WorkbenchTool } from '../../lib/workbench'
import { FormingField, Thinking } from '../shared/FormingField'
import { LiquidTabs } from '../shared/LiquidTabs'
import { useDismissOnEscape } from '../input/useDismissOnEscape'
import { EditorContext, ratioOf, type EditorSlots } from './parts'
import { CutoutTool, DepthTool, FormatTool, UpscaleTool, VectorTool } from './tools'
import { EraseTool, PinTool, PromptPill, SelectTool } from './tools-direct'
import { DetailsPanel, ImageActions, type ImageActionHandlers } from './ImageDetails'

/** The rail, top to bottom. `view` has no button: it is the state with no tool open. */
const RAIL: { tool: WorkbenchTool; icon: LucideIcon }[] = [
  { tool: 'edit', icon: MapPin }, { tool: 'layers', icon: Layers }, { tool: 'erase', icon: Eraser },
  { tool: 'format', icon: Maximize2 }, { tool: 'depth', icon: Box }, { tool: 'info', icon: MoreHorizontal },
]
/** Tools that are reached through the last rail button rather than having one of their own. */
const MORE: readonly WorkbenchTool[] = ['cutout', 'vector', 'upscale']

interface Props extends ImageActionHandlers {
  imageId: string
  tool: WorkbenchTool
  onToolChange: (tool: WorkbenchTool) => void
  onSelectImage: (imageId: string) => void
  onClose: () => void
}

/**
 * One picture in its own light. The rail opens a tool beside it, the field
 * below changes it by description, and every result joins the row of versions.
 */
export function Workbench({ imageId, tool, onToolChange, onSelectImage, onClose, ...actions }: Props) {
  const images = useGalleryStore(state => state.images)
  const image = images.find(item => item.id === imageId)
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const [frame, setFrame] = useState<HTMLElement | null>(null)
  const [stage, setStage] = useState<HTMLElement | null>(null)
  const [dock, setDock] = useState<HTMLElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  // Images that finished while they were on screen arrive with the reveal.
  const sawLoading = useRef(new Set<string>())
  if (image?.isLoading) sawLoading.current.add(image.id)

  // Escape steps back one level at a time: out of a field, out of the tool, out of the editor.
  useDismissOnEscape(true, () => {
    const focused = document.activeElement as HTMLElement | null
    if (focused?.closest('input, textarea, select, [contenteditable]')) focused.blur()
    else if (tool !== 'view') onToolChange(MORE.includes(tool) ? 'info' : 'view')
    else onClose()
  })
  // The image was deleted while open.
  useEffect(() => { if (!image) onClose() }, [image, onClose])

  const ratio = image ? ratioOf(image) : 1
  const open = tool !== 'view'
  useLayoutEffect(() => {
    const element = stageRef.current
    if (!element) return
    const measure = (): void => {
      const width = Math.min(Math.max(0, element.clientWidth - 96), Math.max(0, element.clientHeight - 72) * ratio)
      setSize({ width: Math.floor(width), height: Math.floor(width / ratio) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ratio, open])

  const onStarted = useCallback((ids: string[]) => {
    // A new picture takes the stage while it forms; building blocks arrive inside their tool.
    const first = useGalleryStore.getState().images.find(item => item.id === ids[0])
    if (first && !isBuildingBlock(first)) { onSelectImage(first.id); onToolChange('view') }
  }, [onSelectImage, onToolChange])
  const nested = MORE.includes(tool)
  const slots = useMemo<EditorSlots>(() => ({ panel, frame, stage, dock, onStarted, openImage: onSelectImage, back: nested ? () => onToolChange('info') : undefined }), [panel, frame, stage, dock, onStarted, onSelectImage, nested, onToolChange])

  if (!image) return null
  const root = rootOf(images, image)
  const family = familyOf(images, root).filter(member => member.id === image.id || !isBuildingBlock(member)).filter(member => !member.error)
  const index = family.findIndex(member => member.id === image.id)
  const ready = !image.isLoading && !!image.filePath
  const source = ready ? toDisplayUrl(image.previewPath ?? image.filePath) : undefined
  const backdrop = source ?? (root.filePath ? toDisplayUrl(root.previewPath ?? root.filePath) : undefined)
  const active = ready ? tool : 'view'
  const fresh = ready && sawLoading.current.has(image.id)

  return <div className="editor" role="dialog" aria-modal="true" aria-label="Bild bearbeiten" data-panel={active !== 'view'} data-tool={active}>
    <div className="editor-backdrop" aria-hidden="true">{backdrop && <img key={backdrop} src={backdrop} alt="" />}</div>

    <header className="editor-top drag-region">
      <button type="button" className="round-btn no-drag" aria-label="Zurück zur Übersicht" onClick={onClose}><ArrowLeft className="h-5 w-5" /></button>
      <div className="flex-1" />
      <button type="button" className="round-btn no-drag" aria-label="Vorherige Fassung" disabled={index <= 0} onClick={() => onSelectImage(family[index - 1].id)}><Undo2 className="h-[18px] w-[18px]" /></button>
      <button type="button" className="round-btn no-drag" aria-label="Nächste Fassung" disabled={index < 0 || index >= family.length - 1} onClick={() => onSelectImage(family[index + 1].id)}><Redo2 className="h-[18px] w-[18px]" /></button>
      {ready && <ImageActions image={image} onDeleted={onClose} {...actions} />}
    </header>

    <div className="editor-rail">
      <LiquidTabs vertical label="Werkzeuge" value={active === 'view' ? undefined : MORE.includes(active) ? 'info' : active} onChange={id => onToolChange(active === id ? 'view' : id)}
        tabs={RAIL.map(({ tool: id, icon: Icon }) => ({ value: id, disabled: !ready, label: <Icon className="h-[22px] w-[22px]" strokeWidth={1.6} />, attributes: { 'data-workbench-tool': id, 'data-label': WORKBENCH_TOOL_LABELS[id], 'aria-label': WORKBENCH_TOOL_LABELS[id] } }))} />
    </div>

    <aside className="editor-panel" ref={setPanel} />

    <main className="editor-stage" ref={stageRef}>
      <div className="absolute inset-0 flex items-center justify-center">
        <div ref={setFrame} data-tilt className={`editor-frame ${image.hasAlpha && ready ? 'alpha-checker' : ''}`} style={size} hidden={active === 'depth' && !!stage?.childElementCount}>
          {ready
            ? <><img key={image.id} src={source} alt={image.prompt} className={fresh ? 'is-new' : 'animate-overlay-in'} />{fresh && <div key={`reveal-${image.id}`} className="reveal" aria-hidden="true" />}</>
            : <>
              <div className="frame-fill"><FormingField /></div>
              <div className="stage-status"><Thinking>{image.error ?? image.statusText ?? 'Das Bild entsteht …'}</Thinking></div>
            </>}
        </div>
      </div>
      <div ref={setStage} className="absolute inset-0 empty:hidden" />
    </main>

    <footer className="editor-dock">
      <div ref={setDock} className="flex w-full flex-col items-center gap-2 empty:hidden" />
      {family.length > 1 && <div className="versions" role="list" aria-label="Fassungen dieses Bildes">
        {family.map(member => <button key={member.id} type="button" role="listitem" className={`family-thumb ${member.hasAlpha ? 'alpha-checker' : ''}`} aria-current={member.id === image.id} title={member.prompt} onClick={() => onSelectImage(member.id)}
          style={{ aspectRatio: member.width && member.height ? `${member.width} / ${member.height}` : '1' }}>
          {member.isLoading ? <span className="relative block h-full w-full" role="status" aria-label={member.statusText ?? 'Wird erstellt'}><FormingField /></span> : <img src={toDisplayUrl(member.previewPath ?? member.filePath)} alt="" loading="lazy" />}
        </button>)}
      </div>}
    </footer>

    <EditorContext.Provider value={slots}>
      {ready && (active === 'view' ? <PromptPill key={image.id} image={image} />
        : active === 'edit' ? <PinTool key={image.id} image={image} />
        : active === 'layers' ? <SelectTool key={image.id} image={image} />
        : active === 'erase' ? <EraseTool key={image.id} image={image} />
        : active === 'cutout' ? <CutoutTool key={image.id} image={image} />
        : active === 'depth' ? <DepthTool key={image.id} image={image} />
        : active === 'vector' ? <VectorTool key={image.id} image={image} />
        : active === 'format' ? <FormatTool key={image.id} image={image} />
        : active === 'upscale' ? <UpscaleTool key={image.id} image={image} />
        : <DetailsPanel key={image.id} image={image} onOpenImage={onSelectImage} onTool={onToolChange} />)}
    </EditorContext.Provider>
  </div>
}
