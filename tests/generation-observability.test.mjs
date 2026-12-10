import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { bundle, replace } from './support.mjs'

// The shared UI/MCP generation flow with real stores and mocked IPC: no React
// render lifecycle, no canvas, no provider.
const { module: app } = await bundle('generation', `
export * from './src/renderer/src/hooks/useImageGeneration'
export * from './src/renderer/src/stores/gallery-store'
export * from './src/renderer/src/stores/settings-store'
export * from './src/renderer/src/stores/workspace-store'
export { prepareImageTool } from './src/renderer/src/lib/image-tools'
export { estimateJobCost } from './src/shared/image-jobs'
export { THUMBNAIL_LAYER_PLAN } from './src/shared/thumbnail-prompt'`, [
  replace(/^react$/, 'export const useCallback = fn => fn'),
  replace(/\/anti-detection$/, 'export const prepareForStorage = (...args) => globalThis.generationTest.prepareForStorage(...args)'),
])

const KEY = 'test-key-never-persist'
const settle = async () => { for (let turn = 0; turn < 6; turn++) await new Promise(resolve => setImmediate(resolve)) }
const images = () => app.useGalleryStore.getState().images
const entry = id => images().find(image => image.id === id)
const plain = value => JSON.parse(JSON.stringify(value))
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-12, `${message}: ${actual} ≠ ${expected}`)
const usage = { inputTokens: 30, outputTextTokens: 200, outputImageTokens: 1680 }
const generationRequest = { endpoint: 'google/nano-banana-3', input: { prompt: 'exact provider prompt' } }
const done = (overrides = {}) => ({ status: 'complete', result: { id: 'fal-request', filePath: '/gallery/generate-a.png', width: 2720, height: 1530, hasAlpha: false, mimeType: 'image/png', sizeBytes: 10, cost: 0.07, usage, description: 'A fox.', generationRequest, ...overrides } })
const options = (overrides = {}) => ({ prompt: 'visible prompt', aspectRatio: '16:9', resolution: '2K', imageCount: 1, ...overrides })

let sent, listeners, unsubscribed, cancelled, saves, deletes, reads, scrubs, inspected
beforeEach(() => {
  sent = []
  listeners = new Set()
  unsubscribed = 0
  cancelled = []
  saves = []
  deletes = []
  reads = []
  scrubs = []
  inspected = []
  app.useGalleryStore.setState({ images: [] })
  app.useSettingsStore.setState({ falApiKey: KEY, antiDetection: false, defaultThinkingLevel: 'medium', defaultPrintFormat: 'a4-portrait', defaultPrintStyle: 'swiss', printPrompt: 'Brand palette: blue' })
  app.useWorkspaceStore.setState({ activeWorkspaceId: 'active-folder' })
  globalThis.generationTest = {
    async prepareForStorage(dataUrl, enabled, preserveAlpha) {
      scrubs.push({ dataUrl, enabled, preserveAlpha })
      return preserveAlpha ? { dataUrl: 'data:image/png;base64,REENCODED', extension: 'png' } : { dataUrl: 'data:image/jpeg;base64,SCRUBBED', extension: 'jpg' }
    },
  }
  globalThis.window = { api: {
    onGenerateProgress(listener) { listeners.add(listener); return () => { listeners.delete(listener); unsubscribed++ } },
    runImageJob(request) { return new Promise(resolve => sent.push({ ...request, resolve })) },
    async cancelImageGeneration(requestId) { cancelled.push(requestId); return { success: true, cancelled: 1 } },
    async saveImage(dataUrl, name) { saves.push({ dataUrl, name }); return { success: true, filePath: `/gallery/${name}` } },
    async deleteImage(filePath) { deletes.push(filePath); return { success: true } },
    async readImage(filePath) { reads.push(filePath); return { success: true, base64DataUrl: 'data:image/png;base64,PROVIDER' } },
    async inspectProcessingImage(filePath) { inspected.push(filePath); return { width: 2720, height: 1530, hasAlpha: false, mimeType: 'image/png', sizeBytes: 10 } },
    async retainGenerationReferences(input) { return { success: true, ...input } },
    async saveHistory() { return { success: true } },
  } }
})
const progress = event => { for (const listener of listeners) listener({ status: 'progress', ...event }) }
const generate = overrides => app.useImageGeneration().generate(options(overrides))
/** Runs one image through the whole flow and returns its gallery entry. */
async function finished(overrides, result) {
  const [id] = generate(overrides)
  await settle()
  sent.at(-1).resolve({ success: true, results: [done(result)] })
  await settle()
  return entry(id)
}
const source = (overrides = {}) => {
  const image = { id: 'source', filePath: '/gallery/source.png', prompt: 'Source', aspectRatio: '16:9', resolution: '2K', model: 'google/nano-banana-3', timestamp: 1, workspaceId: 'brand', projectId: 'video-1', thumbnailStyle: 'clean', ...overrides }
  app.useGalleryStore.setState({ images: [image, ...images()] })
  return image
}

