import test from 'node:test'
import assert from 'node:assert/strict'
import { bundle } from './support.mjs'

const { module: j } = await bundle('image-jobs', "export * from './src/shared/image-jobs'; export * from './src/shared/image-models'")

// The request bodies fal.ai publishes for each endpoint, written out by hand so
// the payloads are checked against the provider and not against the app registry.
const oneOf = (...values) => value => values.includes(value)
const text = value => typeof value === 'string' && value.length > 0
const url = value => typeof value === 'string' && /^https:\/\//.test(value)
const flag = value => typeof value === 'boolean'
const integer = (min, max) => value => Number.isInteger(value) && value >= min && value <= max
const list = (min, max, item) => value => Array.isArray(value) && value.length >= min && value.length <= max && value.every(item)
const ratio = oneOf('auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16', '4:1', '1:4', '8:1', '1:8')
const tier = oneOf('1K', '2K', '4K', '8K')
const level = oneOf('minimal', 'medium', 'high')
const format = oneOf('jpeg', 'png', 'webp')
const safety = oneOf('1', '2', '3', '4', '5', '6')
const seed = integer(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)
const generation = {
  prompt: text, system_prompt: text, seed, aspect_ratio: ratio, resolution: tier, thinking_level: level, num_images: integer(1, 4),
  output_format: format, background: oneOf('auto', 'transparent', 'opaque'), safety_tolerance: safety,
  enable_web_search: flag, enable_image_search: flag, limit_generations: flag, sync_mode: flag,
}
const tool = { image_url: url, prompt: text, seed, aspect_ratio: ratio, resolution: tier, thinking_level: level, safety_tolerance: safety, sync_mode: flag }
const FAL_SCHEMAS = {
  'google/nano-banana-3': { required: ['prompt'], fields: generation },
  'google/nano-banana-3/edit': { required: ['prompt'], fields: { ...generation, image_urls: list(1, 14, url), mask_url: url, video_url: url, pdf_url: url } },
  'google/nano-banana-3/svg-layering': { required: ['prompt'], fields: { prompt: text, system_prompt: text, seed, aspect_ratio: ratio, resolution: tier, thinking_level: level, safety_tolerance: safety, image_urls: list(1, 14, url), sync_mode: flag } },
  'google/nano-banana-3/upsample': { required: ['image_urls'], fields: { image_urls: list(1, 14, url), resolution: oneOf('2K', '4K', '8K'), output_format: format, safety_tolerance: safety, sync_mode: flag } },
  'google/nano-banana-3/segment': { required: ['image_url'], fields: { ...tool, placement: oneOf('original', 'centered'), objects: list(1, 10, text), marked_image_url: url } },
  'google/nano-banana-3/layer-decomposition': { required: ['image_url'], fields: { ...tool, layers: list(3, 6, text), num_layers: integer(3, 6) } },
  'google/nano-banana-3/dense-perception': { required: ['image_url', 'task'], fields: { ...tool, task: oneOf('instance_segmentation', 'metric_depth', 'surface_normals'), target: text } },
}

/** Builds the request and fails when fal.ai would not accept its body. */
function send(job, urls) {
  const built = j.buildJobInput(job, urls)
  const schema = FAL_SCHEMAS[built.endpoint]
  assert.ok(schema, `unknown endpoint ${built.endpoint}`)
  for (const key of schema.required) assert.ok(key in built.input, `${built.endpoint} requires ${key}`)
  for (const [key, value] of Object.entries(built.input)) {
    assert.ok(schema.fields[key], `${built.endpoint} has no field ${key}`)
    assert.ok(schema.fields[key](value), `${built.endpoint} rejects ${key}: ${JSON.stringify(value)}`)
  }
  return built
}

const SOURCE_URL = 'https://fal.invalid/source.png'
const source = { source: '/gallery/original.png', sourceWidth: 2720, sourceHeight: 1530 }
const prompted = { prompt: 'A red fox', aspectRatio: '16:9', resolution: '4K' }

