import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { bundle, falClient } from './support.mjs'

const { module: service, directory } = await bundle('fal-image', "export { runImageJob, fileUploads } from './src/main/services/fal-image'; export { clearUploadCache } from './src/main/services/image-upload'", [falClient])
const KEY = 'test-key-never-sent'
const dataUrl = (content, type = 'image/png') => `data:${type};base64,${Buffer.from(content).toString('base64')}`
const file = async (name, content) => {
  const path = join(directory, name)
  await writeFile(path, content)
  return path
}
const usage = { input_tokens: 30, output_text_tokens: 200, output_image_tokens: 1120, cost: 0.0413468 }
const image = name => ({ url: `https://fal.invalid/${name}`, content_type: 'image/png' })

let uploads, requests, cancellations, respond
beforeEach(() => {
  service.clearUploadCache()
  service.fileUploads.clear()
  uploads = []
  requests = []
  cancellations = []
  respond = () => ({ images: [image('result.png')], description: 'A fox.', usage })
  globalThis.falMock = {
    async upload(blob) {
      uploads.push(blob)
      return `https://fal.invalid/upload-${uploads.length}`
    },
    async subscribe(endpoint, options) {
      requests.push({ endpoint, input: options.input })
      options.onEnqueue('fal-request')
      options.onQueueUpdate({ status: 'IN_QUEUE' })
      options.onQueueUpdate({ status: 'IN_PROGRESS' })
      return { requestId: 'fal-request', data: await respond(endpoint, options) }
    },
    async cancel(endpoint, options) {
      cancellations.push([endpoint, options])
    },
  }
})
const uploaded = async content => {
  const matches = []
  for (const blob of uploads) if (Buffer.from(await blob.arrayBuffer()).equals(Buffer.from(content))) matches.push(blob)
  return matches
}
const generate = { kind: 'generate', prompt: 'A red fox', aspectRatio: '16:9', resolution: '2K' }
const tool = { source: 'https://cdn.invalid/original.png', sourceWidth: 2720, sourceHeight: 1530 }

test('a text-only job uploads nothing and returns the provider files, list price and token usage', async () => {
  const progress = []
  const result = await service.runImageJob(generate, KEY, undefined, (...event) => progress.push(event))
  const request = { endpoint: 'google/nano-banana-3', input: { prompt: 'A red fox', aspect_ratio: '16:9', resolution: '2K', thinking_level: 'medium', num_images: 1, output_format: 'png', background: 'auto' } }
  assert.equal(uploads.length, 0)
  assert.deepEqual(requests, [request])
  assert.deepEqual(result, {
    requestId: 'fal-request',
    outputs: [{ url: 'https://fal.invalid/result.png', type: 'image' }],
    description: 'A fox.',
    cost: 0.0413468,
    usage: { inputTokens: 30, outputTextTokens: 200, outputImageTokens: 1120 },
    generationRequest: request,
  })
  assert.deepEqual(progress.filter(([, id]) => id), [['Queued…', 'fal-request'], ['Queued…', 'fal-request'], ['Working…', 'fal-request']])
  assert.equal(JSON.stringify(result).includes(KEY), false)
})

test('a result without usage reports no cost instead of a zero charge', async () => {
  respond = () => ({ images: [image('result.png')], description: '' })
  const result = await service.runImageJob(generate, KEY)
  assert.equal(result.cost, undefined)
  assert.equal(result.usage, undefined)
  assert.equal(result.description, undefined)
  respond = () => ({ images: [image('result.png')], usage: { input_tokens: 5 } })
  const partial = await service.runImageJob(generate, KEY)
  assert.equal(partial.cost, undefined)
  assert.deepEqual(partial.usage, { inputTokens: 5, outputTextTokens: 0, outputImageTokens: 0 })
})

