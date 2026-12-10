import { getReuseImageReferences } from '../../../../shared/reuse-references'
import { useState, useRef, useCallback, useEffect } from 'react'
import { Palette, Plus, X } from 'lucide-react'
import { useImageGeneration } from '../../hooks/useImageGeneration'
import { useMentionEditor } from '../../hooks/useMentionEditor'
import { useSettingsStore } from '../../stores/settings-store'
import { collectionMention, imageMention } from '../../../../shared/reference-mentions'
import type { ThumbnailFollowUp, ThumbnailStyle, LogoStyle } from '../../types/api'
import {
  AVAILABLE_MODELS,
  ASPECT_RATIOS,
  RESOLUTIONS,
  THINKING_LEVELS,
  THUMBNAIL_ASPECT_RATIO,
  THUMBNAIL_FOLLOW_UPS,
  THUMBNAIL_RESOLUTION,
  THUMBNAIL_STYLES,
  LOGO_STYLES,
  buildThumbnailSystemPrompt,
  buildLogoSystemPrompt,
  resolveAspectRatio,
  resolveResolution,
} from '../../types/api'
import { PrintControls } from '../print/PrintControls'
import { PRINT_FORMATS, PRINT_STYLES, DEFAULT_PRINT_FORMAT, DEFAULT_PRINT_STYLE, preparePrintFormat, buildPrintSystemPrompt, buildPrintArtworkPrompt, type PrintFormat, type PrintStyle } from '../../../../shared/print-prompt'
import { CostEstimate } from './CostEstimate'
import { ThumbnailControls } from '../thumbnail/ThumbnailControls'
import { LogoControls } from '../logo/LogoControls'
import { useThumbnailProjectsStore } from '../../stores/thumbnail-projects-store'
import { useThumbnailMetaPromptsStore } from '../../stores/thumbnail-meta-prompts-store'
import { cn } from '../../lib/utils'
import { logger } from '../../lib/logger'
import { useLiveDraft, type DraftMode } from '../../automation/live-drafts'
import { rejectDraftFields, resolveDraftReference } from '../../automation/draft-tools'
import { prepareCanvasSketch, buildCanvasPrompt, CANVAS_SKETCH_REFERENCE_LABEL } from '../../lib/canvas-generation'
import { compressImage } from '../../lib/image-utils'
import { useCropStore } from '../../stores/crop-store'
import { AttachmentStrip, type CollectionRef } from './AttachmentStrip'
import { MentionPopup } from './MentionPopup'
import { ControlsRow } from './ControlsRow'
import { AttachMenu, ContextToken } from './AttachMenu'
import { MODE_FIELDS, draftFieldsFor, estimateComposerCost, estimateLayersFollowUpCost, initialComposerSettings, isContextSource, resultOfRequest, resultRequest, type ComposerSettings } from './composer'
import { usePresetsStore } from '../../stores/presets-store'
import { useGalleryStore } from '../../stores/gallery-store'
import { Aura } from '../shared/FluidField'

export interface CanvasContext {
  getCanvasBase64: () => string | null
  onClose: () => void
}

interface PromptBarProps {
  onSettingsClick?: () => void
  onCollectionsClick?: () => void
  onQueueClick?: () => void
  canvasContext?: CanvasContext
  onCanvasClick?: () => void
  /**
   * Thumbnail mode: format is locked to 16:9 / 2K and the thumbnail system
   * prompt rides along with every request. Everything else — references,
   * @-mentions, drag & drop, collections — stays identical.
   */
  thumbnailMode?: boolean
  /**
   * Logo mode: the background starts transparent, the file is a PNG or a real
   * vector graphic, and the logo rules ride along with every request.
   */
  logoMode?: boolean
  /** Print mode: the print format decides the ratio and the print rules ride along. */
  printMode?: boolean
}

const MODEL = AVAILABLE_MODELS[0]
type ThumbnailSettingKey = 'thumbnailCompositing' | 'thumbnailFollowUp'
const MAX_SEED = 2147483647

function oneOf<T extends string>(value: string, allowed: readonly T[], name: string): T {
  if (!(allowed as readonly string[]).includes(value)) throw new Error(`${name} must be one of: ${allowed.join(', ')}.`)
  return value as T
}

function contextSource(value: string, name: string): string {
  const source = value.trim()
  if (source && !isContextSource(source)) throw new Error(`${name} must be an http(s) link or an absolute local file path of at most ${MODEL.maxContextFileBytes / (1024 * 1024)} MB. Pass an empty string to clear it.`)
  return source
}

