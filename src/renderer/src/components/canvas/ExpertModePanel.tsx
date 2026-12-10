import { useCallback, useState } from 'react'
import { ArrowUp, RefreshCw } from 'lucide-react'
import { useCanvasStore } from '../../stores/canvas-store'
import { useSharedCanvasRenderer } from './CanvasRendererContext'
import { useImageGeneration } from '../../hooks/useImageGeneration'
import { useSettingsStore } from '../../stores/settings-store'
import { buildCanvasExpertRequest } from '../../lib/canvas-generation'
import { ColorFieldEditor, type CollectionMention } from './ColorFieldEditor'
import { ResolutionNote, ResolutionSelector } from '../input/ResolutionSelector'
import { ImageCountSelector } from '../input/ImageCountSelector'

export function ExpertModePanel() {
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const colorMappings = useCanvasStore((s) => s.colorMappings)
  const setColorMappings = useCanvasStore((s) => s.setColorMappings)
  const updateColorDescription = useCanvasStore((s) => s.updateColorDescription)
  const updateColorAttachments = useCanvasStore((s) => s.updateColorAttachments)
  const generalPrompt = useCanvasStore((s) => s.generalPrompt)
  const setGeneralPrompt = useCanvasStore((s) => s.setGeneralPrompt)
  const aspectRatio = useCanvasStore((s) => s.aspectRatio)
  const close = useCanvasStore((s) => s.close)

  const resolution = useCanvasStore((s) => s.expertResolution)
  const setResolution = useCanvasStore((s) => s.setExpertResolution)
  const imageCount = useCanvasStore((s) => s.expertImageCount)
  const setImageCount = useCanvasStore((s) => s.setExpertImageCount)
  const generalAttachments = useCanvasStore((s) => s.generalAttachments)
  const setGeneralAttachments = useCanvasStore((s) => s.setGeneralAttachments)
  const collectionsByField = useCanvasStore((s) => s.collectionsByField)
  const setFieldCollections = useCanvasStore((s) => s.setFieldCollections)

  const { detectColors, exportComposite } = useSharedCanvasRenderer()
  const { generate } = useImageGeneration()
  const falApiKey = useSettingsStore((s) => s.falApiKey)

  const handleDetectColors = useCallback(() => {
    const colors = detectColors(12)
    const existingMap = new Map(colorMappings.map((m) => [m.color, m]))
    const newMappings = colors.map((color) => existingMap.get(color) || { color, description: '', attachments: [] })
    setColorMappings(newMappings)
  }, [detectColors, colorMappings, setColorMappings])

  const handleCollectionsChange = useCallback((fieldKey: string, collections: CollectionMention[]) => {
    setFieldCollections(fieldKey, collections)
  }, [setFieldCollections])

  const handleSubmit = useCallback(async () => {
    if (!falApiKey) return

    const canvasBase64 = exportComposite()
    if (!canvasBase64) return

    setSubmitting(true)
    setError('')
    try {
    const options = await buildCanvasExpertRequest({ canvasBase64, colorMappings, generalPrompt,
      generalAttachments, collectionsByField, aspectRatio, resolution, imageCount })
    generate(options)

    close()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setSubmitting(false) }
  }, [falApiKey, exportComposite, colorMappings, generalPrompt, generalAttachments, collectionsByField, aspectRatio, resolution, imageCount, generate, close])

  const hasColorDescriptions = colorMappings.some((m) => m.description.trim())
  const canSend = !!falApiKey && (!!generalPrompt.trim() || hasColorDescriptions)

  return (
    <aside aria-label="Farbbereiche" className="surface flex w-[320px] shrink-0 flex-col gap-4 overflow-y-auto rounded-[24px] p-4 animate-slide-in">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto pl-1 text-[20px] font-semibold tracking-tight">Farbbereiche</h2>
        <button type="button" className="btn-quiet" onClick={handleDetectColors} title="Liest die Farben der Skizze, damit du jede beschreiben kannst"><RefreshCw className="h-4 w-4" />Erkennen</button>
      </div>

      {colorMappings.length > 0 && (
        <div className="stagger flex flex-col gap-2">
          {colorMappings.map((mapping) => (
            <ColorFieldEditor
              key={mapping.color}
              colorHex={mapping.color}
              placeholder="Was ist das?"
              value={mapping.description}
              onChange={(v) => updateColorDescription(mapping.color, v)}
              collectionMentions={collectionsByField[mapping.color] ?? []}
              attachments={mapping.attachments}
              onAttachmentsChange={(atts) => updateColorAttachments(mapping.color, atts)}
              onCollectionsChange={(cols) => handleCollectionsChange(mapping.color, cols)}
            />
          ))}
        </div>
      )}

      <ColorFieldEditor
        placeholder="Die ganze Szene …"
        value={generalPrompt}
        onChange={setGeneralPrompt}
        collectionMentions={collectionsByField.__general__ ?? []}
        attachments={generalAttachments}
        onAttachmentsChange={setGeneralAttachments}
        onCollectionsChange={(cols) => handleCollectionsChange('__general__', cols)}
      />

      <div className="mt-auto flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <ResolutionSelector value={resolution} onChange={setResolution} />
          <ImageCountSelector value={imageCount} onChange={setImageCount} />
        </div>
        <ResolutionNote resolution={resolution} />
        {error && <p role="alert" className="notice break-words">{error}</p>}
        {!falApiKey && <p className="notice">Trage zuerst deinen fal.ai-Schlüssel in den Einstellungen ein.</p>}
        <button type="button" className="send-btn no-drag w-full" onClick={handleSubmit} disabled={!canSend || submitting}><ArrowUp className="h-4 w-4" />{submitting ? 'Wird vorbereitet …' : 'Generieren'}</button>
      </div>
    </aside>
  )
}
