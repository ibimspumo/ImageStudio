import { useEffect, useState } from 'react'
import { ArrowUpCircle, Box, Check, Download, Maximize2, Save, Scissors, Sparkles, ZoomOut } from 'lucide-react'
import { toDisplayUrl, useGalleryStore, type GalleryImage } from '../../stores/gallery-store'
import { runImageTool, useImageGeneration } from '../../hooks/useImageGeneration'
import { EDIT_ASPECT_RATIOS, ZOOM_LEVELS, loadEditingImage, prepareImageEdit, type ImageEdit } from '../../lib/image-editing'
import { prepareImageTool } from '../../lib/image-tools'
import { saveDerivedImage } from '../../lib/derived-images'
import { mapOf, pendingOf } from '../../lib/workbench'
import { prepareVectorize, previewVectorEdits, readVectorTexts, saveVectorEdits, type VectorText, type VectorTextEdit } from '../../lib/vector-text'
import { neutralImageName } from '../../lib/anti-detection'
import { logger } from '../../lib/logger'
import { estimateJobCost, UPSCALE_RESOLUTIONS, MAX_CUTOUT_OBJECTS, MAP_TASK_LABELS, type CutoutPlacement, type MapTask, type UpscaleResolution } from '../../../../shared/image-jobs'
import { aspectRatioForSource, formatCost, resolutionTierOf, RESOLUTIONS, type OutputFormat } from '../../../../shared/image-models'
import { RatioBox } from '../input/TunePanel'
import { Dock, Field, Notice, OnPicture, OnStage, PaidAction, Panel, Segmented, started, useAction, useEditor, useToolPreview } from './parts'
import { DepthStage } from './DepthStage'

export interface ToolProps { image: GalleryImage }

const tier = (image: GalleryImage) => resolutionTierOf(image.width ?? 0, image.height ?? 0)

/** Lift named objects out onto real transparency. */
export function CutoutTool({ image }: ToolProps) {
  const { onStarted } = useEditor()
  const [objects, setObjects] = useState('')
  const [placement, setPlacement] = useState<CutoutPlacement>('original')
  const action = useAction()
  const list = objects.split(/[\n,]/).map(item => item.trim()).filter(Boolean)
  const preview = useToolPreview(image, { kind: 'cutout', objects: list, placement })
  return <>
    <Panel title="Freistellen" lead="Hebt Motive als PNG mit echter Transparenz heraus – mit feinen Haaren, weichen Kanten und ergänzten verdeckten Stellen.">
      <Field label="Was" hint={`Ein Objekt pro Zeile, höchstens ${MAX_CUTOUT_OBJECTS}. Leer lassen für das Hauptmotiv.`}>
        <textarea className="field min-h-[96px] resize-none leading-relaxed" value={objects} onChange={event => setObjects(event.target.value)} placeholder={'die Person links\nder rote Rucksack'} />
      </Field>
      <Segmented label="Position" value={placement} onChange={setPlacement} options={[
        { value: 'original', label: 'An Ort und Stelle', title: 'Gleiche Leinwand, gleiche Position – passt wieder genau aufs Original' },
        { value: 'centered', label: 'Zentriert', title: 'Mittig mit gleichmäßigem Rand – als eigenständiges Asset' },
      ]} />
    </Panel>
    <Dock><PaidAction label={list.length > 1 ? `${list.length} Objekte freistellen` : 'Freistellen'} estimate={preview.prepared?.estimatedCost} busy={action.busy} disabled={!preview.prepared} error={action.error || preview.error}
      onClick={() => action.run(() => { if (preview.prepared) onStarted(started(runImageTool(preview.prepared))) })} icon={<Scissors className="h-4 w-4" />} /></Dock>
  </>
}

