import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Eye, EyeOff } from 'lucide-react'
import { BrandIcon } from './BrandIcon'
import { LiquidTabs } from './LiquidTabs'
import { SheetPage, SheetSection, Toggle } from './sheet'
import { useSettingsStore } from '../../stores/settings-store'
import { UpdateSection } from './UpdateSection'
import { AutomationSection } from './AutomationSection'
import { THINKING_LEVELS } from '../../types/api'
import { THINKING_LABELS } from '../input/OutputControls'

/** Follow external writes until this field has a local edit. Never expose credential values in conflicts. */
function useSettingDraft<T>(live: T) {
  const [value, setValue] = useState(live)
  const [conflict, setConflict] = useState(false)
  const previous = useRef(live)
  useEffect(() => {
    if (Object.is(previous.current, live)) return
    const oldLive = previous.current
    previous.current = live
    if (Object.is(value, oldLive)) {
      setValue(live)
      setConflict(false)
    } else {
      setConflict(!Object.is(value, live))
    }
  }, [live, value])
  const edit = (next: T) => { setValue(next); if (Object.is(next, live)) setConflict(false) }
  return [value, edit, conflict] as const
}

/** A credential: hidden until asked for, never spell-checked or completed. */
function KeyField({ id, label, value, onChange, placeholder, title, large }: { id: string; label: string; value: string; onChange: (value: string) => void; placeholder: string; title: string; large?: boolean }) {
  const [shown, setShown] = useState(false)
  return <div className="relative" title={title}>
    <input id={id} aria-label={label} autoComplete="off" spellCheck={false} type={shown ? 'text' : 'password'} value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder}
      className={`field select-text !pr-12 ${large ? '!rounded-[22px] !px-5 !py-4 !text-[16px]' : ''}`} />
    <button type="button" className="icon-btn absolute right-2 top-1/2 -translate-y-1/2" aria-label={shown ? `${label} verbergen` : `${label} anzeigen`} onClick={() => setShown(!shown)}>
      {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
    </button>
  </div>
}

