import { useEffect, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { UpdateStatus } from '../../../../preload/index.d'
import { logger } from '../../lib/logger'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** One row: the installed version, what is known about a newer one, and the single next step. */
export function UpdateSection() {
  const [status, setStatus] = useState<UpdateStatus | null>(null)

  useEffect(() => {
    window.api.getUpdateStatus().then(setStatus).catch(cause => logger.warn('UpdateSection', 'Update status is not available yet', cause))
    return window.api.onUpdateStatus(setStatus)
  }, [])

  const state = status?.state ?? 'idle'
  const busy = state === 'checking' || state === 'downloading' || state === 'installing'
  const restarts = status?.installMode === 'restart' || status?.installMode === 'replace-app'

  const install = async (): Promise<void> => {
    const result = await window.api.installUpdate()
    if (!result.success && result.error) setStatus(previous => (previous ? { ...previous, state: 'error', error: result.error } : previous))
  }

  const note = state === 'checking' ? 'Sucht nach Updates …'
    : state === 'not-available' ? 'Aktuell'
    : state === 'available' ? `Version ${status?.version} ist da`
    : state === 'downloading' ? `Lädt ${status?.progress ?? 0} % · ${formatBytes(status?.transferred ?? 0)} von ${formatBytes(status?.total ?? 0)}`
    : state === 'downloaded' ? `Version ${status?.version} ist geladen`
    : state === 'installing' ? 'Update vorbereitet. ImageStudio wird neu gestartet…'
    : ''

  return <div className="flex flex-col gap-3">
    <div className={`flex min-h-[40px] flex-wrap items-center gap-x-3 gap-y-2 ${state === 'downloading' ? 'working-line pt-2' : ''}`}>
      <span className="text-[14px] tabular-nums">Version {status?.currentVersion ?? '—'}</span>
      <span role="status" className="mr-auto text-[13px] tabular-nums text-text-muted">{note}</span>
      {status?.releaseUrl && (state === 'available' || state === 'downloaded') && <a href={status.releaseUrl} target="_blank" rel="noreferrer" className="btn-quiet">Was ist neu<ArrowUpRight className="h-3.5 w-3.5" /></a>}
      {state === 'available' && status?.canInstall && <button type="button" className="send-btn !px-5" onClick={async () => setStatus(await window.api.downloadUpdate())}>Update herunterladen</button>}
      {state === 'downloaded' && <button type="button" className="send-btn !px-5" onClick={install}>{restarts ? 'Neu starten und installieren' : 'Installationsdatei öffnen'}</button>}
      {state === 'downloaded' && !restarts && <button type="button" className="btn-quiet" onClick={() => window.api.revealUpdate()}>Im Ordner zeigen</button>}
      {state !== 'available' && state !== 'downloaded' && <button type="button" className="btn-quiet" disabled={busy} onClick={async () => setStatus(await window.api.checkForUpdates())}>Jetzt prüfen</button>}
    </div>
    {state === 'error' && <p role="alert" className="notice">{status?.error}</p>}
    {state === 'available' && !status?.canInstall && <p className="notice">Das ist eine Entwicklungsversion. Updates installierst du über die Release-Seite.</p>}
    {state === 'downloaded' && !restarts && <p className="notice">{status?.installReason && `${status.installReason} `}Ziehe ImageStudio aus der Installationsdatei in „Programme“ und öffne die App erneut.</p>}
  </div>
}
