import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { bundle } from './support.mjs'

// The read-only preparation UI and MCP share for edits, tools and variants.
const { module: t } = await bundle('image-edits', `
export { prepareImageEdit, maskEdit, objectEdit, EDIT_ASPECT_RATIOS, ZOOM_LEVELS } from './src/renderer/src/lib/image-editing'
export { markerInstruction } from './src/renderer/src/lib/markers'
export { prepareImageTool } from './src/renderer/src/lib/image-tools'
export { prepareImageVariant } from './src/renderer/src/lib/studio-actions'
export { useGalleryStore, isBuildingBlock } from './src/renderer/src/stores/gallery-store'
export { useCropStore } from './src/renderer/src/stores/crop-store'
export { estimateJobCost, normalizeJob } from './src/shared/image-jobs'`)

const image = { id: 'photo', filePath: '/gallery/photo.png', prompt: 'A red fox', aspectRatio: '16:9', resolution: '2K', model: 'google/nano-banana-3', timestamp: 1, workspaceId: 'brand', projectId: 'video-1', thumbnailStyle: 'clean', thumbnailCompositing: true, faceFidelity: true }
const print = { id: 'print-source', filePath: '/gallery/print.png', prompt: 'Weihnachtsmarkt · 12. Dezember', aspectRatio: '2:3', resolution: '4K', model: 'imported', timestamp: 1, isPrint: true, printFormat: 'a4-portrait', printStyle: 'swiss', printMetaPrompt: 'Brand palette: blue', workspaceId: 'brand' }
let measured, inspected
beforeEach(() => {
  measured = { width: 2720, height: 1530, hasAlpha: false, mimeType: 'image/png', sizeBytes: 10 }
  inspected = []
  globalThis.window = { api: { async inspectProcessingImage(filePath) { inspected.push(filePath); return measured } } }
})

test('an instruction edit sends the original as the only reference and keeps canvas, tier and filing', async () => {
  const options = await t.prepareImageEdit(image, { operation: 'edit', instruction: '  Make the sky orange  ' })
  assert.deepEqual(inspected, ['/gallery/photo.png'])
  assert.deepEqual([options.prompt, options.aspectRatio, options.resolution, options.imageCount], ['Make the sky orange', '16:9', '2K', 1])
  assert.ok(options.apiPrompt.startsWith('In [Image 1]: Make the sky orange\n\nKeep everything that is not mentioned exactly as it is'))
  assert.deepEqual(options.labeledAttachments, [{ label: 'Image 1', images: ['/gallery/photo.png'] }])
  assert.deepEqual(options.attachments, ['/gallery/photo.png'])
  assert.deepEqual([options.parentImageId, options.workspaceId, options.projectId, options.thumbnailStyle, options.thumbnailCompositing, options.faceFidelity], ['photo', 'brand', 'video-1', 'clean', true, true])
  assert.deepEqual([options.background, options.outputFormat, options.maskImage, options.editOf, options.isPrint], ['auto', 'png', undefined, undefined, undefined])
  t.normalizeJob({ kind: 'generate', prompt: options.apiPrompt, aspectRatio: options.aspectRatio, resolution: options.resolution, references: options.labeledAttachments, background: options.background, outputFormat: options.outputFormat })

  measured = { ...measured, width: 1000, height: 700, hasAlpha: true }
  const odd = await t.prepareImageEdit({ ...image, workspaceId: undefined }, { operation: 'edit', instruction: 'Brighter' })
  assert.deepEqual([odd.aspectRatio, odd.resolution, odd.background, odd.workspaceId], ['auto', '1K', 'transparent', null])
})