export function SettingsDialog() {
  const settings = useSettingsStore()
  const [localFalKey, setLocalFalKey, keyConflict] = useSettingDraft(settings.falApiKey)
  const [antiDetection, setAntiDetection, imageConflict] = useSettingDraft(settings.antiDetection)
  const [autoCheckUpdates, setAutoCheckUpdates, updateConflict] = useSettingDraft(settings.autoCheckUpdates)
  const [thinkingLevel, setThinkingLevel, thinkingConflict] = useSettingDraft(settings.defaultThinkingLevel)
  const [localBillingKey, setLocalBillingKey, billingConflict] = useSettingDraft(settings.falBillingApiKey)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const conflicts = [billingConflict && 'Admin-Schlüssel', keyConflict && 'Schlüssel', imageConflict && 'JPEG-Nachbearbeitung', thinkingConflict && 'Sorgfalt', updateConflict && 'Update-Suche'].filter(Boolean)
  const dirty = localBillingKey.trim() !== settings.falBillingApiKey || localFalKey.trim() !== settings.falApiKey || antiDetection !== settings.antiDetection || thinkingLevel !== settings.defaultThinkingLevel || autoCheckUpdates !== settings.autoCheckUpdates
  const handleSave = async () => {
    setBusy(true); setError('')
    try {
      if (localFalKey.trim() !== settings.falApiKey) await settings.setFalApiKey(localFalKey.trim())
      if (localBillingKey.trim() !== settings.falBillingApiKey) await settings.setSetting('falBillingApiKey', localBillingKey.trim())
      if (antiDetection !== settings.antiDetection) await settings.setSetting('antiDetection', antiDetection)
      if (thinkingLevel !== settings.defaultThinkingLevel) await settings.setSetting('defaultThinkingLevel', thinkingLevel)
      if (autoCheckUpdates !== settings.autoCheckUpdates) await settings.setSetting('autoCheckUpdates', autoCheckUpdates)
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  const reset = () => { setLocalBillingKey(settings.falBillingApiKey); setLocalFalKey(settings.falApiKey); setAntiDetection(settings.antiDetection); setThinkingLevel(settings.defaultThinkingLevel); setAutoCheckUpdates(settings.autoCheckUpdates); setError('') }
  // Without a key nothing else on this page matters yet, so the key is the page.
  const needsKey = !settings.falApiKey
  const keyField = <KeyField id="fal-api-key" label="Schlüssel" large={needsKey} value={localFalKey} onChange={setLocalFalKey} placeholder="key-id:key-secret"
    title="Dein fal.ai-Schlüssel. Generierungen werden über dein fal.ai-Konto abgerechnet. Ein leeres Feld entfernt den gespeicherten Schlüssel." />
  const keyLink = <a href="https://fal.ai/dashboard/keys" target="_blank" rel="noreferrer" className="btn-quiet self-start">Schlüssel bei fal.ai holen<ArrowUpRight className="h-3.5 w-3.5" /></a>

  return <div className="relative flex h-full min-h-0 flex-col">
    <SheetPage title={needsKey ? 'Ein Schlüssel, dann geht es los.' : 'Einstellungen'} lead={needsKey} narrow>
      <div className="stagger flex flex-col gap-12">
        {needsKey
          ? <section aria-label="fal.ai" className="-mt-2 flex flex-col gap-4">
            <p className="text-[15px] text-text-secondary">Er verbindet dein Studio mit Nano Banana 3 auf fal.ai.</p>
            {keyField}
            {keyLink}
          </section>
          : <SheetSection title="fal.ai" id="settings-key" aside={keyLink}>
            {keyField}
            <KeyField id="fal-billing-key" label="Admin-Schlüssel" value={localBillingKey} onChange={setLocalBillingKey} placeholder="Admin-Schlüssel für abgerechnete Kosten (optional)"
              title="Liest die tatsächlich abgerechneten Kosten je Auftrag. fal.ai verlangt dafür einen Admin-Schlüssel; ohne ihn wird der Schlüssel oben versucht. Wird nur lesend verwendet. Ein leeres Feld entfernt ihn." />
          </SheetSection>}

        <SheetSection title="Erstellen" id="settings-create">
          <div className="flex min-h-[40px] flex-wrap items-center justify-between gap-x-6 gap-y-2" title="Womit neue Entwürfe starten. Gründlich hilft bei dichtem Text und feinen Details, braucht aber mehr Denk-Tokens. Lässt sich für jeden Auftrag ändern.">
            <span className="text-[14px]">Sorgfalt</span>
            <LiquidTabs label="Sorgfalt" value={thinkingLevel} onChange={setThinkingLevel} tabs={THINKING_LEVELS.map(level => ({ value: level, label: THINKING_LABELS[level] }))} />
          </div>
          <Toggle label="JPEG-Nachbearbeitung" checked={antiDetection} onChange={setAntiDetection}
            hint="Neue flache Bilder werden als JPEG neu kodiert und um 1 % neu abgetastet; die Größe bleibt gleich. Transparente Bilder, Ergebnisse aus dem Editor, Print-Designs und Vektorgrafiken bleiben unverändert." />
        </SheetSection>

        <AutomationSection />

        <SheetSection title="App" id="settings-app" aside={<a className="btn-quiet" href="https://github.com/ibimspumo/ImageStudio" target="_blank" rel="noreferrer" title="Open Source unter MIT-Lizenz"><BrandIcon className="h-5 w-5" />Quellcode<ArrowUpRight className="h-3.5 w-3.5" /></a>}>
          <Toggle label="Beim Start nach Updates suchen" checked={autoCheckUpdates} onChange={setAutoCheckUpdates} hint="Downloads starten erst, wenn du sie auswählst." />
          <UpdateSection />
        </SheetSection>
      </div>
    </SheetPage>

    {/* Saving is explicit; the bar exists only while there is something to save or discard. */}
    {(dirty || error || conflicts.length > 0) && <div className="pointer-events-none absolute inset-x-0 bottom-5 z-[3] flex justify-center px-5">
      <div className="surface pointer-events-auto flex max-w-full items-center gap-2 rounded-full py-2 pl-6 pr-2 animate-fade-up">
        <p role={error ? 'alert' : 'status'} className={`mr-2 min-w-0 text-[13px] ${error ? 'text-danger' : 'text-text-secondary'}`}>
          {error || (conflicts.length > 0 ? `Inzwischen extern geändert: ${conflicts.join(', ')}` : 'Ungespeicherte Änderungen')}
        </p>
        <button type="button" className="btn-quiet" disabled={busy || !dirty} onClick={reset}>Verwerfen</button>
        <button type="button" className="send-btn !px-5" disabled={busy || !dirty} onClick={handleSave}>{busy ? 'Speichert …' : 'Speichern'}</button>
      </div>
    </div>}
  </div>
}
