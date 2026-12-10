import { useCallback, useEffect, useRef, useState, type JSX, type KeyboardEvent, type PointerEvent } from 'react'
import { Pin } from 'lucide-react'
import { SKY_W, wToMetres } from '../../lib/depth-maps'
import { logger } from '../../lib/logger'
import { cn } from '../../lib/utils'
import { toDisplayUrl, type GalleryImage } from '../../stores/gallery-store'
import { DepthColorPicker, DepthSlider, type DepthOption, type DepthSwatch } from './DepthControls'
import { LiquidTabs } from '../shared/LiquidTabs'
import { Thinking } from '../shared/FormingField'
import { DepthRenderer, DepthStageError, type DepthFrame } from './DepthRenderer'
import { depthAt, loadDepthScene, loadPicture, nearnessAt, type DepthScene } from './DepthScene'
import { RELIEF } from './DepthShaders'

export interface DepthStageProps {
  /** The picture. */
  image: GalleryImage
  /** Its depth map (`derivation.label === 'metric_depth'`). */
  depth: GalleryImage
  /** Its normal map (`derivation.label === 'surface_normals'`); without it the light uses normals derived from the depth. */
  normals?: GalleryImage
  /** Called with a PNG data URL of the current look and a short German title, to save it as a new image. */
  onSave?: (dataUrl: string, title: string) => void | Promise<void>
  className?: string
}

type Mode = 'parallax' | 'light' | 'focus' | 'maps'
type MapView = 'depth' | 'decoded' | 'normals'
interface Point { x: number; y: number }

type Status = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; message: string }

/** Largest displacement of the nearest surface against the farthest, in picture heights. */
const MAX_SHIFT = 0.07
/** Largest blur radius, as a share of the picture height. */
const MAX_BLUR = 0.03
/** Height of the light above the farthest surface at both ends of its slider, in picture heights. */
const LIGHT_HEIGHT = { low: 0.03, high: RELIEF * 3 }
const MAX_PIXEL_RATIO = 2
const KEY_STEP = 0.02
const KEY_STEP_LARGE = 0.1
const REVEAL_MS = 320

const MODES: readonly DepthOption<Mode>[] = [
  { value: 'parallax', label: 'Kippen' },
  { value: 'light', label: 'Licht' },
  { value: 'focus', label: 'Schärfe' },
  { value: 'maps', label: 'Karten' },
]

// Colours of the light itself, not of the interface.
const LIGHT_COLORS: readonly DepthSwatch[] = [
  { value: '#ffd2a1', label: 'Warmweiß' },
  { value: '#ffffff', label: 'Neutralweiß' },
  { value: '#a9c8ff', label: 'Tageslicht' },
  { value: '#ff7a3d', label: 'Abendrot' },
  { value: '#ff5fa2', label: 'Magenta' },
  { value: '#4fe3d0', label: 'Türkis' },
]

const SAVE_TITLES: Record<Mode, string> = { parallax: 'Parallaxe', light: 'Neues Licht', focus: 'Fokus', maps: 'Karte' }
const MAP_TITLES: Record<MapView, string> = { depth: 'Tiefenkarte', decoded: 'Tiefe in Graustufen', normals: 'Normalenkarte' }

const STAGE_HELP: Record<Mode, string> = {
  parallax: 'Parallaxe: Die Pfeiltasten neigen das Bild, die Eingabetaste hält die Neigung fest oder löst sie.',
  light: 'Licht: Die Pfeiltasten bewegen das Licht, die Eingabetaste hält es fest oder löst es.',
  focus: 'Fokus: Die Pfeiltasten verschieben den Schärfepunkt.',
  maps: 'Karten: Der Zeiger zeigt die Entfernung an seiner Stelle.',
}

const METRES = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const percent = (value: number): string => `${Math.round(value)} %`
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

/** The model's estimate of a distance; `w` is the decoded depth. */
function formatDistance(w: number): string {
  if (w >= SKY_W) return 'unendlich'
  const metres = wToMetres(w)
  return `≈ ${metres >= 20 ? Math.round(metres) : METRES.format(metres)} m`
}