export function PromptBar({ onSettingsClick, onCollectionsClick, onQueueClick, canvasContext, onCanvasClick, thumbnailMode, logoMode, printMode }: PromptBarProps = {}) {
  const mode: DraftMode = canvasContext ? 'canvas' : thumbnailMode ? 'thumbnail' : logoMode ? 'logo' : printMode ? 'print' : 'image'
  const fields = MODE_FIELDS[mode]
  const [settings, setSettings] = useState(() => initialComposerSettings(mode))
  const [problem, setProblem] = useState<string>()

  const thumbnailCompositing = useSettingsStore(s => s.thumbnailCompositing)
  const thumbnailFollowUp = useSettingsStore(s => s.thumbnailFollowUp)
  const [thumbnailSaveError, setThumbnailSaveError] = useState<{ key: ThumbnailSettingKey; message: string }>()
  const saveThumbnailSetting = async <K extends ThumbnailSettingKey>(key: K, value: K extends 'thumbnailCompositing' ? boolean : ThumbnailFollowUp) => {
    try {
      await useSettingsStore.getState().setSetting(key, value as never)
      setThumbnailSaveError(undefined)
    } catch (error) {
      setThumbnailSaveError({ key, message: error instanceof Error ? error.message : 'Die Thumbnail-Einstellung konnte nicht gespeichert werden.' })
      throw error
    }
  }
  // The control already shows the failure; MCP callers get the rejection itself.
  const changeThumbnailSetting: typeof saveThumbnailSetting = (key, value) => saveThumbnailSetting(key, value).catch(error => logger.warn('PromptBar', `Setting ${key} was not saved`, error))
  const [thumbnailStyle, setThumbnailStyle] = useState<ThumbnailStyle>('auto')
  const [printFormat, setPrintFormat] = useState<PrintFormat>(useSettingsStore.getState().defaultPrintFormat ?? DEFAULT_PRINT_FORMAT)
  const [printStyle, setPrintStyle] = useState<PrintStyle>(useSettingsStore.getState().defaultPrintStyle ?? DEFAULT_PRINT_STYLE)
  const [printMetaPrompt, setPrintMetaPrompt] = useState(useSettingsStore.getState().printPrompt ?? '')
  const [printSaveError, setPrintSaveError] = useState<string>()
  const pendingPrintSaves = useRef(0)
  const printSaveFailed = useRef(false)
  useEffect(() => {
    if (!printMode) return
    return useSettingsStore.subscribe((next, previous) => {
      if (pendingPrintSaves.current > 0) return
      if (next.defaultPrintFormat !== previous.defaultPrintFormat) setPrintFormat(next.defaultPrintFormat)
      if (next.defaultPrintStyle !== previous.defaultPrintStyle) setPrintStyle(next.defaultPrintStyle)
      if (next.printPrompt !== previous.printPrompt) setPrintMetaPrompt(next.printPrompt)
    })
  }, [printMode])
  const savePrintSetting = async (key: 'defaultPrintFormat' | 'defaultPrintStyle' | 'printPrompt', value: string) => {
    if (pendingPrintSaves.current === 0) printSaveFailed.current = false
    pendingPrintSaves.current++
    try { await useSettingsStore.getState().setSetting(key, value as never); setPrintSaveError(undefined) }
    catch (error) { printSaveFailed.current = true; setPrintSaveError(error instanceof Error ? error.message : 'Print-Einstellung konnte nicht gespeichert werden.') }
    finally {
      pendingPrintSaves.current--
      if (pendingPrintSaves.current === 0 && !printSaveFailed.current) {
        const latest = useSettingsStore.getState()
        setPrintFormat(latest.defaultPrintFormat); setPrintStyle(latest.defaultPrintStyle); setPrintMetaPrompt(latest.printPrompt)
      }
    }
  }
  const changePrintFormat = (value: PrintFormat) => { setPrintFormat(value); void savePrintSetting('defaultPrintFormat', value) }
  const changePrintStyle = (value: PrintStyle) => { setPrintStyle(value); void savePrintSetting('defaultPrintStyle', value) }
  const changePrintMetaPrompt = (value: string) => { setPrintMetaPrompt(value); void savePrintSetting('printPrompt', value) }
  const [logoStyle, setLogoStyle] = useState<LogoStyle>('auto')
  const [isDragOver, setIsDragOver] = useState(false)

  const changeSettings = (patch: Partial<ComposerSettings>) => {
    setProblem(undefined)
    setSettings(current => ({ ...current, ...patch }))
    // A ratio chosen by hand replaces the ratio a print format implies.
    if (printMode && patch.aspectRatio !== undefined) changePrintFormat('custom')
  }

  const {
    editorRef,
    fileInputRef,
    imageRefs,
    collectionRefs,
    collections,
    addImageRef,
    removeImageRef,
    removeCollectionRef,
    clearRefs,
    insertChipAtCursor,
    insertCollectionChipAtCursor,
    getPromptText,
    promptText,
    setDraftContent,
    buildAttachments,
    mentionItems,
    showMentionPopup,
    handleMentionKeyDown,
    handleEditorInput,
    handleEditorPaste,
    handleFileSelect,
    handleImageDrop,
  } = useMentionEditor()

  const dragCountRef = useRef(0)

  const { generate } = useImageGeneration()
  const falApiKey = useSettingsStore((s) => s.falApiKey)
  const busy = useGalleryStore((state) => state.images.some((image) => image.isLoading))
  const hydrated = useSettingsStore((s) => s.hydrated)
  const defaultsHydrated = useRef(useSettingsStore.getState().hydrated)
  useEffect(() => {
    if (!hydrated || defaultsHydrated.current) return
    defaultsHydrated.current = true
    const saved = useSettingsStore.getState()
    setSettings(initialComposerSettings(mode))
    if (printMode) { setPrintFormat(saved.defaultPrintFormat); setPrintStyle(saved.defaultPrintStyle); setPrintMetaPrompt(saved.printPrompt) }
  }, [hydrated, mode, printMode])
  // The active style lives in its store: the styles sheet and MCP choose it there, every composer appends its suffix.
  const activePreset = usePresetsStore((s) => s.presets.find(preset => preset.id === s.activePresetId))
  const activeMetaPromptId = useThumbnailMetaPromptsStore((s) => s.activeId)
  const activeProjectId = useThumbnailProjectsStore((s) => s.activeProjectId)
  const projects = useThumbnailProjectsStore((s) => s.projects)
  const activeProject = thumbnailMode && activeProjectId
    ? projects.find((p) => p.id === activeProjectId) ?? null
    : null

  // ── What the request is sent with ─────────────────────────────────

  const vector = settings.result === 'vector'
  const printOutput = printMode ? preparePrintFormat(printFormat, settings) : undefined
  const projectVideoUrl = activeProject?.videoUrl?.trim() ?? ''
  const effective: ComposerSettings = {
    ...settings,
    aspectRatio: thumbnailMode ? THUMBNAIL_ASPECT_RATIO : printOutput?.aspectRatio ?? settings.aspectRatio,
    resolution: thumbnailMode ? THUMBNAIL_RESOLUTION : printOutput?.resolution ?? settings.resolution,
    webSearch: !vector && settings.webSearch,
    imageSearch: !vector && settings.imageSearch,
    videoUrl: vector ? '' : settings.videoUrl || projectVideoUrl,
    pdfUrl: vector ? '' : settings.pdfUrl,
  }
  const followUpActive = !!thumbnailMode && !vector && thumbnailFollowUp === 'layers'
  const referenceCount = imageRefs.length + collectionRefs.reduce((sum, c) => sum + c.images.length, 0)
  const estimatedCostUsd = estimateComposerCost(effective, referenceCount)
  const followUpCostUsd = estimateLayersFollowUpCost(settings.imageCount)
  const contextInvalid = [effective.videoUrl, effective.pdfUrl].some(value => value !== '' && !isContextSource(value))

  /** The prompts exactly as a submission sends them; the live draft reports the same. */
  const composeRequest = (text: string) => {
    const finalPrompt = activePreset ? `${text}, ${activePreset.suffix}` : text
    const hasRefs = imageRefs.length > 0 || collectionRefs.length > 0
    const project = thumbnailMode ? useThumbnailProjectsStore.getState().getActiveProject() : null
    const systemPrompt = thumbnailMode
      ? buildThumbnailSystemPrompt({
          style: thumbnailStyle, thumbnailCompositing, vector, separable: followUpActive,
          // Rides along automatically — identity preservation whenever references exist.
          faceFidelity: hasRefs,
          videoTitle: project?.title,
          videoAngle: project?.angle,
          customMetaPrompt: useThumbnailMetaPromptsStore.getState().getActiveText(),
        })
      : logoMode
        ? buildLogoSystemPrompt({ style: logoStyle, vector, transparent: settings.result === 'transparent', hasReferences: hasRefs })
        : printMode
          ? buildPrintSystemPrompt({ format: printFormat, style: printStyle, hasReferences: hasRefs, customMetaPrompt: printMetaPrompt, vector })
          : undefined
    const apiPrompt = canvasContext ? buildCanvasPrompt(finalPrompt, hasRefs) : printMode ? buildPrintArtworkPrompt(finalPrompt) : undefined
    return { finalPrompt, systemPrompt, apiPrompt, project, hasRefs }
  }

  // Consume pending crop references from the crop store
  const pendingCropRef = useCropStore((s) => s.pendingRef)
  const consumePendingRef = useCropStore((s) => s.consumePendingRef)

  useEffect(() => {
    if (pendingCropRef) {
      const ref = consumePendingRef()
      if (ref) addImageRef(ref.base64, ref.name)
    }
  }, [pendingCropRef, consumePendingRef, addImageRef])

  // Consume pending reuse (from "Reuse Prompt" in lightbox)
  const pendingReuse = useCropStore((s) => s.pendingReuse)
  const consumePendingReuse = useCropStore((s) => s.consumePendingReuse)

  const [referenceLoading, setReferenceLoading] = useState(false)
  const [referenceError, setReferenceError] = useState<string | null>(null)
  const referenceLoadVersion = useRef(0)
  const lastReuseRef = useRef<typeof pendingReuse>(null)

  useEffect(() => {
    if (!pendingReuse) return
    const reuse = consumePendingReuse()
    if (!reuse) return
    lastReuseRef.current = reuse
    if (thumbnailMode) {
      if (reuse.thumbnailStyle) setThumbnailStyle(reuse.thumbnailStyle)
    }
    if (printMode && reuse.isPrint) {
      setPrintFormat(reuse.printFormat ?? DEFAULT_PRINT_FORMAT); setPrintStyle(reuse.printStyle ?? DEFAULT_PRINT_STYLE); setPrintMetaPrompt(reuse.printMetaPrompt ?? '')
    }
    const version = ++referenceLoadVersion.current
    setReferenceError(null)
    setReferenceLoading(true)
    setProblem(undefined)
    // Show the incoming prompt immediately, but never submit before its source loads.
    setDraftContent({ prompt: reuse.prompt, images: [], collections: [] })
    setSettings(current => ({
      ...current,
      ...(fields.format && reuse.aspectRatio ? { aspectRatio: resolveAspectRatio(reuse.aspectRatio) } : {}),
      ...(fields.format && reuse.resolution ? { resolution: resolveResolution(reuse.resolution) } : {}),
      result: resultOfRequest(mode, reuse),
      thinkingLevel: reuse.thinkingLevel ?? useSettingsStore.getState().defaultThinkingLevel,
      seed: reuse.seed,
    }))
    const collectionNames = [...new Set([...reuse.prompt.matchAll(/\[@([^\]]+)\]/g)].map(match => match[1]))]
    const nextCollections: CollectionRef[] = collectionNames.flatMap(name => {
      const collection = collections.find(item => item.name === name)
      return collection ? [{ id: crypto.randomUUID(), collectionId: collection.id, name: collection.name,
        thumbnail: collection.images[0] || '', images: collection.images }] : []
    })
    const references = getReuseImageReferences({ prompt: reuse.prompt, attachments: reuse.attachmentFilePaths, labeledAttachments: reuse.labeledAttachments })
    void (async () => {
      try {
        if (thumbnailMode && reuse.thumbnailCompositing !== undefined) await saveThumbnailSetting('thumbnailCompositing', reuse.thumbnailCompositing)
        const images = await Promise.all(references.map(async ({ source: path, name }) => {
          // References are embedded snapshots within a session and internal
          // files once a history has been loaded. Both are valid sources.
          const result = path.startsWith('data:image/')
            ? { success: true, base64DataUrl: path }
            : await window.api.readImage(path)
          if (!result.success || !result.base64DataUrl) throw new Error(`Referenz „${name}“ konnte nicht geladen werden.`)
          return { id: crypto.randomUUID(), name, base64: await compressImage(result.base64DataUrl, 1000, 0.75, reuse.background === 'transparent' ? 'png' : 'jpeg') }
        }))
        if (referenceLoadVersion.current !== version) return
        setDraftContent({ prompt: reuse.prompt, images, collections: nextCollections })
        setReferenceLoading(false)
      } catch (error) {
        if (referenceLoadVersion.current !== version) return
        logger.error('PromptBar', 'Failed to load reuse attachment', error)
        setReferenceError('Das Ausgangsbild konnte nicht geladen werden. Prüfe, ob die Datei noch verfügbar ist, und versuche es erneut.')
        setReferenceLoading(false)
      }
    })()
  }, [pendingReuse, consumePendingReuse, collections, setDraftContent, thumbnailMode, printMode, mode, fields])

  // ── Submit ────────────────────────────────────────────────────────

  /** Starts the request and returns its gallery job ids; nothing while the draft is not ready. */
  const submit = async (): Promise<string[] | undefined> => {
    const text = getPromptText()
    if (!text || !falApiKey || referenceLoading || referenceError) return
    if (contextInvalid) return

    const { attachments, labeledAttachments } = await buildAttachments()
    const { finalPrompt, systemPrompt, apiPrompt, project, hasRefs } = composeRequest(text)

    let canvasSketchPath: string | undefined
    if (canvasContext) {
      const canvasBase64 = canvasContext.getCanvasBase64()
      if (!canvasBase64) return
      const sketch = await prepareCanvasSketch(canvasBase64)
      canvasSketchPath = sketch.canvasSketchPath
      attachments.unshift(sketch.compressedCanvas)
      labeledAttachments.unshift({ label: CANVAS_SKETCH_REFERENCE_LABEL, images: [sketch.compressedCanvas] })
    }

    const jobIds = generate({
      prompt: canvasContext ? `Canvas: ${text}` : finalPrompt,
      apiPrompt,
      systemPrompt,
      ...resultRequest(mode, settings.result),
      aspectRatio: effective.aspectRatio,
      resolution: effective.resolution,
      imageCount: settings.imageCount,
      attachments: attachments.length > 0 ? attachments : undefined,
      labeledAttachments: labeledAttachments.length > 0 ? labeledAttachments : undefined,
      seed: settings.seed,
      thinkingLevel: settings.thinkingLevel,
      ...(vector ? {} : {
        webSearch: effective.webSearch || undefined,
        imageSearch: effective.imageSearch || undefined,
        videoUrl: effective.videoUrl || undefined,
        pdfUrl: effective.pdfUrl || undefined,
      }),
      canvasSketchPath,
      projectId: thumbnailMode ? project?.id : undefined,
      thumbnailStyle: thumbnailMode ? thumbnailStyle : undefined,
      thumbnailCompositing: thumbnailMode ? thumbnailCompositing : undefined,
      faceFidelity: thumbnailMode ? hasRefs : undefined,
      followUp: followUpActive ? 'layers' : undefined,
      isPrint: printMode || undefined,
      printFormat: printMode ? printFormat : undefined,
      printStyle: printMode ? printStyle : undefined,
      printMetaPrompt: printMode ? printMetaPrompt : undefined,
      isLogo: logoMode || undefined,
      logoStyle: logoMode ? logoStyle : undefined,
    })

    if (canvasContext) canvasContext.onClose()
    return jobIds
  }

  const handleSubmit = () => {
    setProblem(undefined)
    void submit().catch((error) => {
      logger.error('PromptBar', 'Submission failed', error)
      setProblem(error instanceof Error ? error.message : 'Die Generierung konnte nicht gestartet werden.')
    })
  }

  const ready = !!promptText && !!falApiKey && !referenceLoading && !referenceError && !contextInvalid

  useLiveDraft({
    mode,
    read: () => {
      const text = getPromptText()
      const { finalPrompt, systemPrompt, apiPrompt, project } = composeRequest(text)
      return {
        mode,
        prompt: text,
        aspectRatio: effective.aspectRatio,
        resolution: effective.resolution,
        imageCount: settings.imageCount,
        thinkingLevel: settings.thinkingLevel,
        result: settings.result,
        webSearch: effective.webSearch,
        imageSearch: effective.imageSearch,
        videoUrl: effective.videoUrl || null,
        videoUrlSource: !effective.videoUrl ? null : settings.videoUrl ? 'draft' : 'project',
        pdfUrl: effective.pdfUrl || null,
        seed: settings.seed ?? null,
        thumbnailStyle: thumbnailMode ? thumbnailStyle : undefined,
        thumbnailCompositing: thumbnailMode ? thumbnailCompositing : undefined,
        thumbnailFollowUp: thumbnailMode ? thumbnailFollowUp : undefined,
        followUp: followUpActive ? { id: 'layers', billing: 'A second, separately billed layers job runs on every finished thumbnail.', estimatedCostUsd: followUpCostUsd, costBasis: 'list-price-estimate' } : null,
        printFormat: printMode ? printFormat : undefined,
        printStyle: printMode ? printStyle : undefined,
        printMetaPrompt: printMode ? printMetaPrompt : undefined,
        logoStyle: logoMode ? logoStyle : undefined,
        references: imageRefs.map(ref => ({ id: ref.id, name: ref.name, promptReference: imageMention(ref.name), mimeType: /^data:([^;]+)/.exec(ref.base64)?.[1] })),
        collections: collectionRefs.map(ref => ({ id: ref.id, collectionId: ref.collectionId, name: ref.name, promptReference: collectionMention(ref.name), imageCount: ref.images.length })),
        activePreset: activePreset ? { id: activePreset.id, name: activePreset.name, suffix: activePreset.suffix } : null,
        finalPrompt,
        apiPrompt: apiPrompt ?? finalPrompt,
        systemPrompt,
        project,
        activeMetaPromptId: thumbnailMode ? activeMetaPromptId : undefined,
        estimatedCostUsd,
        costBasis: 'list-price-estimate',
        capabilities: {
          model: MODEL.id,
          editableFields: draftFieldsFor(mode, vector),
          aspectRatios: fields.format ? MODEL.aspectRatios : [THUMBNAIL_ASPECT_RATIO],
          resolutions: fields.format ? MODEL.resolutions : [THUMBNAIL_RESOLUTION],
          thinkingLevels: MODEL.thinkingLevels,
          results: fields.results,
          maxImagesPerRequest: MODEL.maxImagesPerRequest,
          maxReferenceImages: MODEL.maxReferenceImages,
          maxContextFileBytes: MODEL.maxContextFileBytes,
        },
        ready,
        referenceLoadStatus: referenceLoading ? 'loading' : referenceError ? 'error' : 'ready',
        referenceError,
        contextRequirement: canvasContext ? 'Canvas must contain a sketch' : undefined,
      }
    },
    update: async patch => {
      const result = patch.result === undefined ? settings.result : oneOf(patch.result, fields.results, 'result')
      if (result === 'vector') {
        const rasterOnly = (['webSearch', 'imageSearch', 'videoUrl', 'pdfUrl'] as const).filter(key => patch[key] !== undefined)
        if (rasterOnly.length) throw new Error(`${rasterOnly.join(', ')} ${rasterOnly.length === 1 ? 'is' : 'are'} not available while result is "vector" (layered SVG). Set result to "image" or "transparent" to use ${rasterOnly.length === 1 ? 'it' : 'them'}.`)
      }
      rejectDraftFields(patch, draftFieldsFor(mode, result === 'vector'))
      const next: Partial<ComposerSettings> = { result }
      if (patch.aspectRatio !== undefined) next.aspectRatio = oneOf(patch.aspectRatio, ASPECT_RATIOS, 'aspectRatio')
      if (patch.resolution !== undefined) next.resolution = oneOf(patch.resolution, RESOLUTIONS, 'resolution')
      if (patch.thinkingLevel !== undefined) next.thinkingLevel = oneOf(patch.thinkingLevel, THINKING_LEVELS, 'thinkingLevel')
      if (patch.imageCount !== undefined) {
        if (!Number.isInteger(patch.imageCount) || patch.imageCount < 1 || patch.imageCount > MODEL.maxImagesPerRequest) throw new Error(`imageCount must be an integer from 1 to ${MODEL.maxImagesPerRequest}.`)
        next.imageCount = patch.imageCount
      }
      if (patch.seed !== undefined && patch.clearSeed) throw new Error('Specify seed or clearSeed, not both.')
      if (patch.seed !== undefined) {
        if (!Number.isInteger(patch.seed) || patch.seed < 0 || patch.seed > MAX_SEED) throw new Error(`seed must be an integer from 0 to ${MAX_SEED}.`)
        next.seed = patch.seed
      }
      if (patch.clearSeed) next.seed = undefined
      if (patch.webSearch !== undefined) next.webSearch = patch.webSearch
      if (patch.imageSearch !== undefined) next.imageSearch = patch.imageSearch
      if (patch.videoUrl !== undefined) next.videoUrl = contextSource(patch.videoUrl, 'videoUrl')
      if (patch.pdfUrl !== undefined) next.pdfUrl = contextSource(patch.pdfUrl, 'pdfUrl')
      if (patch.thumbnailStyle !== undefined) oneOf(patch.thumbnailStyle, THUMBNAIL_STYLES.map(item => item.id), 'thumbnailStyle')
      if (patch.thumbnailFollowUp !== undefined) oneOf(patch.thumbnailFollowUp, THUMBNAIL_FOLLOW_UPS.map(item => item.id), 'thumbnailFollowUp')
      if (patch.logoStyle !== undefined) oneOf(patch.logoStyle, LOGO_STYLES.map(item => item.id), 'logoStyle')
      if (patch.printFormat !== undefined) oneOf(patch.printFormat, PRINT_FORMATS.map(item => item.id), 'printFormat')
      if (patch.printStyle !== undefined) oneOf(patch.printStyle, PRINT_STYLES.map(item => item.id), 'printStyle')
      // Resolve every reference before changing any UI state.
      const nextImages = patch.references === undefined ? undefined : await Promise.all(patch.references.map(async (source, index) => ({ id: crypto.randomUUID(), name: `Image ${index + 1}`, base64: await compressImage(await resolveDraftReference(source)) })))
      const nextCollections = patch.collectionIds === undefined ? undefined : [...new Set(patch.collectionIds)].map(id => {
        const collection = collections.find(c => c.id === id)
        if (!collection) throw new Error(`Collection not found: ${id}`)
        return { id: crypto.randomUUID(), collectionId: id, name: collection.name, thumbnail: collection.images[0] || '', images: collection.images }
      })
      if (nextImages) {
        referenceLoadVersion.current++
        setReferenceLoading(false)
        setReferenceError(null)
      }
      if (patch.prompt !== undefined || nextImages || nextCollections) setDraftContent({ prompt: patch.prompt, images: nextImages, collections: nextCollections })
      setProblem(undefined)
      setSettings(current => ({ ...current, ...next }))
      if (patch.thumbnailCompositing !== undefined) await saveThumbnailSetting('thumbnailCompositing', patch.thumbnailCompositing)
      if (patch.thumbnailFollowUp !== undefined) await saveThumbnailSetting('thumbnailFollowUp', patch.thumbnailFollowUp)
      if (patch.thumbnailStyle !== undefined) setThumbnailStyle(patch.thumbnailStyle)
      if (patch.printFormat !== undefined) { setPrintFormat(patch.printFormat); await useSettingsStore.getState().setSetting('defaultPrintFormat', patch.printFormat) }
      if (patch.printStyle !== undefined) { setPrintStyle(patch.printStyle); await useSettingsStore.getState().setSetting('defaultPrintStyle', patch.printStyle) }
      if (patch.printMetaPrompt !== undefined) { setPrintMetaPrompt(patch.printMetaPrompt); await useSettingsStore.getState().setSetting('printPrompt', patch.printMetaPrompt) }
      if (printMode && patch.printFormat === undefined && patch.aspectRatio !== undefined) { setPrintFormat('custom'); await useSettingsStore.getState().setSetting('defaultPrintFormat', 'custom') }
      if (patch.logoStyle !== undefined) setLogoStyle(patch.logoStyle)
    },
    submit: () => {
      if (referenceLoading) throw new Error('The source image is still loading. Read get_draft again until referenceLoadStatus is ready.')
      if (referenceError) throw new Error(`${referenceError} Replace the reference with update_draft.references.`)
      return submit()
    },
    readReference: id => imageRefs.find(ref => ref.id === id)?.base64,
  })

  // ── Editor keyboard handling ──────────────────────────────────────

  const handleEditorKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      handleSubmit()
      return
    }
    if (handleMentionKeyDown(e)) return
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      document.execCommand('insertLineBreak')
    }
  }

  // ── Drag & drop ───────────────────────────────────────────────────

  const handleDragOver = useCallback((e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy' }, [])
  const handleDragEnter = useCallback((e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); dragCountRef.current++; setIsDragOver(true) }, [])
  const handleDragLeave = useCallback((e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); dragCountRef.current--; if (dragCountRef.current === 0) setIsDragOver(false) }, [])
  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(false)
    dragCountRef.current = 0
    await handleImageDrop(e)
  }, [handleImageDrop])

  // Prevent browser default drag behavior (opening files)
  useEffect(() => {
    const handler = (e: DragEvent) => e.preventDefault()
    document.addEventListener('dragover', handler)
    document.addEventListener('drop', handler)
    return () => {
      document.removeEventListener('dragover', handler)
      document.removeEventListener('drop', handler)
    }
  }, [])

  // ── Clear ─────────────────────────────────────────────────────────

  const clearPrompt = () => {
    referenceLoadVersion.current++
    setReferenceLoading(false)
    setReferenceError(null)
    setProblem(undefined)
    lastReuseRef.current = null
    clearRefs()
    // Seed and context files belong to the prompt that is being discarded.
    setSettings(current => ({ ...current, seed: undefined, videoUrl: '', pdfUrl: '' }))
  }

  // ── Render ────────────────────────────────────────────────────────

  const hasContent = !!promptText || imageRefs.length > 0 || collectionRefs.length > 0 || !!settings.videoUrl || !!settings.pdfUrl
  // Beyond the model's limit the references are merged into numbered collages
  // rather than dropped, which changes how the model sees them.
  const willCollage = referenceCount > MODEL.maxReferenceImages
  const isEmbeddedMode = !!canvasContext
  const editorPlaceholder = canvasContext
    ? 'Was soll aus deiner Skizze entstehen?'
    : thumbnailMode
      ? 'Deine Thumbnail-Idee: Motiv, Emotion und Situation …'
      : logoMode
        ? 'Beschreibe die Marke und dein Logo: „Kaffeerösterei, Bohne als Sonne …“'
        : printMode ? 'Was gestaltest du? Anlass, Zielgruppe und genaue Texte in „Anführungszeichen“ …'
        : 'Was möchtest du erschaffen? Beschreibe Motiv, Licht und Stil …'
  const modeTuneBadge = thumbnailMode
    ? [thumbnailStyle !== 'auto', followUpActive, !thumbnailCompositing, !!activeMetaPromptId].filter(Boolean).length
    : logoMode ? [logoStyle !== 'auto'].filter(Boolean).length : 0
  const notice = problem ?? (contextInvalid ? 'Der angehängte Video- oder PDF-Link ist weder ein Link noch ein Dateipfad.' : undefined)
  return (
    <div className={cn("shrink-0 flex flex-col items-center", isEmbeddedMode ? "px-6 pb-4 pt-3" : "px-6 pb-6 pt-3")}>
      <div className="w-full max-w-[860px] relative">
        <div className="prompt-shell">
        <Aura energy={busy ? 1 : 0} />
        <div
          className={cn('prompt-card studio-composer', isDragOver && 'drop-active')}
          onDragOver={handleDragOver}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {/* Drag overlay */}
          {isDragOver && (
            <div className="absolute inset-0 z-10 rounded-[30px] bg-accent-main/15 backdrop-blur-md flex items-center justify-center pointer-events-none">
              <div className="flex flex-col items-center gap-2">
                <Plus className="w-6 h-6 text-accent-main" />
                <span className="text-[13px] font-medium text-accent-main">Als Referenz hinzufügen</span>
              </div>
            </div>
          )}

          <div data-tune-slot />

          {/* ContentEditable editor */}
          <div className="flex items-start gap-3 px-6 pt-5 pb-3">
            <AttachMenu
              onPickImages={() => fileInputRef.current?.click()}
              onCollections={isEmbeddedMode ? undefined : onCollectionsClick}
              onCanvas={isEmbeddedMode || thumbnailMode || logoMode ? undefined : onCanvasClick}
              context={vector ? undefined : { videoUrl: settings.videoUrl, pdfUrl: settings.pdfUrl, onChange: changeSettings }}
            />
            <div
              ref={editorRef}
              role="textbox"
              aria-label="Bildbeschreibung"
              aria-multiline="true"
              contentEditable
              suppressContentEditableWarning
              onInput={handleEditorInput}
              onPaste={handleEditorPaste}
              onKeyDown={handleEditorKeyDown}
              data-placeholder={editorPlaceholder}
              className="prompt-editor flex-1 min-h-[52px] max-h-[160px] overflow-y-auto text-[17px] text-text-primary leading-relaxed outline-none pt-1.5"
            />
          </div>

          {notice && <p role="alert" className="animate-fade-up mx-5 mb-3 text-[13px] text-danger">{notice}</p>}
          {referenceLoading && <p role="status" className="px-5 pb-3 text-[13px] text-text-muted">Ausgangsbild wird geladen …</p>}
          {referenceError && <div role="alert" className="notice mx-5 mb-3">
            <p>{referenceError}</p>
            <button className="mt-2 text-accent-main underline underline-offset-4" onClick={() => {
              const reuse = lastReuseRef.current
              if (reuse) useCropStore.getState().setPendingReuse(reuse.prompt, reuse.attachmentFilePaths, reuse.negativePrompt, reuse.seed, reuse)
            }}>Erneut versuchen</button>
            <button className="mt-2 ml-4 text-text-secondary underline underline-offset-4" onClick={clearPrompt}>Eingabe verwerfen</button>
          </div>}

          {/* Attachments */}
          <AttachmentStrip
            imageRefs={imageRefs}
            collectionRefs={collectionRefs}
            onRemoveImage={removeImageRef}
            onRemoveCollection={removeCollectionRef}
            onAddMore={() => fileInputRef.current?.click()}
          />

          {(activePreset || effective.videoUrl || effective.pdfUrl) && <div className="flex flex-wrap gap-2 px-6 pb-3">
            {activePreset && <span className="token max-w-[260px]" title={`Stil: „${activePreset.suffix}“ wird an den Prompt angehängt`}>
              <Palette className="h-3.5 w-3.5 flex-none" /><span className="truncate">{activePreset.name}</span>
              <button type="button" aria-label={`Stil „${activePreset.name}“ entfernen`} onClick={() => usePresetsStore.getState().setActivePreset(null)}><X className="h-3 w-3" /></button>
            </span>}
            {settings.videoUrl && !vector ? <ContextToken source={settings.videoUrl} onRemove={() => changeSettings({ videoUrl: '' })} /> : effective.videoUrl ? <span className="token !pr-3 opacity-80" title="Das Modell sieht sich das Video des Projekts an">Projektvideo</span> : null}
            {effective.pdfUrl && <ContextToken source={effective.pdfUrl} onRemove={() => changeSettings({ pdfUrl: '' })} />}
          </div>}

          <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleFileSelect} />

          {/* Separator */}
          

          {/* @-mention popup */}
          {showMentionPopup && (
            <MentionPopup
              items={mentionItems}
              onSelectImage={insertChipAtCursor}
              onSelectCollection={insertCollectionChipAtCursor}
            />
          )}

          <ControlsRow
            mode={mode}
            settings={settings}
            effective={effective}
            onChange={changeSettings}
            tuneBadge={modeTuneBadge}
            tuneGroups={thumbnailMode ? (
              <ThumbnailControls
                style={thumbnailStyle}
                onStyleChange={setThumbnailStyle}
                followUp={thumbnailFollowUp}
                onFollowUpChange={value => { void changeThumbnailSetting('thumbnailFollowUp', value) }}
                followUpCostUsd={followUpCostUsd}
                vector={vector}
                compositing={thumbnailCompositing}
                onCompositingChange={value => { void changeThumbnailSetting('thumbnailCompositing', value) }}
                saveError={thumbnailSaveError?.message}
              />
            ) : logoMode ? (
              <LogoControls style={logoStyle} onStyleChange={setLogoStyle} />
            ) : printMode ? (
              <PrintControls format={printFormat} style={printStyle} metaPrompt={printMetaPrompt} onFormatChange={changePrintFormat} onStyleChange={changePrintStyle} onMetaPromptChange={changePrintMetaPrompt} aspectRatio={effective.aspectRatio} error={printSaveError} />
            ) : undefined}
            cost={hydrated && !!falApiKey ? (
              <CostEstimate costUsd={estimatedCostUsd} thinkingLevel={settings.thinkingLevel} followUp={followUpActive ? { label: 'Ebenen', costUsd: followUpCostUsd } : undefined} />
            ) : undefined}
            canSend={ready}
            hasContent={hasContent}
            onSubmit={handleSubmit}
            onClear={clearPrompt}
            onQueueClick={isEmbeddedMode ? undefined : onQueueClick}
          />
        </div>
        </div>

        {/* Hint - only show when not in embedded mode */}
        {!isEmbeddedMode && (
          <div className="flex flex-wrap justify-center mt-2.5 px-1 min-h-[18px]">
            <p className="text-[12px] text-text-muted">
              {hydrated && !falApiKey ? (
                <button onClick={onSettingsClick} className="text-danger/80 hover:text-danger transition-colors cursor-pointer">
                  fal.ai API-Schlüssel fehlt · Einstellungen öffnen
                </button>
              ) : (
                <>
                  {willCollage && (
                    <>
                      <span className="text-text-secondary">
                        {referenceCount} Referenzen · ab {MODEL.maxReferenceImages + 1} Bildern werden nummerierte Collagen erstellt
                      </span>
                    </>
                  )}
                </>
              )}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