test('every requested image gets its own placeholder with the price of one independent request', async () => {
  for (const imageCount of [1, 2, 3, 4]) {
    app.useGalleryStore.setState({ images: [] })
    const ids = generate({ imageCount, thinkingLevel: 'high', resolution: '4K' })
    assert.equal(ids.length, imageCount)
    assert.equal(new Set(ids).size, imageCount)
    assert.equal(images().length, imageCount)
    const one = app.estimateJobCost({ kind: 'generate', prompt: 'visible prompt', aspectRatio: '16:9', resolution: '4K', thinkingLevel: 'high' })
    for (const id of ids) {
      const image = entry(id)
      assert.deepEqual([image.isLoading, image.model, image.filePath, image.aspectRatio, image.resolution], [true, 'google/nano-banana-3', '', '16:9', '4K'])
      assert.deepEqual([image.estimatedCost, image.cost, image.costCurrency, image.costSource], [one, one, 'USD', 'list-price-estimate'])
      assert.equal(image.requestId, entry(ids[0]).requestId)
      assert.equal(image.workspaceId, 'active-folder')
    }
    near(ids.reduce((sum, id) => sum + entry(id).estimatedCost, 0), imageCount * one, `${imageCount} images`)
    await settle()
    assert.equal(sent.at(-1).count, imageCount)
  }
})

test('the submitted job carries the composed prompt, the saved defaults and no credentials in the gallery', async () => {
  app.useSettingsStore.setState({ defaultThinkingLevel: 'high' })
  const request = options({ apiPrompt: 'composed prompt', systemPrompt: 'meta rules', aspectRatio: '1920:1088', background: 'opaque', outputFormat: 'webp', webSearch: true, seed: 7, workspaceId: null })
  const [id] = app.useImageGeneration().generate(request)
  request.prompt = 'later draft edit'
  await settle()
  assert.equal(sent.length, 1)
  assert.deepEqual(plain({ ...sent[0], resolve: undefined }), {
    job: { kind: 'generate', prompt: 'composed prompt', systemPrompt: 'meta rules', aspectRatio: '16:9', resolution: '2K', seed: 7, thinkingLevel: 'high', background: 'opaque', outputFormat: 'webp', webSearch: true, references: [] },
    count: 1, requestId: entry(id).requestId, apiKey: KEY,
  })
  const image = entry(id)
  assert.deepEqual([image.prompt, image.aspectRatio, image.workspaceId, image.seed], ['visible prompt', '16:9', undefined, 7])
  assert.deepEqual([image.generationOptions.prompt, image.generationOptions.aspectRatio], ['visible prompt', '16:9'])
  assert.equal(JSON.stringify(images()).includes(KEY), false)
})

