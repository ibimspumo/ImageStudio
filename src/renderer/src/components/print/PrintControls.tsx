import { useState } from 'react'
import { PRINT_OUTPUT_NOTICE, PRINT_STYLES, getPrintFormat, getPrintFormatOptions, type PrintFormat, type PrintStyle } from '../../../../shared/print-prompt'
import { TuneGroup } from '../input/TunePanel'

interface Props {
  format: PrintFormat
  style: PrintStyle
  metaPrompt: string
  onFormatChange: (format: PrintFormat) => void
  onStyleChange: (style: PrintStyle) => void
  onMetaPromptChange: (text: string) => void
  /** The ratio the request is sent with. */
  aspectRatio: string
  error?: string
}

/** The print settings of the drawer: what is printed, how it is designed, and house rules. */
export function PrintControls({ format, style, metaPrompt, onFormatChange, onStyleChange, onMetaPromptChange, aspectRatio, error }: Props) {
  const [rules, setRules] = useState(!!metaPrompt)
  const selected = getPrintFormat(format)
  return <>
    <TuneGroup label="Format">
      <select aria-label="Printformat" className="field !w-auto !rounded-full !py-2" value={format} onChange={event => onFormatChange(event.target.value as PrintFormat)} title={PRINT_OUTPUT_NOTICE}>
        {getPrintFormatOptions(format).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      {selected.widthMm && <span className="cost-note" title={PRINT_OUTPUT_NOTICE}>{selected.widthMm} × {selected.heightMm} mm, erzeugt als {aspectRatio}</span>}
      {error && <p role="alert" className="w-full text-[12px] text-danger">{error}</p>}
    </TuneGroup>
    <TuneGroup label="Gestaltung">
      <select aria-label="Print-Gestaltung" className="field !w-auto !rounded-full !py-2" value={style} onChange={event => onStyleChange(event.target.value as PrintStyle)}>
        {PRINT_STYLES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <button type="button" className={`chip ${rules ? 'is-set' : ''}`} aria-expanded={rules} onClick={() => setRules(!rules)}>Eigene Regeln</button>
      {rules && <textarea aria-label="Eigene Print-Gestaltungsregeln" value={metaPrompt} onChange={event => onMetaPromptChange(event.target.value)} rows={2} placeholder="Unsere Hausfarbe ist Dunkelblau. Headlines in einer kräftigen Grotesk." className="field mt-1 min-h-[64px] resize-none animate-fade-up" />}
    </TuneGroup>
  </>
}
