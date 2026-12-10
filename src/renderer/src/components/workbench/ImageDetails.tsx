import { useMemo, useState } from 'react'
import { ArrowUpCircle, ArrowUpRight, Check, ChevronRight, Copy, Crop, GitCompare, MoreHorizontal, RotateCcw, Scissors, Star, Trash2, Type, WandSparkles, Youtube } from 'lucide-react'
import { toDisplayUrl, useGalleryStore, isThumbnailImage, type GalleryImage } from '../../stores/gallery-store'
import { useSettingsStore } from '../../stores/settings-store'
import { getModelName } from '../../../../shared/image-models'
import { JOB_LABELS } from '../../../../shared/image-jobs'
import { derivationLabel, describeCost } from '../shared/derivation'
import { ExportPopover } from '../shared/ExportPopover'
import { PromptText } from '../shared/PromptText'
import { TagInput } from '../tags/TagInput'
import { neutralImageName } from '../../lib/anti-detection'
import { logger } from '../../lib/logger'
import { WORKBENCH_TOOL_LABELS, type WorkbenchTool } from '../../lib/workbench'
import { Panel } from './parts'
import { SegmentRequest } from './tools'

export interface ImageActionHandlers {
  onCreateVariant: (imageId: string) => void
  onReusePrompt: (image: GalleryImage) => void
  onCropImage: (imageId: string, filePath: string) => void
  onCompare: (image: GalleryImage) => void
  onPreviewThumbnail: (image: GalleryImage) => void
}

const exportName = (image: GalleryImage): string => {
  const extension = image.filePath.split('.').pop() ?? 'png'
  return useSettingsStore.getState().antiDetection ? neutralImageName(extension) : `imagestudio-${image.id}.${extension}`
}

/** Favourite, export and everything else that concerns the file rather than its content. */
export function ImageActions({ image, onDeleted, onCreateVariant, onReusePrompt, onCropImage, onCompare, onPreviewThumbnail }: { image: GalleryImage; onDeleted: () => void } & ImageActionHandlers) {
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const { toggleFavorite, removeImage } = useGalleryStore.getState()
  const antiDetection = useSettingsStore(state => state.antiDetection)
  const hasSource = !!(image.parentImageId || image.canvasSketchPath || image.attachments?.length)
  const item = (label: string, Icon: typeof Copy, action: () => void) => <button type="button" role="menuitem" className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] hover:bg-white/10" onClick={() => { setOpen(false); action() }}><Icon className="h-4 w-4 flex-none text-text-muted" />{label}</button>
  return <>
    <button type="button" className="round-btn no-drag" aria-label={image.isFavorite ? 'Favorit entfernen' : 'Als Favorit merken'} aria-pressed={!!image.isFavorite} onClick={() => toggleFavorite(image.id)}><Star className="h-[18px] w-[18px]" fill={image.isFavorite ? 'currentColor' : 'none'} /></button>
    <ExportPopover imageSrc={toDisplayUrl(image.filePath)} originalFilePath={image.filePath} svgPath={image.svgPath} defaultName={exportName(image)} className="no-drag"
      metadata={antiDetection ? undefined : { prompt: image.prompt, model: image.model, aspectRatio: image.aspectRatio, resolution: image.resolution, ...(image.seed != null ? { seed: String(image.seed) } : {}) }} />
    <div className="relative no-drag">
      <button type="button" className="round-btn" aria-label="Weitere Aktionen" aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(value => !value); setConfirming(false) }}><MoreHorizontal className="h-5 w-5" /></button>
      {open && <>
        <button type="button" className="fixed inset-0 z-10 cursor-default" aria-label="Menü schließen" onClick={() => setOpen(false)} />
        <div role="menu" className="glass modal-glass absolute right-0 top-11 z-20 w-64 rounded-2xl p-1.5 animate-scale-in" style={{ transformOrigin: 'top right' }}>
          {item('Prompt übernehmen', RotateCcw, () => onReusePrompt(image))}
          {item('Als Referenz für ein neues Bild', WandSparkles, () => onCreateVariant(image.id))}
          {item('Ausschnitt als Referenz', Crop, () => onCropImage(image.id, image.filePath))}
          {hasSource && item('Mit Ausgangsbild vergleichen', GitCompare, () => onCompare(image))}
          {isThumbnailImage(image) && item('YouTube-Vorschau', Youtube, () => onPreviewThumbnail(image))}
          <div className="my-1 h-px bg-white/10" />
          {confirming
            ? <button type="button" role="menuitem" className="flex w-full items-center gap-3 rounded-xl bg-danger/15 px-3 py-2.5 text-left text-[13px] text-danger" onClick={() => { removeImage(image.id); onDeleted() }}><Trash2 className="h-4 w-4" />Wirklich löschen</button>
            : <button type="button" role="menuitem" className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] text-danger hover:bg-white/10" onClick={() => setConfirming(true)}><Trash2 className="h-4 w-4" />Löschen</button>}
        </div>
      </>}
    </div>
  </>
}

