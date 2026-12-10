import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { bundle, replace } from './support.mjs'

// The real IPC handler with the provider and the disk replaced: what one request
// costs and returns is decided here, before the renderer sees anything.
const handlers = new Map()
const sent = []
globalThis.ipcTest = { handlers, sent }
await bundle('image-job-ipc', "import { registerImageGenerationHandlers } from './src/main/ipc/image-generation'; registerImageGenerationHandlers()", [
  replace(/^electron$/, `export const ipcMain = { handle: (channel, handler) => globalThis.ipcTest.handlers.set(channel, handler) }
export const BrowserWindow = { fromWebContents: () => ({ webContents: { send: (channel, payload) => globalThis.ipcTest.sent.push([channel, payload]) } }) }
export const dialog = {}`),
  replace(/\/services\/fal-image$/, 'export const runImageJob = (...args) => globalThis.ipcTest.runImageJob(...args)'),
  replace(/\/services\/image-processing-files$/, `export const persistJobOutput = (...args) => globalThis.ipcTest.persistJobOutput(...args)
export const persistSvgOutput = (...args) => globalThis.ipcTest.persistSvgOutput(...args)
export const inspectProcessingFile = () => { throw new Error('not part of this test') }
export const prepareImageFileExport = () => { throw new Error('not part of this test') }`),
])
const run = request => handlers.get('image:generate')({ sender: {} }, { requestId: 'batch', apiKey: 'test-key-never-returned', ...request })
const cancel = requestId => handlers.get('image:generate-cancel')({ sender: {} }, { requestId })
const generationRequest = { endpoint: 'google/nano-banana-3', input: { prompt: 'x' } }
const usage = { inputTokens: 30, outputTextTokens: 200, outputImageTokens: 1120 }
const images = (...names) => names.map(name => ({ url: `https://fal.invalid/${name}`, type: 'image' }))
const generate = { kind: 'generate', prompt: 'x', aspectRatio: '1:1', resolution: '1K' }
const layers = { kind: 'layers', source: '/gallery/a.png', sourceWidth: 1024, sourceHeight: 1024 }

let saved
beforeEach(() => {
  sent.length = 0
  saved = []
  globalThis.ipcTest.persistJobOutput = async (url, name) => {
    saved.push({ url, name })
    return { filePath: `/gallery/${name}.png`, width: 1024, height: 1024, hasAlpha: false, mimeType: 'image/png', sizeBytes: 10 }
  }
  globalThis.ipcTest.persistSvgOutput = async (url, name) => `/gallery/${name}.svg`
})

test('the files of one request share its list price evenly and add up to it exactly', async () => {
  for (const [count, cost] of [[1, 0.0413468], [3, 0.1], [4, 0.2], [6, 0.31]]) {
    globalThis.ipcTest.runImageJob = async () => ({ requestId: 'fal-layers', outputs: images(...Array.from({ length: count }, (_, index) => `layer-${index}.png`)), cost, usage, description: 'Layers.', generationRequest })
    const response = await run({ job: layers, count: 1 })
    assert.equal(response.success, true)
    assert.equal(response.results.length, count)
    for (const item of response.results) {
      assert.equal(item.status, 'complete')
      assert.equal(item.result.cost, cost / count)
      assert.equal(item.result.id, 'fal-layers')
      assert.deepEqual([item.result.usage, item.result.description, item.result.generationRequest], [usage, 'Layers.', generationRequest])
    }
    assert.ok(Math.abs(response.results.reduce((sum, item) => sum + item.result.cost, 0) - cost) < 1e-12)
    assert.deepEqual(response.results.map(item => item.result.filePath), saved.slice(-count).map(file => `/gallery/${file.name}.png`), 'results keep the provider order')
    assert.equal(JSON.stringify(response).includes('test-key-never-returned'), false)
  }
})

test('the opaque layer is the background and comes first, wherever the provider put it', async () => {
  globalThis.ipcTest.runImageJob = async () => ({ requestId: 'fal-layers', outputs: images('jug.png', 'apple.png', 'table.png'), cost: 0.24, generationRequest })
  globalThis.ipcTest.persistJobOutput = async (url, name) => ({ filePath: `/gallery/${url.split('/').pop()}`, width: 1024, height: 1024, hasAlpha: !url.endsWith('table.png'), mimeType: 'image/png', sizeBytes: 10 })
  const order = async () => (await run({ job: layers, count: 1 })).results.map(item => item.result.filePath)
  assert.deepEqual(await order(), ['/gallery/table.png', '/gallery/jug.png', '/gallery/apple.png'])

  globalThis.ipcTest.runImageJob = async () => ({ requestId: 'fal-layers', outputs: images('table.png', 'jug.png', 'apple.png'), cost: 0.24, generationRequest })
  assert.deepEqual(await order(), ['/gallery/table.png', '/gallery/jug.png', '/gallery/apple.png'], 'The documented order is left alone')

  // Cut-outs are all transparent and keep the order of the requested objects.
  globalThis.ipcTest.runImageJob = async () => ({ requestId: 'fal-cutout', outputs: images('a.png', 'table.png'), cost: 0.1, generationRequest })
  assert.deepEqual((await run({ job: { ...layers, kind: 'cutout', objects: ['a', 'b'] }, count: 1 })).results.map(item => item.result.filePath), ['/gallery/a.png', '/gallery/table.png'])
})