test('progress reaches only the entry of its own run and completion records what the request really cost', async () => {
  const ids = generate({ imageCount: 3 })
  const estimate = entry(ids[0]).estimatedCost
  await settle()
  const { requestId } = sent[0]
  progress({ requestId: 'another-batch', index: 0, message: 'Queued…', falRequestId: 'foreign' })
  assert.deepEqual(ids.map(id => entry(id).statusText), [undefined, undefined, undefined])
  progress({ requestId, index: 1, message: 'Queued…', falRequestId: 'fal-b' })
  progress({ requestId, index: 2, message: 'Something new' })
  assert.deepEqual(ids.map(id => entry(id).statusText), [undefined, 'In der Warteschlange …', 'Something new'])
  assert.deepEqual(ids.map(id => entry(id).falRequestId), [undefined, 'fal-b', undefined])

  sent[0].resolve({ success: true, results: [done({ id: 'fal-a', cost: 0.0731 }), { status: 'error', error: 'I cannot depict this person.' }, done({ id: 'fal-c', filePath: '/gallery/generate-c.jpg', mimeType: 'image/jpeg', width: 5440, height: 3060, cost: undefined })] })
  await settle()
  const [priced, failed, unpriced] = ids.map(entry)
  assert.deepEqual([priced.isLoading, priced.error, priced.filePath, priced.falRequestId], [false, undefined, '/gallery/generate-a.png', 'fal-a'])
  assert.deepEqual([priced.cost, priced.costSource, priced.estimatedCost], [0.0731, 'usage-list-price', estimate])
  assert.deepEqual([priced.width, priced.height, priced.resolution, priced.mimeType, priced.hasAlpha], [2720, 1530, '2K', 'image/png', false])
  assert.deepEqual([priced.usage, priced.description, priced.generationRequest], [usage, 'A fox.', generationRequest])
  assert.equal(typeof priced.durationMs, 'number')
  assert.deepEqual([failed.isLoading, failed.error, failed.filePath, failed.cancelled], [false, 'I cannot depict this person.', '', false])
  assert.deepEqual([unpriced.cost, unpriced.costSource, unpriced.resolution, unpriced.mimeType], [estimate, 'list-price-estimate', '4K', 'image/jpeg'])
  progress({ requestId, index: 0, message: 'late progress' })
  assert.equal(entry(ids[0]).statusText, undefined)
  assert.equal(unsubscribed, 1)
  assert.equal(listeners.size, 0)
})

test('a request that fails as a whole fails every placeholder with the reason', async () => {
  const ids = generate({ imageCount: 2 })
  await settle()
  sent[0].resolve({ success: false, error: 'count must be a positive integer.' })
  await settle()
  assert.deepEqual(ids.map(id => [entry(id).isLoading, entry(id).error]), [[false, 'count must be a positive integer.'], [false, 'count must be a positive integer.']])
  assert.equal(unsubscribed, 1)
})

test('references are retained once, sent as files in order and never stored as inline bytes', async () => {
  const bytes = 'data:image/png;base64,AAAA'
  let release
  const retention = []
  window.api.retainGenerationReferences = input => { retention.push(structuredClone(input)); return new Promise(resolve => { release = resolve }) }
  const request = options({ imageCount: 2, attachments: [bytes, bytes], labeledAttachments: [{ label: 'My original', images: [bytes] }, { label: 'Image 2', images: [bytes] }] })
  const ids = app.useImageGeneration().generate(request)
  request.labeledAttachments[0].label = 'later draft label'
  request.attachments[0] = 'later draft image'
  await settle()
  assert.equal(retention.length, 1)
  assert.equal(retention[0].labeledAttachments[0].label, 'My original')
  assert.equal(sent.length, 0)
  assert.equal(JSON.stringify(images()).includes(bytes), false)
  near(entry(ids[0]).estimatedCost, app.estimateJobCost({ kind: 'generate', prompt: 'visible prompt', aspectRatio: '16:9', resolution: '2K', references: [{ label: 'two', images: ['', ''] }] }), 'estimate with two references')

  release({ success: true, attachments: ['/references/a.png', '/references/b.png'], labeledAttachments: [{ label: 'My original', images: ['/references/a.png'] }, { label: 'Image 2', images: ['/references/b.png'] }] })
  await settle()
  for (const id of ids) {
    assert.deepEqual(entry(id).attachments, ['/references/a.png', '/references/b.png'])
    assert.deepEqual(entry(id).generationOptions.labeledAttachments.map(group => group.label), ['My original', 'Image 2'])
  }
  assert.equal(JSON.stringify(images()).includes(bytes), false)
  assert.deepEqual(sent[0].job.references, [{ label: 'My original', images: ['/references/a.png'] }, { label: 'Image 2', images: ['/references/b.png'] }])
  assert.equal(reads.length, 0, 'files are uploaded by the main process, not decoded here')
  sent[0].resolve({ success: false, error: 'End of test' })
  await settle()
})

