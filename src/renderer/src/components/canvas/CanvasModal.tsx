import { useEffect } from 'react'
import { useCanvasStore } from '../../stores/canvas-store'
import { CanvasRendererProvider, useSharedCanvasRenderer } from './CanvasRendererContext'
import { CanvasToolbar } from './CanvasToolbar'
import { CanvasWorkspace } from './CanvasWorkspace'
import { LayerPanel } from './LayerPanel'
import { ExpertModePanel } from './ExpertModePanel'
import { CanvasPromptArea } from './CanvasPromptArea'
import { useDismissOnEscape } from '../input/useDismissOnEscape'

export function CanvasModal() {
  return (
    <CanvasRendererProvider>
      <CanvasModalInner />
    </CanvasRendererProvider>
  )
}

const TOOL_KEYS = { b: 'brush', e: 'eraser', r: 'rectangle', c: 'circle', l: 'line' } as const

function CanvasModalInner() {
  const close = useCanvasStore((s) => s.close)
  const undoStackSize = useCanvasStore((s) => s.undoStackSize)
  const redoStackSize = useCanvasStore((s) => s.redoStackSize)
  const mode = useCanvasStore((s) => s.mode)
  const { undo, redo, clearAll, exportComposite } = useSharedCanvasRenderer()

  // Escape closes whatever was opened last: a menu of the toolbar first, the sketch itself after that.
  useDismissOnEscape(true, close)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Letters belong to the text while something is being typed.
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
      const tool = TOOL_KEYS[e.key.toLowerCase() as keyof typeof TOOL_KEYS]
      if (tool && !e.metaKey && !e.ctrlKey) useCanvasStore.getState().setTool(tool)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [undo, redo])

  return (
    <div role="dialog" aria-modal="true" aria-label="Referenzskizze" className="fixed inset-0 z-[70] flex flex-col bg-surface-0 animate-overlay-in">
      <CanvasToolbar
        canUndo={undoStackSize > 0}
        canRedo={redoStackSize > 0}
        onUndo={undo}
        onRedo={redo}
        onClearAll={clearAll}
      />
      <div className="flex min-h-0 flex-1 gap-3 px-3 pb-3">
        <LayerPanel />
        <div className="flex min-w-0 flex-1 flex-col">
          <CanvasWorkspace />
          <CanvasPromptArea canvasContext={{ getCanvasBase64: exportComposite, onClose: close }} />
        </div>
        {mode === 'expert' && <ExpertModePanel />}
      </div>
    </div>
  )
}