test('generate: a text-only request goes to text-to-image with exactly the stored defaults', () => {
  const built = send({ kind: 'generate', ...prompted, prompt: '  A red fox  ' })
  assert.equal(built.endpoint, 'google/nano-banana-3')
  assert.deepEqual(built.input, { prompt: 'A red fox', aspect_ratio: '16:9', resolution: '4K', thinking_level: 'medium', num_images: 1, output_format: 'png', background: 'auto' })
  assert.deepEqual(built.job, { kind: 'generate', prompt: 'A red fox', aspectRatio: '16:9', resolution: '4K', thinkingLevel: 'medium', outputFormat: 'png', background: 'auto' })
  const defaults = send({ kind: 'generate', prompt: 'x' }).input
  assert.deepEqual([defaults.aspect_ratio, defaults.resolution], ['1:1', '2K'])
  assert.equal(send({ kind: 'generate', ...prompted, aspectRatio: '1920:1088' }).input.aspect_ratio, '16:9')
  assert.equal(send({ kind: 'generate', ...prompted, aspectRatio: 'free' }).input.aspect_ratio, 'auto')
})

test('generate: every option maps to its provider field and unset options are left out', () => {
  const built = send({ kind: 'generate', prompt: 'Logo', systemPrompt: '  Rules  ', aspectRatio: '1:1', resolution: '1K', seed: 0, thinkingLevel: 'high', background: 'transparent', outputFormat: 'png', webSearch: true, imageSearch: true, safetyTolerance: '2' })
  assert.equal(built.endpoint, 'google/nano-banana-3')
  assert.deepEqual(built.input, {
    prompt: 'Logo', system_prompt: 'Rules', aspect_ratio: '1:1', resolution: '1K', thinking_level: 'high', seed: 0,
    num_images: 1, output_format: 'png', background: 'transparent', safety_tolerance: '2', enable_web_search: true, enable_image_search: true,
  })
  const plain = send({ kind: 'generate', ...prompted, systemPrompt: '   ', webSearch: false, imageSearch: false, outputFormat: 'webp', background: 'opaque' }).input
  assert.deepEqual(plain, { prompt: 'A red fox', aspect_ratio: '16:9', resolution: '4K', thinking_level: 'medium', num_images: 1, output_format: 'webp', background: 'opaque' })
})

test('generate: a reference, mask, video or PDF each move the request to the edit endpoint', () => {
  const base = { aspect_ratio: '16:9', resolution: '4K', thinking_level: 'medium', num_images: 1, output_format: 'png', background: 'auto' }
  const reference = [{ label: 'Image 1', images: ['data:image/png;base64,AAAA'] }]
  const preamble = j.buildReferencePreamble(reference)

  const withReference = send({ kind: 'generate', ...prompted, references: reference }, { references: ['https://fal.invalid/a.png'] })
  assert.equal(withReference.endpoint, 'google/nano-banana-3/edit')
  assert.deepEqual(withReference.input, { ...base, prompt: `${preamble}A red fox`, image_urls: ['https://fal.invalid/a.png'] })

  const withMask = send({ kind: 'generate', ...prompted, references: reference, maskImage: 'data:image/png;base64,MASK' }, { references: ['https://fal.invalid/a.png'], mask: 'https://fal.invalid/mask.png' })
  assert.equal(withMask.endpoint, 'google/nano-banana-3/edit')
  assert.deepEqual(withMask.input, { ...base, prompt: `${preamble}A red fox`, image_urls: ['https://fal.invalid/a.png'], mask_url: 'https://fal.invalid/mask.png' })

  const withVideo = send({ kind: 'generate', ...prompted, videoUrl: 'https://www.youtube.com/watch?v=abc' }, { video: 'https://www.youtube.com/watch?v=abc' })
  assert.equal(withVideo.endpoint, 'google/nano-banana-3/edit')
  assert.deepEqual(withVideo.input, { ...base, prompt: 'A red fox', video_url: 'https://www.youtube.com/watch?v=abc' })

  const withPdf = send({ kind: 'generate', ...prompted, pdfUrl: 'https://example.invalid/brief.pdf' }, { pdf: 'https://example.invalid/brief.pdf' })
  assert.equal(withPdf.endpoint, 'google/nano-banana-3/edit')
  assert.deepEqual(withPdf.input, { ...base, prompt: 'A red fox', pdf_url: 'https://example.invalid/brief.pdf' })
})