function linearColor(hex: string): [number, number, number] {
  const channel = (offset: number): number => Math.pow(parseInt(hex.slice(offset, offset + 2), 16) / 255, 2.2)
  return [channel(1), channel(3), channel(5)]
}

function driftAt(seconds: number): Point {
  return { x: 0.55 * Math.sin(seconds * 0.55), y: 0.38 * Math.sin(seconds * 0.41 + 1.3) }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('The capture could not be read'))
    reader.readAsDataURL(blob)
  })
}

/** What the animation loop reads. Kept outside React state so a pointer move costs no render. */
interface Live {
  mode: Mode
  mapView: MapView
  /** 0 … 1 */
  strength: number
  ambient: number
  lightHeight: number
  lightColor: [number, number, number]
  aperture: number
  aspect: number
  /** Current and wanted tilt, −1 … 1 on both axes. */
  tilt: Point
  tiltTarget: Point
  tiltPinned: boolean
  pointerInside: boolean
  light: Point
  lightPinned: boolean
  focusPoint: Point
  focus: number
  focusTarget: number
}

function frameOf(live: Live): DepthFrame {
  const amplitude = live.strength * MAX_SHIFT
  return {
    view: live.mode === 'maps' ? live.mapView : live.mode,
    // Near things move against the pointer, as if the viewer leaned towards it.
    shift: [(-live.tilt.x * amplitude) / live.aspect, -live.tilt.y * amplitude],
    // Enlarged just enough that no tilt reaches beyond the picture's edge.
    zoom: 1 - amplitude * Math.max(1, 1 / live.aspect),
    light: [live.light.x, live.light.y, LIGHT_HEIGHT.low + live.lightHeight * (LIGHT_HEIGHT.high - LIGHT_HEIGHT.low)],
    lightColor: live.lightColor,
    // The slider is perceptual; the shader lights in linear space.
    ambient: Math.pow(live.ambient, 2.2),
    focus: live.focus,
    blur: live.aperture * MAX_BLUR,
  }
}

