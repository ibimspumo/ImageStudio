import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUp, ChevronRight, Eraser, Eye, EyeOff, Layers, MoveDown, MoveUp, RotateCcw, Save, Sparkles, Trash2, Undo2, Wand2, X } from 'lucide-react'
import { toDisplayUrl, useGalleryStore, type GalleryImage } from '../../stores/gallery-store'
import { LAYER_SCALE, resolveStack, useLayerStackStore, type StackedLayer } from '../../stores/layer-stack-store'
import { runImageTool, useImageGeneration } from '../../hooks/useImageGeneration'
import { layerTransform, readLayerAlpha, saveArrangedStack, toLayerSpace, type LayerAlpha } from '../../lib/layer-compose'
import { maskEdit, objectEdit, prepareImageEdit } from '../../lib/image-editing'
import { inspectSource } from '../../lib/image-tools'
import { pinEdit, type Pin as PinnedChange } from '../../lib/markers'
import { layerSetsOf, pendingOf } from '../../lib/workbench'
import { estimateJobCost, LAYER_COUNT } from '../../../../shared/image-jobs'
import { formatCost, resolutionTierOf } from '../../../../shared/image-models'
import { logger } from '../../lib/logger'
import { Dock, Field, Notice, OnPicture, PaidAction, Panel, Segmented, started, useAction, useEditor, useToolPreview } from './parts'
import { BrushLayer, type BrushHandle } from './BrushLayer'
import { Aura } from '../shared/FluidField'
import type { ToolProps } from './tools'

const tier = (image: GalleryImage) => resolutionTierOf(image.width ?? 0, image.height ?? 0)
const editEstimate = (image: GalleryImage, references = 1, mask = false) =>
  estimateJobCost({ kind: 'generate', prompt: 'edit', aspectRatio: 'auto', resolution: tier(image), references: [{ label: 'source', images: Array.from({ length: references }, () => '') }], maskImage: mask ? 'mask' : undefined })

/** The field under the picture: say what should change, press return. */
export function PromptPill({ image }: ToolProps) {
  const { onStarted } = useEditor()
  const { generate } = useImageGeneration()
  const [text, setText] = useState('')
  const action = useAction()
  const submit = () => action.run(async () => {
    onStarted(started(generate(await prepareImageEdit(image, { operation: 'edit', instruction: text }))))
    setText('')
  })
  return <Dock>
    {action.error && <Notice tone="error">{action.error}</Notice>}
    <div className="pill-shell"><Aura energy={action.busy ? 1 : 0} /><form className="pill" onSubmit={event => { event.preventDefault(); if (text.trim()) void submit() }}>
      <input aria-label="Änderung beschreiben" value={text} onChange={event => setText(event.target.value)} placeholder="Beschreibe deine Änderungen" disabled={action.busy} />
      <span className="cost-note whitespace-nowrap" title="Schätzung zum Listenpreis">ca. {formatCost(editEstimate(image))}</span>
      <button type="submit" className="send-btn" aria-label="Änderung anwenden" disabled={!text.trim() || action.busy}><ArrowUp className="h-[18px] w-[18px]" /></button>
    </form></div>
  </Dock>
}

interface Pin extends PinnedChange { id: number }

