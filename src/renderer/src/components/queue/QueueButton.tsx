import { ListOrdered } from 'lucide-react'
import { useQueueStore } from '../../stores/queue-store'

interface QueueButtonProps {
  onClick: () => void
}

export function QueueButton({ onClick }: QueueButtonProps) {
  const waiting = useQueueStore(state => state.items.filter(item => item.status === 'pending' || item.status === 'active').length)
  return (
    <button type="button" onClick={onClick} className="round-btn no-drag shrink-0" aria-label={`Warteschlange: ${waiting} wartend`} title="Warteschlange">
      <ListOrdered className="h-4 w-4" />
      {waiting > 0 && <span className="count" aria-hidden="true">{waiting}</span>}
    </button>
  )
}
