import { useCanvasStore } from '../../stores/canvas-store'
import { PromptBar } from '../input/PromptBar'
import { LiquidTabs } from '../shared/LiquidTabs'

interface CanvasPromptAreaProps {
  canvasContext: {
    getCanvasBase64: () => string | null
    onClose: () => void
  }
}

/** What happens with the sketch: it goes out as a reference with one prompt, or every colour is described on its own. */
export function CanvasPromptArea({ canvasContext }: CanvasPromptAreaProps) {
  const mode = useCanvasStore((s) => s.mode)
  const setMode = useCanvasStore((s) => s.setMode)
  return (
    <div className="flex shrink-0 flex-col items-center gap-1 pt-2">
      <LiquidTabs label="Verwendung der Skizze" value={mode} onChange={setMode} tabs={[
        { value: 'simple', label: 'Skizze als Referenz', title: 'Die Skizze geht mit einem Prompt als Referenz hinaus' },
        { value: 'expert', label: 'Farbbereiche beschreiben', title: 'Jede Farbe der Skizze bekommt ihre eigene Beschreibung' },
      ]} />
      {mode === 'simple' && <div className="w-full"><PromptBar canvasContext={canvasContext} /></div>}
    </div>
  )
}