/** Click anywhere on the picture and write, right there, what should change at that spot. */
export function PinTool({ image }: ToolProps) {
  const { onStarted } = useEditor()
  const { generate } = useImageGeneration()
  const [pins, setPins] = useState<Pin[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const nextId = useRef(1)
  const action = useAction()
  const filled = pins.filter(pin => pin.note.trim())

  const submit = () => action.run(async () => {
    onStarted(started(generate(await prepareImageEdit(image, await pinEdit(toDisplayUrl(image.filePath), filled)))))
    setPins([]); setActiveId(null)
  })
  const update = (id: number, note: string) => setPins(current => current.map(pin => pin.id === id ? { ...pin, note } : pin))
  const remove = (id: number) => { setPins(current => current.filter(pin => pin.id !== id)); setActiveId(null) }
  const active = pins.find(pin => pin.id === activeId)

  return <>
    <OnPicture>
      <div className="absolute inset-0 cursor-crosshair rounded-[inherit]" role="application" aria-label="Ins Bild klicken, um dort eine Änderung zu notieren"
        onClick={event => {
          if (event.target !== event.currentTarget) return
          const rect = event.currentTarget.getBoundingClientRect()
          const id = nextId.current++
          // An empty pin left behind by the previous click is replaced, not kept.
          setPins(current => [...current.filter(pin => pin.note.trim()), { id, x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height, note: '' }])
          setActiveId(id)
        }}>
        {pins.map((pin, index) => <button key={pin.id} type="button" className="pin" style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }} aria-label={`Änderung ${index + 1}${pin.note ? `: ${pin.note}` : ''}`} onClick={() => setActiveId(pin.id)}>{index + 1}</button>)}
        {active && <form className="pin-note" style={{ left: `clamp(8px, calc(${active.x * 100}% - 150px), calc(100% - 308px))`, top: active.y > 0.8 ? `calc(${active.y * 100}% - 68px)` : `calc(${active.y * 100}% + 22px)` }}
          onSubmit={event => { event.preventDefault(); setActiveId(null) }} onClick={event => event.stopPropagation()}>
          <input autoFocus aria-label="Was soll sich hier ändern?" value={active.note} onChange={event => update(active.id, event.target.value)} placeholder="Was soll sich hier ändern?" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); active.note.trim() ? setActiveId(null) : remove(active.id) } }} />
          <button type="button" className="icon-btn" aria-label="Diese Änderung verwerfen" onClick={() => remove(active.id)}><X className="h-4 w-4" /></button>
        </form>}
      </div>
    </OnPicture>
    <Panel title="Änderung hinzufügen" lead="Klicke auf eine Stelle im Bild und schreibe dort, was sich ändern soll. Mehrere Stellen gehen in einem Durchgang.">
      {pins.length > 0 && <ol className="stagger flex flex-col gap-2">
        {pins.map((pin, index) => <li key={pin.id}><button type="button" className="panel-row" aria-pressed={pin.id === activeId} onClick={() => setActiveId(pin.id)}>
          <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-white text-[12px] font-bold text-black">{index + 1}</span>
          <span className={`min-w-0 flex-1 truncate text-[14px] ${pin.note ? '' : 'text-text-muted'}`}>{pin.note || 'Noch leer'}</span>
        </button></li>)}
      </ol>}
    </Panel>
    {filled.length > 0 && <Dock><PaidAction label={filled.length === 1 ? 'Änderung anwenden' : `${filled.length} Änderungen anwenden`} estimate={editEstimate(image, 2)} busy={action.busy} error={action.error} onClick={submit} icon={<Sparkles className="h-4 w-4" />} /></Dock>}
  </>
}

/** Paint over what should go. */
export function EraseTool({ image }: ToolProps) {
  const { onStarted } = useEditor()
  const { generate } = useImageGeneration()
  const brush = useRef<BrushHandle>(null)
  const [size, setSize] = useState(0.07)
  const [painted, setPainted] = useState(false)
  const [replacement, setReplacement] = useState('')
  const action = useAction()
  const submit = () => action.run(async () => {
    const source = await inspectSource(image)
    onStarted(started(generate(await prepareImageEdit(image, maskEdit(image, brush.current!.exportMask(source.width, source.height), replacement)))))
    brush.current?.clear()
  })
  return <>
    <OnPicture><BrushLayer ref={brush} size={size} onChange={setPainted} /></OnPicture>
    <Panel title="Entfernen" lead="Übermale, was weg soll – ruhig großzügig, samt Schatten. Alles außerhalb bleibt pixelgenau.">
      <Field label={`Pinselgröße`}><input type="range" className="w-full" min={0.015} max={0.2} step={0.005} value={size} onChange={event => setSize(Number(event.target.value))} /></Field>
      <div className="flex gap-2">
        <button type="button" className="btn-quiet flex-1" disabled={!painted} onClick={() => brush.current?.undo()}><Undo2 className="h-4 w-4" />Rückgängig</button>
        <button type="button" className="btn-quiet flex-1" disabled={!painted} onClick={() => brush.current?.clear()}><Eraser className="h-4 w-4" />Leeren</button>
      </div>
      <Field label="Stattdessen einsetzen" hint="Leer lassen, um die Stelle einfach zu schließen.">
        <input className="field" value={replacement} onChange={event => setReplacement(event.target.value)} placeholder="ein Strauß Tulpen" />
      </Field>
    </Panel>
    {painted && <Dock><PaidAction label={replacement.trim() ? 'Ersetzen' : 'Entfernen'} estimate={editEstimate(image, 1, true)} busy={action.busy} error={action.error} onClick={submit} icon={<Trash2 className="h-4 w-4" />} /></Dock>}
  </>
}

