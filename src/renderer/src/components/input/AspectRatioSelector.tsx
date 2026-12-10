import { ComposerPopover } from './ComposerPopover'
import { useDismissOnEscape } from './useDismissOnEscape'
import { useState } from 'react'
import { Scan } from 'lucide-react'
import { ASPECT_RATIOS, type AspectRatio } from '../../types/api'
import { RatioBox, TUNE_MOTION } from './TunePanel'
import { cn } from '../../lib/utils'

interface AspectRatioSelectorProps {
  value: AspectRatio
  onChange: (value: AspectRatio) => void
  /** Ratios to offer; every preset of the model by default. */
  available?: readonly AspectRatio[]
}

const AUTO_HINT = 'Das Modell wählt das Format passend zu Prompt und Referenzen.'

export function AspectRatioSelector({ value, onChange, available = ASPECT_RATIOS }: AspectRatioSelectorProps) {
  const [open, setOpen] = useState(false)
  useDismissOnEscape(open, () => setOpen(false))

  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`Format: ${value === 'auto' ? 'Auto' : value}`}
        title="Format"
        className={cn(
          'chip no-drag',
          TUNE_MOTION,
          open && 'is-open'
        )}
      >
        {value === 'auto' ? <Scan className="w-3.5 h-3.5" /> : <RatioBox ratio={value} active />}
        <span className="tabular-nums">{value === 'auto' ? 'Auto' : value}</span>
      </button>

      <ComposerPopover open={open} onDismiss={() => setOpen(false)} className="popover w-[264px]">
        <div role="group" aria-label="Format" className="grid grid-cols-3 gap-1">
          {available.map((ratio) => (
            <button
              key={ratio}
              onClick={() => { onChange(ratio); setOpen(false) }}
              aria-pressed={ratio === value}
              title={ratio === 'auto' ? AUTO_HINT : undefined}
              className={cn(
                'option tabular-nums',
                TUNE_MOTION,
                ratio === 'auto' && 'col-span-3',
                ratio === value && 'is-selected'
              )}
            >
              <span className="w-[18px] flex items-center justify-center shrink-0">
                {ratio === 'auto' ? <Scan className="w-3.5 h-3.5" /> : <RatioBox ratio={ratio} size={16} active={ratio === value} />}
              </span>
              <span>{ratio === 'auto' ? 'Auto' : ratio}</span>
            </button>
          ))}
        </div>
      </ComposerPopover>
    </div>
  )
}