export function DepthStage({ image, depth, normals, onSave, className }: DepthStageProps): JSX.Element {
  const colorUrl = toDisplayUrl(image.previewPath ?? image.filePath)
  const fullUrl = toDisplayUrl(image.filePath)
  const depthUrl = toDisplayUrl(depth.filePath)
  const normalsUrl = normals ? toDisplayUrl(normals.filePath) : undefined

  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const [revealed, setRevealed] = useState(false)
  const [contextLost, setContextLost] = useState(false)
  const [normalsDerived, setNormalsDerived] = useState(false)
  const [aspect, setAspect] = useState(image.width && image.height ? image.width / image.height : 1)
  const [box, setBox] = useState({ width: 0, height: 0 })

  const [mode, setMode] = useState<Mode>('parallax')
  const [mapView, setMapView] = useState<MapView>('decoded')
  const [strength, setStrength] = useState(55)
  const [ambient, setAmbient] = useState(40)
  const [lightHeight, setLightHeight] = useState(45)
  const [lightColor, setLightColor] = useState(LIGHT_COLORS[0].value)
  const [aperture, setAperture] = useState(55)
  const [tiltPinned, setTiltPinned] = useState(false)
  const [lightPinned, setLightPinned] = useState(false)
  const [focusDepth, setFocusDepth] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const outerRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const markerRef = useRef<HTMLDivElement>(null)
  const probeRef = useRef<HTMLSpanElement>(null)
  const rendererRef = useRef<DepthRenderer | null>(null)
  const sceneRef = useRef<DepthScene | null>(null)
  const showsFullPicture = useRef(false)
  const frameRequest = useRef(0)
  const lastFrameTime = useRef(0)
  const onScreen = useRef(true)
  const reducedMotion = useRef(false)
  const tick = useRef<(time: number) => void>(() => undefined)
  const live = useRef<Live>({
    mode: 'parallax',
    mapView: 'decoded',
    strength: 0,
    ambient: 0,
    lightHeight: 0,
    lightColor: [1, 1, 1],
    aperture: 0,
    aspect: 1,
    tilt: { x: 0, y: 0 },
    tiltTarget: { x: 0, y: 0 },
    tiltPinned: false,
    pointerInside: false,
    light: { x: 0.32, y: 0.3 },
    lightPinned: false,
    focusPoint: { x: 0.5, y: 0.5 },
    focus: 0.5,
    focusTarget: 0.5,
  }).current

  const invalidate = useCallback((): void => {
    if (frameRequest.current === 0) frameRequest.current = requestAnimationFrame(time => tick.current(time))
  }, [])

  tick.current = (time: number): void => {
    frameRequest.current = 0
    const renderer = rendererRef.current
    if (!renderer?.ready || !onScreen.current || document.hidden) {
      lastFrameTime.current = 0
      return
    }
    const elapsed = lastFrameTime.current ? Math.min(0.1, (time - lastFrameTime.current) / 1000) : 1 / 60
    lastFrameTime.current = time
    const still = reducedMotion.current
    let animating = false

    if (live.mode === 'parallax') {
      const drifting = !still && !live.pointerInside && !live.tiltPinned
      const target = drifting ? driftAt(time / 1000) : live.tiltTarget
      const follow = still ? 1 : 1 - Math.exp(-elapsed / (drifting ? 0.5 : 0.09))
      live.tilt.x += (target.x - live.tilt.x) * follow
      live.tilt.y += (target.y - live.tilt.y) * follow
      animating = drifting || Math.hypot(target.x - live.tilt.x, target.y - live.tilt.y) > 0.0005
    }
    if (live.mode === 'focus' && live.focus !== live.focusTarget) {
      const remaining = live.focusTarget - live.focus
      // Pulls the focus over instead of cutting to it.
      if (still || Math.abs(remaining) < 0.002) live.focus = live.focusTarget
      else {
        live.focus += remaining * (1 - Math.exp(-elapsed / 0.11))
        animating = true
      }
    }

    renderer.draw(frameOf(live))
    if (animating) invalidate()
    else lastFrameTime.current = 0
  }

  const placeMarker = useCallback((): void => {
    const marker = markerRef.current
    if (!marker) return
    const point = live.mode === 'light' ? live.light : live.focusPoint
    marker.style.left = `${point.x * 100}%`
    marker.style.top = `${point.y * 100}%`
  }, [live])

  const focusOn = useCallback((point: Point, cut: boolean): void => {
    const scene = sceneRef.current
    if (!scene) return
    live.focusPoint = point
    live.focusTarget = nearnessAt(scene, point.x, point.y)
    if (cut) live.focus = live.focusTarget
    setFocusDepth(depthAt(scene, point.x, point.y))
    placeMarker()
    invalidate()
  }, [invalidate, live, placeMarker])

  // The scene: a renderer with its own canvas, and the decoded maps.
  useEffect(() => {
    let cancelled = false
    let renderer: DepthRenderer | null = null
    setStatus({ kind: 'loading' })
    setRevealed(false)
    setContextLost(false)
    setSaveError(null)
    showsFullPicture.current = colorUrl === fullUrl

    const fail = (error: unknown): void => {
      logger.error('DepthStage', 'The depth stage could not be set up', error)
      if (cancelled) return
      setStatus({
        kind: 'error',
        message: error instanceof DepthStageError ? error.message : 'Die Ansicht konnte nicht aufgebaut werden.',
      })
    }

    try {
      renderer = new DepthRenderer(available => {
        setContextLost(!available)
        if (available) invalidate()
      })
    } catch (error) {
      fail(error)
      return () => { cancelled = true }
    }
    const created = renderer
    hostRef.current?.append(created.canvas)
    rendererRef.current = created

    loadDepthScene({ color: colorUrl, depth: depthUrl, normals: normalsUrl }, created.maxEdge).then(scene => {
      if (cancelled) return
      created.setTextures(scene.textures)
      sceneRef.current = scene
      setNormalsDerived(scene.normalsDerived)
      setAspect(scene.textures.colorWidth / scene.textures.colorHeight)
      live.focusPoint = { x: 0.5, y: 0.5 }
      live.focusTarget = live.focus = nearnessAt(scene, 0.5, 0.5)
      setFocusDepth(depthAt(scene, 0.5, 0.5))
      setStatus({ kind: 'ready' })
      invalidate()
    }).catch(fail)

    return () => {
      cancelled = true
      cancelAnimationFrame(frameRequest.current)
      frameRequest.current = 0
      rendererRef.current = null
      sceneRef.current = null
      created.dispose()
    }
  }, [colorUrl, fullUrl, depthUrl, normalsUrl, invalidate, live])

  // The picture stays underneath until the canvas has faded in over it.
  useEffect(() => {
    if (status.kind !== 'ready') return
    const timer = window.setTimeout(() => setRevealed(true), REVEAL_MS)
    return () => window.clearTimeout(timer)
  }, [status.kind])

  useEffect(() => {
    const outer = outerRef.current
    if (!outer) return
    const resize = new ResizeObserver(([entry]) => {
      setBox({ width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) })
    })
    resize.observe(outer)
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen.current = entry.isIntersecting
      if (entry.isIntersecting) invalidate()
    })
    visibility.observe(outer)
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const applyMotion = (): void => {
      reducedMotion.current = motion.matches
      invalidate()
    }
    applyMotion()
    motion.addEventListener('change', applyMotion)
    document.addEventListener('visibilitychange', invalidate)
    return () => {
      resize.disconnect()
      visibility.disconnect()
      motion.removeEventListener('change', applyMotion)
      document.removeEventListener('visibilitychange', invalidate)
    }
  }, [invalidate])

  // Letterboxed like object-contain.
  const frameWidth = Math.max(0, Math.round(Math.min(box.width, box.height * aspect)))
  const frameHeight = Math.max(0, Math.round(Math.min(box.height, box.width / aspect)))

  useEffect(() => {
    live.mode = mode
    live.mapView = mapView
    live.strength = strength / 100
    live.ambient = ambient / 100
    live.lightHeight = lightHeight / 100
    live.lightColor = linearColor(lightColor)
    live.aperture = aperture / 100
    live.aspect = aspect
    live.tiltPinned = tiltPinned
    live.lightPinned = lightPinned
    if (frameWidth && frameHeight) {
      const pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO)
      rendererRef.current?.resize(Math.round(frameWidth * pixelRatio), Math.round(frameHeight * pixelRatio))
    }
    if (probeRef.current) probeRef.current.textContent = ''
    placeMarker()
    invalidate()
  }, [mode, mapView, strength, ambient, lightHeight, lightColor, aperture, aspect, tiltPinned, lightPinned, frameWidth, frameHeight, status.kind, invalidate, live, placeMarker])

  const locate = (event: PointerEvent<HTMLDivElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      y: clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1),
    }
  }

  const follow = (event: PointerEvent<HTMLDivElement>): void => {
    const point = locate(event)
    if (live.mode === 'parallax') {
      live.pointerInside = true
      if (!live.tiltPinned) live.tiltTarget = { x: point.x * 2 - 1, y: point.y * 2 - 1 }
    } else if (live.mode === 'light') {
      if (!live.lightPinned) {
        live.light = point
        placeMarker()
      }
    } else if (live.mode === 'focus') {
      if (event.buttons & 1) focusOn(point, false)
      return
    } else {
      const scene = sceneRef.current
      if (scene && probeRef.current) probeRef.current.textContent = ` · ${formatDistance(depthAt(scene, point.x, point.y))}`
      return
    }
    invalidate()
  }

  const press = (event: PointerEvent<HTMLDivElement>): void => {
    if (status.kind !== 'ready' || event.button !== 0) return
    const point = locate(event)
    if (live.mode === 'focus') {
      event.currentTarget.setPointerCapture(event.pointerId)
      focusOn(point, false)
    } else if (event.pointerType !== 'mouse') {
      // A finger drags the light or the tilt and leaves it where it lifts.
      event.currentTarget.setPointerCapture(event.pointerId)
      if (live.mode === 'parallax') setTiltPinned(false)
      if (live.mode === 'light') setLightPinned(false)
      live.tiltPinned = false
      live.lightPinned = false
      follow(event)
    } else if (live.mode === 'parallax') {
      if (live.tiltPinned) live.tiltTarget = { x: point.x * 2 - 1, y: point.y * 2 - 1 }
      setTiltPinned(!live.tiltPinned)
    } else if (live.mode === 'light') {
      if (live.lightPinned) live.light = point
      setLightPinned(!live.lightPinned)
    }
  }

  const release = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.type !== 'pointerleave' && event.pointerType === 'mouse') return
    if (event.type !== 'pointerleave') {
      if (live.mode === 'parallax') setTiltPinned(true)
      if (live.mode === 'light') setLightPinned(true)
    }
    live.pointerInside = false
    if (probeRef.current) probeRef.current.textContent = ''
    invalidate()
  }

  const steer = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget || status.kind !== 'ready') return
    if (event.key === 'Enter' || event.key === ' ') {
      if (live.mode === 'parallax') setTiltPinned(!live.tiltPinned)
      else if (live.mode === 'light') setLightPinned(!live.lightPinned)
      else return
      event.preventDefault()
      return
    }
    const size = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP
    const dx = event.key === 'ArrowRight' ? size : event.key === 'ArrowLeft' ? -size : 0
    const dy = event.key === 'ArrowDown' ? size : event.key === 'ArrowUp' ? -size : 0
    if ((!dx && !dy) || live.mode === 'maps') return
    event.preventDefault()
    if (live.mode === 'parallax') {
      live.tiltTarget = { x: clamp(live.tiltTarget.x + dx * 2, -1, 1), y: clamp(live.tiltTarget.y + dy * 2, -1, 1) }
      live.tiltPinned = true
      setTiltPinned(true)
    } else if (live.mode === 'light') {
      live.light = { x: clamp(live.light.x + dx, 0, 1), y: clamp(live.light.y + dy, 0, 1) }
      live.lightPinned = true
      setLightPinned(true)
      placeMarker()
    } else {
      focusOn({ x: clamp(live.focusPoint.x + dx, 0, 1), y: clamp(live.focusPoint.y + dy, 0, 1) }, false)
    }
    invalidate()
  }

  const save = async (): Promise<void> => {
    const renderer = rendererRef.current
    const scene = sceneRef.current
    if (!renderer || !scene || !onSave) return
    setSaving(true)
    setSaveError(null)
    try {
      if (!showsFullPicture.current) {
        const full = await loadPicture(fullUrl, renderer.maxEdge)
        if (rendererRef.current !== renderer) return
        renderer.setColor(full.pixels, full.width, full.height)
        scene.textures = { ...scene.textures, color: full.pixels, colorWidth: full.width, colorHeight: full.height }
        showsFullPicture.current = true
      }
      const blob = await renderer.capture(frameOf(live), scene.textures.colorWidth, scene.textures.colorHeight)
      await onSave(await blobToDataUrl(blob), mode === 'maps' ? MAP_TITLES[mapView] : SAVE_TITLES[mode])
    } catch (error) {
      logger.error('DepthStage', 'Saving the current look failed', error)
      setSaveError('Das Bild konnte nicht gesichert werden.')
    } finally {
      setSaving(false)
    }
  }

  const ready = status.kind === 'ready'
  const mapOptions: DepthOption<MapView>[] = [
    { value: 'depth', label: 'Tiefenkarte' },
    { value: 'decoded', label: 'Graustufen' },
    { value: 'normals', label: 'Normalen', title: normalsDerived ? 'Aus der Tiefenkarte berechnet' : undefined },
  ]
  const note =
    mode === 'parallax' ? (tiltPinned ? 'Neigung fixiert · Klick löst sie' : 'Klick fixiert die Neigung')
    : mode === 'light' ? `${lightPinned ? 'Licht fixiert · Klick löst es' : 'Klick fixiert das Licht'}${normalsDerived ? ' · Normalen aus der Tiefenkarte' : ''}`
    : mode === 'focus' ? `Fokus ${focusDepth === null ? '' : formatDistance(focusDepth)}`
    : mapView === 'decoded' ? 'Hell ist nah, dunkel ist fern'
    : MAP_TITLES[mapView]

  return (
    <div ref={outerRef} className={cn('relative h-full min-h-[320px] w-full overflow-hidden p-6', className)}>
      <div
        role="application"
        tabIndex={ready ? 0 : -1}
        aria-label={`Tiefe und Licht. ${STAGE_HELP[mode]}`}
        onPointerMove={ready ? follow : undefined}
        onPointerDown={press}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={release}
        onKeyDown={steer}
        style={{ width: frameWidth, height: frameHeight }}
        className={cn(
          'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 touch-none select-none overflow-hidden rounded-[8px] shadow-[0_60px_130px_-40px_rgb(0_0_0/95%)]',
          'focus-visible:-outline-offset-2',
          image.hasAlpha && 'alpha-checker',
          ready && 'cursor-crosshair',
        )}
      >
        {!revealed && colorUrl && (
          <img src={colorUrl} alt="" draggable={false} className="absolute inset-0 h-full w-full object-fill" />
        )}
        <div
          ref={hostRef}
          aria-hidden
          className={cn(
            'absolute inset-0 transition-opacity duration-300 ease-[var(--ease-out)]',
            ready ? 'opacity-100' : 'opacity-0',
          )}
        />
        <div
          ref={markerRef}
          aria-hidden
          className={cn(
            'pointer-events-none absolute -translate-x-1/2 -translate-y-1/2',
            !(ready && (mode === 'light' || mode === 'focus')) && 'hidden',
          )}
        >
          {mode === 'light' ? (
            <span
              style={{ backgroundColor: lightColor }}
              className={cn(
                'block rounded-full shadow-[0_0_0_2px_var(--color-text-primary),0_0_0_3px_var(--color-surface-0)] transition-[width,height] duration-200 ease-[var(--ease-out)]',
                lightPinned ? 'h-4 w-4' : 'h-2.5 w-2.5',
              )}
            />
          ) : (
            <span className="flex h-9 w-9 items-center justify-center rounded-full shadow-[0_0_0_1.5px_var(--color-text-primary),0_0_0_2.5px_var(--color-surface-0)]">
              <span className="h-1 w-1 rounded-full bg-text-primary" />
            </span>
          )}
        </div>
      </div>

      {ready && (
        <p role="status" className="kind-badge pointer-events-none absolute left-3 top-3 tabular-nums animate-fade-up">
          {((mode === 'parallax' && tiltPinned) || (mode === 'light' && lightPinned)) && <Pin size={11} aria-hidden />}
          <span>{note}</span>
          <span ref={probeRef} aria-hidden />
        </p>
      )}

      {status.kind === 'loading' && <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"><Thinking>Die Karten werden geladen …</Thinking></div>}
      {status.kind === 'error' && <p role="alert" className="notice absolute left-1/2 top-1/2 w-[min(360px,calc(100%-24px))] -translate-x-1/2 -translate-y-1/2">{status.message}</p>}
      {ready && contextLost && <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"><Thinking>Die Grafikausgabe wird wiederhergestellt …</Thinking></div>}

      {ready && (
        <div className="absolute inset-x-3 bottom-3 flex flex-col items-center gap-2">
          {saveError && <p role="alert" className="notice">{saveError}</p>}
          <div role="toolbar" aria-label="Tiefe und Licht" className="surface flex max-w-full flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-[30px] p-2 pr-4 animate-fade-up">
            <LiquidTabs label="Modus" value={mode} onChange={setMode} tabs={MODES} />
            {mode === 'parallax' && <DepthSlider label="Stärke" value={strength} min={0} max={100} step={1} format={percent} onChange={setStrength} />}
            {mode === 'light' && <>
              <DepthSlider label="Umgebung" value={ambient} min={0} max={100} step={1} format={percent} onChange={setAmbient} />
              <DepthSlider label="Höhe" value={lightHeight} min={0} max={100} step={1} format={percent} onChange={setLightHeight} />
              <DepthColorPicker label="Lichtfarbe" swatches={LIGHT_COLORS} value={lightColor} onChange={setLightColor} />
            </>}
            {mode === 'focus' && <DepthSlider label="Blende" value={aperture} min={0} max={100} step={1} format={percent} onChange={setAperture} />}
            {mode === 'maps' && <LiquidTabs label="Karte" value={mapView} onChange={setMapView} tabs={mapOptions} />}
          </div>
        </div>
      )}
      {ready && onSave && <button type="button" className="chip on-picture !absolute right-3 top-3 animate-fade-up" onClick={save} disabled={saving || contextLost} title="Rendert die Ansicht lokal als neues Bild, ohne Anbieterkosten">{saving ? 'Wird gesichert …' : 'Als Bild sichern'}</button>}
    </div>
  )
}
