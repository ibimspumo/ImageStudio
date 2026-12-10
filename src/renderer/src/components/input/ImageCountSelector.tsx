import { Minus, Plus } from 'lucide-react'
import { AVAILABLE_MODELS } from '../../types/api'

interface ImageCountSelectorProps {
  value: number
  onChange: (value: number) => void
}

const max = AVAILABLE_MODELS[0].maxImagesPerRequest

/** How many pictures one prompt makes: a count between two steps. */
export function ImageCountSelector({ value, onChange }: ImageCountSelectorProps) {
  return (
    <div role="group" aria-label="Anzahl" className="no-drag inline-flex h-[38px] shrink-0 items-center rounded-full bg-[var(--rest)] px-[3px]">
      <button type="button" className="icon-btn" aria-label="Weniger Bilder" disabled={value <= 1} onClick={() => onChange(Math.max(1, value - 1))}><Minus className="h-3.5 w-3.5" /></button>
      <span className="min-w-[58px] px-1 text-center text-[13px] font-[550] tabular-nums text-text-secondary">{value} {value === 1 ? 'Bild' : 'Bilder'}</span>
      <button type="button" className="icon-btn" aria-label="Mehr Bilder" disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}><Plus className="h-3.5 w-3.5" /></button>
    </div>
  )
}