test('a mask edit runs at 2K at most; a marked copy travels as a second reference instead', async () => {
  measured = { ...measured, width: 5440, height: 3060 }
  const masked = await t.prepareImageEdit(image, { operation: 'edit', instruction: 'Remove the sign', maskImage: 'data:image/png;base64,MASK' })
  assert.deepEqual([masked.resolution, masked.maskImage, masked.labeledAttachments.length], ['2K', 'data:image/png;base64,MASK', 1])
  assert.match(masked.apiPrompt, /Only the masked area of \[Image 1\] may change/)
  assert.equal((await t.prepareImageEdit(image, { operation: 'edit', instruction: 'Remove the sign' })).resolution, '4K')

  const marked = await t.prepareImageEdit(image, { operation: 'edit', instruction: 'Remove the sign', markedImage: 'data:image/png;base64,MARK' })
  assert.deepEqual(marked.labeledAttachments.map(group => group.images), [['/gallery/photo.png'], ['data:image/png;base64,MARK']])
  assert.deepEqual([marked.maskImage, marked.resolution], [undefined, '4K'])
  assert.match(marked.apiPrompt, /drawn marks in \[Image 2\] show where this applies in \[Image 1\]/)

  await assert.rejects(t.prepareImageEdit(image, { operation: 'edit', instruction: 'x', maskImage: 'data:a', markedImage: 'data:b' }), /entweder eine Maske oder eine Markierung/)
  await assert.rejects(t.prepareImageEdit(image, { operation: 'edit', instruction: '   ' }), /Beschreibe, was sich ändern soll/)
})

test('erase, object change, pins and blend compose their instruction and title once for UI and MCP', async () => {
  const mask = 'data:image/png;base64,MASK'
  assert.deepEqual(t.maskEdit(image, mask), { operation: 'edit', maskImage: mask, instruction: 'Remove everything inside the masked area, including its shadow and reflection, and fill the area with what would naturally be behind it.', title: 'Entfernt · A red fox' })
  assert.deepEqual(t.maskEdit(image, mask, '  a bunch of tulips '), { operation: 'edit', maskImage: mask, instruction: 'Replace what is inside the masked area with: a bunch of tulips', title: 'Ersetzt: a bunch of tulips' })
  const erased = await t.prepareImageEdit(image, t.maskEdit(image, mask))
  assert.deepEqual([erased.prompt, erased.maskImage], ['Entfernt · A red fox', mask])
  assert.match(erased.apiPrompt, /^Remove everything inside the masked area.*\n\nOnly the masked area of \[Image 1\] may change/)

  assert.deepEqual(t.objectEdit('Fox', ' wears a blue hat '), { operation: 'edit', instruction: 'Change only this element: Fox. wears a blue hat', title: 'Fox: wears a blue hat' })
  assert.equal(t.markerInstruction([' A red scarf', 'Remove the sign ']), 'At the yellow marker 1: A red scarf\nAt the yellow marker 2: Remove the sign')

  const blended = await t.prepareImageEdit(image, { operation: 'blend' })
  assert.equal(blended.prompt, 'Verschmolzen · A red fox')
  assert.match(blended.apiPrompt, /^In \[Image 1\]: The elements in this picture were moved, resized and recoloured by hand\..*Keep every element exactly where it is/)
  assert.deepEqual([blended.maskImage, blended.labeledAttachments.length, blended.parentImageId], [undefined, 1, 'photo'])
})

test('re-framing offers every preset except auto and the one the image already has', async () => {
  assert.deepEqual(t.EDIT_ASPECT_RATIOS, ['21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16', '4:1', '1:4', '8:1', '1:8'])
  const options = await t.prepareImageEdit(image, { operation: 'aspect_ratio', aspectRatio: '9:16' })
  assert.deepEqual([options.aspectRatio, options.resolution, options.thinkingLevel, options.prompt], ['9:16', '2K', 'high', 'Format 9:16 · A red fox'])
  assert.match(options.apiPrompt, /Adapt \[Image 1\] to a 9:16 frame/)
  await assert.rejects(t.prepareImageEdit(image, { operation: 'aspect_ratio', aspectRatio: '16:9' }), /hat dieses Seitenverhältnis bereits/)
  for (const aspectRatio of ['auto', '7:5', '']) await assert.rejects(t.prepareImageEdit(image, { operation: 'aspect_ratio', aspectRatio }), /Choose one of: 21:9/)

  const zoomed = await t.prepareImageEdit(image, { operation: 'zoom_out', factor: 2 })
  assert.deepEqual([zoomed.aspectRatio, zoomed.resolution, zoomed.thinkingLevel, zoomed.prompt], ['16:9', '2K', 'high', 'Zoom 2× · A red fox'])
  assert.match(zoomed.apiPrompt, /about 1\/2 of the frame width and height/)
  assert.deepEqual(t.ZOOM_LEVELS, [1.5, 2, 3, 4])
  await assert.rejects(t.prepareImageEdit(image, { operation: 'zoom_out', factor: 5 }), /Zoom factor must be 1\.5, 2, 3 or 4/)
})

