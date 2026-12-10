import iconUrl from '../../../../../resources/icon.png'

/** The app artwork, as packaged for the dock and the installer. */
export function BrandIcon({ className = 'w-10 h-10' }: { className?: string }) {
  return <img src={iconUrl} alt="" aria-hidden="true" draggable={false} className={`shrink-0 object-contain ${className}`} />
}
