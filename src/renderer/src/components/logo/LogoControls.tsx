import { TuneGroup } from '../input/TunePanel'
import { LiquidTabs } from '../shared/LiquidTabs'
import { LOGO_STYLES, type LogoStyle } from '../../types/api'

/** The one logo setting of the drawer: what kind of mark it is. */
export function LogoControls({ style, onStyleChange }: { style: LogoStyle; onStyleChange: (style: LogoStyle) => void }) {
  return (
    <TuneGroup label="Art">
      <LiquidTabs label="Art des Logos" value={style} onChange={onStyleChange} tabs={LOGO_STYLES.map(option => ({ value: option.id, label: option.id === 'auto' ? 'Frei' : option.name, title: option.hint }))} />
    </TuneGroup>
  )
}
