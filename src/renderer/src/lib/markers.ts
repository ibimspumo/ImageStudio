import { loadEditingImage, type ImageEdit } from './image-editing'

/** A place on the picture, as fractions of its width and height. */
export interface Marker { x: number; y: number }
/** A change written at a place on the picture. */
export interface Pin extends Marker { note: string }

const MARKED_EDGE = 2048
const MARKER_COLOR = '#ffd23f'

/**
 * A copy of the picture with numbered markers drawn on it. The model reads the
 * numbers as pointers ("at marker 2 …"); they never appear in a result.
 */
export async function renderMarkers(imageUrl: string, markers: readonly Marker[]): Promise<string> {
  const image = await loadEditingImage(imageUrl)
  const scale = Math.min(1, MARKED_EDGE / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.naturalWidth * scale)
  canvas.height = Math.round(image.naturalHeight * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas not supported')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const radius = Math.max(14, Math.min(canvas.width, canvas.height) * 0.028)
  context.font = `700 ${Math.round(radius * 1.15)}px sans-serif`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  markers.forEach((marker, index) => {
    const x = marker.x * canvas.width, y = marker.y * canvas.height
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.fillStyle = MARKER_COLOR
    context.fill()
    context.lineWidth = radius * 0.22
    context.strokeStyle = '#000'
    context.stroke()
    context.fillStyle = '#000'
    context.fillText(String(index + 1), x, y + radius * 0.06)
  })
  return canvas.toDataURL('image/png')
}

/** The instruction for a set of pinned changes, numbered like the markers. */
export function markerInstruction(notes: readonly string[]): string {
  return notes.map((note, index) => `At the yellow marker ${index + 1}: ${note.trim()}`).join('\n')
}

/** Pinned changes as one edit: the numbered marker copy plus one instruction line per pin. */
export async function pinEdit(imageUrl: string, pins: readonly Pin[]): Promise<ImageEdit> {
  const notes = pins.map(pin => pin.note.trim())
  if (!notes.length || notes.some(note => !note)) throw new Error('Klicke ins Bild und schreibe, was sich dort ändern soll.')
  return { operation: 'edit', instruction: markerInstruction(notes), markedImage: await renderMarkers(imageUrl, pins), title: notes.join(' · ') }
}
