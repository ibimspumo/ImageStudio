import test from 'node:test'
import assert from 'node:assert/strict'
import { bundle } from './support.mjs'

const { module: m } = await bundle('image-models', "export * from './src/shared/image-models'")
const P = m.NB3_PRICING
const price = ({ image = 0, text = 0, input = 0 }) =>
  (image * P.outputImagePerMillion + text * P.outputTextPerMillion + input * P.inputPerMillion) / 1_000_000
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? 'cost'}: ${actual} ≠ ${expected}`)

test('the registry offers exactly what the fal.ai schema of Nano Banana 3 accepts', () => {
  assert.deepEqual(m.ASPECT_RATIOS, ['auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16', '4:1', '1:4', '8:1', '1:8'])
  assert.deepEqual(m.RESOLUTIONS, ['1K', '2K', '4K', '8K'])
  assert.deepEqual([...m.OUTPUT_FORMATS].sort(), ['jpeg', 'png', 'webp'])
  assert.deepEqual(m.BACKGROUNDS, ['auto', 'transparent', 'opaque'])
  assert.deepEqual(m.THINKING_LEVELS, ['minimal', 'medium', 'high'])
  assert.deepEqual(m.SAFETY_TOLERANCES, ['1', '2', '3', '4', '5', '6'])
  assert.deepEqual(m.NB3_ENDPOINTS, {
    generate: 'google/nano-banana-3',
    edit: 'google/nano-banana-3/edit',
    upsample: 'google/nano-banana-3/upsample',
    svgLayering: 'google/nano-banana-3/svg-layering',
    layerDecomposition: 'google/nano-banana-3/layer-decomposition',
    segment: 'google/nano-banana-3/segment',
    densePerception: 'google/nano-banana-3/dense-perception',
  })
  const [model] = m.AVAILABLE_MODELS
  assert.equal(m.AVAILABLE_MODELS.length, 1)
  assert.equal(m.DEFAULT_MODEL, model.id)
  assert.deepEqual([model.maxReferenceImages, model.maxImagesPerRequest, model.maxContextFileBytes], [14, 4, 15 * 1024 * 1024])
  assert.ok(model.aspectRatios.includes(model.defaultAspectRatio) && model.resolutions.includes(model.defaultResolution) && model.thinkingLevels.includes(model.defaultThinkingLevel))
})

test('every stored model id generates with Nano Banana 3 while media keep the name of what made them', () => {
  const historical = {
    'openai/gpt-image-2.5/sunburst/text-to-image': 'GPT Image 2.5 Sunburst',
    'openai/gpt-image-2.5/flare/text-to-image': 'GPT Image 2.5 Flare',
    'openai/gpt-image-2': 'GPT Image 2',
    'fal-ai/gpt-image-1.5': 'GPT Image 1.5',
    'fal-ai/nano-banana-2': 'Nano Banana 2',
    'google/nano-banana-2-lite': 'Nano Banana 2 Lite',
    'fal-ai/nano-banana-pro': 'Nano Banana Pro',
    'topaz/upscale/image/precision': 'Topaz Precision',
    'topaz/upscale/image/transparent': 'Topaz Transparent',
    'fal-ai/bria/background/remove': 'BRIA RMBG 2.0',
    'fal-ai/kling-video/v3/standard/image-to-video': 'Kling v3 Standard',
    'fal-ai/kling-video/v3/pro/image-to-video': 'Kling v3 Pro',
    'fal-ai/bytedance/seedance/v1.5/pro/image-to-video': 'Seedance 1.5 Pro',
    imported: 'Importiert',
  }
  for (const [id, name] of Object.entries(historical)) {
    assert.equal(m.normalizeModelId(id), 'google/nano-banana-3', id)
    assert.equal(m.getModel(id), m.AVAILABLE_MODELS[0], id)
    assert.equal(m.getModelName(id), name)
  }
  for (const id of [undefined, null, '', 'unknown/model']) assert.equal(m.normalizeModelId(id), m.NANO_BANANA_3)
  assert.equal(m.getModelName(m.NANO_BANANA_3), 'Nano Banana 3')
  assert.equal(m.getModelName('unknown/model'), 'unknown/model')
})

test('aspect ratios: presets pass through, custom ratios take the nearest preset, garbage becomes auto', () => {
  for (const preset of m.ASPECT_RATIOS) assert.equal(m.resolveAspectRatio(preset), preset)
  const nearest = { '1920:1088': '16:9', '210:297': '2:3', '297:210': '3:2', '85:55': '3:2', '2:1': '16:9', '3:1': '21:9', '1:3': '1:4', '1000:1001': '1:1', '100:1': '8:1', '1:100': '1:8' }
  for (const [requested, expected] of Object.entries(nearest)) assert.equal(m.resolveAspectRatio(requested), expected, requested)
  for (const garbage of ['', 'wide', '16x9', '16:', '0:1', '1:0', '-16:9', '1:2:3', 'NaN:1']) assert.equal(m.resolveAspectRatio(garbage), 'auto', JSON.stringify(garbage))
})

test('an existing image keeps its canvas: the matching preset, or auto when no preset is close', () => {
  assert.equal(m.aspectRatioForSource(2720, 1530), '16:9')
  assert.equal(m.aspectRatioForSource(1920, 1088), '16:9')
  assert.equal(m.aspectRatioForSource(1024, 1024), '1:1')
  assert.equal(m.aspectRatioForSource(1530, 2720), '9:16')
  assert.equal(m.aspectRatioForSource(1000, 700), 'auto')
  assert.equal(m.aspectRatioForSource(2240, 3168), 'auto')
  for (const [width, height] of [[0, 100], [100, 0], [-1, 5], [NaN, 5]]) assert.equal(m.aspectRatioForSource(width, height), 'auto')
})

test('resolutions: tiers pass through, 0.5K becomes 1K, anything unknown the default', () => {
  for (const tier of m.RESOLUTIONS) assert.equal(m.resolveResolution(tier), tier)
  assert.equal(m.resolveResolution('0.5K'), '1K')
  for (const unknown of [undefined, null, '', '1080p', '16K', '2k']) assert.equal(m.resolveResolution(unknown), m.AVAILABLE_MODELS[0].defaultResolution)
})

test('resolution tiers follow pixel area with inclusive lower bounds', () => {
  const tierOf = pixels => m.resolutionTierOf(pixels, 1)
  assert.deepEqual([tierOf(1), tierOf(2_099_999), tierOf(2_100_000)], ['1K', '1K', '2K'])
  assert.deepEqual([tierOf(8_399_999), tierOf(8_400_000)], ['2K', '4K'])
  assert.deepEqual([tierOf(33_499_999), tierOf(33_500_000)], ['4K', '8K'])
  assert.equal(m.resolutionTierOf(1024, 1024), '1K')
  assert.equal(m.resolutionTierOf(2720, 1530), '2K')
  assert.equal(m.resolutionTierOf(5440, 3060), '4K')
  assert.equal(m.resolutionTierOf(10880, 6120), '8K')
  assert.equal(m.resolutionTierOf(34000, 2), '1K', 'a long edge alone does not raise the tier')
})

test('costs are formatted with enough digits to stay meaningful', () => {
  assert.equal(m.formatCost(0), '$0')
  assert.equal(m.formatCost(-0.5), '$0')
  assert.equal(m.formatCost(0.0413468), '$0.041')
  assert.equal(m.formatCost(0.00483), '$0.0048')
  assert.equal(m.formatCost(0.158), '$0.158')
  assert.equal(m.formatCost(1.5), '$1.500')
})

test('the published example reproduces: 1,120 image + 200 text + 30 input tokens cost $0.0413468', () => {
  assert.deepEqual([P.inputPerMillion, P.outputTextPerMillion, P.outputImagePerMillion], [1.764, 8.823, 35.294])
  near(price({ image: 1120, text: 200, input: 30 }), 0.0413468)
  const thinking = P.thinkingTokens.minimal
  near(m.estimateImageCost({ resolution: '1K', thinkingLevel: 'minimal', textTokens: 200 - thinking }) + price({ input: 30 }), 0.0413468, 'estimateImageCost')
})

test('an image is 1,120 / 1,680 / 3,780 / 11,340 output tokens at 1K / 2K / 4K / 8K', () => {
  assert.deepEqual(P.imageTokens, { '1K': 1120, '2K': 1680, '4K': 3780, '8K': 11340 })
  for (const resolution of m.RESOLUTIONS) {
    const one = m.estimateImageCost({ resolution, count: 1 })
    const two = m.estimateImageCost({ resolution, count: 2 })
    near(two - one, price({ image: P.imageTokens[resolution] }), `one more ${resolution} image`)
  }
})

test('the estimate is the token arithmetic of the registry and rises with every cost driver', () => {
  const resolutions = m.RESOLUTIONS
  const levels = m.THINKING_LEVELS
  for (const [r, resolution] of resolutions.entries()) for (const [t, thinkingLevel] of levels.entries()) {
    for (let count = 1; count <= 6; count++) for (let inputImages = 0; inputImages <= 14; inputImages++) {
      const request = { resolution, thinkingLevel, count, inputImages }
      const cost = m.estimateImageCost(request)
      near(cost, price({ image: P.imageTokens[resolution] * count, text: P.thinkingTokens[thinkingLevel], input: P.inputImageTokens * inputImages }), JSON.stringify(request))
      assert.ok(cost > 0, JSON.stringify(request))
      assert.ok(m.estimateImageCost({ ...request, count: count + 1 }) > cost, 'count')
      assert.ok(m.estimateImageCost({ ...request, inputImages: inputImages + 1 }) > cost, 'input images')
      assert.ok(m.estimateImageCost({ ...request, textTokens: 1 }) > cost, 'text tokens')
      if (resolutions[r + 1]) assert.ok(m.estimateImageCost({ ...request, resolution: resolutions[r + 1] }) > cost, 'resolution')
      if (levels[t + 1]) assert.ok(m.estimateImageCost({ ...request, thinkingLevel: levels[t + 1] }) > cost, 'thinking level')
    }
  }
})

test('an estimate without options prices one image at the model defaults', () => {
  const [model] = m.AVAILABLE_MODELS
  const expected = price({ image: P.imageTokens[model.defaultResolution], text: P.thinkingTokens[model.defaultThinkingLevel] })
  near(m.estimateImageCost(), expected)
  near(m.estimateImageCost({ resolution: 'unknown', thinkingLevel: 'unknown' }), expected)
  near(m.estimateImageCost({ count: 0 }), price({ text: P.thinkingTokens[model.defaultThinkingLevel] }), 'no image')
})