test('plain attachments are numbered in order; a failed retention sends nothing', async () => {
  generate({ attachments: ['/references/a.png', '/references/b.png'] })
  await settle()
  assert.deepEqual(sent[0].job.references, [{ label: 'Image 1', images: ['/references/a.png'] }, { label: 'Image 2', images: ['/references/b.png'] }])

  window.api.retainGenerationReferences = async () => ({ success: false })
  const [id] = generate({ attachments: ['data:image/png;base64,AAAA'] })
  await settle()
  assert.equal(sent.length, 1)
  assert.deepEqual([entry(id).isLoading, entry(id).error], [false, 'Referenzbilder konnten nicht gesichert werden.'])
})

test('a mask edit goes out with its mask and the image it belongs to; the mask is not kept in the gallery', async () => {
  const [id] = generate({ attachments: ['/gallery/source.png'], labeledAttachments: [{ label: 'Image 1', images: ['/gallery/source.png'] }], maskImage: 'data:image/png;base64,MASK' })
  await settle()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].job.maskImage, 'data:image/png;base64,MASK')
  assert.deepEqual(sent[0].job.references, [{ label: 'Image 1', images: ['/gallery/source.png'] }])
  assert.equal(JSON.stringify(images()).includes('MASK'), false)
  near(entry(id).estimatedCost, app.estimateJobCost(sent[0].job), 'the mask is part of the estimate')
})

test('an invalid request leaves no trace in the gallery and reaches no provider', async () => {
  const hook = app.useImageGeneration()
  for (const imageCount of [0, 5, 1.5, NaN]) assert.throws(() => hook.generate(options({ imageCount })), /Die Anzahl muss zwischen 1 und 4 liegen/)
  for (const extra of [{ maskImage: 'data:image/png;base64,MASK' }, { videoUrl: 'https://youtu.be/abc' }, { pdfUrl: 'https://example.invalid/a.pdf' }, { background: 'transparent' }]) {
    assert.throws(() => hook.generate(options({ output: 'vector', ...extra })), /Vektorgrafiken unterstützen weder Maske/)
  }
  assert.throws(() => hook.generate(options({ background: 'transparent', outputFormat: 'jpeg' })), /transparent background requires PNG/)
  assert.throws(() => hook.generate(options({ prompt: '   ' })), /prompt must not be empty/)
  app.useSettingsStore.setState({ falApiKey: '' })
  assert.deepEqual(hook.generate(options()), [])
  await settle()
  assert.equal(images().length, 0)
  assert.equal(sent.length, 0)
  assert.equal(listeners.size, 0)
})

test('print composes its design rules itself and files the result under Print', async () => {
  const [id] = generate({ isPrint: true, prompt: 'Weihnachtsmarkt · 12. Dezember', aspectRatio: '1:1', resolution: '2K', output: 'vector' })
  await settle()
  const { job } = sent[0]
  assert.deepEqual([job.kind, job.aspectRatio, job.resolution], ['vector', '2:3', '2K'])
  assert.ok(job.prompt.startsWith('DESIGN BRIEF\nWeihnachtsmarkt · 12. Dezember'))
  assert.match(job.systemPrompt, /FORMAT: DIN A Hochformat, target trim proportions 210 × 297 mm/)
  assert.match(job.systemPrompt, /rigorous typographic grid/)
  assert.match(job.systemPrompt, /EDITABLE VECTOR FILE/)
  assert.ok(job.systemPrompt.endsWith('Brand palette: blue'))
  const image = entry(id)
  assert.deepEqual([image.prompt, image.isPrint, image.printFormat, image.printStyle, image.printMetaPrompt, image.aspectRatio], ['Weihnachtsmarkt · 12. Dezember', true, 'a4-portrait', 'swiss', 'Brand palette: blue', '2:3'])
  assert.deepEqual(plain(image.derivation), { kind: 'vector', setId: image.requestId, index: 0 })

  generate({ isPrint: true, printFormat: 'business-card', printStyle: 'auto', printMetaPrompt: '' })
  await settle()
  assert.deepEqual([sent[1].job.kind, sent[1].job.aspectRatio], ['generate', '3:2'])
  assert.ok(!sent[1].job.systemPrompt.includes('CUSTOM ART DIRECTION'), 'an explicit empty text replaces the saved one')
})

