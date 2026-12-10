import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { bundle, imageStore } from './support.mjs'

const { module: files, directory } = await bundle('image-files', "export * from './src/main/services/image-processing-files'", [imageStore])
const { inspectProcessingFile, persistJobOutput, persistSvgOutput, prepareImageFileExport } = files
const gallery = join(directory, 'gallery')
globalThis.testImagesDirectory = gallery
const originalFetch = globalThis.fetch
after(() => { globalThis.fetch = originalFetch })
const serve = bytes => { globalThis.fetch = async () => new Response(bytes) }
const solid = (width, height, channels = 3, alpha = 1) => sharp({ create: { width, height, channels, background: channels === 4 ? { r: 172, g: 52, b: 120, alpha } : '#ac3478' } })
const stored = async () => (await readdir(gallery, { recursive: true })).sort()

test('native inspection measures real pixels and actual alpha, invalidates modified files', async () => {
  const filePath = join(directory, 'source.png')
  await solid(32, 24, 4).png().toFile(filePath)
  const opaque = await inspectProcessingFile(filePath)
  assert.deepEqual([opaque.width, opaque.height, opaque.hasAlpha, opaque.mimeType], [32, 24, false, 'image/png'])
  await solid(64, 48, 4, 0).png().toFile(filePath)
  const transparent = await inspectProcessingFile(filePath)
  assert.deepEqual([transparent.width, transparent.height, transparent.hasAlpha], [64, 48, true])
  assert.equal(transparent.sizeBytes, (await readFile(filePath)).length)
  await assert.rejects(inspectProcessingFile('relative.png'), /absolute/)
  await assert.rejects(inspectProcessingFile(directory), /must be an image file/)
  const gif = join(directory, 'source.gif')
  await solid(4, 4).gif().toFile(gif)
  await assert.rejects(inspectProcessingFile(gif), /original PNG, JPEG or WebP/)
})

test('provider bytes are stored unchanged under the extension of what they really are', async () => {
  const formats = [
    ['png', await solid(13, 7, 4, 0.5).png().toBuffer(), 'image/png', true],
    ['jpg', await solid(13, 7).jpeg().toBuffer(), 'image/jpeg', false],
    ['webp', await solid(13, 7, 4, 0.5).webp().toBuffer(), 'image/webp', true],
  ]
  for (const [extension, bytes, mimeType, hasAlpha] of formats) {
    serve(bytes)
    const result = await persistJobOutput('https://fal.invalid/misnamed-output.png', `generate-${extension}`)
    assert.equal(result.filePath, join(gallery, `generate-${extension}.${extension}`))
    assert.deepEqual(await readFile(result.filePath), bytes)
    assert.deepEqual([result.width, result.height, result.hasAlpha, result.mimeType, result.sizeBytes], [13, 7, hasAlpha, mimeType, bytes.length])
    assert.equal('previewPath' in result, false, 'an image that fits the screen needs no preview')
  }
  assert.deepEqual(await stored(), ['generate-jpg.jpg', 'generate-png.png', 'generate-webp.webp'])
})

test('only large results get a separate display preview and stay the original for every later step', async () => {
  const cases = [
    ['edge', await solid(34000, 2, 4, 0.5).png().toBuffer(), 34000, 2],
    ['area', await solid(4096, 3907).jpeg({ quality: 30 }).toBuffer(), 4096, 3907],
  ]
  for (const [name, bytes, width, height] of cases) {
    globalThis.fetch = async () => new Response(new ReadableStream({ start(controller) {
      controller.enqueue(bytes.subarray(0, 40)); controller.enqueue(bytes.subarray(40)); controller.close()
    } }))
    const result = await persistJobOutput('https://fal.invalid/large', name)
    assert.deepEqual([result.width, result.height], [width, height])
    assert.deepEqual(await readFile(result.filePath), bytes)
    assert.equal(result.previewPath, join(gallery, 'previews', `${name}.png`))
    const preview = await sharp(result.previewPath).metadata()
    assert.ok(preview.width <= 2048 && preview.height <= 2048)
    assert.equal((await inspectProcessingFile(result.filePath)).width, width)
  }
  serve(await solid(4096, 3906).jpeg({ quality: 30 }).toBuffer())
  assert.equal((await persistJobOutput('https://fal.invalid/just-below', 'limit')).previewPath, undefined)
})