test('references, mask and local context files are uploaded once each; web URLs pass through', async () => {
  const video = await file('clip.mp4', 'video bytes')
  const photo = await file('photo.jpg', 'retained reference file')
  const inline = dataUrl('inline reference')
  const result = await service.runImageJob({
    ...generate,
    references: [{ label: 'Image 1', images: [photo] }, { label: 'Team', images: [inline, 'https://cdn.invalid/existing.png', inline] }],
    maskImage: dataUrl('mask'),
    videoUrl: video,
    pdfUrl: 'https://example.invalid/brief.pdf',
  }, KEY)

  assert.equal(uploads.length, 4)
  const [photoUpload] = await uploaded(await readFile(photo))
  const [inlineUpload] = await uploaded('inline reference')
  const [maskUpload] = await uploaded('mask')
  const [videoUpload] = await uploaded(await readFile(video))
  assert.deepEqual([photoUpload.type, inlineUpload.type, maskUpload.type, videoUpload.type], ['image/jpeg', 'image/png', 'image/png', 'video/mp4'])
  const urlOf = blob => `https://fal.invalid/upload-${uploads.indexOf(blob) + 1}`
  const { endpoint, input } = requests[0]
  assert.equal(endpoint, 'google/nano-banana-3/edit')
  assert.deepEqual(input.image_urls, [urlOf(photoUpload), urlOf(inlineUpload), 'https://cdn.invalid/existing.png', urlOf(inlineUpload)])
  assert.equal(input.mask_url, urlOf(maskUpload))
  assert.equal(input.video_url, urlOf(videoUpload))
  assert.equal(input.pdf_url, 'https://example.invalid/brief.pdf')
  assert.match(input.prompt, /^Reference images attached, in order:\n1\. Image 1\n2\. Team — image 1 of 3\n3\. Team — image 2 of 3\n4\. Team — image 3 of 3\n/)
  assert.deepEqual(result.generationRequest, requests[0])
})

test('a YouTube link and a local PDF reach the model as context without any reference', async () => {
  const pdf = await file('brief.pdf', '%PDF-1.7 brief')
  await service.runImageJob({ ...generate, videoUrl: 'https://www.youtube.com/watch?v=abc123', pdfUrl: pdf }, KEY)
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].type, 'application/pdf')
  assert.deepEqual(Buffer.from(await uploads[0].arrayBuffer()), await readFile(pdf))
  assert.equal(requests[0].endpoint, 'google/nano-banana-3/edit')
  assert.equal(requests[0].input.video_url, 'https://www.youtube.com/watch?v=abc123')
  assert.equal(requests[0].input.pdf_url, 'https://fal.invalid/upload-1')
  assert.equal('image_urls' in requests[0].input, false)
})

test('local video and PDF context above 15 MB is rejected before anything is sent', async () => {
  const limit = 15 * 1024 * 1024
  for (const [name, field] of [['long.mov', 'videoUrl'], ['long.pdf', 'pdfUrl']]) {
    const path = await file(name, '')
    await truncate(path, limit + 1)
    await assert.rejects(service.runImageJob({ ...generate, [field]: path }, KEY), /The file is 15\.0 MB; fal\.ai accepts at most 15 MB here/)
    await truncate(path, limit)
    await service.runImageJob({ ...generate, [field]: path }, KEY)
    assert.equal(uploads.at(-1).size, limit)
  }
  assert.equal(uploads.length, 2)
  assert.equal(requests.length, 2)
})

test('context that is neither a link nor a supported absolute file never reaches the provider', async () => {
  await assert.rejects(service.runImageJob({ ...generate, videoUrl: 'clip.mp4' }, KEY), /http\(s\) URL, a data URL or an absolute file path/)
  await assert.rejects(service.runImageJob({ ...generate, videoUrl: await file('clip.avi', 'x') }, KEY), /Unsupported file type: \.avi/)
  await assert.rejects(service.runImageJob({ ...generate, pdfUrl: join(directory, 'missing.pdf') }, KEY), /ENOENT/)
  assert.equal(uploads.length, 0)
  assert.equal(requests.length, 0)
})

test('a tool uploads the original file itself and reads the outputs of its endpoint', async () => {
  const cases = [
    [{ kind: 'upscale', resolution: '4K' }, 'google/nano-banana-3/upsample', { images: [image('up.png')] }, ['up.png']],
    [{ kind: 'cutout', objects: ['dog', 'ball'] }, 'google/nano-banana-3/segment', { images: [image('dog.png'), image('ball.png')] }, ['dog.png', 'ball.png']],
    [{ kind: 'layers', numLayers: 3 }, 'google/nano-banana-3/layer-decomposition', { layers: [image('l0.png'), image('l1.png'), image('l2.png')], images: [image('wrong.png')] }, ['l0.png', 'l1.png', 'l2.png']],
    [{ kind: 'map', task: 'metric_depth' }, 'google/nano-banana-3/dense-perception', { image: image('depth.png'), task: 'metric_depth' }, ['depth.png']],
  ]
  for (const [job, endpoint, data, files] of cases) {
    const original = await file(`original-${job.kind}.webp`, `original ${job.kind} bytes`)
    uploads.length = requests.length = 0
    respond = () => ({ ...data, usage })
    const result = await service.runImageJob({ ...job, source: original, sourceWidth: 2720, sourceHeight: 1530 }, KEY)
    assert.equal(uploads.length, 1, job.kind)
    assert.equal(uploads[0].type, 'image/webp')
    assert.deepEqual(Buffer.from(await uploads[0].arrayBuffer()), await readFile(original))
    assert.equal(requests[0].endpoint, endpoint)
    assert.equal(job.kind === 'upscale' ? requests[0].input.image_urls[0] : requests[0].input.image_url, 'https://fal.invalid/upload-1')
    assert.deepEqual(result.outputs, files.map(name => ({ url: `https://fal.invalid/${name}`, type: 'image' })), job.kind)
    assert.equal(result.cost, usage.cost)
  }
})