/** Raise the resolution without changing the picture. */
export function UpscaleTool({ image }: ToolProps) {
  const { onStarted } = useEditor()
  const current = tier(image)
  const reachable = UPSCALE_RESOLUTIONS.filter(target => RESOLUTIONS.indexOf(target) > RESOLUTIONS.indexOf(current) && !(target === '8K' && current === '1K'))
  const [resolution, setResolution] = useState<UpscaleResolution>(reachable[0] ?? '8K')
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('png')
  const action = useAction()
  const preview = useToolPreview(image, reachable.length ? { kind: 'upscale', resolution, outputFormat } : null)
  const hints: Record<UpscaleResolution, string> = { '2K': 'Für Bildschirme', '4K': 'Für Druck und große Flächen', '8K': 'Maximum · sehr große Datei' }
  return <>
    <Panel title="Schärfer" lead={<>Vergrößert das Bild, ohne es neu zu erfinden. Aktuell {image.width?.toLocaleString('de-DE')} × {image.height?.toLocaleString('de-DE')} px ({current}).</>}>
      {reachable.length === 0
        ? <Notice>Dieses Bild hat bereits 8K. Größer geht es nicht.</Notice>
        : <>
          <div className="stagger flex flex-col gap-2" role="group" aria-label="Zielgröße">
            {UPSCALE_RESOLUTIONS.map(target => <button key={target} type="button" className="panel-row" aria-pressed={target === resolution} disabled={!reachable.includes(target)} onClick={() => setResolution(target)}
              title={target === '8K' && current === '1K' ? '8K braucht ein Ausgangsbild ab 2K. Skaliere zuerst auf 2K oder 4K.' : undefined}>
              <span className="w-12 text-center text-[19px] font-semibold tabular-nums">{target}</span>
              <span className="text-[13px] text-text-secondary">{reachable.includes(target) ? hints[target] : target === '8K' && current === '1K' ? 'Erst ab einem 2K-Bild' : 'Schon erreicht'}</span>
            </button>)}
          </div>
          <Segmented label="Dateiformat" value={outputFormat} onChange={setOutputFormat} options={[
            { value: 'png', label: 'PNG' },
            { value: 'jpeg', label: 'JPEG', disabled: image.hasAlpha, title: image.hasAlpha ? 'JPEG kann keine Transparenz speichern' : undefined },
            { value: 'webp', label: 'WebP' },
          ]} />
          {resolution === '8K' && <Notice>8K-Dateien sind als PNG rund 100 MB groß und brauchen mehrere Minuten.</Notice>}
        </>}
    </Panel>
    {reachable.length > 0 && <Dock><PaidAction label={`Auf ${resolution} hochskalieren`} estimate={preview.prepared?.estimatedCost} busy={action.busy} disabled={!preview.prepared} error={action.error || preview.error}
      onClick={() => action.run(() => { if (preview.prepared) onStarted(started(runImageTool(preview.prepared))) })} icon={<ArrowUpCircle className="h-4 w-4" />} /></Dock>}
  </>
}