test('edits of print artwork stay filed under Print but keep their own instruction', async () => {
  measured = { ...measured, width: 3648, height: 5472 }
  const relayout = await t.prepareImageEdit(print, { operation: 'aspect_ratio', aspectRatio: '16:9' })
  assert.deepEqual([relayout.editOf, relayout.printFormat, relayout.printStyle], ['print', 'a4-portrait', 'swiss'])
  assert.equal(relayout.isPrint, undefined, 'the print design rules are not composed again')
  assert.deepEqual([relayout.aspectRatio, relayout.resolution, relayout.parentImageId, relayout.workspaceId, relayout.outputFormat], ['16:9', '4K', 'print-source', 'brand', 'png'])
  assert.match(relayout.apiPrompt, /Re-layout the artwork in \[Image 1\] for a 16:9 format/)
  assert.match(relayout.apiPrompt, /Keep all existing copy, spelling, numbers and typography exactly/)
  const zoomed = await t.prepareImageEdit(print, { operation: 'zoom_out', factor: 2 })
  assert.deepEqual([zoomed.editOf, zoomed.aspectRatio], ['print', '2:3'])
  assert.match(zoomed.apiPrompt, /Continue its flat background and colour fields/)
  assert.deepEqual(zoomed.labeledAttachments[0].images, ['/gallery/print.png'])
})

test('a tool is prepared against the measured file and announces what comes back at what estimate', async () => {
  const prepare = request => t.prepareImageTool(image, request)
  const upscale = await prepare({ kind: 'upscale', resolution: '4K' })
  assert.deepEqual(upscale.outputs, [{ kind: 'upscale', title: 'Upscale 4K · A red fox', hasAlpha: false }])
  const layers = await prepare({ kind: 'layers', numLayers: 3 })
  assert.deepEqual(layers.outputs, [
    { kind: 'layer', title: 'Hintergrund · A red fox', label: 'Hintergrund', hasAlpha: false },
    { kind: 'layer', title: 'Ebene 1 · A red fox', label: 'Ebene 1', hasAlpha: true },
    { kind: 'layer', title: 'Ebene 2 · A red fox', label: 'Ebene 2', hasAlpha: true },
  ])
  assert.deepEqual((await prepare({ kind: 'layers', layers: ['Sky', 'Fox', 'Lettering', 'Frame'] })).outputs.map(output => output.label), ['Sky', 'Fox', 'Lettering', 'Frame'])
  const cutout = await prepare({ kind: 'cutout' })
  assert.deepEqual(cutout.outputs, [{ kind: 'cutout', title: 'Freisteller · A red fox', label: undefined, hasAlpha: true }])
  const map = await prepare({ kind: 'map', task: 'surface_normals' })
  assert.deepEqual(map.outputs, [{ kind: 'map', title: 'Normalenkarte · A red fox', label: 'surface_normals', hasAlpha: false }])
  for (const prepared of [upscale, layers, cutout, map]) {
    assert.deepEqual([prepared.job.source, prepared.job.sourceWidth, prepared.job.sourceHeight], ['/gallery/photo.png', 2720, 1530])
    assert.equal(prepared.estimatedCost, t.estimateJobCost(prepared.job))
    assert.ok(prepared.estimatedCost > 0)
    assert.deepEqual([prepared.source, prepared.aspectRatio, prepared.inherited.projectId, prepared.inherited.thumbnailStyle], [image, '16:9', 'video-1', 'clean'])
  }
  assert.deepEqual((await t.prepareImageTool(print, { kind: 'cutout' })).inherited, { projectId: undefined, thumbnailStyle: undefined, thumbnailCompositing: undefined, faceFidelity: undefined, isLogo: undefined, logoStyle: undefined, isPrint: true, printFormat: 'a4-portrait', printStyle: 'swiss', printMetaPrompt: 'Brand palette: blue' })

  await assert.rejects(prepare({ kind: 'upscale', resolution: '2K' }), /already is 2K \(2720 × 1530 px\)/)
  measured = { ...measured, hasAlpha: true }
  assert.equal((await prepare({ kind: 'upscale', resolution: '4K' })).outputs[0].hasAlpha, true)
  assert.equal((await prepare({ kind: 'upscale', resolution: '4K', outputFormat: 'jpeg' })).outputs[0].hasAlpha, false)
  measured = { ...measured, width: 1024, height: 1024 }
  await assert.rejects(prepare({ kind: 'upscale', resolution: '8K' }), /8K needs a source of at least 2K/)
})