const NUDGE = 0.005

/**
 * The picture taken apart into objects. Each one gets a point of light on the
 * picture; pick one to move it, resize it, recolour it or rewrite it.
 */
export function SelectTool({ image }: ToolProps) {
  const { onStarted, openImage } = useEditor()
  const images = useGalleryStore(state => state.images)
  const arrangements = useLayerStackStore(state => state.arrangements)
  const { place, shift, reset } = useLayerStackStore.getState()
  const { generate } = useImageGeneration()
  const sets = layerSetsOf(images, image)
  const [setId, setSetId] = useState<string | undefined>(sets[0])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [alphas, setAlphas] = useState<Record<string, LayerAlpha>>({})
  const [change, setChange] = useState('')
  const running = pendingOf(images, image, 'layer')
  const action = useAction()
  const drag = useRef<{ id: string; startX: number; startY: number; x: number; y: number } | null>(null)

  // A finished split becomes the stack on the picture, also when another one is showing.
  useEffect(() => { if (sets[0]) { setSetId(sets[0]); setSelectedId(null) } }, [sets[0]])

  const stack = setId ? resolveStack(images, setId, arrangements[setId]) : []
  const files = stack.map(layer => layer.image.filePath).join('|')
  useEffect(() => {
    let active = true
    void Promise.all(stack.map(async layer => [layer.image.id, await readLayerAlpha(layer.image.filePath)] as const))
      .then(entries => { if (active) setAlphas(Object.fromEntries(entries)) })
      .catch(error => logger.error('SelectTool', 'Could not read layer transparency', error))
    return () => { active = false }
  }, [files])

  if (!setId || !stack.length) return <DetectObjects image={image} running={running} />

  const selected = stack.find(layer => layer.image.id === selectedId)
  const objects = stack.slice(1)
  const labelOf = (layer: StackedLayer) => layer.image.derivation?.label ?? `Objekt ${stack.indexOf(layer)}`
  const position = (event: React.PointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
  }
  const layerAt = (x: number, y: number) => {
    for (let index = stack.length - 1; index > 0; index--) {
      const layer = stack[index], alpha = alphas[layer.image.id]
      if (!layer.placement.visible || !alpha) continue
      const local = toLayerSpace(x, y, layer.placement, alpha.bounds)
      if (alpha.hit(local.x, local.y)) return layer
    }
    return undefined
  }
  const arranged = !!arrangements[setId]

  return <>
    <OnPicture>
      <div className="layer-canvas alpha-checker" role="application" tabIndex={0}
        aria-label="Objekte im Bild: anklicken wählt aus, ziehen verschiebt, Pfeiltasten verschieben, Plus und Minus skalieren"
        style={{ cursor: drag.current ? 'grabbing' : 'default' }}
        onPointerDown={event => {
          const { x, y } = position(event)
          const hit = layerAt(x, y)
          setSelectedId(hit?.image.id ?? null)
          if (!hit) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { id: hit.image.id, startX: x, startY: y, x: hit.placement.x, y: hit.placement.y }
        }}
        onPointerMove={event => {
          const current = drag.current
          if (!current) return
          const { x, y } = position(event)
          place(setId, current.id, { x: current.x + x - current.startX, y: current.y + y - current.startY })
        }}
        onPointerUp={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}
        onWheel={event => { if (selected && selected !== stack[0]) place(setId, selected.image.id, { scale: selected.placement.scale * (event.deltaY < 0 ? 1.04 : 1 / 1.04) }) }}
        onKeyDown={event => {
          if (!selected || selected === stack[0]) return
          const step = event.shiftKey ? NUDGE * 5 : NUDGE
          const moves: Record<string, { x?: number; y?: number; scale?: number }> = {
            ArrowLeft: { x: selected.placement.x - step }, ArrowRight: { x: selected.placement.x + step },
            ArrowUp: { y: selected.placement.y - step }, ArrowDown: { y: selected.placement.y + step },
            '+': { scale: selected.placement.scale * 1.05 }, '-': { scale: selected.placement.scale / 1.05 },
          }
          const move = moves[event.key]
          if (!move) return
          event.preventDefault()
          place(setId, selected.image.id, move)
        }}>
        {stack.map(layer => <img key={layer.image.id} src={toDisplayUrl(layer.image.previewPath ?? layer.image.filePath)} alt="" draggable={false}
          style={{ ...layerTransform(layer.placement, alphas[layer.image.id]?.bounds ?? { x: 0, y: 0, width: 1, height: 1 }), opacity: layer.placement.visible ? 1 : 0, transition: drag.current ? undefined : 'transform .3s var(--ease-out), opacity .25s var(--ease-out), filter .2s' }} />)}
        {objects.map(layer => {
          const alpha = alphas[layer.image.id]
          if (!alpha || !layer.placement.visible) return null
          const { bounds, center } = alpha
          const cx = bounds.x + bounds.width / 2, cy = bounds.y + bounds.height / 2
          return <button key={layer.image.id} type="button" className="hotspot" aria-pressed={layer.image.id === selectedId} aria-label={`${labelOf(layer)} auswählen`}
            style={{ left: `${(cx + (center.x - cx) * layer.placement.scale + layer.placement.x) * 100}%`, top: `${(cy + (center.y - cy) * layer.placement.scale + layer.placement.y) * 100}%` }}
            onPointerDown={event => event.stopPropagation()} onClick={() => setSelectedId(layer.image.id)} />
        })}
      </div>
    </OnPicture>

    {selected && selected !== stack[0]
      ? <Panel title={labelOf(selected)}>
        <button type="button" className="btn-quiet self-start" onClick={() => setSelectedId(null)}><ArrowLeft className="h-4 w-4" />Alle Objekte</button>
        <Field label="Farbe">
          <input type="range" aria-label="Farbton" className="hue-slider w-full" min={0} max={359} value={selected.placement.hue} onChange={event => place(setId, selected.image.id, { hue: Number(event.target.value) })}
            style={{ background: 'linear-gradient(90deg,#ff5a4d,#ffd23f,#5fd68a,#4fd3e6,#5b7cff,#e06bf0,#ff5a4d)', borderRadius: 999, height: 10, appearance: 'none' }} />
        </Field>
        <Field label={`Größe · ${Math.round(selected.placement.scale * 100)} %`}>
          <input type="range" className="w-full" min={LAYER_SCALE.min} max={LAYER_SCALE.max} step={0.01} value={selected.placement.scale} onChange={event => place(setId, selected.image.id, { scale: Number(event.target.value) })} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-quiet" disabled={stack.indexOf(selected) === stack.length - 1} onClick={() => shift(setId, selected.image.id, 1)}><MoveUp className="h-4 w-4" />Nach vorn</button>
          <button type="button" className="btn-quiet" disabled={stack.indexOf(selected) <= 1} onClick={() => shift(setId, selected.image.id, -1)}><MoveDown className="h-4 w-4" />Nach hinten</button>
          <button type="button" className="btn-quiet" onClick={() => place(setId, selected.image.id, { visible: !selected.placement.visible })}>{selected.placement.visible ? <><EyeOff className="h-4 w-4" />Ausblenden</> : <><Eye className="h-4 w-4" />Einblenden</>}</button>
        </div>
        <form onSubmit={event => {
          event.preventDefault()
          if (!change.trim()) return
          void action.run(async () => {
            const composite = await saveArrangedStack(setId)
            const options = await prepareImageEdit(composite, objectEdit(labelOf(selected), change))
            openImage(composite.id)
            onStarted(started(generate(options)))
            setChange('')
          })
        }}>
          <span className="field-label">Mit Worten ändern</span>
          <div className="pill !w-full !min-h-[48px] !pl-5">
            <input aria-label={`${labelOf(selected)} mit Worten ändern`} value={change} onChange={event => setChange(event.target.value)} placeholder="trägt eine blaue Mütze" />
            <button type="submit" className="send-btn !h-9 !min-w-9" aria-label="Änderung anwenden" disabled={!change.trim() || action.busy} title={`ca. ${formatCost(editEstimate(image))}`}><ArrowUp className="h-4 w-4" /></button>
          </div>
        </form>
      </Panel>
      : <Panel title="Auswählen" lead="Jeder Lichtpunkt ist ein erkanntes Objekt. Wähle eines aus, um es zu verschieben, umzufärben oder neu zu beschreiben.">
        <ul className="stagger flex flex-col gap-2" role="listbox" aria-label="Erkannte Objekte">
          {[...objects].reverse().map(layer => <li key={layer.image.id} role="option" aria-selected={false}>
            <button type="button" className="panel-row" onClick={() => setSelectedId(layer.image.id)}>
              <span className="panel-thumb alpha-checker"><img src={toDisplayUrl(layer.image.previewPath ?? layer.image.filePath)} alt="" style={{ filter: layer.placement.hue ? `hue-rotate(${layer.placement.hue}deg)` : undefined }} /></span>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[14px] ${layer.placement.visible ? '' : 'text-text-muted line-through'}`}>{labelOf(layer)}</span>
                <span className="swatches">{alphas[layer.image.id]?.colors.map(color => <i key={color} style={{ background: color }} />)}</span>
              </span>
              <ChevronRight className="h-4 w-4 flex-none text-text-muted" />
            </button>
          </li>)}
        </ul>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-quiet" disabled={!arranged} onClick={() => { reset(setId); setSelectedId(null) }}><RotateCcw className="h-4 w-4" />Zurücksetzen</button>
          <button type="button" className="btn-quiet" onClick={() => setSetId(undefined)}><Layers className="h-4 w-4" />Neu erkennen</button>
        </div>
        {running > 0 && <p className="notice working-line" role="status">Objekte werden neu erkannt …</p>}
      </Panel>}

    {arranged && <Dock><div className="flex flex-col items-center gap-2 animate-fade-up">
      {action.error && <Notice tone="error">{action.error}</Notice>}
      <div className="flex items-center gap-2">
        <button type="button" className="btn-primary" disabled={action.busy} onClick={() => action.run(async () => openImage((await saveArrangedStack(setId)).id))}><Save className="h-4 w-4" />Als Bild sichern</button>
        <button type="button" className="btn-quiet !min-h-[52px]" disabled={action.busy} title="Sichert die Anordnung und lässt Licht, Schatten und Kanten angleichen"
          onClick={() => action.run(async () => {
            const composite = await saveArrangedStack(setId)
            const ids = started(generate(await prepareImageEdit(composite, { operation: 'blend' })))
            onStarted(ids)
          })}><Wand2 className="h-4 w-4" />Verschmelzen <span className="opacity-60 tabular-nums">ca. {formatCost(editEstimate(image))}</span></button>
      </div>
    </div></Dock>}
  </>
}

function DetectObjects({ image, running }: ToolProps & { running: number }) {
  const { onStarted } = useEditor()
  const [mode, setMode] = useState<'auto' | 'named'>('auto')
  const [count, setCount] = useState<number>(LAYER_COUNT.max - 1)
  const [named, setNamed] = useState('')
  const action = useAction()
  const lines = named.split('\n').map(line => line.trim()).filter(Boolean)
  const preview = useToolPreview(image, mode === 'auto' ? { kind: 'layers', numLayers: count } : lines.length ? { kind: 'layers', layers: lines } : null)
  const counts = Array.from({ length: LAYER_COUNT.max - LAYER_COUNT.min + 1 }, (_, index) => LAYER_COUNT.min + index)
  return <>
    <Panel title="Auswählen" lead="Das Modell zerlegt das Bild in einzelne Objekte und ergänzt, was dahinter verdeckt war. Danach verschiebst, färbst und änderst du jedes für sich.">
      <Segmented label="Objekte" value={mode} onChange={setMode} options={[{ value: 'auto', label: 'Selbst erkennen' }, { value: 'named', label: 'Ich benenne sie' }]} />
      {mode === 'auto'
        ? <Segmented label="Anzahl Ebenen" value={count} onChange={setCount} options={counts.map(value => ({ value, label: String(value) }))} />
        : <Field label="Hintergrund zuerst, dann jedes Objekt" hint={`Eine Zeile pro Ebene, ${LAYER_COUNT.min} bis ${LAYER_COUNT.max}. Was du nicht nennst, bleibt im Hintergrund.`}>
          <textarea className="field min-h-[128px] resize-none leading-relaxed" value={named} onChange={event => setNamed(event.target.value)} placeholder={'Bereinigter Hintergrund\nMann links\nVorhängeschloss\nÜberschrift'} />
        </Field>}
      {running > 0 && <p className="notice working-line" role="status">Objekte werden erkannt. Das dauert einen Moment …</p>}
    </Panel>
    {running === 0 && <Dock><PaidAction label="Objekte erkennen" estimate={preview.prepared?.estimatedCost} busy={action.busy} disabled={!preview.prepared} error={action.error || preview.error}
      onClick={() => action.run(() => { if (preview.prepared) onStarted(started(runImageTool(preview.prepared))) })} icon={<Sparkles className="h-4 w-4" />} /></Dock>}
  </>
}
