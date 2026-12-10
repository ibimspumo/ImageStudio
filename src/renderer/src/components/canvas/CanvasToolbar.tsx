import { useRef, useState } from 'react'
import { Circle, Eraser, Minus, MoreHorizontal, Paintbrush, Redo2, Square, Undo2, X } from 'lucide-react'
import { useSharedCanvasRenderer } from './CanvasRendererContext'
import { useCanvasStore, type CanvasTool } from '../../stores/canvas-store'
import { ASPECT_RATIOS } from '../../types/api'
import { AspectRatioSelector } from '../input/AspectRatioSelector'
import { ComposerPopover } from '../input/ComposerPopover'
import { useDismissOnEscape } from '../input/useDismissOnEscape'
import { LiquidTabs } from '../shared/LiquidTabs'
import { ColorPicker } from './ColorPicker'

interface CanvasToolbarProps {
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onClearAll: () => void
}

/** A sketch needs a concrete shape, so `auto` is not offered here. */
const CANVAS_RATIOS = ASPECT_RATIOS.filter((ratio) => ratio !== 'auto')

const TOOLS: { tool: CanvasTool; icon: typeof Paintbrush; label: string }[] = [
  { tool: 'brush', icon: Paintbrush, label: 'Pinsel (B)' },
  { tool: 'eraser', icon: Eraser, label: 'Radierer (E)' },
  { tool: 'rectangle', icon: Square, label: 'Rechteck (R)' },
  { tool: 'circle', icon: Circle, label: 'Kreis (C)' },
  { tool: 'line', icon: Minus, label: 'Linie (L)' },
]
const MENU_ITEM = 'option w-full !min-h-[38px] !justify-start'

export function CanvasToolbar({ canUndo, canRedo, onUndo, onRedo, onClearAll }: CanvasToolbarProps) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState('')
  const [menu, setMenu] = useState(false)
  useDismissOnEscape(menu, () => setMenu(false))
  const { importImage, exportComposite } = useSharedCanvasRenderer()
  const importFile = async (file?: File) => {
    if (!file) return
    try {
      const layerId = useCanvasStore.getState().activeLayerId
      if (!layerId) throw new Error('Wähle zuerst eine Ebene.')
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(new Error('Das Bild konnte nicht gelesen werden.'))
        reader.readAsDataURL(file)
      })
      await importImage(layerId, dataUrl)
      setMessage('Bild importiert')
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
  }
  const exportFile = async () => {
    try {
      const data = exportComposite()
      if (!data) throw new Error('Die Zeichenfläche ist noch nicht bereit.')
      const result = await window.api.saveImage(data, `canvas-export-${crypto.randomUUID()}.png`)
      if (!result.success) throw new Error(result.error || 'Die Skizze konnte nicht exportiert werden.')
      setMessage(`Gespeichert: ${result.filePath}`)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
  }
  const activeTool = useCanvasStore((s) => s.activeTool)
  const setTool = useCanvasStore((s) => s.setTool)
  const brushSize = useCanvasStore((s) => s.brushSize)
  const setBrushSize = useCanvasStore((s) => s.setBrushSize)
  const brushColor = useCanvasStore((s) => s.brushColor)
  const setBrushColor = useCanvasStore((s) => s.setBrushColor)
  const eraserSize = useCanvasStore((s) => s.eraserSize)
  const setEraserSize = useCanvasStore((s) => s.setEraserSize)
  const shapeFill = useCanvasStore((s) => s.shapeFill)
  const setShapeFill = useCanvasStore((s) => s.setShapeFill)
  const aspectRatio = useCanvasStore((s) => s.aspectRatio)
  const setAspectRatio = useCanvasStore((s) => s.setAspectRatio)
  const close = useCanvasStore((s) => s.close)

  const isShapeTool = activeTool === 'rectangle' || activeTool === 'circle' || activeTool === 'line'
  const currentSize = activeTool === 'eraser' ? eraserSize : brushSize
  const setCurrentSize = activeTool === 'eraser' ? setEraserSize : setBrushSize
  const act = (action: () => void) => () => { setMenu(false); action() }

  return (
    <div className="editor-top h-[var(--top)] flex-none !gap-2">
      <LiquidTabs label="Werkzeug" value={activeTool} onChange={setTool}
        tabs={TOOLS.map(({ tool, icon: Icon, label }) => ({ value: tool, label: <Icon className="h-4 w-4" />, title: label, attributes: { 'aria-label': label } }))} />
      {activeTool !== 'eraser' && <ColorPicker value={brushColor} onChange={setBrushColor} />}
      <input type="range" aria-label="Größe" title={`Größe: ${currentSize} px`} min="1" max="100" value={currentSize} onChange={(e) => setCurrentSize(parseInt(e.target.value))} className="w-24" />
      {isShapeTool && <button type="button" className="chip animate-scale-in" aria-pressed={shapeFill} title="Formen füllen" onClick={() => setShapeFill(!shapeFill)}>Gefüllt</button>}

      <span role="status" title={message} className="cost-note ml-auto max-w-[260px] truncate">{message}</span>
      <button type="button" className="round-btn" onClick={onUndo} disabled={!canUndo} title="Rückgängig (⌘Z)" aria-label="Rückgängig"><Undo2 className="h-[18px] w-[18px]" /></button>
      <button type="button" className="round-btn" onClick={onRedo} disabled={!canRedo} title="Wiederholen (⌘⇧Z)" aria-label="Wiederholen"><Redo2 className="h-[18px] w-[18px]" /></button>
      <AspectRatioSelector value={aspectRatio} onChange={setAspectRatio} available={CANVAS_RATIOS} />
      <div className="relative">
        <button type="button" className="round-btn" aria-label="Weitere Aktionen" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal className="h-5 w-5" /></button>
        <ComposerPopover open={menu} onDismiss={() => setMenu(false)} className="popover w-[240px]">
          <div role="menu" aria-label="Weitere Aktionen" className="flex flex-col gap-0.5">
            <button type="button" role="menuitem" className={MENU_ITEM} title="Legt ein Bild auf die aktive Ebene" onClick={act(() => fileInput.current?.click())}>Bild importieren</button>
            <button type="button" role="menuitem" className={MENU_ITEM} onClick={act(() => void exportFile())}>Skizze als PNG exportieren</button>
            <button type="button" role="menuitem" className={MENU_ITEM} onClick={act(onClearAll)}>Zeichenfläche leeren</button>
          </div>
        </ComposerPopover>
      </div>
      <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={(event) => { void importFile(event.target.files?.[0]); event.target.value = '' }} />
      <button type="button" className="round-btn" aria-label="Referenzskizze schließen" onClick={close}><X className="h-5 w-5" /></button>
    </div>
  )
}
