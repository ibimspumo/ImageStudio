import { Globe, Images } from 'lucide-react'
import { THINKING_LEVELS, type ThinkingLevel } from '../../types/api'
import { LiquidTabs } from '../shared/LiquidTabs'
import { TuneGroup } from './TunePanel'
import type { ResultKind } from './composer'

export const THINKING_LABELS: Record<ThinkingLevel, string> = { minimal: 'Schnell', medium: 'Ausgewogen', high: 'Gründlich' }
const THINKING_HINTS: Record<ThinkingLevel, string> = {
  minimal: 'Für schnelle Entwürfe',
  medium: 'Für den Alltag',
  high: 'Für dichten Text, Layouts und feine Details; braucht länger und kostet mehr',
}

export function ThinkingGroup({ value, onChange }: { value: ThinkingLevel; onChange: (value: ThinkingLevel) => void }) {
  return (
    <TuneGroup label="Sorgfalt">
      <LiquidTabs label="Sorgfalt" value={value} onChange={onChange} tabs={THINKING_LEVELS.map(level => ({ value: level, label: THINKING_LABELS[level], title: THINKING_HINTS[level] }))} />
    </TuneGroup>
  )
}

/**
 * One choice instead of three settings: a picture, a picture on real
 * transparency (always PNG), or a vector file with editable text.
 */
export function OutputGroup({ value, onChange, transparency }: { value: ResultKind; onChange: (value: ResultKind) => void; transparency: boolean }) {
  const tabs = [
    { value: 'image' as const, label: 'Bild' },
    ...(transparency ? [{ value: 'transparent' as const, label: 'Transparent', title: 'PNG mit echtem Alphakanal' }] : []),
    { value: 'vector' as const, label: 'Vektor', title: 'SVG mit Ebenen und editierbarem Text' },
  ]
  return <TuneGroup label="Ergebnis"><LiquidTabs label="Ergebnis" value={value} onChange={onChange} tabs={tabs} /></TuneGroup>
}

/** Let the model look things up before it draws. */
export function SearchGroup({ web, images, onChange }: { web: boolean; images: boolean; onChange: (patch: { webSearch?: boolean; imageSearch?: boolean }) => void }) {
  return (
    <TuneGroup label="Nachschlagen">
      <button type="button" role="switch" aria-checked={web} className={`chip ${web ? 'is-selected' : ''}`} title="Das Modell schlägt aktuelle Fakten im Web nach" onClick={() => onChange({ webSearch: !web })}><Globe className="h-3.5 w-3.5" />Web</button>
      <button type="button" role="switch" aria-checked={images} className={`chip ${images ? 'is-selected' : ''}`} title="Das Modell sucht Bilder als Vorlage für reale Motive" onClick={() => onChange({ imageSearch: !images })}><Images className="h-3.5 w-3.5" />Bilder</button>
    </TuneGroup>
  )
}