test('the reference preamble numbers every picture in the order image_urls is sent', () => {
  assert.equal(j.buildReferencePreamble([]), '')
  const groups = [
    { label: 'Image 1', images: ['a'] },
    { label: 'Collection "@Team" (2 images)', images: ['b', 'c'] },
    { label: 'Image 2', images: ['d'] },
  ]
  const built = send({ kind: 'generate', ...prompted, prompt: '[Image 2] next to [@Team]', references: groups }, { references: ['https://fal.invalid/a', 'https://fal.invalid/b', 'https://fal.invalid/c', 'https://fal.invalid/d'] })
  assert.equal(built.input.prompt, [
    'Reference images attached, in order:',
    '1. Image 1',
    '2. Collection "@Team" (2 images) — image 1 of 2',
    '3. Collection "@Team" (2 images) — image 2 of 2',
    '4. Image 2',
    '',
    'When the instruction below refers to a reference by name (for example [Image 1] or [@Logos]), it means the matching entry in this list.',
    '',
    '[Image 2] next to [@Team]',
  ].join('\n'))

  for (const sizes of [[1], [14], [1, 1, 1], [3, 1, 2], [2, 5, 1, 6], [1, 13], Array(14).fill(1)]) {
    const references = sizes.map((size, group) => ({ label: `Group ${group}`, images: Array.from({ length: size }, (_, image) => `g${group}i${image}`) }))
    const owners = references.flatMap(group => group.images.map(() => group.label))
    const urls = owners.map((_, index) => `https://fal.invalid/${index}`)
    const { input } = send({ kind: 'vector', ...prompted, references }, { references: urls })
    const numbered = input.prompt.split('\n').filter(line => /^\d+\. /.test(line))
    assert.equal(numbered.length, input.image_urls.length, sizes.join('+'))
    numbered.forEach((line, index) => assert.ok(line.startsWith(`${index + 1}. ${owners[index]}`), `${sizes.join('+')}: ${line}`))
  }
})

test('vector: the layered SVG endpoint takes no output format, background or image count', () => {
  const built = send({ kind: 'vector', prompt: 'Poster', systemPrompt: 'Rules', aspectRatio: '2:3', resolution: '2K', seed: 11, thinkingLevel: 'high' })
  assert.equal(built.endpoint, 'google/nano-banana-3/svg-layering')
  assert.deepEqual(built.input, { prompt: 'Poster', system_prompt: 'Rules', aspect_ratio: '2:3', resolution: '2K', thinking_level: 'high', seed: 11 })
  const reference = [{ label: 'Logo', images: ['data:image/png;base64,AAAA'] }]
  const withReference = send({ kind: 'vector', prompt: 'Poster', aspectRatio: '2:3', resolution: '2K', references: reference }, { references: ['https://fal.invalid/logo.png'] })
  assert.equal(withReference.endpoint, 'google/nano-banana-3/svg-layering')
  assert.deepEqual(withReference.input, { prompt: `${j.buildReferencePreamble(reference)}Poster`, aspect_ratio: '2:3', resolution: '2K', thinking_level: 'medium', image_urls: ['https://fal.invalid/logo.png'] })
})