test('a result without a reported price stays unpriced instead of becoming free', async () => {
  globalThis.ipcTest.runImageJob = async () => ({ requestId: 'fal-a', outputs: images('a.png', 'b.png'), generationRequest })
  const response = await run({ job: layers, count: 1 })
  assert.deepEqual(response.results.map(item => item.result.cost), [undefined, undefined])
})

test('independent images are separate requests, each with its own price, progress and id', async () => {
  const jobs = []
  globalThis.ipcTest.runImageJob = async (job, apiKey, signal, onProgress) => {
    const number = jobs.push(job)
    onProgress('Queued…', `fal-${number}`)
    return { requestId: `fal-${number}`, outputs: images(`image-${number}.png`), cost: number / 100, generationRequest }
  }
  const response = await run({ job: generate, count: 3 })
  assert.equal(jobs.length, 3)
  assert.deepEqual(response.results.map(item => [item.result.id, item.result.cost]), [['fal-1', 0.01], ['fal-2', 0.02], ['fal-3', 0.03]])
  for (const index of [0, 1, 2]) {
    const events = sent.filter(([channel, payload]) => channel === 'image:generate-progress' && payload.requestId === 'batch' && payload.index === index)
    assert.deepEqual(events.map(([, payload]) => [payload.message, payload.falRequestId]), [['Queued…', `fal-${index + 1}`], ['Saving…', `fal-${index + 1}`]])
  }
})

test('a layered SVG is stored next to its preview and belongs to that one gallery entry', async () => {
  globalThis.ipcTest.runImageJob = async () => ({ requestId: 'fal-svg', outputs: [...images('poster.png'), { url: 'https://fal.invalid/poster.svg', type: 'svg' }], cost: 0.09, generationRequest })
  const svgs = []
  globalThis.ipcTest.persistSvgOutput = async (url, name) => { svgs.push({ url, name }); return `/gallery/${name}.svg` }
  const response = await run({ job: { kind: 'vector', prompt: 'Poster', aspectRatio: '2:3', resolution: '2K' }, count: 1 })
  assert.equal(response.results.length, 1)
  const [{ result }] = response.results
  assert.equal(result.cost, 0.09, 'the SVG is not a second billed image')
  assert.deepEqual(svgs, [{ url: 'https://fal.invalid/poster.svg', name: saved[0].name }])
  assert.equal(result.svgPath, result.filePath.replace(/\.png$/, '.svg'))
})

test('one failed run or unsaved file does not take the others with it', async () => {
  let attempt = 0
  globalThis.ipcTest.runImageJob = async () => {
    if (++attempt === 2) throw new Error('I cannot depict this person.')
    return { requestId: `fal-${attempt}`, outputs: images(`image-${attempt}.png`), cost: 0.04, generationRequest }
  }
  const batch = await run({ job: generate, count: 3 })
  assert.deepEqual(batch.results.map(item => item.status), ['complete', 'error', 'complete'])
  assert.equal(batch.results[1].error, 'I cannot depict this person.')

  globalThis.ipcTest.runImageJob = async () => ({ requestId: 'fal-layers', outputs: images('l0.png', 'l1.png', 'l2.png'), cost: 0.3, generationRequest })
  globalThis.ipcTest.persistJobOutput = async (url, name) => {
    if (url.endsWith('l1.png')) throw new Error('Could not save the result. It remains available at https://fal.invalid/l1.png. HTTP 502')
    return { filePath: `/gallery/${name}.png`, width: 1, height: 1, hasAlpha: true, mimeType: 'image/png', sizeBytes: 1 }
  }
  const tool = await run({ job: layers, count: 1 })
  assert.deepEqual(tool.results.map(item => item.status), ['complete', 'error', 'complete'])
  assert.match(tool.results[1].error, /remains available at https:\/\/fal\.invalid\/l1\.png/)
  assert.ok(Math.abs(tool.results[0].result.cost - 0.1) < 1e-12, 'the saved files keep their own share')
})

test('a tool is one request: several runs or a broken count are refused before anything is sent', async () => {
  globalThis.ipcTest.runImageJob = async () => assert.fail('must not reach the provider')
  for (const job of [layers, { ...layers, kind: 'cutout' }, { ...layers, kind: 'map', task: 'metric_depth' }, { ...layers, kind: 'upscale', resolution: '2K' }]) {
    assert.deepEqual(await run({ job, count: 2 }), { success: false, error: 'This job returns all of its files from one request; use count 1.' })
  }
  for (const count of [0, -1, 1.5, NaN, '2', undefined]) {
    assert.deepEqual(await run({ job: generate, count }), { success: false, error: 'count must be a positive integer.' })
  }
})

test('cancelling a request aborts every run that is still open and nothing else', async () => {
  const signals = []
  globalThis.ipcTest.runImageJob = (job, apiKey, signal) => new Promise((resolve, reject) => {
    signals.push(signal)
    signal.addEventListener('abort', () => reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' })))
  })
  const pending = run({ job: generate, count: 2 })
  const other = run({ job: generate, count: 1, requestId: 'other' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(await cancel('batch'), { success: true, cancelled: 2 })
  assert.deepEqual(await pending, { success: true, results: [{ status: 'cancelled', error: 'Cancelled' }, { status: 'cancelled', error: 'Cancelled' }] })
  assert.deepEqual(signals.map(signal => signal.aborted), [true, true, false])
  assert.deepEqual(await cancel('batch'), { success: true, cancelled: 0 })
  assert.deepEqual(await cancel('other'), { success: true, cancelled: 1 })
  assert.deepEqual((await other).results, [{ status: 'cancelled', error: 'Cancelled' }])
})