/** Re-frame the picture: another aspect ratio, or the same scene from further away. */
export function FormatTool({ image }: ToolProps) {
  const { onStarted } = useEditor()
  const { generate } = useImageGeneration()
  const sourceRatio = aspectRatioForSource(image.width ?? 0, image.height ?? 0)
  const [choice, setChoice] = useState<string>(EDIT_ASPECT_RATIOS.find(item => item !== sourceRatio && item === '16:9') ?? '1:1')
  const action = useAction()
  const estimate = estimateJobCost({ kind: 'generate', prompt: 'format', aspectRatio: 'auto', resolution: tier(image), thinkingLevel: 'high', references: [{ label: 'source', images: [''] }] })
  const zoom = choice.startsWith('zoom:') ? Number(choice.slice(5)) : null
  const submit = () => action.run(async () => {
    const edit: ImageEdit = zoom ? { operation: 'zoom_out', factor: zoom } : { operation: 'aspect_ratio', aspectRatio: choice }
    onStarted(started(generate(await prepareImageEdit(image, edit))))
  })
  return <>
    <Panel title="Größe ändern" lead="Das Motiv bleibt, die Szene wird passend weitergeführt statt abgeschnitten.">
      <div className="stagger grid grid-cols-2 gap-2" role="group" aria-label="Neues Seitenverhältnis">
        {EDIT_ASPECT_RATIOS.map(item => <button key={item} type="button" className="panel-row" aria-pressed={item === choice} disabled={item === sourceRatio} title={item === sourceRatio ? 'Das Bild hat dieses Seitenverhältnis bereits' : undefined} onClick={() => setChoice(item)}>
          <span className="flex h-5 w-6 items-center justify-center"><RatioBox ratio={item} active={false} size={18} /></span>
          <span className="text-[14px] tabular-nums">{item}</span>
        </button>)}
      </div>
      <div>
        <span className="field-label">Herauszoomen</span>
        <div className="seg" role="group" aria-label="Herauszoomen">
          {ZOOM_LEVELS.map(level => <button key={level} type="button" aria-pressed={zoom === level} onClick={() => setChoice(`zoom:${level}`)}>{level}×</button>)}
        </div>
      </div>
    </Panel>
    <Dock><PaidAction label={zoom ? `${zoom}× herauszoomen` : `Auf ${choice} anpassen`} estimate={estimate} busy={action.busy} error={action.error} onClick={submit} icon={zoom ? <ZoomOut className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />} /></Dock>
  </>
}