test('upscale: the original goes out alone with the target tier and format', () => {
  const built = send({ kind: 'upscale', ...source, resolution: '4K' }, { source: SOURCE_URL })
  assert.equal(built.endpoint, 'google/nano-banana-3/upsample')
  assert.deepEqual(built.input, { image_urls: [SOURCE_URL], resolution: '4K', output_format: 'png' })
  assert.deepEqual(send({ kind: 'upscale', ...source, resolution: '8K', outputFormat: 'jpeg' }, { source: SOURCE_URL }).input, { image_urls: [SOURCE_URL], resolution: '8K', output_format: 'jpeg' })
})

test('cutout: objects, a marked copy or a default instruction say what to extract', () => {
  const base = { image_url: SOURCE_URL, aspect_ratio: '16:9', resolution: '2K', thinking_level: 'medium', placement: 'original' }
  const objects = send({ kind: 'cutout', ...source, objects: ['  dog ', 'ball', '   '] }, { source: SOURCE_URL })
  assert.equal(objects.endpoint, 'google/nano-banana-3/segment')
  assert.deepEqual(objects.input, { ...base, objects: ['dog', 'ball'] })

  const marked = send({ kind: 'cutout', ...source, markedImage: 'data:image/png;base64,MARK', placement: 'centered', resolution: '4K', thinkingLevel: 'high', seed: 3 }, { source: SOURCE_URL, marked: 'https://fal.invalid/marked.png' })
  assert.deepEqual(marked.input, { image_url: SOURCE_URL, aspect_ratio: '16:9', resolution: '4K', thinking_level: 'high', placement: 'centered', seed: 3, marked_image_url: 'https://fal.invalid/marked.png' })

  const instructed = send({ kind: 'cutout', ...source, prompt: ' Only the left chair ' }, { source: SOURCE_URL })
  assert.deepEqual(instructed.input, { ...base, prompt: 'Only the left chair' })

  for (const placement of ['original', 'centered']) {
    const { prompt, ...unspecified } = send({ kind: 'cutout', ...source, placement }, { source: SOURCE_URL }).input
    assert.deepEqual(unspecified, { ...base, placement })
    assert.match(prompt, /main subject/)
    assert.match(prompt, /transparent background/)
    assert.doesNotMatch(prompt, /position|centre|center/i, `${placement}: where the cutout sits is the job of the placement field`)
  }
})

test('layers: descriptions and a layer count never travel together', () => {
  const base = { image_url: SOURCE_URL, aspect_ratio: '16:9', resolution: '2K', thinking_level: 'high' }
  const counted = send({ kind: 'layers', ...source }, { source: SOURCE_URL })
  assert.equal(counted.endpoint, 'google/nano-banana-3/layer-decomposition')
  assert.deepEqual(counted.input, { ...base, num_layers: 4 })
  assert.deepEqual(send({ kind: 'layers', ...source, numLayers: 6, layers: [] }, { source: SOURCE_URL }).input, { ...base, num_layers: 6 })

  const described = send({ kind: 'layers', ...source, numLayers: 6, layers: [' Background ', 'People', 'Lettering'], prompt: 'No text on the people layer', resolution: '4K', thinkingLevel: 'medium', seed: 5 }, { source: SOURCE_URL })
  assert.deepEqual(described.input, { image_url: SOURCE_URL, aspect_ratio: '16:9', resolution: '4K', thinking_level: 'medium', prompt: 'No text on the people layer', seed: 5, layers: ['Background', 'People', 'Lettering'] })
  assert.equal(described.job.numLayers, 3)
})

test('map: the task goes out with a target only for instance segmentation', () => {
  const base = { image_url: SOURCE_URL, aspect_ratio: '16:9', resolution: '2K', thinking_level: 'high' }
  for (const task of ['metric_depth', 'surface_normals']) {
    const built = send({ kind: 'map', ...source, task }, { source: SOURCE_URL })
    assert.equal(built.endpoint, 'google/nano-banana-3/dense-perception')
    assert.deepEqual(built.input, { ...base, task })
  }
  assert.deepEqual(send({ kind: 'map', ...source, task: 'metric_depth', target: '  ', prompt: 'Treat glass as opaque' }, { source: SOURCE_URL }).input, { ...base, task: 'metric_depth', prompt: 'Treat glass as opaque' })
  assert.deepEqual(send({ kind: 'map', ...source, task: 'instance_segmentation', target: ' person ' }, { source: SOURCE_URL }).input, { ...base, task: 'instance_segmentation', target: 'person' })
})

