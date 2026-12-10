import { Modal } from './sheet'

interface ShortcutsHelpProps {
  onClose: () => void
}

const SHORTCUTS: { keys: string[]; description: string }[] = [
  { keys: ['G'], description: 'Zum Prompt' },
  { keys: ['⌘', '↵'], description: 'Generieren' },
  { keys: ['⌘', 'F'], description: 'Suchen' },
  { keys: ['S'], description: 'Nur Favoriten' },
  { keys: ['⌘', 'P'], description: 'Projekte' },
  { keys: ['Esc'], description: 'Schließen' },
]

export function ShortcutsHelp({ onClose }: ShortcutsHelpProps) {
  return <Modal label="Tastenkürzel" onClose={onClose} className="!max-w-sm">
    <h2 className="text-[22px] font-semibold tracking-tight">Tastenkürzel</h2>
    <dl className="stagger flex flex-col gap-2.5">
      {SHORTCUTS.map(shortcut => <div key={shortcut.description} className="flex items-center justify-between gap-6">
        <dt className="text-[14px] text-text-secondary">{shortcut.description}</dt>
        <dd className="flex gap-1">{shortcut.keys.map(key => <kbd key={key} className="kind-badge min-w-[26px] justify-center font-sans">{key}</kbd>)}</dd>
      </div>)}
    </dl>
  </Modal>
}