test('preparing a tool is free and read-only; running it announces one entry per expected file', async () => {
  const original = source()
  const before = images()
  const prepared = await app.prepareImageTool(original, { kind: 'cutout', objects: ['dog', 'ball', 'tree'] })
  assert.equal(images(), before)
  assert.equal(sent.length, 0)
  assert.deepEqual(inspected, ['/gallery/source.png'])
  assert.deepEqual(prepared.outputs.map(output => [output.kind, output.label, output.hasAlpha]), [['cutout', 'dog', true], ['cutout', 'ball', true], ['cutout', 'tree', true]])
  assert.equal(prepared.estimatedCost, app.estimateJobCost(prepared.job))
  assert.deepEqual([prepared.job.source, prepared.job.sourceWidth, prepared.job.sourceHeight], ['/gallery/source.png', 2720, 1530])

  const ids = app.runImageTool(prepared)
  assert.equal(ids.length, 3)
  const { requestId } = entry(ids[0])
  ids.forEach((id, index) => {
    const image = entry(id)
    assert.deepEqual(plain(image.derivation), { kind: 'cutout', setId: requestId, index, label: ['dog', 'ball', 'tree'][index] })
    assert.deepEqual([image.isLoading, image.parentImageId, image.hasAlpha, image.requestId, image.resolution], [true, 'source', true, requestId, '2K'])
    assert.deepEqual([image.workspaceId, image.projectId, image.thumbnailStyle, image.attachments], ['brand', 'video-1', 'clean', ['/gallery/source.png']])
    assert.deepEqual([image.estimatedCost, image.cost, image.costSource], [prepared.estimatedCost / 3, prepared.estimatedCost / 3, 'list-price-estimate'])
    assert.deepEqual(image.toolJob, prepared.job)
  })
  near(ids.reduce((sum, id) => sum + entry(id).estimatedCost, 0), prepared.estimatedCost, 'the shares add up to the estimate')
  await settle()
  assert.deepEqual(plain({ ...sent[0], resolve: undefined }), plain({ job: prepared.job, count: 1, requestId, apiKey: KEY }))
  progress({ requestId, index: 0, message: 'Working…', falRequestId: 'fal-cutout' })
  assert.deepEqual(ids.map(id => [entry(id).statusText, entry(id).falRequestId]), Array(3).fill(['Nano Banana 3 arbeitet …', 'fal-cutout']))
  sent[0].resolve({ success: false, error: 'End of test' })
  await settle()
})