test('a tool sends the preset that matches its source, or auto when none does', () => {
  const ratioOf = (sourceWidth, sourceHeight) => send({ kind: 'map', source: '/gallery/a.png', sourceWidth, sourceHeight, task: 'metric_depth' }, { source: SOURCE_URL }).input.aspect_ratio
  assert.equal(ratioOf(1024, 1024), '1:1')
  assert.equal(ratioOf(1530, 2720), '9:16')
  assert.equal(ratioOf(1920, 1088), '16:9')
  assert.equal(ratioOf(1000, 700), 'auto')
  for (const kind of ['cutout', 'layers']) assert.equal(send({ kind, ...source, sourceWidth: 1000, sourceHeight: 700 }, { source: SOURCE_URL }).input.aspect_ratio, 'auto')
  assert.throws(() => j.buildJobInput({ kind: 'map', ...source, task: 'metric_depth' }), /has not been uploaded/)
})

const reference = count => [{ label: 'References', images: Array.from({ length: count }, (_, index) => `data:image/png;base64,${index}`) }]
const INVALID = [
  ['transparent JPEG', { kind: 'generate', ...prompted, background: 'transparent', outputFormat: 'jpeg' }, /transparent background requires PNG/],
  ['transparent WebP', { kind: 'generate', ...prompted, background: 'transparent', outputFormat: 'webp' }, /transparent background requires PNG/],
  ['15 references', { kind: 'generate', ...prompted, references: reference(15) }, /at most 14 reference images, got 15/],
  ['15 vector references', { kind: 'vector', ...prompted, references: reference(15) }, /at most 14 reference images, got 15/],
  ['mask without reference', { kind: 'generate', ...prompted, maskImage: 'data:image/png;base64,MASK' }, /mask needs the image it belongs to/],
  ['empty prompt', { kind: 'generate', ...prompted, prompt: '   ' }, /prompt must not be empty/],
  ['prompt that is not text', { kind: 'vector', ...prompted, prompt: 5 }, /prompt must be text/],
  ['unknown resolution', { kind: 'generate', ...prompted, resolution: '16K' }, /resolution must be one of: 1K, 2K, 4K, 8K/],
  ['unknown thinking level', { kind: 'generate', ...prompted, thinkingLevel: 'low' }, /thinkingLevel must be one of/],
  ['unknown output format', { kind: 'generate', ...prompted, outputFormat: 'gif' }, /outputFormat must be one of/],
  ['unknown background', { kind: 'generate', ...prompted, background: 'white' }, /background must be one of/],
  ['unknown safety tolerance', { kind: 'generate', ...prompted, safetyTolerance: 7 }, /safetyTolerance must be one of/],
  ['fractional seed', { kind: 'generate', ...prompted, seed: 1.5 }, /seed must be an integer/],
  ['textual seed', { kind: 'vector', ...prompted, seed: '7' }, /seed must be an integer/],
  ['NaN seed on a tool', { kind: 'layers', ...source, seed: NaN }, /seed must be an integer/],
  ['two layers', { kind: 'layers', ...source, numLayers: 2 }, /numLayers must be 3 to 6/],
  ['seven layers', { kind: 'layers', ...source, numLayers: 7 }, /numLayers must be 3 to 6/],
  ['fractional layer count', { kind: 'layers', ...source, numLayers: 3.5 }, /numLayers must be 3 to 6/],
  ['two layer descriptions', { kind: 'layers', ...source, layers: ['Background', 'Subject'] }, /Describe 3 to 6 layers/],
  ['seven layer descriptions', { kind: 'layers', ...source, layers: Array(7).fill('Layer') }, /Describe 3 to 6 layers/],
  ['blank layer description', { kind: 'layers', ...source, layers: ['Background', ' ', 'Lettering'] }, /Every layer needs a description/],
  ['eleven cutout objects', { kind: 'cutout', ...source, objects: Array.from({ length: 11 }, (_, index) => `object ${index}`) }, /At most 10 objects/],
  ['unknown placement', { kind: 'cutout', ...source, placement: 'left' }, /placement must be one of/],
  ['segmentation without target', { kind: 'map', ...source, task: 'instance_segmentation' }, /instance_segmentation needs a target/],
  ['segmentation with blank target', { kind: 'map', ...source, task: 'instance_segmentation', target: '  ' }, /instance_segmentation needs a target/],
  ['target on a depth map', { kind: 'map', ...source, task: 'metric_depth', target: 'person' }, /target only applies to instance_segmentation/],
  ['target on a normal map', { kind: 'map', ...source, task: 'surface_normals', target: 'person' }, /target only applies to instance_segmentation/],
  ['unknown map task', { kind: 'map', ...source, task: 'edges' }, /task must be one of/],
  ['upscale to the source tier', { kind: 'upscale', ...source, resolution: '2K' }, /already is 2K \(2720 × 1530 px\)/],
  ['upscale below the source tier', { kind: 'upscale', source: '/gallery/a.png', sourceWidth: 5440, sourceHeight: 3060, resolution: '2K' }, /already is 4K/],
  ['upscale to 1K', { kind: 'upscale', ...source, resolution: '1K' }, /resolution must be one of: 2K, 4K, 8K/],
  ['8K from a 1K source', { kind: 'upscale', source: '/gallery/a.png', sourceWidth: 1024, sourceHeight: 1024, resolution: '8K' }, /8K needs a source of at least 2K/],
  ['missing source', { kind: 'upscale', sourceWidth: 1024, sourceHeight: 1024, resolution: '2K' }, /source must be the original image file/],
  ['unmeasured source', { kind: 'cutout', source: '/gallery/a.png', sourceWidth: 0, sourceHeight: 1024 }, /sourceWidth must be the measured pixel size/],
  ['fractional source size', { kind: 'map', source: '/gallery/a.png', sourceWidth: 1024, sourceHeight: 10.5, task: 'metric_depth' }, /sourceHeight must be the measured pixel size/],
  ['no job', null, /An image job is required/],
]

