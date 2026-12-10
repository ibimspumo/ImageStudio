import { Layers, Wand2 } from 'lucide-react'
import { TuneGroup } from '../input/TunePanel'
import { LiquidTabs } from '../shared/LiquidTabs'
import { MetaPromptSelector } from './MetaPromptSelector'
import { THUMBNAIL_FOLLOW_UPS, THUMBNAIL_STYLES, formatCost, type ThumbnailFollowUp, type ThumbnailStyle } from '../../types/api'

const LAYERS_FOLLOW_UP = THUMBNAIL_FOLLOW_UPS.find((item) => item.id === 'layers')!

interface ThumbnailControlsProps {
  style: ThumbnailStyle
  onStyleChange: (style: ThumbnailStyle) => void
  followUp: ThumbnailFollowUp
  onFollowUpChange: (value: ThumbnailFollowUp) => void
  /** List-price estimate in USD of the follow-up for the current count. */
  followUpCostUsd: number
  /** A layered SVG already separates its layers, so the follow-up has nothing to do. */
  vector: boolean
  compositing: boolean
  onCompositingChange: (value: boolean) => void
  saveError?: string
}

/** The thumbnail settings of the drawer: the look, two extras and the channel rules. */
export function ThumbnailControls({ style, onStyleChange, followUp, onFollowUpChange, followUpCostUsd, vector, compositing, onCompositingChange, saveError }: ThumbnailControlsProps) {
  return (
    <>
      <TuneGroup label="Stil">
        <LiquidTabs label="Stil" value={style} onChange={onStyleChange} tabs={THUMBNAIL_STYLES.map(option => ({ value: option.id, label: option.id === 'auto' ? 'Frei' : option.name, title: option.hint }))} />
      </TuneGroup>
      <TuneGroup label="Extras">
        <button type="button" role="switch" aria-checked={compositing} aria-label="Photoshop-Look" className={`chip ${compositing ? 'is-selected' : ''}`} onClick={() => onCompositingChange(!compositing)}
          title="Freigestellte Motive, klare Schrift und getrennte Bildebenen"><Wand2 className="h-3.5 w-3.5" />Photoshop-Look</button>
        {!vector && <button type="button" role="switch" aria-checked={followUp === 'layers'} aria-label="Danach in Ebenen trennen" className={`chip ${followUp === 'layers' ? 'is-selected' : ''}`} onClick={() => onFollowUpChange(followUp === 'layers' ? 'none' : 'layers')}
          title={`${LAYERS_FOLLOW_UP.hint}. Wird je Thumbnail separat abgerechnet.`}><Layers className="h-3.5 w-3.5" />Danach Ebenen<span className="font-normal tabular-nums opacity-60">+ ca. {formatCost(followUpCostUsd)}</span></button>}
        {saveError && <p role="alert" className="w-full text-[12px] text-danger">{saveError}</p>}
      </TuneGroup>
      <TuneGroup label="Regeln"><MetaPromptSelector /></TuneGroup>
    </>
  )
}
