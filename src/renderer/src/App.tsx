import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { X } from 'lucide-react'
import { getLiveDraft } from './automation/live-drafts'
import { useAutomationBridge } from './automation/useAutomationBridge'
import { useSettingsStore } from './stores/settings-store'
import { useGalleryStore, type GalleryImage, toDisplayUrl } from './stores/gallery-store'
import { useCollectionsStore } from './stores/collections-store'
import { useWorkspaceStore } from './stores/workspace-store'
import { useCropStore } from './stores/crop-store'
import { usePresetsStore } from './stores/presets-store'
import { useQueueStore } from './stores/queue-store'
import { useLayerStackStore } from './stores/layer-stack-store'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { ErrorBoundary } from './components/shared/ErrorBoundary'
import { MainContent, type AppMode } from './components/layout/MainContent'
import { TopBar, SECTION_LABELS, type StudioSection } from './components/layout/TopBar'
import { SettingsDialog } from './components/shared/SettingsDialog'
import { CropModal } from './components/shared/CropModal'
import { CollectionsDialog } from './components/collections/CollectionsDialog'
import { PresetsDialog } from './components/presets/PresetsDialog'
import { ShortcutsHelp } from './components/shared/ShortcutsHelp'
import { ImageCompare } from './components/shared/ImageCompare'
import { QueuePanel } from './components/queue/QueuePanel'
import { CanvasModal } from './components/canvas/CanvasModal'
import { Workbench } from './components/workbench/Workbench'
import { useCanvasStore } from './stores/canvas-store'
import { ThumbnailPreviewModal } from './components/thumbnail/ThumbnailPreviewModal'
import { useThumbnailProjectsStore } from './stores/thumbnail-projects-store'
import { useThumbnailMetaPromptsStore } from './stores/thumbnail-meta-prompts-store'
import { useUiRecentsStore } from './stores/ui-recents-store'
import { useGalleryFilterStore } from './stores/gallery-filter-store'
import { ProjectsPage } from './components/workspace/ProjectsPage'
import { prepareImageVariant } from './lib/studio-actions'
import { WORKBENCH_TOOLS, type WorkbenchTool } from './lib/workbench'
import { logger } from './lib/logger'
import { installTilt } from './lib/tilt'
import { useDismissOnEscape } from './components/input/useDismissOnEscape'
import { FluidField } from './components/shared/FluidField'
import { LiquidFilter } from './components/shared/LiquidTabs'
import { MediaImport } from './components/shared/MediaImport'

interface PreviewState { images: GalleryImage[]; index: number }
const SHEETS: readonly StudioSection[] = ['references', 'styles', 'projects', 'activity', 'settings']
const MODES: readonly AppMode[] = ['image', 'thumbnail', 'logo', 'print']
const isMode = (target: string): target is AppMode => (MODES as readonly string[]).includes(target)
const modeOf = (image: GalleryImage): AppMode => image.isPrint ? 'print' : image.isLogo ? 'logo' : image.thumbnailStyle != null || image.projectId ? 'thumbnail' : 'image'
const message = (error: unknown, fallback: string): string => error instanceof Error ? error.message : fallback

