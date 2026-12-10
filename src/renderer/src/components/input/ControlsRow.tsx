import type { ReactNode } from 'react'
import { ArrowUp, Lock, X } from 'lucide-react'
import { AspectRatioSelector } from './AspectRatioSelector'
import { ResolutionNote, ResolutionSelector } from './ResolutionSelector'
import { ImageCountSelector } from './ImageCountSelector'
import { OutputGroup, SearchGroup, ThinkingGroup } from './OutputControls'
import { TuneGroup, TuneMenu } from './TunePanel'
import { MODE_FIELDS, type ComposerSettings } from './composer'
import { QueueButton } from '../queue/QueueButton'
import { useQueueStore } from '../../stores/queue-store'
import { useSettingsStore } from '../../stores/settings-store'
import type { DraftMode } from '../../automation/live-drafts'

interface ControlsRowProps {
  mode: DraftMode
  /** What the user set. */
  settings: ComposerSettings
  /** What the request is sent with; differs where the mode fixes a value. */
  effective: ComposerSettings
  onChange: (patch: Partial<ComposerSettings>) => void
  /** Mode settings at the top of the drawer, and how many of them deviate from their default. */
  tuneGroups?: ReactNode
  tuneBadge?: number
  cost: ReactNode
  canSend: boolean
  hasContent: boolean
  onSubmit: () => void
  onClear: () => void
  onQueueClick?: () => void
}

/** The composer bar: size, count and send. Everything else is one drawer of at most a handful of choices. */
export function ControlsRow({ mode, settings, effective, onChange, tuneGroups, tuneBadge = 0, cost, canSend, hasContent, onSubmit, onClear, onQueueClick }: ControlsRowProps) {
  const fields = MODE_FIELDS[mode]
  const defaultThinkingLevel = useSettingsStore((s) => s.defaultThinkingLevel)
  const queuePending = useQueueStore((s) => s.items.filter((i) => i.status === 'pending' || i.status === 'active').length)
  const vector = settings.result === 'vector'

  const badge = tuneBadge + [
    settings.result !== fields.defaultResult,
    settings.thinkingLevel !== defaultThinkingLevel,
    !vector && settings.webSearch,
    !vector && settings.imageSearch,
    settings.seed != null,
  ].filter(Boolean).length

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-5 pb-4 pt-1">
        {fields.format ? (
          <>
            <AspectRatioSelector value={effective.aspectRatio} onChange={(aspectRatio) => onChange({ aspectRatio })} />
            <ResolutionSelector value={effective.resolution} onChange={(resolution) => onChange({ resolution })} />
          </>
        ) : (
          <div className="chip no-drag shrink-0 tabular-nums opacity-70" title="Format und Auflösung sind in diesem Modus fest. Export: 1920 × 1080 px.">
            <Lock className="w-3 h-3" />{effective.aspectRatio} · {effective.resolution}
          </div>
        )}
        <ImageCountSelector value={settings.imageCount} onChange={(imageCount) => onChange({ imageCount })} />

        <TuneMenu badge={badge}>
          {() => (
            <>
              {tuneGroups}
              <OutputGroup value={settings.result} onChange={(result) => onChange({ result })} transparency={fields.results.includes('transparent')} />
              <ThinkingGroup value={settings.thinkingLevel} onChange={(thinkingLevel) => onChange({ thinkingLevel })} />
              {!vector && <SearchGroup web={settings.webSearch} images={settings.imageSearch} onChange={onChange} />}
              <TuneGroup label="Seed">
                <input
                  type="number" min={0} value={settings.seed ?? ''} placeholder="Zufällig" aria-label="Seed für reproduzierbare Ergebnisse"
                  onChange={(event) => {
                    const seed = Number.parseInt(event.target.value, 10)
                    onChange({ seed: Number.isSafeInteger(seed) && seed >= 0 ? seed : undefined })
                  }}
                  className="field !w-36 !rounded-full !py-2 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
              </TuneGroup>
            </>
          )}
        </TuneMenu>

        {/* The queue surfaces in the bar only while it actually holds work. */}
        {onQueueClick && queuePending > 0 && <QueueButton onClick={onQueueClick} />}

        <div className="ml-auto flex shrink-0 items-center gap-2">
          {cost}
          {hasContent && <button onClick={onClear} className="icon-btn no-drag shrink-0" title="Eingabe leeren" aria-label="Eingabe leeren"><X className="h-4 w-4" /></button>}
          <button onClick={onSubmit} disabled={!canSend} className="send-btn no-drag shrink-0 !h-11 !px-5">
            <ArrowUp className="h-[18px] w-[18px]" /><span>Generieren</span>
          </button>
        </div>
      </div>
      <ResolutionNote resolution={effective.resolution} className="px-6 pb-3" />
    </>
  )
}
