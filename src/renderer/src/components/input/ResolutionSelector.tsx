import { useState } from 'react'
import { Diamond } from 'lucide-react'
import { ComposerPopover } from './ComposerPopover'
import { useDismissOnEscape } from './useDismissOnEscape'
import { LiquidTabs } from '../shared/LiquidTabs'
import { RESOLUTIONS, type Resolution } from '../../types/api'
import { TUNE_MOTION } from './TunePanel'
import { cn } from '../../lib/utils'

const NOTE_8K = '8K: sehr große Dateien (≈ 100 MB als PNG) und mehrere Minuten Wartezeit. Schneller geht es mit 2K und anschließendem Hochskalieren im Editor.'

/** Slides in next to the resolution control while 8K is selected. */
export function ResolutionNote({ resolution, className }: { resolution: Resolution; className?: string }) {
  const shown = resolution === '8K'
  return (
    <div aria-hidden={!shown} className={cn('grid transition-[grid-template-rows,opacity]', TUNE_MOTION, shown ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
      <div className="overflow-hidden">
        <p role="note" className={cn('text-[12px] leading-snug text-text-secondary', className)}>{NOTE_8K}</p>
      </div>
    </div>
  )
}

const RESOLUTION_HINTS: Record<Resolution, string> = {
  '1K': 'Schnell, für Entwürfe',
  '2K': 'Standard',
  '4K': 'Für Druck und große Flächen',
  '8K': NOTE_8K,
}

interface ResolutionSelectorProps {
  value: Resolution
  onChange: (value: Resolution) => void
}

export function ResolutionSelector({ value, onChange }: ResolutionSelectorProps) {
  const [open, setOpen] = useState(false)
  useDismissOnEscape(open, () => setOpen(false))
  return (
    <div className="relative shrink-0">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`Auflösung: ${value}`} title="Auflösung" className="chip no-drag">
        <Diamond className="h-3.5 w-3.5" />
        <span className="tabular-nums">{value}</span>
      </button>
      <ComposerPopover open={open} onDismiss={() => setOpen(false)} className="popover w-max !rounded-full !p-1.5">
        <LiquidTabs label="Auflösung" className="!bg-transparent" value={value} onChange={resolution => { onChange(resolution); setOpen(false) }}
          tabs={RESOLUTIONS.map(resolution => ({ value: resolution, label: resolution, title: RESOLUTION_HINTS[resolution] }))} />
      </ComposerPopover>
    </div>
  )
}
