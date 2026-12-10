/**
 * Elements with `data-tilt` lean toward the pointer. One listener for the whole
 * document writes the pointer position into CSS variables; the look itself
 * (how far, the highlight) lives in app.css.
 */
export function installTilt(): () => void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => undefined
  let current: HTMLElement | null = null
  const release = (): void => {
    current?.style.removeProperty('--tilt-x')
    current?.style.removeProperty('--tilt-y')
    current = null
  }
  const onMove = (event: PointerEvent): void => {
    const target = (event.target as Element | null)?.closest<HTMLElement>('[data-tilt], .img-card')
    if (target !== current) release()
    if (!target) return
    current = target
    const rect = target.getBoundingClientRect()
    target.style.setProperty('--tilt-x', ((event.clientX - rect.left) / rect.width - 0.5).toFixed(3))
    target.style.setProperty('--tilt-y', ((event.clientY - rect.top) / rect.height - 0.5).toFixed(3))
  }
  document.addEventListener('pointermove', onMove, { passive: true })
  document.addEventListener('pointerleave', release)
  return () => { document.removeEventListener('pointermove', onMove); document.removeEventListener('pointerleave', release); release() }
}