/** Live text in a vector file: change wording, colour and typeface without asking the model again. */
export function VectorTool({ image }: ToolProps) {
  const { onStarted, openImage } = useEditor()
  const { generate } = useImageGeneration()
  const [texts, setTexts] = useState<VectorText[] | null>(null)
  const [edits, setEdits] = useState<Record<number, VectorTextEdit>>({})
  const [preview, setPreview] = useState<string>()
  const [loadError, setLoadError] = useState('')
  const action = useAction()
  const pending = Object.values(edits)

  useEffect(() => {
    setTexts(null); setEdits({}); setPreview(undefined); setLoadError('')
    if (!image.svgPath) return
    let active = true
    readVectorTexts(image)
      .then(list => { if (active) setTexts(list) })
      .catch(error => { logger.error('VectorTool', 'Could not read SVG', error); if (active) setLoadError(error instanceof Error ? error.message : 'Die Vektordatei konnte nicht gelesen werden.') })
    return () => { active = false }
  }, [image.id, image.svgPath])

  useEffect(() => {
    if (!image.svgPath || !pending.length) { setPreview(undefined); return }
    let active = true
    previewVectorEdits(image, pending)
      .then(url => { if (active) setPreview(url) })
      .catch(error => { if (active) setLoadError(error instanceof Error ? error.message : 'Die Vorschau konnte nicht erstellt werden.') })
    return () => { active = false }
  }, [image.id, JSON.stringify(edits)])

  const change = (index: number, patch: Omit<VectorTextEdit, 'index'>): void => {
    setLoadError('')
    setEdits(current => ({ ...current, [index]: { ...current[index], index, ...patch } }))
  }

  if (!image.svgPath) {
    const estimate = estimateJobCost({ kind: 'vector', prompt: 'vectorize', aspectRatio: 'auto', resolution: '2K', thinkingLevel: 'high', references: [{ label: 'source', images: [''] }] })
    return <>
      <Panel title="Text" lead="Baut das Bild als Vektorgrafik nach. Schrift wird zu echtem Text, den du danach einfach umschreibst – ohne neue Anfrage.">
        <Notice>Das ist ein Nachbau durch das Modell, keine pixelgenaue Nachzeichnung. Nicht frei verfügbare Schriften werden durch die ähnlichste Standardschrift ersetzt.</Notice>
      </Panel>
      <Dock><PaidAction label="Text editierbar machen" estimate={estimate} busy={action.busy} error={action.error} onClick={() => action.run(async () => { onStarted(started(generate(await prepareVectorize(image)))) })} icon={<Sparkles className="h-4 w-4" />} /></Dock>
    </>
  }

  return <>
    {preview && <OnPicture><img src={preview} alt="" className="frame-fill" /></OnPicture>}
    <Panel title="Text" lead="Echter Text: Ändere Wortlaut, Farbe oder Schrift. Kostet nichts.">
      {(action.error || loadError) && <Notice tone="error">{action.error || loadError}</Notice>}
      {texts === null && !loadError && <p className="panel-lead" role="status">Texte werden gelesen …</p>}
      {texts?.length === 0 && <Notice>In dieser Vektordatei steht kein editierbarer Text.</Notice>}
      <div className="stagger flex flex-col gap-2">
        {texts?.map(item => {
          const edit = edits[item.index]
          return <fieldset key={item.index} className="flex flex-col gap-2 rounded-[20px] bg-white/[0.07] p-2.5 backdrop-blur-xl">
            <legend className="sr-only">Text {item.index + 1}</legend>
            <textarea aria-label={`Wortlaut von Text ${item.index + 1}`} className="field resize-none !bg-transparent text-[15px] font-medium" rows={1} value={edit?.text ?? item.text} onChange={event => change(item.index, { text: event.target.value })} />
            <div className="flex items-center gap-2 px-1.5 pb-1">
              <input type="color" aria-label={`Farbe von Text ${item.index + 1}`} className="h-7 w-7 flex-none cursor-pointer rounded-full border-0 bg-transparent p-0"
                value={/^#[0-9a-f]{6}$/i.test(edit?.fill ?? item.fill ?? '') ? (edit?.fill ?? item.fill)! : '#000000'} onChange={event => change(item.index, { fill: event.target.value })} />
              <input aria-label={`Schrift von Text ${item.index + 1}`} className="min-w-0 flex-1 bg-transparent text-[13px] text-text-secondary outline-none" value={edit?.fontFamily ?? item.fontFamily ?? ''} placeholder="Schrift" onChange={event => change(item.index, { fontFamily: event.target.value })} />
            </div>
          </fieldset>
        })}
      </div>
    </Panel>
    <Dock><div className="flex items-center gap-2 animate-fade-up">
      <button type="button" className="btn-primary" disabled={!pending.length || action.busy} onClick={() => action.run(async () => openImage((await saveVectorEdits(image, pending)).id))}><Save className="h-4 w-4" />Als neue Fassung sichern</button>
      <button type="button" className="btn-quiet !min-h-[52px]" onClick={() => action.run(async () => {
        const result = await window.api.exportImageFile(image.svgPath!, neutralImageName('svg'))
        if (!result.success && !result.cancelled) throw new Error(result.error || 'Der Export ist fehlgeschlagen.')
      })}><Download className="h-4 w-4" />SVG</button>
    </div></Dock>
  </>
}

const MAP_HINTS: Record<MapTask, string> = {
  metric_depth: 'Wie weit jeder Bildpunkt entfernt ist',
  surface_normals: 'Wohin jede Fläche zeigt – für genaues Licht',
  instance_segmentation: 'Jedes Exemplar einer Kategorie als eigene Fläche',
}

/** Depth and surface maps turn the flat picture into something light and a camera can move through. */
export function DepthTool({ image }: ToolProps) {
  const { onStarted, openImage } = useEditor()
  const images = useGalleryStore(state => state.images)
  const depth = mapOf(images, image, 'metric_depth')
  const normals = mapOf(images, image, 'surface_normals')
  const action = useAction()
  const mapCost = estimateJobCost({ kind: 'map', task: 'metric_depth', source: 'source', sourceWidth: image.width ?? 1024, sourceHeight: image.height ?? 1024 })
  const running = (task: MapTask) => pendingOf(images, image, 'map', task) > 0
  const missing = ([['metric_depth', depth], ['surface_normals', normals]] as const).filter(([task, map]) => !map && !running(task)).map(([task]) => task)

  const request = (tasks: MapTask[]) => action.run(async () => {
    const ids: string[] = []
    for (const task of tasks) ids.push(...started(runImageTool(await prepareImageTool(image, { kind: 'map', task }))))
    onStarted(ids)
  })

  return <>
    {depth && <OnStage><DepthStage
      key={`${depth.id}-${normals?.id ?? ''}`} className="absolute inset-0"
      image={image} depth={depth} normals={normals}
      onSave={async (dataUrl: string, title: string) => {
        const rendered = await loadEditingImage(dataUrl)
        openImage((await saveDerivedImage({ source: image, dataUrl, width: rendered.naturalWidth, height: rendered.naturalHeight, title: `${title} · ${image.prompt}`, kind: 'composite', hasAlpha: false })).id)
      }}
    /></OnStage>}
    {!depth && <Panel title="Tiefe & Licht" lead="Macht aus dem flachen Bild einen Raum: kippen, ein eigenes Licht setzen, die Schärfe verlegen. Dafür berechnet das Modell einmalig zwei Karten.">
      <ul className="stagger flex flex-col gap-2">
        {(['metric_depth', 'surface_normals'] as const).map(task => <li key={task} className={`panel-row ${running(task) ? 'working-line' : ''}`}>
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-white/10">{(task === 'metric_depth' ? depth : normals) ? <Check className="h-4 w-4 text-success" /> : <Box className="h-4 w-4" />}</span>
          <span className="min-w-0"><span className="block text-[14px]">{MAP_TASK_LABELS[task]}</span><span className="block text-[12px] text-text-muted">{running(task) ? 'Wird berechnet …' : MAP_HINTS[task]}</span></span>
        </li>)}
      </ul>
    </Panel>}
    {missing.length > 0 && <Dock><PaidAction
      label={depth ? 'Flächen für genaueres Licht berechnen' : 'Räumlich machen'} estimate={mapCost * missing.length} busy={action.busy} error={action.error}
      onClick={() => request(missing)} icon={<Sparkles className="h-4 w-4" />} /></Dock>}
  </>
}

/** A segment map of one category; a technical map for use outside the app. */
export function SegmentRequest({ image }: ToolProps) {
  const { onStarted } = useEditor()
  const images = useGalleryStore(state => state.images)
  const segments = mapOf(images, image, 'instance_segmentation')
  const [target, setTarget] = useState('')
  const action = useAction()
  const cost = estimateJobCost({ kind: 'map', task: 'metric_depth', source: 'source', sourceWidth: image.width ?? 1024, sourceHeight: image.height ?? 1024 })
  return <details className="rounded-[18px] bg-white/[0.07]">
    <summary className="cursor-pointer px-4 py-3 text-[13px] text-text-secondary">Segmentkarte</summary>
    <div className="flex flex-col gap-3 px-3 pb-3">
      <p className="text-[12px] leading-relaxed text-text-muted">{MAP_HINTS.instance_segmentation}, zum Beispiel jede Person.</p>
      <input className="field" aria-label="Kategorie" value={target} onChange={event => setTarget(event.target.value)} placeholder="Person" />
      {action.error && <Notice tone="error">{action.error}</Notice>}
      <button type="button" className="btn-quiet" disabled={!target.trim() || action.busy}
        onClick={() => action.run(async () => { onStarted(started(runImageTool(await prepareImageTool(image, { kind: 'map', task: 'instance_segmentation', target })))) })}>Berechnen · ca. {formatCost(cost)}</button>
      {segments && <img src={toDisplayUrl(segments.previewPath ?? segments.filePath)} alt="Segmentkarte" className="w-full rounded-xl" />}
    </div>
  </details>
}
