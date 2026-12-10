import { useEffect, useMemo, useRef } from 'react'
import { ImageGallery } from '../gallery/ImageGallery'
import { PromptBar } from '../input/PromptBar'
import { useGalleryStore, isThumbnailImage, isLogoImage, isBuildingBlock, type GalleryImage } from '../../stores/gallery-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { useGalleryFilterStore } from '../../stores/gallery-filter-store'
import { useThumbnailProjectsStore } from '../../stores/thumbnail-projects-store'
import { BlobField } from '../shared/BlobField'

export type AppMode = 'image' | 'thumbnail' | 'logo' | 'print'

interface MainContentProps {
  onImageClick: (images: GalleryImage[], index: number) => void
  onSettingsClick: () => void
  onCollectionsClick: () => void
  onCreateVariant?: (imageId: string) => void
  onCropImage?: (imageId: string, filePath: string) => void
  onQueueClick?: () => void
  onCanvasClick?: () => void
  mode: AppMode
  library?: boolean
  onPreviewThumbnail?: (images: GalleryImage[], index: number) => void
}

const TITLES: Record<AppMode, string> = { image: 'Bilder', thumbnail: 'Thumbnails', logo: 'Logos', print: 'Print' }
const HERO: Record<AppMode, { title: string; text: string }> = {
  image: { title: 'Was soll entstehen?', text: 'Beschreibe es unten. Danach klickst du einfach ins Bild und änderst, was dir nicht passt.' },
  thumbnail: { title: 'Welches Video braucht ein Gesicht?', text: 'Beschreibe die Idee. Text setzt du in „Anführungszeichen“, damit er genau so erscheint.' },
  logo: { title: 'Welche Marke bekommt ein Zeichen?', text: 'Transparent oder als Vektor mit echtem Text, den du später umschreibst.' },
  print: { title: 'Was wird gedruckt?', text: 'Anlass, Zielgruppe und die genauen Texte in „Anführungszeichen“.' },
}

export function MainContent({ onImageClick, onSettingsClick, onCollectionsClick, onCreateVariant, onCropImage, onQueueClick, onCanvasClick, mode, library = false, onPreviewThumbnail }: MainContentProps) {
  const allImages = useGalleryStore(s => s.images)
  const activeWorkspaceId = useWorkspaceStore(s => s.activeWorkspaceId)
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const activeProjectId = useThumbnailProjectsStore(s => s.activeProjectId)
  const projects = useThumbnailProjectsStore(s => s.projects)
  const filter = useGalleryFilterStore()
  const images = useMemo(() => {
    // Layers and maps belong to the workbench of the image they came from.
    let list = allImages.filter(i => !isBuildingBlock(i))
    // A folder is a cross-mode collection; only unscoped overviews filter by creation mode.
    const folderView = !library && mode !== 'thumbnail' && !!activeWorkspaceId
    if (!library && !folderView) {
      if (mode === 'image') list = list.filter(i => !isThumbnailImage(i) && !isLogoImage(i) && !i.isPrint)
      else if (mode === 'thumbnail') list = list.filter(isThumbnailImage)
      else if (mode === 'print') list = list.filter(i => i.isPrint)
      else list = list.filter(isLogoImage)
    }
    if (!library && mode === 'thumbnail' && activeProjectId) list = list.filter(i => i.projectId === activeProjectId)
    else if (!library && mode !== 'thumbnail' && activeWorkspaceId) list = list.filter(i => i.workspaceId === activeWorkspaceId)
    const q = filter.searchQuery.trim().toLowerCase()
    if (q) list = list.filter(i => i.prompt.toLowerCase().includes(q) || i.tags?.some(t => t.toLowerCase().includes(q)))
    if (filter.favoritesOnly) list = list.filter(i => i.isFavorite)
    if (filter.filterTags.length) list = list.filter(i => i.tags?.some(t => filter.filterTags.includes(t)))
    if (filter.filterDateRange && filter.filterDateRange !== 'all') {
      const start = new Date(); start.setHours(0, 0, 0, 0)
      const cutoff = filter.filterDateRange === 'today' ? start.getTime() : Date.now() - (filter.filterDateRange === 'week' ? 7 : 30) * 86400000
      list = list.filter(i => i.timestamp >= cutoff)
    }
    return [...list].sort((a, b) => filter.sortBy === 'oldest' ? a.timestamp - b.timestamp : b.timestamp - a.timestamp)
  }, [allImages, activeWorkspaceId, activeProjectId, mode, library, filter])
  const mainRef = useRef<HTMLElement>(null), promptRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const bar = promptRef.current, main = mainRef.current
    if (!bar || !main) return
    const update = () => main.style.setProperty('--prompt-bar-h', library ? '0px' : `${bar.getBoundingClientRect().height}px`)
    const observer = new ResizeObserver(update)
    observer.observe(bar); update()
    return () => observer.disconnect()
  }, [mode, library])
  const activeName = library ? undefined : mode === 'thumbnail' ? projects.find(p => p.id === activeProjectId)?.title : workspaces.find(w => w.id === activeWorkspaceId)?.name
  const title = activeName || (library ? 'Mediathek' : TITLES[mode])
  const filtered = filter.hasActiveFilters()
  const hero = library ? { title: 'Noch ist es hier leer.', text: 'Erstelle dein erstes Bild oder importiere eines über das Menü.' } : HERO[mode]

  return <main ref={mainRef} className="flex-1 flex flex-col min-w-0 min-h-0 h-full relative" aria-label={library ? 'Mediathek' : 'Erstellungsbereich'}>
    <h1 className="sr-only">{title}</h1>
    {images.length
      ? <ImageGallery images={images} onImageClick={onImageClick} onCreateVariant={onCreateVariant} onCropImage={onCropImage} onPreviewThumbnail={onPreviewThumbnail} />
      : filtered
        ? <div className="hero"><h2 className="!text-[44px]">Nichts gefunden</h2><button onClick={filter.clearFilters} className="btn-quiet mt-7">Suche zurücksetzen</button></div>
        : <div className="hero">
          <div className="hero-field"><BlobField /></div>
          <h2 key={hero.title} aria-label={hero.title}>{hero.title.split(' ').map((word, index) => <span key={index} aria-hidden="true" style={{ animationDelay: `${index * 70}ms` }}>{word}{'\u00A0'}</span>)}</h2>
          <p className="animate-fade-up" style={{ animationDelay: '320ms' }}>{hero.text}</p>
        </div>}
    <div className="studio-composer-dock" style={{ display: library ? 'none' : undefined }}><div ref={promptRef}><PromptBar key={mode} thumbnailMode={mode === 'thumbnail'} logoMode={mode === 'logo'} printMode={mode === 'print'} onSettingsClick={onSettingsClick} onCollectionsClick={onCollectionsClick} onQueueClick={onQueueClick} onCanvasClick={onCanvasClick} /></div></div>
  </main>
}