export default function App() {
  const [ready, setReady] = useState(false)
  const [startupError, setStartupError] = useState<string | null>(null)
  const [pendingCollection, setPendingCollection] = useState<string | null>(null)
  const hydration = useRef<Promise<void> | null>(null)
  const [section, setSection] = useState<StudioSection>('image')
  const [settingsVisited, setSettingsVisited] = useState(false)
  useEffect(installTilt, [])
  useEffect(() => { if (section === 'settings') setSettingsVisited(true) }, [section])
  const [mode, setMode] = useState<AppMode>('image')
  const [workbench, setWorkbench] = useState<{ imageId: string; tool: WorkbenchTool } | null>(null)
  const workbenchRef = useRef(workbench)
  workbenchRef.current = workbench
  const [crop, setCrop] = useState<{ imageId: string; filePath: string } | null>(null)
  const [compare, setCompare] = useState<[GalleryImage, GalleryImage] | null>(null)
  const [thumbnailPreview, setThumbnailPreview] = useState<PreviewState | null>(null)
  const [shortcuts, setShortcuts] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const galleryImages = useGalleryStore(s => s.images)
  const canvasOpen = useCanvasStore(s => s.isOpen)
  const workspaceId = useWorkspaceStore(s => s.activeWorkspaceId)
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const projectId = useThumbnailProjectsStore(s => s.activeProjectId)
  const projects = useThumbnailProjectsStore(s => s.projects)

  useEffect(() => {
    setThumbnailPreview(state => {
      if (!state) return null
      const currentId = state.images[state.index]?.id
      const live = new Map(galleryImages.map(image => [image.id, image]))
      const images = state.images.flatMap(image => { const item = live.get(image.id); return item ? [item] : [] })
      if (!images.length) return null
      const currentIndex = images.findIndex(image => image.id === currentId)
      const index = currentIndex < 0 ? Math.min(state.index, images.length - 1) : currentIndex
      if (index === state.index && images.length === state.images.length && images.every((image, i) => image === state.images[i])) return state
      return { images, index }
    })
  }, [galleryImages])

  useEffect(() => {
    let cancelled = false
    hydration.current ??= window.api.migrate().then(async (result) => {
      if (!result.success) throw new Error(result.error || 'Der gespeicherte Verlauf konnte nicht vorbereitet werden.')
      await Promise.all([useSettingsStore.getState().hydrate(), useGalleryStore.getState().loadFromDisk(), useCollectionsStore.getState().loadFromDisk(), useWorkspaceStore.getState().loadFromDisk(), usePresetsStore.getState().loadFromDisk(), useQueueStore.getState().loadFromDisk(), useThumbnailProjectsStore.getState().loadFromDisk(), useThumbnailMetaPromptsStore.getState().loadFromDisk(), useUiRecentsStore.getState().loadFromDisk(), useLayerStackStore.getState().loadFromDisk()])
    })
    void hydration.current.then(() => { if (!cancelled) { setReady(true); if (!useSettingsStore.getState().falApiKey) setSection('settings') } }).catch(err => { logger.error('App', 'Startup failed', err); if (!cancelled) setStartupError(message(err, 'Der Verlauf konnte nicht geladen werden.')) })
    return () => { cancelled = true }
  }, [])

  const navigateSection = (target: StudioSection) => { setSection(target); if (isMode(target)) setMode(target) }
  const navigateOverview = (target: StudioSection) => {
    if (target === 'thumbnail') useThumbnailProjectsStore.getState().setActiveProject(null)
    else if (isMode(target) || target === 'library') useWorkspaceStore.getState().setActiveWorkspace(null)
    if (isMode(target) || target === 'library') useGalleryFilterStore.getState().clearFilters()
    navigateSection(target)
  }
  const selectWorkspace = (id: string | null) => { useWorkspaceStore.getState().setActiveWorkspace(id); if (id) useUiRecentsStore.getState().bumpWorkspace(id); useGalleryFilterStore.getState().clearFilters(); navigateSection('image') }
  const selectProject = (id: string | null) => { useThumbnailProjectsStore.getState().setActiveProject(id); if (id) useUiRecentsStore.getState().bumpProject(id); useGalleryFilterStore.getState().clearFilters(); navigateSection('thumbnail') }
  useEffect(() => {
    if (!pendingCollection) return
    const draft = getLiveDraft(mode)
    const attached = (draft.read().collections as Array<{ collectionId: string }> | undefined) ?? []
    void draft.update({ collectionIds: [...new Set([...attached.map(c => c.collectionId), pendingCollection])] }).catch(err => setError(message(err, 'Referenz konnte nicht hinzugefügt werden.')))
    setPendingCollection(null)
  }, [pendingCollection, mode])

  /** Views change as one motion: the picture that is in both travels between them. Resolves once the change is applied. */
  const morph = (change: () => void): Promise<void> => {
    if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { change(); return Promise.resolve() }
    const transition = document.startViewTransition(() => flushSync(change))
    // A newer change skips a running transition: its motion is dropped, the change itself still applies.
    transition.ready.catch(error => logger.debug('App', 'View transition skipped', error))
    return transition.updateCallbackDone
  }
  const openWorkbench = (imageId: string, tool: WorkbenchTool = 'view'): Promise<void> => {
    if (!useGalleryStore.getState().images.some(image => image.id === imageId)) throw new Error('Das Bild wurde nicht gefunden.')
    // Inside the open editor nothing travels from the wall: the picture or the tool simply changes.
    if (workbenchRef.current) { flushSync(() => { setWorkbench({ imageId, tool }); setThumbnailPreview(null) }); return Promise.resolve() }
    const card = document.querySelector<HTMLElement>(`[data-media-id="${CSS.escape(imageId)}"] img`)
    if (card) card.style.viewTransitionName = 'picture'
    return morph(() => { if (card) card.style.viewTransitionName = ''; setWorkbench({ imageId, tool }); setThumbnailPreview(null) })
  }
  const closeWorkbench = useCallback(() => {
    const imageId = workbenchRef.current?.imageId
    void morph(() => {
      setWorkbench(null)
      const card = imageId ? document.querySelector<HTMLElement>(`[data-media-id="${CSS.escape(imageId)}"] img`) : null
      if (card) { card.style.viewTransitionName = 'picture'; requestAnimationFrame(() => requestAnimationFrame(() => { card.style.viewTransitionName = '' })) }
    })
  }, [])
  const createVariant = (id: string) => {
    prepareImageVariant(id)
    const image = useGalleryStore.getState().images.find(i => i.id === id)
    navigateSection(image?.isPrint ? 'print' : 'image')
    setThumbnailPreview(null); setWorkbench(null)
  }
  const safeVariant = (id: string) => { try { createVariant(id) } catch (err) { setError(message(err, 'Variante konnte nicht vorbereitet werden.')) } }
  const reusePrompt = (image: GalleryImage) => {
    const options = image.generationOptions
    useCropStore.getState().setPendingReuse(image.prompt, image.attachments, image.negativePrompt, image.seed, {
      labeledAttachments: options?.labeledAttachments,
      thumbnailStyle: image.thumbnailStyle as import('../../shared/thumbnail-prompt').ThumbnailStyle | undefined,
      thumbnailCompositing: image.thumbnailCompositing,
      isPrint: image.isPrint, printFormat: image.printFormat, printStyle: image.printStyle, printMetaPrompt: image.printMetaPrompt,
      aspectRatio: image.aspectRatio, resolution: image.resolution,
      background: image.hasAlpha ? 'transparent' : options?.background,
      thinkingLevel: options?.thinkingLevel, output: options?.output,
    })
    setWorkbench(null)
    navigateSection(modeOf(image))
  }
  const openCrop = (imageId: string, filePath: string) => { setCrop({ imageId, filePath }); setWorkbench(null) }
  const openCompare = (image: GalleryImage) => {
    const images = useGalleryStore.getState().images
    let parent = images.find(i => i.id === image.parentImageId) ?? images.find(i => i.id === image.inpaintSourceId)
    if (!parent && image.attachments?.length) parent = images.find(i => i.filePath === image.attachments![0] && i.id !== image.id)
    if (!parent && image.canvasSketchPath) parent = { id: `canvas-sketch-${image.id}`, filePath: image.canvasSketchPath, prompt: 'Ursprüngliche Skizze', aspectRatio: image.aspectRatio, resolution: image.resolution, timestamp: image.timestamp, model: 'sketch' }
    if (!parent) throw new Error('Für dieses Bild ist kein Ausgangsbild zum Vergleichen gespeichert.')
    setCompare([parent, image]); setWorkbench(null)
  }
  const closePanels = () => { setWorkbench(null); setCrop(null); setCompare(null); setThumbnailPreview(null); setShortcuts(false); useCanvasStore.getState().close(); setSection(mode) }

  useAutomationBridge(ready, {
    getView: () => ({ mode, section, workbenchImageId: workbench?.imageId, workbenchTool: workbench?.tool, settingsOpen: section === 'settings', collectionsOpen: section === 'references', presetsOpen: section === 'styles', queueOpen: section === 'activity', canvasOpen, cropImageId: crop?.imageId, thumbnailPreviewImageId: thumbnailPreview?.images[thumbnailPreview.index]?.id }),
    navigate: async (target, id, tool) => {
      const aliases: Record<string, StudioSection> = { collections: 'references', presets: 'styles', queue: 'activity' }
      if (target === 'workspace') selectWorkspace(id || null)
      else if (target === 'project') selectProject(id || null)
      else if (isMode(target)) navigateOverview(target)
      else if (aliases[target]) navigateSection(aliases[target])
      else if (['library', 'references', 'styles', 'projects', 'activity', 'settings'].includes(target)) navigateOverview(target as StudioSection)
      else if (target === 'canvas') useCanvasStore.getState().open()
      else if (target === 'close_panels') closePanels()
      else if (target === 'workbench' && id) {
        if (tool !== undefined && !WORKBENCH_TOOLS.includes(tool)) throw new Error(`Unknown workbench tool. Choose one of: ${WORKBENCH_TOOLS.join(', ')}.`)
        await openWorkbench(id, tool)
      } else if (['crop', 'compare', 'reuse_prompt', 'create_variant'].includes(target) && id) {
        const image = useGalleryStore.getState().images.find(i => i.id === id)
        if (!image?.filePath || image.isLoading || image.error) throw new Error('Ein fertig erstelltes Bild ist erforderlich.')
        if (target === 'crop') openCrop(image.id, image.filePath)
        if (target === 'compare') openCompare(image)
        if (target === 'reuse_prompt') reusePrompt(image)
        if (target === 'create_variant') createVariant(id)
      } else if (target === 'thumbnail_preview' && id) {
        const previews = useGalleryStore.getState().images.filter(i => !i.isLoading && !i.error && !!i.filePath)
        const index = previews.findIndex(i => i.id === id)
        if (index < 0) throw new Error('Die Thumbnail-Vorschau benötigt ein fertig erstelltes Bild.')
        setThumbnailPreview({ images: previews, index })
      } else throw new Error(`Unknown navigation target "${target}"${id ? '' : ' or missing image id'}.`)
    },
  })
  useKeyboardShortcuts({ focusSearch: () => document.getElementById('studio-search')?.focus(), focusPromptBar: () => { setSection(mode); requestAnimationFrame(() => document.querySelector<HTMLElement>('.prompt-editor')?.focus()) }, toggleFavoritesFilter: () => useGalleryFilterStore.getState().setFavoritesOnly(!useGalleryFilterStore.getState().favoritesOnly), showShortcutsHelp: () => setShortcuts(v => !v) })
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); document.getElementById('studio-search')?.focus() }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); setSection('projects') }
    }
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [])

  const galleryVisible = isMode(section) || section === 'library'
  const context = section === 'thumbnail' ? projects.find(p => p.id === projectId)?.title : isMode(section) ? workspaces.find(w => w.id === workspaceId)?.name : undefined
  const guarded = <T extends unknown[]>(action: (...args: T) => void, fallback: string) => (...args: T) => { try { action(...args) } catch (err) { setError(message(err, fallback)) } }

  const leaveContext = () => navigateOverview(isMode(section) ? section : mode)
  const working = galleryImages.some(image => image.isLoading)
  const sheet = SHEETS.includes(section)
  useDismissOnEscape(sheet, () => setSection(mode))
  const openSafely = guarded(openWorkbench, 'Das Bild konnte nicht geöffnet werden.')

  if (!ready) return <div className="app-shell items-center justify-center"><div className="ambient" /><div className="max-w-lg p-8 text-center" role={startupError ? 'alert' : 'status'}><h1 className="text-4xl font-semibold tracking-tight">{startupError ? 'Der Verlauf konnte nicht geladen werden' : 'ImageStudio'}</h1><p className="mt-4 text-sm text-text-secondary">{startupError || 'Bilder und Referenzen werden vorbereitet …'}</p>{startupError && <button className="btn-primary mt-6" onClick={() => window.location.reload()}>Erneut versuchen</button>}</div></div>
  return <ErrorBoundary><div className="app-shell">
    <div className="ambient" aria-hidden="true"><FluidField energy={working ? 1 : 0} /></div>
    <TopBar section={section} context={context} onNavigate={navigateOverview} onLeaveContext={leaveContext} onSearch={() => { if (!galleryVisible) navigateSection('library') }} onImport={() => setImporting(true)} />
    <MediaImport open={importing} onClose={() => setImporting(false)} importMode={mode === 'print' && section === 'print' ? 'print' : undefined} onImported={kind => { useGalleryFilterStore.getState().clearFilters(); navigateSection(kind) }} />
    <LiquidFilter />
    <div className="studio-workarea">
      {/* The wall and the draft stay mounted under a sheet; opening one never discards typed text. */}
      <div className="min-h-0 flex-1 flex flex-col"><MainContent mode={mode} library={section === 'library'} onImageClick={(images, index) => openSafely(images[index].id)} onSettingsClick={() => navigateSection('settings')} onCollectionsClick={() => navigateSection('references')} onCreateVariant={safeVariant} onCropImage={openCrop} onQueueClick={() => navigateSection('activity')} onCanvasClick={() => useCanvasStore.getState().open()} onPreviewThumbnail={(images, index) => setThumbnailPreview({ images, index })} /></div>
      {sheet && <button type="button" className="sheet-scrim cursor-default" aria-label={`${SECTION_LABELS[section]} schließen`} onClick={() => setSection(mode)} />}
      {sheet && <div className="sheet-grip drag-region" aria-hidden="true" />}
      {(settingsVisited || sheet) && <section className="sheet" style={{ display: sheet ? undefined : 'none' }} aria-label={sheet ? SECTION_LABELS[section] : undefined} key={section === 'settings' || !sheet ? 'settings' : section}>
        <button type="button" className="round-btn sheet-close" aria-label="Schließen" onClick={() => setSection(mode)}><X className="h-5 w-5" /></button>
        {section === 'references' && <CollectionsDialog onUseCollection={id => { navigateSection(mode); setPendingCollection(id) }} />}
        {section === 'styles' && <PresetsDialog onUsePreset={id => { usePresetsStore.getState().setActivePreset(id); navigateSection('image') }} />}
        {section === 'activity' && <QueuePanel onOpenImage={id => { setSection(mode); openSafely(id) }} />}
        {settingsVisited && <div className="h-full min-h-0" style={{ display: section === 'settings' ? undefined : 'none' }}><SettingsDialog /></div>}
        {section === 'projects' && <ProjectsPage onSelectWorkspace={selectWorkspace} onSelectProject={selectProject} />}
      </section>}
      {crop && <CropModal imageSrc={toDisplayUrl(crop.filePath)} sourceImageId={crop.imageId} onCrop={(base64, id) => { useCropStore.getState().addPendingRef(base64, id); setCrop(null); navigateSection('image') }} onClose={() => setCrop(null)} />}
      {compare && <ImageCompare imageA={compare[0]} imageB={compare[1]} onClose={() => setCompare(null)} />}
      {thumbnailPreview && <ThumbnailPreviewModal images={thumbnailPreview.images} index={thumbnailPreview.index} onNavigate={index => setThumbnailPreview(v => v ? { ...v, index } : null)} onClose={() => setThumbnailPreview(null)} />}
      {shortcuts && <ShortcutsHelp onClose={() => setShortcuts(false)} />}
      {canvasOpen && <CanvasModal />}
      {error && <div role="alert" className="glass modal-glass absolute bottom-5 left-1/2 z-[90] flex w-[min(640px,calc(100%-40px))] -translate-x-1/2 items-center gap-4 rounded-full py-3 pl-6 pr-3 text-sm animate-fade-up"><span className="flex-1">{error}</span><button onClick={() => setError(null)} className="btn-quiet">Schließen</button></div>}
    </div>
    {workbench && <Workbench imageId={workbench.imageId} tool={workbench.tool} onToolChange={tool => setWorkbench(current => current && { ...current, tool })} onSelectImage={imageId => setWorkbench(current => current && { ...current, imageId })} onClose={closeWorkbench}
      onCreateVariant={safeVariant} onReusePrompt={reusePrompt} onCropImage={openCrop} onCompare={guarded(openCompare, 'Vergleich nicht verfügbar.')}
      onPreviewThumbnail={image => { const previews = useGalleryStore.getState().images.filter(i => !i.isLoading && !i.error && !!i.filePath); setThumbnailPreview({ images: previews, index: previews.findIndex(i => i.id === image.id) }); setWorkbench(null) }} />}
    {error && workbench && <div role="alert" className="glass modal-glass fixed bottom-5 left-1/2 z-[95] flex w-[min(640px,calc(100%-40px))] -translate-x-1/2 items-center gap-4 rounded-full py-3 pl-6 pr-3 text-sm"><span className="flex-1">{error}</span><button onClick={() => setError(null)} className="btn-quiet">Schließen</button></div>}
  </div></ErrorBoundary>
}
