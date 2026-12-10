import { useRef, useState } from 'react'
import { Eye, EyeOff, Trash2, Plus } from 'lucide-react'
import { useCanvasStore } from '../../stores/canvas-store'
import { cn } from '../../lib/utils'

export function LayerPanel() {
  const layers = useCanvasStore((s) => s.layers)
  const activeLayerId = useCanvasStore((s) => s.activeLayerId)
  const setActiveLayer = useCanvasStore((s) => s.setActiveLayer)
  const toggleLayerVisibility = useCanvasStore((s) => s.toggleLayerVisibility)
  const setLayerOpacity = useCanvasStore((s) => s.setLayerOpacity)
  const removeLayer = useCanvasStore((s) => s.removeLayer)
  const addLayer = useCanvasStore((s) => s.addLayer)
  const reorderLayers = useCanvasStore((s) => s.reorderLayers)

  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const dragRef = useRef<number | null>(null)

  const handleDragStart = (index: number) => {
    dragRef.current = index
    setDragIndex(index)
  }

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault()
    setDropIndex(index)
  }

  const handleDrop = (index: number) => {
    if (dragRef.current !== null && dragRef.current !== index) {
      reorderLayers(dragRef.current, index)
    }
    dragRef.current = null
    setDragIndex(null)
    setDropIndex(null)
  }

  const handleDragEnd = () => {
    dragRef.current = null
    setDragIndex(null)
    setDropIndex(null)
  }

  // Display layers in reverse order (top layer first visually)
  const displayLayers = [...layers].reverse()

  return (
    <aside aria-label="Ebenen" className="surface flex w-[220px] shrink-0 flex-col gap-1 self-start rounded-[24px] p-2 animate-slide-in">
      {displayLayers.map((layer) => {
        const realIndex = layers.findIndex((l) => l.id === layer.id)
        const isActive = layer.id === activeLayerId
        const isDragging = dragIndex !== null && layers[dragIndex]?.id === layer.id
        const isDropTarget = dropIndex !== null && layers[dropIndex]?.id === layer.id
        return (
          <div
            key={layer.id}
            draggable
            onDragStart={() => handleDragStart(realIndex)}
            onDragOver={(e) => handleDragOver(e, realIndex)}
            onDrop={() => handleDrop(realIndex)}
            onDragEnd={handleDragEnd}
            onClick={() => setActiveLayer(layer.id)}
            title="Ziehen ordnet die Ebenen neu"
            className={cn('panel-row !gap-1 !rounded-[18px] !p-1 !pr-2', (isActive || isDropTarget) && 'is-set', isDragging && 'opacity-50')}
          >
            <button type="button" className="icon-btn" aria-label={layer.visible ? `Ebene ${layer.name} verbergen` : `Ebene ${layer.name} anzeigen`} onClick={(e) => { e.stopPropagation(); toggleLayerVisibility(layer.id) }}>
              {layer.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4 opacity-50" />}
            </button>
            <span className="min-w-0 flex-1 truncate text-[13px]">{layer.name}</span>
            {/* Opacity and deletion concern the layer that is being worked on. */}
            {isActive && <input type="range" min="0" max="100" aria-label={`Deckkraft von ${layer.name}`} title={`Deckkraft: ${Math.round(layer.opacity * 100)} %`} value={Math.round(layer.opacity * 100)}
              onChange={(e) => setLayerOpacity(layer.id, parseInt(e.target.value) / 100)} onClick={(e) => e.stopPropagation()} className="w-14" />}
            {isActive && layers.length > 1 && <button type="button" className="icon-btn" title="Ebene löschen" aria-label={`Ebene ${layer.name} löschen`} onClick={(e) => { e.stopPropagation(); removeLayer(layer.id) }}><Trash2 className="h-4 w-4" /></button>}
          </div>
        )
      })}
      <button type="button" className="option !justify-start gap-2" onClick={addLayer} disabled={layers.length >= 8} title={layers.length >= 8 ? 'Maximal 8 Ebenen' : 'Ebene hinzufügen'}><Plus className="h-4 w-4" />Ebene</button>
    </aside>
  )
}
