import { useEffect, useState } from 'react'
import { AlertCircle, Pause, Play, RefreshCw, X } from 'lucide-react'
import { PromptText } from '../shared/PromptText'
import { Thinking } from '../shared/FormingField'
import { EmptyLine, SheetPage, SheetSection } from '../shared/sheet'
import { useGalleryStore, toDisplayUrl, type GalleryImage } from '../../stores/gallery-store'
import { useQueueStore, type QueueItem } from '../../stores/queue-store'
import { refreshGalleryBilling, useBillingSyncStore } from '../../lib/billing-sync'
import { getGalleryCosts } from '../../lib/gallery-costs'
import { derivationLabel, describeCost } from '../shared/derivation'

interface QueuePanelProps {
  onOpenImage?: (id: string) => void
}

const usd = (value: number): string => `${value.toFixed(3)} USD`
const seconds = (job: GalleryImage, now: number): string => `${Math.max(0, Math.round((job.durationMs ?? ((job.completedAt || now) - job.timestamp)) / 1000))} s`
const QUEUE_STATUS: Record<QueueItem['status'], string> = { pending: 'Wartet', active: 'Läuft', completed: 'Fertig', failed: 'Fehlgeschlagen', cancelled: 'Abgebrochen' }

/** A request that is still being worked on: it is the loudest thing on the page. */
function RunningJob({ job, now }: { job: GalleryImage; now: number }) {
  return <article className="working-line flex flex-col gap-1.5 rounded-[22px] bg-white/[0.06] px-5 py-4">
    <Thinking>{job.statusText || 'Das Bild entsteht …'}</Thinking>
    <p className="truncate text-[13px] text-text-secondary"><PromptText text={job.prompt || 'Ohne Beschreibung'} compact /></p>
    <p className="cost-note">{seconds(job, now)}{job.progressPercent != null && ` · etwa ${job.progressPercent} %`}</p>
  </article>
}

function FinishedJob({ job, now, onOpen }: { job: GalleryImage; now: number; onOpen?: () => void }) {
  const cost = describeCost(job)
  const failed = !!job.error || !!job.cancelled
  const timed = job.durationMs !== undefined || !!job.completedAt
  const openable = !!onOpen && !!job.filePath && !failed
  return <article className="panel-row group relative" title={job.error || undefined}>
    <span className="panel-thumb flex items-center justify-center bg-white/[0.06]">
      {job.filePath ? <img src={toDisplayUrl(job.previewPath ?? job.filePath)} alt="" loading="lazy" className="!object-cover" /> : <AlertCircle className="h-5 w-5 text-danger" />}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[14px] text-text-primary"><PromptText text={job.prompt || 'Ohne Beschreibung'} compact /></span>
      <span className={`block truncate text-[12px] ${failed ? 'text-danger' : 'text-text-muted'}`}>
        {job.cancelled ? 'Abgebrochen' : job.error || (job.derivation ? derivationLabel(job.derivation) : 'Bild')} · {new Date(job.timestamp).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}{timed && ` · ${seconds(job, now)}`}{cost && ` · ${cost.source}`}
      </span>
    </span>
    {cost && <span className="cost-note shrink-0">{cost.amount}</span>}
    {openable && <button type="button" className="absolute inset-0 rounded-[inherit]" aria-label="Öffnen" title="Im Editor öffnen" onClick={onOpen} />}
  </article>
}

function QueuedRequest({ item }: { item: QueueItem }) {
  const { cancelItem, removeFromQueue } = useQueueStore()
  const done = item.status === 'completed' || item.status === 'failed' || item.status === 'cancelled'
  return <article className={`panel-row ${item.status === 'active' ? 'working-line' : ''}`} title={item.error}>
    <span className="min-w-0 flex-1 pl-2">
      <span className="block truncate text-[14px] text-text-primary"><PromptText text={item.prompt} compact /></span>
      <span className={`block truncate text-[12px] tabular-nums ${item.status === 'failed' ? 'text-danger' : 'text-text-muted'}`}>
        {QUEUE_STATUS[item.status]} · {item.completedCount} von {item.totalCount} · {item.aspectRatio === 'auto' ? 'Auto' : item.aspectRatio} · {item.resolution}{item.error && ` · ${item.error}`}
      </span>
    </span>
    {item.status === 'pending' && <button type="button" className="icon-btn" aria-label="Wartenden Auftrag abbrechen" onClick={() => cancelItem(item.id)}><X className="h-4 w-4" /></button>}
    {done && <button type="button" className="icon-btn" aria-label="Auftrag aus der Liste entfernen" onClick={() => removeFromQueue(item.id)}><X className="h-4 w-4" /></button>}
  </article>
}