test('a tool result keeps the provider file and its share of the request price; missing files drop their placeholder', async () => {
  app.useSettingsStore.setState({ antiDetection: true })
  const prepared = await app.prepareImageTool(source(), { kind: 'cutout', objects: ['dog', 'ball', 'tree'] })
  const ids = app.runImageTool(prepared)
  await settle()
  const share = 0.1234 / 2
  sent[0].resolve({ success: true, results: [
    done({ id: 'fal-cutout', filePath: '/gallery/cutout-a.png', hasAlpha: true, cost: share }),
    done({ id: 'fal-cutout', filePath: '/gallery/cutout-b.png', hasAlpha: true, cost: share, previewPath: '/gallery/previews/cutout-b.png' }),
  ] })
  await settle()
  const [first, second] = ids.map(entry)
  assert.deepEqual([first.filePath, first.isLoading, first.cost, first.costSource, first.hasAlpha, first.falRequestId], ['/gallery/cutout-a.png', false, share, 'usage-list-price', true, 'fal-cutout'])
  assert.deepEqual([second.filePath, second.previewPath, second.cost], ['/gallery/cutout-b.png', '/gallery/previews/cutout-b.png', share])
  near(first.cost + second.cost, 0.1234, 'the entries add up to the request')
  assert.equal(entry(ids[2]), undefined, 'the announced third cutout never arrived')
  assert.equal(images().filter(image => image.derivation?.setId === first.requestId).length, 2)
  assert.deepEqual([scrubs.length, reads.length, saves.length, deletes.length], [0, 0, 0, 0])
})

test('a failed tool request fails its first entry and removes the rest of the announced set', async () => {
  const prepared = await app.prepareImageTool(source(), { kind: 'layers', numLayers: 4 })
  const ids = app.runImageTool(prepared)
  assert.deepEqual(ids.map(id => [entry(id).derivation.kind, entry(id).derivation.index, entry(id).hasAlpha]), [['layer', 0, false], ['layer', 1, true], ['layer', 2, true], ['layer', 3, true]])
  await settle()
  sent[0].resolve({ success: true, results: [{ status: 'error', error: 'The image could not be split.' }] })
  await settle()
  assert.deepEqual([entry(ids[0]).isLoading, entry(ids[0]).error], [false, 'The image could not be split.'])
  assert.deepEqual(ids.slice(1).map(entry), [undefined, undefined, undefined])
})

test('files beyond the announced count still become finished gallery entries of the same set', async () => {
  const prepared = await app.prepareImageTool(source(), { kind: 'layers', numLayers: 3 })
  const ids = app.runImageTool(prepared)
  await settle()
  const { requestId } = sent[0]
  sent[0].resolve({ success: true, results: [0, 1, 2, 3].map(index => done({ id: 'fal-layers', filePath: `/gallery/layers-${index}.png`, hasAlpha: index > 0, cost: 0.2 / 4 })) })
  await settle()
  const set = images().filter(image => image.derivation?.setId === requestId).sort((a, b) => a.derivation.index - b.derivation.index)
  assert.deepEqual(set.map(image => image.derivation.index), [0, 1, 2, 3])
  assert.deepEqual(set.slice(0, 3).map(image => image.id), ids)
  assert.equal(typeof set[3].id, 'string', 'the additional file has its own gallery id')
  assert.equal(new Set(set.map(image => image.id)).size, 4)
  assert.deepEqual(set.map(image => image.filePath), [0, 1, 2, 3].map(index => `/gallery/layers-${index}.png`))
  assert.deepEqual(set.map(image => [image.isLoading, image.parentImageId, image.cost, image.costSource]), Array(4).fill([false, 'source', 0.05, 'usage-list-price']))
})

