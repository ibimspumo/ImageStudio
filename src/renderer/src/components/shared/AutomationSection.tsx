import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { AutomationStatus } from '../../../../shared/automation'
import { SheetSection, SwitchButton } from './sheet'
import { logger } from '../../lib/logger'

export function AutomationSection() {
  const [status, setStatus] = useState<AutomationStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [port, setPort] = useState('48765')
  const [options, setOptions] = useState(false)
  const [showPrompt, setShowPrompt] = useState(false)
  const mounted = useRef(true)
  const lastPort = useRef<number | null>(null)

  useEffect(() => {
    mounted.current = true
    let pending = false
    const refresh = async () => {
      if (pending) return
      pending = true
      try {
        const next = await window.api.getAutomationStatus()
        if (mounted.current) {
          if (lastPort.current !== next.port) setPort(String(next.port))
          lastPort.current = next.port
          setStatus(next)
        }
      } catch (cause) {
        if (mounted.current) setError(String(cause))
      } finally { pending = false }
    }
    void refresh()
    const timer = setInterval(refresh, 3000)
    return () => { mounted.current = false; clearInterval(timer) }
  }, [])

  const update = async (operation: () => Promise<AutomationStatus>) => {
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      const next = await operation()
      if (mounted.current) { setStatus(next); setPort(String(next.port)) }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
    } finally { if (mounted.current) setBusy(false) }
  }

  const copyPrompt = async () => {
    if (!status?.running) return
    try {
      await navigator.clipboard.writeText(status.setupPrompt)
      setCopied(true)
      setError('')
    } catch (cause) {
      logger.warn('AutomationSection', 'Clipboard write failed', cause)
      setOptions(true)
      setShowPrompt(true)
      setError('Die Zwischenablage ist nicht verfügbar. Markiere und kopiere den Text unten.')
    }
  }

  const validPort = /^\d+$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535
  const ready = !!status?.running && status.rendererReady
  const state = !status ? 'Lädt …' : busy ? 'Wird aktualisiert …' : ready ? 'Bereit, nur auf diesem Computer' : status.running ? 'Wartet auf das Studio …' : status.enabled ? 'Nicht verfügbar' : 'Aus'

  return (
    <SheetSection title="KI-Verbindung" id="automation-heading" aside={<SwitchButton label="Lokale KI-Verbindung aktivieren" checked={status?.enabled ?? false} disabled={busy || !status}
      onChange={enabled => update(() => window.api.configureAutomation({ enabled }))} />}>
      <p role="status" className="text-[14px] text-text-secondary" title={status?.enabled ? status.url : 'Verbindet Codex, Claude Code und andere KI-Werkzeuge mit ImageStudio auf diesem Computer.'}>
        {state}{status?.enabled && ' · Verbundene Werkzeuge können kostenpflichtig Bilder erstellen und deinen Schlüssel abrufen.'}
      </p>

      {status?.enabled && <div className="flex flex-wrap items-center gap-2 animate-fade-up">
        <button type="button" className="btn-quiet" onClick={copyPrompt} disabled={!ready || busy} title="Füge den Text in dein KI-Werkzeug ein und lasse ImageStudio geöffnet. Manche Werkzeuge brauchen danach einen Neustart.">
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied ? 'Einrichtung kopiert' : 'Einrichtung kopieren'}
        </button>
        <button type="button" className="btn-quiet" aria-expanded={options} onClick={() => setOptions(!options)}>Port und Token</button>
      </div>}

      {status?.enabled && options && <div className="flex flex-col gap-3 animate-fade-up">
        <div className="flex flex-wrap items-center gap-2">
          <input id="automation-port" aria-label="Lokaler Port" title="Lokaler Port, 1024 bis 65535" inputMode="numeric" value={port} onChange={event => setPort(event.target.value)} className="field !w-28 tabular-nums" />
          <button type="button" className="btn-quiet" disabled={busy || !status || !validPort || Number(port) === status.port} onClick={() => update(() => window.api.configureAutomation({ port: Number(port) }))}>Port übernehmen</button>
          <button type="button" className="btn-quiet" disabled={busy || !status} onClick={() => update(() => window.api.rotateAutomationToken())} title="Trennt bestehende Verbindungen. Kopiere danach die Einrichtung neu.">Token erneuern</button>
          <button type="button" className="btn-quiet" aria-expanded={showPrompt} onClick={() => setShowPrompt(!showPrompt)}>Einrichtung {showPrompt ? 'verbergen' : 'anzeigen'}</button>
        </div>
        {!validPort && <p role="alert" className="notice">Der Port muss zwischen 1024 und 65535 liegen.</p>}
        {showPrompt && <textarea aria-label="Einrichtung der KI-Verbindung" readOnly value={status.setupPrompt} className="field h-48 resize-y select-text font-mono !text-[12px] leading-relaxed" />}
      </div>}

      {(error || status?.error) && <p role="alert" className="notice break-words">{error || status?.error}</p>}
    </SheetSection>
  )
}
