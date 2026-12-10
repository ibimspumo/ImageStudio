import { useState } from 'react'
import { Activity, ArrowDownWideNarrow, FolderOpen, Grid2X2, Import, Layers, Menu, Search, Settings, SlidersHorizontal, Star, X, type LucideIcon } from 'lucide-react'
import { useGalleryFilterStore } from '../../stores/gallery-filter-store'
import { useGalleryStore } from '../../stores/gallery-store'
import { BrandIcon } from '../shared/BrandIcon'
import { LiquidTabs } from '../shared/LiquidTabs'
import { ComposerPopover } from '../input/ComposerPopover'
import { useDismissOnEscape } from '../input/useDismissOnEscape'
import type { AppMode } from './MainContent'

export type StudioSection = AppMode | 'library' | 'references' | 'styles' | 'projects' | 'activity' | 'settings'
export const SECTION_LABELS: Record<StudioSection, string> = { image: 'Bild', thumbnail: 'Thumbnail', logo: 'Logo', print: 'Print', library: 'Mediathek', references: 'Referenzen', styles: 'Stile & Vorlagen', projects: 'Projekte', activity: 'Aktivität', settings: 'Einstellungen' }

const MODES: AppMode[] = ['image', 'thumbnail', 'logo', 'print']
const PLACES: { id: StudioSection; icon: LucideIcon }[] = [
  { id: 'library', icon: Grid2X2 }, { id: 'projects', icon: FolderOpen }, { id: 'references', icon: Layers },
  { id: 'styles', icon: SlidersHorizontal }, { id: 'activity', icon: Activity }, { id: 'settings', icon: Settings },
]
const PERIODS = [{ value: 'all', label: 'Immer' }, { value: 'today', label: 'Heute' }, { value: 'week', label: 'Woche' }, { value: 'month', label: 'Monat' }] as const

interface Props {
  section: StudioSection
  /** Name of the open folder or project. */
  context?: string
  onNavigate: (section: StudioSection) => void
  onLeaveContext: () => void
  onSearch: () => void
  onImport: () => void
}

/** The one bar of the app: what to make in the middle; finding and everything else at the right. */
export function TopBar({ section, context, onNavigate, onLeaveContext, onSearch, onImport }: Props) {
  const filter = useGalleryFilterStore()
  const running = useGalleryStore(s => s.images.filter(i => i.isLoading).length)
  const tags = useGalleryStore(s => s.images).flatMap(image => image.tags ?? []).filter((tag, index, all) => all.indexOf(tag) === index)
  const [menu, setMenu] = useState(false)
  const [finding, setFinding] = useState(false)
  useDismissOnEscape(menu || finding, () => { setMenu(false); setFinding(false) })
  const narrowed = filter.favoritesOnly || !!filter.filterDateRange || filter.filterTags.length > 0 || filter.sortBy !== 'newest'
  const toggleTag = (tag: string): void => filter.setFilterTags(filter.filterTags.includes(tag) ? filter.filterTags.filter(item => item !== tag) : [...filter.filterTags, tag])

  return <header className="topbar drag-region">
    <button type="button" className="topbar-brand no-drag" onClick={() => onNavigate('library')} title="Gesamte Mediathek öffnen"><BrandIcon className="h-7 w-7" /><span>ImageStudio</span></button>
    {context && <span className="context-chip surface no-drag animate-scale-in"><span>{context}</span><button type="button" className="icon-btn !h-6 !w-6" aria-label={`${context} verlassen`} onClick={onLeaveContext}><X className="h-3.5 w-3.5" /></button></span>}

    <LiquidTabs kind="page" label="Was möchtest du machen?" className="mode-switch surface no-drag" value={MODES.includes(section as AppMode) ? section as AppMode : undefined} onChange={onNavigate}
      tabs={MODES.map(id => ({ value: id, label: SECTION_LABELS[id], attributes: { 'data-studio-section': id } }))} />

    <div className="topbar-actions no-drag">
      {running > 0 && <button type="button" className="chip working-line animate-scale-in" onClick={() => onNavigate('activity')} aria-label={`${running} ${running === 1 ? 'Bild entsteht' : 'Bilder entstehen'}`}><span className="thinking-dots scale-75" aria-hidden="true"><i /><i /><i /></span><span className="tabular-nums">{running}</span></button>}

      <div className="relative">
        {/* While the filters are open the field stays above their dismiss layer, so its reset button takes the click. */}
        <label className={`topbar-search ${finding ? 'relative z-[80]' : ''}`} data-filled={!!filter.searchQuery || finding || narrowed}>
          <Search className="h-[18px] w-[18px]" />
          <input id="studio-search" aria-label="Mediathek durchsuchen" value={filter.searchQuery} onFocus={() => setFinding(true)} onChange={event => { filter.setSearchQuery(event.target.value); onSearch() }} placeholder="Suchen …" />
          {(filter.searchQuery || narrowed) && <button type="button" className="icon-btn !h-6 !w-6" aria-label="Suche und Filter zurücksetzen" onClick={filter.clearFilters}><X className="h-3.5 w-3.5" /></button>}
        </label>
        {/* Narrowing down lives with the search: it only appears while someone is looking for something. */}
        <ComposerPopover open={finding} onDismiss={() => setFinding(false)} className="popover w-[320px] !p-4">
          <div className="flex flex-col gap-3" role="group" aria-label="Eingrenzen">
            <div className="flex gap-2">
              <button type="button" className="chip flex-1" aria-pressed={filter.favoritesOnly} onClick={() => filter.setFavoritesOnly(!filter.favoritesOnly)}><Star className="h-3.5 w-3.5" />Favoriten</button>
              <button type="button" className="chip flex-1" aria-pressed={filter.sortBy === 'oldest'} onClick={() => filter.setSortBy(filter.sortBy === 'newest' ? 'oldest' : 'newest')}><ArrowDownWideNarrow className="h-3.5 w-3.5" />Älteste zuerst</button>
            </div>
            <LiquidTabs label="Zeitraum" className="seg" value={filter.filterDateRange ?? 'all'} onChange={value => filter.setFilterDateRange(value === 'all' ? null : value)} tabs={PERIODS} />
            {tags.length > 0 && <div className="flex flex-wrap gap-1.5">{tags.map(tag => <button key={tag} type="button" className="option is-chip" aria-pressed={filter.filterTags.includes(tag)} onClick={() => toggleTag(tag)}>#{tag}</button>)}</div>}
          </div>
        </ComposerPopover>
      </div>

      <div className="relative">
        <button type="button" className="round-btn" aria-label="Menü" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Menu className="h-[18px] w-[18px]" /></button>
        <ComposerPopover open={menu} onDismiss={() => setMenu(false)} className="popover w-[240px]">
          <nav className="stagger flex flex-col" aria-label="Bereiche">
            {PLACES.map(({ id, icon: Icon }) => <button key={id} type="button" role="menuitem" className="option w-full !min-h-[40px] !justify-start gap-3" data-studio-section={id} aria-current={section === id ? 'page' : undefined} onClick={() => { setMenu(false); onNavigate(id) }}>
              <Icon className="h-4 w-4" />{SECTION_LABELS[id]}
            </button>)}
            <button type="button" role="menuitem" className="option w-full !min-h-[40px] !justify-start gap-3" onClick={() => { setMenu(false); onImport() }}><Import className="h-4 w-4" />Bild importieren</button>
          </nav>
        </ComposerPopover>
      </div>
    </div>
  </header>
}