test('only a finished file on disk can be edited or processed', async () => {
  for (const [broken, message] of [
    [{ ...image, isLoading: true }, /fertig erstelltes oder importiertes Bild/],
    [{ ...image, error: 'Cancelled' }, /fertig erstelltes oder importiertes Bild/],
    [{ ...image, filePath: '' }, /fertig erstelltes oder importiertes Bild/],
    [{ ...image, filePath: 'data:image/png;base64,AAAA' }, /liegt nur eingebettet vor/],
  ]) {
    await assert.rejects(t.prepareImageTool(broken, { kind: 'cutout' }), message)
    await assert.rejects(t.prepareImageEdit(broken, { operation: 'edit', instruction: 'x' }), message)
  }
  assert.deepEqual(inspected, [])
})

test('a variant drafts the source as its reference and keeps print and alpha intent', () => {
  t.useGalleryStore.setState({ images: [print, { ...image, hasAlpha: true, seed: 9, generationOptions: { thinkingLevel: 'high' } }, { ...image, id: 'pending', isLoading: true }] })
  t.prepareImageVariant('print-source')
  const draft = t.useCropStore.getState().consumePendingReuse()
  assert.deepEqual([draft.prompt, draft.attachmentFilePaths], ['[Image 1] als Ausgangsbild verwenden. ', ['/gallery/print.png']])
  assert.deepEqual([draft.isPrint, draft.printFormat, draft.printStyle, draft.printMetaPrompt, draft.aspectRatio, draft.resolution, draft.background], [true, 'a4-portrait', 'swiss', 'Brand palette: blue', '2:3', '4K', undefined])
  assert.equal('model' in draft, false)
  t.prepareImageVariant('photo')
  const alpha = t.useCropStore.getState().consumePendingReuse()
  assert.deepEqual([alpha.background, alpha.seed, alpha.thinkingLevel, 'outputFormat' in alpha], ['transparent', 9, 'high', false])
  assert.throws(() => t.prepareImageVariant('pending'), /fertig erstelltes Bild/)
  assert.throws(() => t.prepareImageVariant('missing'), /fertig erstelltes Bild/)
})

test('layers and maps are building blocks of their source; everything else is a gallery image', () => {
  const kinds = { layer: true, map: true, upscale: false, cutout: false, vector: false, composite: false }
  for (const [kind, expected] of Object.entries(kinds)) assert.equal(t.isBuildingBlock({ ...image, derivation: { kind, setId: 'set', index: 0 } }), expected, kind)
  assert.equal(t.isBuildingBlock(image), false)
})
