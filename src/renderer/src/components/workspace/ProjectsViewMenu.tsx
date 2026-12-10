import { useCallback, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowDownWideNarrow } from 'lucide-react'
import type { ProjectsSort } from '../../../../shared/organization'
import type { ProjectsLayout } from '../../stores/projects-view-store'
import { ComposerPopover } from '../input/ComposerPopover'
import { useDismissOnEscape } from '../input/useDismissOnEscape'
import { LiquidTabs } from '../shared/LiquidTabs'

const SORTS: { value: ProjectsSort; label: string; title: string }[] = [
  { value: 'created-desc', label: 'Neueste zuerst', title: 'Nach Erstellungsdatum' },
  { value: 'created-asc', label: 'Älteste zuerst', title: 'Nach Erstellungsdatum' },
  { value: 'updated-desc', label: 'Neueste Medien', title: 'Nach dem Datum des neuesten Bildes' },
  { value: 'name-asc', label: 'Name A–Z', title: 'Alphabetisch' },
]
const LAYOUTS: { value: ProjectsLayout; label: string }[] = [{ value: 'grid', label: 'Raster' }, { value: 'list', label: 'Kompakt' }]

interface Props { sort: ProjectsSort; onSort: (sort: ProjectsSort) => void; layout: ProjectsLayout; onLayout: (layout: ProjectsLayout) => void }

/** Order and density of the projects page behind one quiet control. */
export function ProjectsViewMenu({ sort, onSort, layout, onLayout }: Props) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = (): void => { setOpen(false); trigger.current?.focus() }
  useDismissOnEscape(open, close)
  // The popover is placed one frame after it mounts; focus has to wait for that.
  const focusChosen = useCallback((menu: HTMLDivElement | null) => { if (menu) requestAnimationFrame(() => menu.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()) }, [])
  const current = SORTS.find(option => option.value === sort)?.label
  const step = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }
  return <div className="relative">
    <button ref={trigger} type="button" className="chip" aria-label={`Sortieren: ${current}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
      onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true) } }}>
      <ArrowDownWideNarrow className="h-4 w-4" />{current}
    </button>
    <ComposerPopover open={open} onDismiss={() => setOpen(false)} className="popover w-[236px]">
      {/* The role leaves with the open state, so a closing menu is gone for assistive technology at once. */}
      <div ref={focusChosen} role={open ? 'menu' : undefined} aria-label="Sortierung" inert={!open} onKeyDown={step} className="flex flex-col gap-0.5">
        {SORTS.map(option => <button key={option.value} type="button" role="menuitemradio" aria-checked={sort === option.value} title={option.title} className={`option w-full !min-h-[38px] !justify-start ${sort === option.value ? 'is-selected' : ''}`}
          onClick={() => { onSort(option.value); close() }}>{option.label}</button>)}
      </div>
      <LiquidTabs label="Ansicht" className="mt-2 w-full [&>button]:!flex-1" value={layout} onChange={onLayout} tabs={LAYOUTS} />
    </ComposerPopover>
  </div>
}