test('storage post-processing runs for flat generated images only', async () => {
  app.useSettingsStore.setState({ antiDetection: true })
  const flat = await finished({}, { filePath: '/gallery/generate-flat.png' })
  assert.deepEqual(reads, ['/gallery/generate-flat.png'])
  assert.deepEqual(scrubs, [{ dataUrl: 'data:image/png;base64,PROVIDER', enabled: true, preserveAlpha: false }])
  assert.deepEqual(saves, [{ dataUrl: 'data:image/jpeg;base64,SCRUBBED', name: `${flat.id}.jpg` }])
  assert.deepEqual(deletes, ['/gallery/generate-flat.png'])
  assert.deepEqual([flat.filePath, flat.mimeType, flat.isLoading, flat.cost], [`/gallery/${flat.id}.jpg`, 'image/jpeg', false, 0.07])

  const alpha = await finished({ background: 'transparent' }, { filePath: '/gallery/generate-alpha.png', hasAlpha: true })
  assert.deepEqual(scrubs[1], { dataUrl: 'data:image/png;base64,PROVIDER', enabled: true, preserveAlpha: true })
  assert.deepEqual([alpha.filePath, alpha.mimeType, alpha.hasAlpha], [`/gallery/${alpha.id}.png`, 'image/png', true])

  const exempt = [
    ['print', { isPrint: true }, {}],
    ['an edit of print artwork', { editOf: 'print', attachments: ['/gallery/print.png'] }, {}],
    ['vector', { output: 'vector' }, { svgPath: '/gallery/vector-a.svg' }],
    ['above 20 MP', {}, { width: 5001, height: 4000 }],
  ]
  for (const [name, request, result] of exempt) {
    const image = await finished(request, { filePath: `/gallery/exempt-${exempt.findIndex(item => item[0] === name)}.png`, ...result })
    assert.equal(scrubs.length, 2, name)
    assert.equal(saves.length, 2, name)
    assert.equal(deletes.length, 2, name)
    assert.deepEqual([image.filePath.startsWith('/gallery/exempt-'), image.mimeType, image.isLoading], [true, 'image/png', false], name)
    if (result.svgPath) assert.equal(image.svgPath, '/gallery/vector-a.svg')
  }
  assert.equal(entry((await finished({ editOf: 'print', attachments: ['/gallery/print.png'] }, {})).id).isPrint, true)

  await finished({}, { filePath: '/gallery/generate-20mp.png', width: 5000, height: 4000 })
  assert.equal(scrubs.length, 3, 'exactly 20 MP is still processed')

  app.useSettingsStore.setState({ antiDetection: false })
  const untouched = await finished({}, { filePath: '/gallery/generate-off.png' })
  assert.equal(scrubs.length, 3)
  assert.equal(untouched.filePath, '/gallery/generate-off.png')
})

test('a generation is never lost over failed post-processing', async () => {
  app.useSettingsStore.setState({ antiDetection: true })
  window.api.saveImage = async () => ({ success: false, error: 'Disk full' })
  const kept = await finished({}, { filePath: '/gallery/generate-kept.png' })
  assert.deepEqual([kept.filePath, kept.mimeType, kept.isLoading, kept.error, kept.cost], ['/gallery/generate-kept.png', 'image/png', false, undefined, 0.07])
  assert.deepEqual(deletes, [])
  window.api.readImage = async () => ({ success: false, error: 'unreadable' })
  const unread = await finished({}, { filePath: '/gallery/generate-unread.png' })
  assert.deepEqual([unread.filePath, unread.isLoading, unread.error], ['/gallery/generate-unread.png', false, undefined])
})

test('the layers follow-up starts one separately priced layers job for each finished thumbnail', async () => {
  const ids = generate({ imageCount: 3, followUp: 'layers', thumbnailStyle: 'clean', projectId: 'video-1', workspaceId: 'brand' })
  await settle()
  sent[0].resolve({ success: true, results: [done({ filePath: '/gallery/thumb-a.png' }), { status: 'error', error: 'Blocked' }, done({ filePath: '/gallery/thumb-c.png' })] })
  await settle()
  assert.deepEqual(inspected, ['/gallery/thumb-a.png', '/gallery/thumb-c.png'])
  assert.equal(sent.length, 3)
  const followUps = sent.slice(1)
  assert.deepEqual(followUps.map(request => [request.job.kind, request.job.source, request.count]), [['layers', '/gallery/thumb-a.png', 1], ['layers', '/gallery/thumb-c.png', 1]])
  for (const request of followUps) {
    assert.deepEqual(request.job.layers, [...app.THUMBNAIL_LAYER_PLAN])
    assert.notEqual(request.requestId, sent[0].requestId)
    const set = images().filter(image => image.requestId === request.requestId)
    assert.equal(set.length, 3)
    assert.deepEqual(new Set(set.map(image => image.parentImageId)), new Set([request.job.source === '/gallery/thumb-a.png' ? ids[0] : ids[2]]))
    assert.ok(set.every(image => image.derivation.kind === 'layer' && image.projectId === 'video-1' && image.thumbnailStyle === 'clean' && image.workspaceId === 'brand' && image.isLoading))
    near(set.reduce((sum, image) => sum + image.estimatedCost, 0), app.estimateJobCost(request.job), 'follow-up estimate')
  }
  assert.equal(entry(ids[0]).cost, 0.07, 'the thumbnail keeps its own price')
  for (const request of followUps) request.resolve({ success: false, error: 'End of test' })
  await settle()

  generate({ imageCount: 1 })
  await settle()
  sent.at(-1).resolve({ success: true, results: [done()] })
  await settle()
  assert.equal(sent.length, 4, 'no follow-up unless it was asked for')
})