const MORE_TOOLS: { tool: WorkbenchTool; icon: typeof Copy; hint: string }[] = [
  { tool: 'cutout', icon: Scissors, hint: 'Motive mit echter Transparenz' },
  { tool: 'vector', icon: Type, hint: 'Schrift umschreiben, ohne neu zu erzeugen' },
  { tool: 'upscale', icon: ArrowUpCircle, hint: 'Bis 8K, ohne das Bild zu verändern' },
]

/** The rest of the tools, and what this picture is and where it came from. */
export function DetailsPanel({ image, onOpenImage, onTool }: { image: GalleryImage; onOpenImage: (id: string) => void; onTool: (tool: WorkbenchTool) => void }) {
  const images = useGalleryStore(state => state.images)
  const updateTags = useGalleryStore(state => state.updateTags)
  const [copied, setCopied] = useState(false)
  const parent = images.find(item => item.id === image.parentImageId)
  const allTags = useMemo(() => [...new Set(images.flatMap(item => item.tags ?? []))], [images])
  const cost = describeCost(image)
  const kind = image.derivation ? derivationLabel(image.derivation) : image.svgPath ? JOB_LABELS.vector : undefined
  const facts = [
    kind,
    image.width && image.height ? `${image.width.toLocaleString('de-DE')} × ${image.height.toLocaleString('de-DE')} px` : undefined,
    cost ? `${cost.amount}` : undefined,
    new Date(image.timestamp).toLocaleDateString('de-DE', { dateStyle: 'medium' }),
  ].filter(Boolean)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(image.prompt)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch (error) {
      logger.error('DetailsPanel', 'Could not copy the prompt', error)
    }
  }
  return <Panel title="Mehr">
    <div className="stagger flex flex-col gap-2">
      {MORE_TOOLS.map(({ tool, icon: Icon, hint }) => <button key={tool} type="button" className="panel-row" data-workbench-tool={tool} onClick={() => onTool(tool)}>
        <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-white/10"><Icon className="h-[18px] w-[18px]" strokeWidth={1.7} /></span>
        <span className="min-w-0 flex-1"><span className="block text-[14px] text-text-primary">{WORKBENCH_TOOL_LABELS[tool]}</span><span className="block text-[12px] text-text-muted">{hint}</span></span>
        <ChevronRight className="h-4 w-4 flex-none text-text-muted" />
      </button>)}
    </div>
    <button type="button" className="rounded-[22px] bg-white/[0.07] p-4 text-left backdrop-blur-xl transition-colors hover:bg-white/[0.11]" onClick={copy} title="Prompt kopieren">
      <p className="max-h-36 overflow-auto text-[14px] leading-relaxed"><PromptText text={image.prompt} /></p>
      <p className="cost-note mt-3 flex items-center gap-1.5" title={[getModelName(image.model), cost?.source, image.usage && `${image.usage.outputImageTokens.toLocaleString('de-DE')} Bild-Tokens`, image.seed != null && `Seed ${image.seed}`].filter(Boolean).join(' · ')}>
        {copied ? <><Check className="h-3.5 w-3.5" />Kopiert</> : facts.join(' · ')}
      </p>
    </button>
    {parent && <button type="button" className="panel-row" onClick={() => onOpenImage(parent.id)}>
      <span className="panel-thumb"><img src={toDisplayUrl(parent.previewPath ?? parent.filePath)} alt="" className="!object-cover" /></span>
      <span className="min-w-0 flex-1"><span className="block text-[12px] text-text-muted">Entstanden aus</span><span className="block truncate text-[14px]">{parent.prompt}</span></span>
      <ArrowUpRight className="h-4 w-4 flex-none text-text-muted" />
    </button>}
    <TagInput tags={image.tags ?? []} onTagsChange={tags => updateTags(image.id, tags)} suggestions={allTags} />
    <SegmentRequest image={image} />
  </Panel>
}