test('a failed download or a file that is no image leaves nothing behind and names where the result still is', async () => {
  const before = await stored()
  globalThis.fetch = async () => new Response('', { status: 502 })
  await assert.rejects(persistJobOutput('https://fal.invalid/gone.png', 'failed'), { message: 'Could not save the result. It remains available at https://fal.invalid/gone.png. HTTP 502' })
  serve('<html>Not an image</html>')
  await assert.rejects(persistJobOutput('https://fal.invalid/page.png', 'not-an-image'), /remains available at https:\/\/fal\.invalid\/page\.png/)
  globalThis.fetch = async () => { throw new Error('socket hang up') }
  await assert.rejects(persistJobOutput('https://fal.invalid/offline.png', 'offline'), /socket hang up/)
  globalThis.fetch = async () => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(64)); controller.error(new Error('connection reset'))
  } }))
  await assert.rejects(persistJobOutput('https://fal.invalid/partial.png', 'partial'), /connection reset/)
  assert.deepEqual(await stored(), before)
  for (const name of ['with.extension', '../escape', 'sub/folder', '', 'white space']) {
    await assert.rejects(persistJobOutput('https://fal.invalid/a.png', name), /plain output name without extension/, name)
  }
})

test('the editable SVG is stored byte for byte next to its preview and cleaned up on failure', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 3"><text id="headline">Größe „A“</text></svg>'
  serve(svg)
  const filePath = await persistSvgOutput('https://fal.invalid/poster.svg', 'vector-poster')
  assert.equal(filePath, join(gallery, 'vector-poster.svg'))
  assert.equal(await readFile(filePath, 'utf8'), svg)
  const before = await stored()
  globalThis.fetch = async () => new Response('', { status: 404 })
  await assert.rejects(persistSvgOutput('https://fal.invalid/missing.svg', 'vector-missing'), { message: 'Could not save the SVG. It remains available at https://fal.invalid/missing.svg. HTTP 404' })
  await assert.rejects(persistSvgOutput('https://fal.invalid/poster.svg', 'poster.svg'), /plain output name without extension/)
  assert.deepEqual(await stored(), before)
})

test('native export shares original PNG, caches conversions and flattens JPEG onto white without changing source', async () => {
  await mkdir(gallery, { recursive: true })
  const filePath = join(directory, 'export-source.png')
  const bytes = await solid(34000, 2, 4, 0).png().toBuffer()
  await writeFile(filePath, bytes)
  const original = await prepareImageFileExport({ filePath, format: 'png', quality: 92 })
  assert.equal(original.filePath, filePath)
  assert.equal(original.sizeBytes, bytes.length)
  const converted = await prepareImageFileExport({ filePath, format: 'jpeg', quality: 92 })
  const cached = await prepareImageFileExport({ filePath, format: 'jpeg', quality: 92 })
  assert.equal(converted.filePath, cached.filePath)
  assert.notEqual(converted.filePath, filePath)
  assert.deepEqual([converted.format, converted.mimeType], ['jpeg', 'image/jpeg'])
  const { data, info } = await sharp(converted.filePath).raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.width, 34000)
  assert.deepEqual([...data.subarray(0, 3)], [255, 255, 255])
  assert.deepEqual(await readFile(filePath), bytes)
  const photo = join(directory, 'export-source.jpg')
  await solid(40, 30).jpeg().toFile(photo)
  const webp = await prepareImageFileExport({ filePath: photo, format: 'webp', quality: 80 })
  assert.deepEqual([(await sharp(webp.filePath).metadata()).format, webp.mimeType], ['webp', 'image/webp'])
  await assert.rejects(prepareImageFileExport({ filePath, format: 'webp', quality: 80 }), /Native image export failed: .*too large for the WebP format/)
  assert.equal((await stored()).some(name => name.endsWith('.pending')), false)
  await assert.rejects(prepareImageFileExport({ filePath, format: 'gif', quality: 92 }), /png, jpeg or webp/)
  await assert.rejects(prepareImageFileExport({ filePath, format: 'jpeg', quality: 0 }), /between 1 and 100/)
  await assert.rejects(prepareImageFileExport({ filePath: 'relative.png', format: 'png', quality: 92 }), /absolute/)
})