test('an unchanged original is transferred once across jobs and again after it changed', async () => {
  const original = await file('reused.png', 'first version')
  const job = { kind: 'map', source: original, sourceWidth: 1024, sourceHeight: 1024, task: 'metric_depth' }
  respond = () => ({ image: image('map.png'), usage })
  await service.runImageJob(job, KEY)
  await service.runImageJob({ ...job, task: 'surface_normals' }, KEY)
  assert.equal(uploads.length, 1)
  assert.deepEqual(requests.map(request => request.input.image_url), ['https://fal.invalid/upload-1', 'https://fal.invalid/upload-1'])
  await writeFile(original, 'second, longer version')
  await service.runImageJob(job, KEY)
  assert.equal(uploads.length, 2)
  assert.equal(requests[2].input.image_url, 'https://fal.invalid/upload-2')
  await service.runImageJob(job, 'key-of-a-second-account')
  assert.equal(uploads.length, 3, 'an upload belongs to the key it was made with')
})

test('the images of one batch share the upload of a reference file', async () => {
  const photo = await file('batch-reference.png', 'batch reference')
  const job = { ...generate, references: [{ label: 'Image 1', images: [photo] }] }
  await Promise.all([service.runImageJob(job, KEY), service.runImageJob(job, KEY), service.runImageJob(job, KEY)])
  assert.equal(requests.length, 3)
  assert.equal(uploads.length, 1)
})

test('a cutout also uploads the marked copy, and a source already on the web is not uploaded again', async () => {
  await service.runImageJob({ kind: 'cutout', ...tool, markedImage: dataUrl('marked copy') }, KEY)
  assert.equal(uploads.length, 1)
  assert.equal((await uploaded('marked copy')).length, 1)
  assert.equal(requests[0].input.image_url, 'https://cdn.invalid/original.png')
  assert.equal(requests[0].input.marked_image_url, 'https://fal.invalid/upload-1')
})

test('a layered SVG returns its preview as the image and the SVG as its companion', async () => {
  const vector = { kind: 'vector', prompt: 'Poster', aspectRatio: '2:3', resolution: '2K', references: [{ label: 'Logo', images: [dataUrl('logo')] }] }
  respond = () => ({ svg: { url: 'https://fal.invalid/poster.svg' }, preview_image: image('poster.png'), description: 'Three layers.', usage })
  const result = await service.runImageJob(vector, KEY)
  assert.equal(requests[0].endpoint, 'google/nano-banana-3/svg-layering')
  assert.deepEqual(requests[0].input.image_urls, ['https://fal.invalid/upload-1'])
  assert.deepEqual(result.outputs, [{ url: 'https://fal.invalid/poster.png', type: 'image' }, { url: 'https://fal.invalid/poster.svg', type: 'svg' }])
  respond = () => ({ svg: { url: 'https://fal.invalid/poster.svg' }, usage })
  await assert.rejects(service.runImageJob(vector, KEY), /came back without its preview image/)
})

test('an empty result fails with what the model said, never with a fake success', async () => {
  respond = () => ({ images: [], description: 'I cannot depict this person.', usage })
  await assert.rejects(service.runImageJob(generate, KEY), { message: 'I cannot depict this person.' })
  respond = () => ({ images: [{ content_type: 'image/png' }], usage })
  await assert.rejects(service.runImageJob(generate, KEY), /Nano Banana 3 returned no image/)
  respond = () => ({ images: [image('wrong-shape.png')], usage })
  await assert.rejects(service.runImageJob({ kind: 'map', ...tool, task: 'metric_depth' }, KEY), /returned no image/)
  await assert.rejects(service.runImageJob({ kind: 'layers', ...tool }, KEY), /returned no image/)
  globalThis.falMock.subscribe = async () => ({ requestId: 'no-data' })
  await assert.rejects(service.runImageJob(generate, KEY), /returned no image/)
})