test('cancelling before submission sends nothing and marks every entry of the request', async () => {
  let release
  window.api.retainGenerationReferences = () => new Promise(resolve => { release = resolve })
  const ids = generate({ imageCount: 2, attachments: ['/references/a.png'] })
  const result = await app.cancelImageJob(ids[1])
  assert.deepEqual([new Set(result.affectedIds), result.cancellationRequested, result.requestId], [new Set(ids), true, entry(ids[0]).requestId])
  assert.deepEqual(ids.map(id => [entry(id).isLoading, entry(id).error, entry(id).cancelled]), Array(2).fill([false, 'Cancelled', true]))
  release({ success: true, attachments: ['/references/a.png'] })
  await settle()
  assert.equal(sent.length, 0)
  assert.equal(cancelled.length, 0)
  assert.equal(unsubscribed, 1)
  await assert.rejects(app.cancelImageJob('missing'), /Image job not found/)
  assert.deepEqual(await app.cancelImageJob(ids[0]), { requestId: result.requestId, affectedIds: [], cancellationRequested: false })
})

test('cancelling a submitted request asks the main process; a result that still arrives wins', async () => {
  const ids = generate({ imageCount: 2 })
  await settle()
  const { requestId } = sent[0]
  const result = await app.useImageGeneration().cancel(ids[0])
  assert.deepEqual(cancelled, [requestId])
  assert.deepEqual(new Set(result.affectedIds), new Set(ids))
  assert.deepEqual(ids.map(id => [entry(id).isLoading, entry(id).cancelRequested, entry(id).statusText]), Array(2).fill([true, true, 'Abbruch angefordert …']))
  progress({ requestId, index: 0, message: 'Working…' })
  assert.equal(entry(ids[0]).statusText, 'Abbruch angefordert …')

  sent[0].resolve({ success: true, results: [done({ id: 'fal-finished' }), { status: 'cancelled', error: 'Cancelled' }] })
  await settle()
  const [complete, stopped] = ids.map(entry)
  assert.deepEqual([complete.isLoading, complete.error, complete.cancelled, complete.cancelRequested, complete.falRequestId, complete.cost], [false, undefined, false, false, 'fal-finished', 0.07])
  assert.deepEqual([stopped.isLoading, stopped.error, stopped.cancelled], [false, 'Cancelled', true])
  assert.equal(unsubscribed, 1)
})

test('a cancellation that cannot be requested leaves the job running and says so', async () => {
  window.api.cancelImageGeneration = async () => ({ success: false })
  const prepared = await app.prepareImageTool(source(), { kind: 'layers', numLayers: 3 })
  const ids = app.runImageTool(prepared)
  await settle()
  await assert.rejects(app.cancelImageJob(ids[2]), /Could not request cancellation/)
  assert.deepEqual(ids.map(id => [entry(id).isLoading, entry(id).cancelRequested, entry(id).statusText]), Array(3).fill([true, false, 'Abbruch fehlgeschlagen, der Auftrag läuft weiter …']))
  sent[0].resolve({ success: true, results: [0, 1, 2].map(index => done({ filePath: `/gallery/layers-${index}.png`, cost: 0.05 })) })
  await settle()
  assert.deepEqual(ids.map(id => [entry(id).isLoading, entry(id).error, entry(id).filePath]), [0, 1, 2].map(index => [false, undefined, `/gallery/layers-${index}.png`]))
})