export function QueuePanel({ onOpenImage }: QueuePanelProps) {
  const { items, isProcessing, startProcessing, pauseProcessing, clearCompleted } = useQueueStore()
  const images = useGalleryStore(state => state.images)
  const billing = useBillingSyncStore()
  const jobs = images.filter(image => image.requestId || image.isLoading || image.error || image.cost !== undefined || image.durationMs !== undefined).sort((a, b) => b.timestamp - a.timestamp)
  const running = jobs.filter(job => job.isLoading)
  const finished = jobs.filter(job => !job.isLoading)
  const working = running.length > 0
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [working])

  const costs = getGalleryCosts(images, now)
  const waiting = items.filter(item => item.status === 'pending' || item.status === 'active').length
  const settled = items.length - waiting
  const costScope = `Kosten der gespeicherten Bilder, kein Kontostand. Gelöschte Bilder zählen nicht mit.${costs.missingCostCount > 0 ? ` Für ${costs.missingCostCount} Bilder fehlt eine Kostenangabe.` : ''}`

  return <SheetPage title="Aktivität" actions={<button type="button" className="btn-quiet" disabled={billing.running} title={billing.message} onClick={() => void refreshGalleryBilling()}>
    <RefreshCw className={`h-4 w-4 ${billing.running ? 'motion-safe:animate-spin' : ''}`} />{billing.running ? 'Kosten werden abgeglichen …' : 'Kosten mit fal.ai abgleichen'}
  </button>}>
    <p className="-mt-3 text-[15px] tabular-nums text-text-secondary" title={costScope}>
      Heute <strong className="font-semibold text-text-primary">{usd(costs.todaySpendUsd)}</strong> · gesamt <strong className="font-semibold text-text-primary">{usd(costs.gallerySpendUsd)}</strong> · davon {usd(costs.confirmedSpendUsd)} von fal.ai abgerechnet, der Rest nach Listenpreis
    </p>
    <p role="status" className="sr-only">{billing.message}</p>

    {!jobs.length && !items.length && <EmptyLine>Hier erscheint, was gerade entsteht und was es gekostet hat.</EmptyLine>}
    {working && <div className="stagger flex flex-col gap-2">{running.map(job => <RunningJob key={job.id} job={job} now={now} />)}</div>}

    {items.length > 0 && <SheetSection title="Warteschlange" aside={<>
      {settled > 0 && <button type="button" className="btn-quiet" onClick={clearCompleted}>Erledigte entfernen</button>}
      {waiting > 0 && <button type="button" className="round-btn" aria-label={isProcessing ? 'Warteschlange pausieren' : 'Warteschlange fortsetzen'} title={isProcessing ? 'Hält den nächsten Start an. Was läuft, läuft weiter.' : 'Fortsetzen'}
        onClick={isProcessing ? pauseProcessing : startProcessing}>{isProcessing ? <Pause className="h-[18px] w-[18px]" /> : <Play className="h-[18px] w-[18px]" />}</button>}
    </>}>
      <div className="stagger flex flex-col gap-2">{items.map(item => <QueuedRequest key={item.id} item={item} />)}</div>
    </SheetSection>}

    {finished.length > 0 && <div className="stagger flex flex-col gap-2">
      {finished.map(job => <FinishedJob key={job.id} job={job} now={now} onOpen={onOpenImage && (() => onOpenImage(job.id))} />)}
    </div>}
  </SheetPage>
}