test('invalid jobs are rejected with the reason before any request can be built', () => {
  for (const [name, job, message] of INVALID) {
    assert.throws(() => j.normalizeJob(job), message, name)
    assert.throws(() => j.buildJobInput(job, { source: SOURCE_URL, references: [] }), message, name)
    assert.throws(() => j.estimateJobCost(job), message, name)
  }
})

test('the limits themselves are valid: 14 references, 10 objects, 3 and 6 layers, 8K from 2K', () => {
  assert.equal(send({ kind: 'generate', ...prompted, references: reference(14) }, { references: Array.from({ length: 14 }, (_, index) => `https://fal.invalid/${index}`) }).input.image_urls.length, 14)
  assert.equal(send({ kind: 'cutout', ...source, objects: Array.from({ length: 10 }, (_, index) => `object ${index}`) }, { source: SOURCE_URL }).input.objects.length, 10)
  for (const numLayers of [3, 6]) assert.equal(send({ kind: 'layers', ...source, numLayers }, { source: SOURCE_URL }).input.num_layers, numLayers)
  assert.equal(send({ kind: 'layers', ...source, layers: Array(6).fill('Layer') }, { source: SOURCE_URL }).input.layers.length, 6)
  assert.equal(send({ kind: 'upscale', ...source, resolution: '8K' }, { source: SOURCE_URL }).input.resolution, '8K')
  assert.equal(send({ kind: 'upscale', source: '/gallery/a.png', sourceWidth: 1024, sourceHeight: 1024, resolution: '4K' }, { source: SOURCE_URL }).input.resolution, '4K')
  assert.deepEqual([j.LAYER_COUNT.min, j.LAYER_COUNT.max, j.LAYER_COUNT.default, j.MAX_CUTOUT_OBJECTS], [3, 6, 4, 10])
})