test('a missing key or an invalid job fails before any upload or request', async () => {
  await assert.rejects(service.runImageJob(generate, ''), /No fal\.ai API key configured/)
  const references = [{ label: 'Image 1', images: [dataUrl('never uploaded')] }]
  await assert.rejects(service.runImageJob({ ...generate, references, background: 'transparent', outputFormat: 'jpeg' }, KEY), /transparent background requires PNG/)
  await assert.rejects(service.runImageJob({ kind: 'upscale', ...tool, resolution: '2K' }, KEY), /already is 2K/)
  assert.equal(uploads.length, 0)
  assert.equal(requests.length, 0)
})

test('cancelling before submission sends nothing; cancelling a queued job drops it at the provider', async () => {
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(service.runImageJob({ ...generate, references: [{ label: 'Image 1', images: [dataUrl('not sent')] }] }, KEY, aborted.signal), { name: 'AbortError', message: 'Cancelled' })
  assert.equal(uploads.length, 0)
  assert.equal(requests.length, 0)

  const queued = new AbortController()
  globalThis.falMock.subscribe = (endpoint, options) => {
    options.onEnqueue('queued-request')
    return new Promise((_, reject) => options.abortSignal.addEventListener('abort', () => reject(new Error('Request was aborted'))))
  }
  const pending = service.runImageJob({ kind: 'layers', ...tool }, KEY, queued.signal)
  await new Promise(resolve => setImmediate(resolve))
  queued.abort()
  await assert.rejects(pending, { name: 'AbortError', message: 'Cancelled' })
  assert.deepEqual(cancellations, [['google/nano-banana-3/layer-decomposition', { requestId: 'queued-request' }]])
})

test('an abort that races the enqueue still cancels exactly that provider request, even if a result arrives', async () => {
  const controller = new AbortController()
  globalThis.falMock.subscribe = async (endpoint, options) => {
    controller.abort()
    options.onEnqueue('race-request')
    return { requestId: 'race-request', data: { images: [image('late.png')], usage } }
  }
  await assert.rejects(service.runImageJob(generate, KEY, controller.signal), { name: 'AbortError' })
  assert.deepEqual(cancellations, [['google/nano-banana-3', { requestId: 'race-request' }]])
})

test('a provider cancellation that cannot be confirmed warns that charges may still apply', async () => {
  const controller = new AbortController()
  const progress = []
  globalThis.falMock.cancel = async () => { throw new Error('offline') }
  globalThis.falMock.subscribe = (endpoint, options) => {
    options.onEnqueue('stuck-request')
    return new Promise((_, reject) => options.abortSignal.addEventListener('abort', () => reject(new Error('aborted'))))
  }
  const pending = service.runImageJob(generate, KEY, controller.signal, (...event) => progress.push(event))
  await new Promise(resolve => setImmediate(resolve))
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(progress.some(([message, id]) => /charges may still apply/.test(message) && id === 'stuck-request'))
})

test('fal.ai validation errors surface their detail instead of a bare status text', async () => {
  const fail = error => { globalThis.falMock.subscribe = async () => { throw error } }
  fail(Object.assign(new Error('Unprocessable Entity'), { body: { detail: [{ loc: ['body', 'resolution'], msg: 'Input should be 1K, 2K, 4K or 8K' }, { loc: ['body', 'image_urls', 0], msg: 'Invalid URL' }] } }))
  await assert.rejects(service.runImageJob(generate, KEY), { message: 'resolution: Input should be 1K, 2K, 4K or 8K; image_urls.0: Invalid URL' })
  fail(Object.assign(new Error('Forbidden'), { body: { detail: 'User is locked. Reason: Exhausted balance.' } }))
  await assert.rejects(service.runImageJob(generate, KEY), { message: 'User is locked. Reason: Exhausted balance.' })
  fail(Object.assign(new Error('Bad Request'), { body: { detail: [{ msg: 'Request body is not valid' }] } }))
  await assert.rejects(service.runImageJob(generate, KEY), { message: 'Request body is not valid' })
  fail(new Error('fetch failed'))
  await assert.rejects(service.runImageJob(generate, KEY), { message: 'fetch failed' })
})