const VALID = [
  { kind: 'generate', prompt: ' Fox ', aspectRatio: '1920:1088', resolution: '2K', references: reference(2), maskImage: 'data:image/png;base64,MASK' },
  { kind: 'vector', prompt: 'Poster', aspectRatio: '2:3', resolution: '4K' },
  { kind: 'upscale', ...source, resolution: '4K' },
  { kind: 'cutout', ...source },
  { kind: 'cutout', ...source, objects: [' dog ', ''] },
  { kind: 'layers', ...source, layers: [' Background ', 'People', 'Lettering'], numLayers: 6 },
  { kind: 'layers', ...source },
  { kind: 'map', ...source, task: 'instance_segmentation', target: ' car ' },
]

test('normalizing fills every default once, leaves the caller\'s object alone and is stable', () => {
  for (const job of VALID) {
    const before = structuredClone(job)
    const normalized = j.normalizeJob(job)
    assert.deepEqual(job, before, `${job.kind} input was changed`)
    assert.deepEqual(j.normalizeJob(normalized), normalized, `${job.kind} is not stable`)
  }
})

test('a job announces as many files as it returns', () => {
  assert.equal(j.jobOutputCount({ kind: 'generate', ...prompted }), 1)
  assert.equal(j.jobOutputCount({ kind: 'vector', ...prompted }), 1)
  assert.equal(j.jobOutputCount({ kind: 'upscale', ...source, resolution: '4K' }), 1)
  assert.equal(j.jobOutputCount({ kind: 'map', ...source, task: 'metric_depth' }), 1)
  assert.equal(j.jobOutputCount({ kind: 'cutout', ...source }), 1)
  assert.equal(j.jobOutputCount({ kind: 'cutout', ...source, markedImage: 'data:image/png;base64,MARK' }), 1)
  assert.equal(j.jobOutputCount({ kind: 'cutout', ...source, objects: ['dog', ' ', 'ball', 'tree'] }), 3)
  assert.equal(j.jobOutputCount({ kind: 'layers', ...source }), 4)
  assert.equal(j.jobOutputCount({ kind: 'layers', ...source, numLayers: 6 }), 6)
  assert.equal(j.jobOutputCount({ kind: 'layers', ...source, numLayers: 6, layers: ['Background', 'People', 'Lettering'] }), 3)
  assert.deepEqual(Object.keys(j.JOB_LABELS).sort(), ['cutout', 'generate', 'layers', 'map', 'upscale', 'vector'])
  assert.deepEqual(Object.keys(j.MAP_TASK_LABELS).sort(), [...j.MAP_TASKS].sort())
})

const P = j.NB3_PRICING
const price = ({ image = 0, text = 0, input = 0 }) =>
  (image * P.outputImagePerMillion + text * P.outputTextPerMillion + input * P.inputPerMillion) / 1_000_000
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} ≠ ${expected}`)
const RESOLUTIONS = ['1K', '2K', '4K', '8K']
const LEVELS = ['minimal', 'medium', 'high']

test('a prompted job is priced as one image plus its thinking, references, mask and SVG text', () => {
  for (const resolution of RESOLUTIONS) for (const thinkingLevel of LEVELS) for (let references = 0; references <= 14; references++) {
    const job = { prompt: 'x', aspectRatio: '1:1', resolution, thinkingLevel, references: references ? reference(references) : undefined }
    const name = `${resolution} ${thinkingLevel} ${references} references`
    const image = j.estimateJobCost({ kind: 'generate', ...job })
    near(image, price({ image: P.imageTokens[resolution], text: P.thinkingTokens[thinkingLevel], input: P.inputImageTokens * references }), name)
    assert.ok(image > 0, name)
    near(j.estimateJobCost({ kind: 'vector', ...job }) - image, price({ text: P.svgTextTokens }), `${name} as vector`)
    if (references) {
      near(j.estimateJobCost({ kind: 'generate', ...job, maskImage: 'data:image/png;base64,MASK' }) - image, price({ input: P.inputImageTokens }), `${name} with mask`)
      assert.ok(image > j.estimateJobCost({ kind: 'generate', ...job, references: reference(references - 1) }), `${name}: one reference less`)
    }
    if (resolution !== '8K') assert.ok(j.estimateJobCost({ kind: 'generate', ...job, resolution: RESOLUTIONS[RESOLUTIONS.indexOf(resolution) + 1] }) > image, `${name}: next tier`)
    if (thinkingLevel !== 'high') assert.ok(j.estimateJobCost({ kind: 'generate', ...job, thinkingLevel: LEVELS[LEVELS.indexOf(thinkingLevel) + 1] }) > image, `${name}: next level`)
  }
})

test('a layers job costs one image per layer and a cutout one image per object', () => {
  for (const resolution of RESOLUTIONS) for (const thinkingLevel of LEVELS) {
    const options = { ...source, resolution, thinkingLevel }
    const oneImage = price({ image: P.imageTokens[resolution] })
    const overhead = price({ text: P.thinkingTokens[thinkingLevel], input: P.inputImageTokens })
    for (let numLayers = 3; numLayers <= 6; numLayers++) {
      near(j.estimateJobCost({ kind: 'layers', ...options, numLayers }), numLayers * oneImage + overhead, `${numLayers} layers at ${resolution}`)
      near(j.estimateJobCost({ kind: 'layers', ...options, layers: Array(numLayers).fill('Layer') }), numLayers * oneImage + overhead, `${numLayers} described layers`)
    }
    for (let objects = 0; objects <= 10; objects++) {
      const cutout = { kind: 'cutout', ...options, objects: Array.from({ length: objects }, (_, index) => `object ${index}`) }
      near(j.estimateJobCost(cutout), Math.max(1, objects) * oneImage + overhead, `${objects} objects at ${resolution}`)
      near(j.estimateJobCost({ ...cutout, markedImage: 'data:image/png;base64,MARK' }) - j.estimateJobCost(cutout), price({ input: P.inputImageTokens }), 'marked copy')
    }
    near(j.estimateJobCost({ kind: 'map', ...options, task: 'metric_depth' }), oneImage + overhead, `map at ${resolution}`)
  }
})

test('an upscale is priced at its target tier and tool defaults are part of the estimate', () => {
  const small = { source: '/gallery/a.png', sourceWidth: 1024, sourceHeight: 1024 }
  for (const [input, resolution] of [[small, '2K'], [small, '4K'], [source, '4K'], [source, '8K']]) {
    near(j.estimateJobCost({ kind: 'upscale', ...input, resolution }), price({ image: P.imageTokens[resolution], text: P.thinkingTokens.minimal, input: P.inputImageTokens }), `upscale to ${resolution}`)
  }
  assert.ok(j.estimateJobCost({ kind: 'upscale', ...source, resolution: '8K' }) > j.estimateJobCost({ kind: 'upscale', ...source, resolution: '4K' }))
  near(j.estimateJobCost({ kind: 'layers', ...source }), price({ image: 4 * P.imageTokens['2K'], text: P.thinkingTokens.high, input: P.inputImageTokens }), 'default layers')
  near(j.estimateJobCost({ kind: 'cutout', ...source }), price({ image: P.imageTokens['2K'], text: P.thinkingTokens.medium, input: P.inputImageTokens }), 'default cutout')
  near(j.estimateJobCost({ kind: 'map', ...source, task: 'surface_normals' }), price({ image: P.imageTokens['2K'], text: P.thinkingTokens.high, input: P.inputImageTokens }), 'default map')
})
