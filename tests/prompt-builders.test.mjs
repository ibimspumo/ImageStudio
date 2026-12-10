import test from 'node:test'
import assert from 'node:assert/strict'
import { bundle } from './support.mjs'

const { module: p } = await bundle('prompt-builders', `
export * from './src/shared/thumbnail-prompt'
export * from './src/shared/logo-prompt'
export * from './src/shared/print-prompt'
export { ASPECT_RATIOS, parseRatio } from './src/shared/image-models'`)

const COMPOSITING = 'PHOTOSHOP COMPOSITING — DISTINCT VISUAL LAYERS'
const VECTOR = 'EDITABLE VECTOR FILE'
const SEPARABLE = 'BUILT TO BE TAKEN APART'
const EXACT_COPY = 'EXACT COPY AND COLOUR'
const IDENTITY = 'REFERENCE PEOPLE — IDENTITY IS NON-NEGOTIABLE'
const TRANSPARENCY = 'TRANSPARENT BACKGROUND — NON-NEGOTIABLE'
const order = (prompt, ...markers) => {
  const positions = markers.map(marker => prompt.indexOf(marker))
  assert.ok(positions.every(position => position >= 0), `missing one of: ${markers.join(' | ')}`)
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), `wrong order: ${markers.join(' | ')}`)
}

test('thumbnail: compositing is on unless switched off, and off returns to the photographic rules', () => {
  for (const { id: style } of p.THUMBNAIL_STYLES) {
    const options = { style, faceFidelity: true, videoTitle: 'Two people at work', customMetaPrompt: 'Retain our channel typography.' }
    const omitted = p.buildThumbnailSystemPrompt(options)
    const enabled = p.buildThumbnailSystemPrompt({ ...options, thumbnailCompositing: true })
    const disabled = p.buildThumbnailSystemPrompt({ ...options, thumbnailCompositing: false })
    assert.equal(omitted, enabled)
    assert.ok(enabled.startsWith('You are a thumbnail graphic designer assembling a PHOTO + VECTOR montage.'), style)
    assert.ok(enabled.includes(COMPOSITING), style)
    assert.ok(disabled.startsWith('You design YouTube thumbnails.'), style)
    assert.ok(!disabled.includes(COMPOSITING) && !disabled.includes('PHOTO + VECTOR'), style)
    for (const prompt of [enabled, disabled]) {
      order(prompt, EXACT_COPY, IDENTITY, 'VIDEO CONTEXT', 'Two people at work', 'CUSTOM FORMAT RULES')
      assert.ok(prompt.endsWith('Retain our channel typography.'))
    }
  }
})

test('thumbnail: the style changes the direction, auto adds none, identity rules are optional', () => {
  const build = (style, thumbnailCompositing) => p.buildThumbnailSystemPrompt({ style, faceFidelity: false, thumbnailCompositing })
  for (const compositing of [true, false]) {
    const prompts = p.THUMBNAIL_STYLES.map(style => build(style.id, compositing))
    assert.equal(new Set(prompts).size, prompts.length)
    assert.ok(!build('auto', compositing).includes('STYLE:'))
    for (const [style, heading] of [['clean', 'STYLE: RESTRAINED / EDITORIAL'], ['balanced', 'STYLE: PUNCHY BUT CREDIBLE'], ['bold', 'STYLE: MAXIMUM INTENSITY (MrBeast school)']]) {
      assert.ok(build(style, compositing).includes(heading))
    }
  }
  const clean = build('clean')
  const bold = build('bold')
  assert.notEqual(clean.slice(clean.indexOf(COMPOSITING)), bold.slice(bold.indexOf(COMPOSITING)))
  assert.ok(!clean.includes(IDENTITY))
  assert.match(clean, /negative space/i)
  assert.ok(!build('auto').includes('VIDEO CONTEXT') && !build('auto').includes('CUSTOM FORMAT RULES'))
})

test('thumbnail: vector adds the editable-vector block, separable its own, and vector wins over separable', () => {
  for (const thumbnailCompositing of [true, false]) for (const { id: style } of p.THUMBNAIL_STYLES) {
    const base = { style, faceFidelity: true, thumbnailCompositing, customMetaPrompt: 'Channel rules.' }
    const flat = p.buildThumbnailSystemPrompt(base)
    const separable = p.buildThumbnailSystemPrompt({ ...base, separable: true })
    const vector = p.buildThumbnailSystemPrompt({ ...base, vector: true })
    const both = p.buildThumbnailSystemPrompt({ ...base, vector: true, separable: true })
    assert.ok(!flat.includes(VECTOR) && !flat.includes(SEPARABLE))
    assert.ok(separable.includes(SEPARABLE) && !separable.includes(VECTOR))
    assert.ok(vector.includes(VECTOR) && !vector.includes(SEPARABLE))
    assert.equal(both, vector)
    order(separable, EXACT_COPY, SEPARABLE, IDENTITY, 'CUSTOM FORMAT RULES')
    order(vector, EXACT_COPY, VECTOR, IDENTITY, 'CUSTOM FORMAT RULES')
    for (const prompt of [flat, separable, vector]) assert.ok(prompt.endsWith('Channel rules.'))
    assert.match(vector, /layered 16:9 SVG/)
    assert.match(vector, /live,\s+editable text layer/)
  }
})

test('thumbnail: the layers follow-up is a described, separately billed second step', () => {
  assert.deepEqual(p.THUMBNAIL_FOLLOW_UPS.map(option => option.id), ['none', 'layers'])
  assert.match(p.THUMBNAIL_FOLLOW_UPS.find(option => option.id === 'layers').hint, /kostenpflichtig/)
  assert.equal(p.THUMBNAIL_LAYER_PLAN.length, 3)
  assert.match(p.THUMBNAIL_LAYER_PLAN[0], /background/i)
  assert.deepEqual([p.THUMBNAIL_ASPECT_RATIO, p.THUMBNAIL_RESOLUTION, p.THUMBNAIL_EXPORT_SIZE], ['16:9', '2K', { width: 1920, height: 1080 }])
  assert.ok(p.ASPECT_RATIOS.includes(p.THUMBNAIL_ASPECT_RATIO))
})

test('logo: vector replaces the transparency block; references come after it', () => {
  for (const { id: style } of p.LOGO_STYLES) {
    const base = { style, hasReferences: true }
    const transparent = p.buildLogoSystemPrompt({ ...base, transparent: true })
    const opaque = p.buildLogoSystemPrompt({ ...base, transparent: false })
    const vector = p.buildLogoSystemPrompt({ ...base, transparent: true, vector: true })
    assert.ok(transparent.includes(TRANSPARENCY) && !transparent.includes(VECTOR), style)
    assert.ok(!opaque.includes(TRANSPARENCY) && !opaque.includes(VECTOR), style)
    assert.ok(vector.includes(VECTOR) && !vector.includes(TRANSPARENCY), style)
    assert.equal(vector, p.buildLogoSystemPrompt({ ...base, transparent: false, vector: true }))
    order(transparent, 'You design logos.', EXACT_COPY, TRANSPARENCY, 'REFERENCE IMAGES')
    order(vector, 'You design logos.', EXACT_COPY, VECTOR, 'REFERENCE IMAGES')
    assert.equal(transparent.includes('STYLE:'), style !== 'auto')
  }
  const bare = p.buildLogoSystemPrompt({ style: 'auto', transparent: false, hasReferences: false })
  assert.ok(!bare.includes('REFERENCE IMAGES'))
  assert.equal(p.LOGO_DEFAULT_ASPECT_RATIO, '1:1')
})

test('print: art direction, references and vector delivery are explicit, invented facts are forbidden', () => {
  const prompt = p.buildPrintSystemPrompt({ format: 'a5-portrait', style: 'editorial', hasReferences: true, customMetaPrompt: 'Use blue and coral.' })
  assert.match(prompt, /Do not invent contact data, dates, prices/)
  assert.match(prompt, /Preserve supplied wording/)
  assert.match(prompt, /target trim proportions 148 × 210 mm/)
  assert.ok(!prompt.includes(VECTOR))
  order(prompt, 'FORMAT:', 'editorial magazine', EXACT_COPY, 'REFERENCES:', 'CUSTOM ART DIRECTION')
  assert.ok(prompt.endsWith('Use blue and coral.'))

  const vector = p.buildPrintSystemPrompt({ format: 'a5-portrait', style: 'editorial', hasReferences: true, customMetaPrompt: 'Use blue and coral.', vector: true })
  order(vector, EXACT_COPY, VECTOR, 'REFERENCES:', 'CUSTOM ART DIRECTION')
  assert.match(vector, /live, editable text layer/)
  assert.equal(vector.replace(/\n\nEDITABLE VECTOR FILE[^\n]*/, ''), prompt, 'vector adds exactly one block')

  const plain = p.buildPrintSystemPrompt({ format: 'custom', style: 'auto', hasReferences: false, customMetaPrompt: '   ' })
  assert.match(plain, /follow the requested aspect ratio/)
  assert.ok(!plain.includes('REFERENCES:') && !plain.includes('CUSTOM ART DIRECTION'))
  assert.throws(() => p.buildPrintSystemPrompt({ format: 'a4-portrait', style: 'invalid', hasReferences: false }), /Unknown print style/)
  assert.throws(() => p.buildPrintSystemPrompt({ format: 'invalid', style: 'auto', hasReferences: false }), /Unknown print format/)

  const artwork = p.buildPrintArtworkPrompt('Weihnachtsmarkt · 12. Dezember')
  assert.ok(artwork.startsWith('DESIGN BRIEF\nWeihnachtsmarkt · 12. Dezember\n\nFINAL ARTWORK REQUIREMENTS'))
})

test('print: every format is requested in the preset nearest to its trim proportions, at 4K by default', () => {
  const presets = p.ASPECT_RATIOS.filter(ratio => ratio !== 'auto')
  const distance = (ratio, target) => Math.abs(Math.log(p.parseRatio(ratio)) - Math.log(target))
  for (const format of p.PRINT_FORMATS.filter(item => item.id !== 'custom')) {
    const request = p.preparePrintFormat(format.id)
    const trim = format.widthMm / format.heightMm
    assert.deepEqual(Object.keys(request).sort(), ['aspectRatio', 'resolution'], format.id)
    assert.ok(presets.includes(request.aspectRatio), `${format.id} → ${request.aspectRatio}`)
    assert.equal(request.resolution, '4K', format.id)
    assert.equal(Math.sign(Math.log(p.parseRatio(request.aspectRatio))), Math.sign(Math.log(trim)), `${format.id} keeps its orientation`)
    for (const other of presets) assert.ok(distance(request.aspectRatio, trim) <= distance(other, trim) + 1e-12, `${format.id}: ${other} is nearer than ${request.aspectRatio}`)
    assert.equal(p.parseRatio(format.aspectRatio), trim, `${format.id} states its own proportions`)
    assert.deepEqual(p.preparePrintFormat(format.id, { aspectRatio: '8:1', resolution: '2K' }), { aspectRatio: request.aspectRatio, resolution: '2K' }, 'a preset ignores a custom ratio')
  }
  assert.deepEqual(p.preparePrintFormat('business-card'), { aspectRatio: '3:2', resolution: '4K' })
  assert.deepEqual(p.preparePrintFormat('dl-landscape'), { aspectRatio: '21:9', resolution: '4K' })
  assert.deepEqual(p.preparePrintFormat('square-105'), { aspectRatio: '1:1', resolution: '4K' })
  assert.deepEqual(p.preparePrintFormat('custom'), { aspectRatio: '1:1', resolution: '4K' })
  assert.deepEqual(p.preparePrintFormat('custom', { aspectRatio: '4:5', resolution: '8K' }), { aspectRatio: '4:5', resolution: '8K' })
  assert.deepEqual(p.preparePrintFormat('custom', { aspectRatio: '1920:1088', resolution: '1K' }), { aspectRatio: '16:9', resolution: '1K' })
  assert.throws(() => p.preparePrintFormat('invalid'), /Unknown print format/)
})

test('print: density comes from the measured pixels and the trim size, never from a tag', () => {
  assert.equal(p.getPrintResolutionInfo('a4-portrait', 2240, 3168).effectivePpi, 271)
  assert.equal(p.getPrintResolutionInfo('a3-portrait', 2416, 3424).effectivePpi, 207)
  assert.deepEqual(p.getPrintResolutionInfo('business-card', 3000, 2000), { widthMm: 85, heightMm: 55, effectivePpi: 896, rasterWidth: 3000, rasterHeight: 2000 })
  assert.equal(p.getPrintResolutionInfo('a4-portrait', 4000, 3168).effectivePpi, 271, 'the tighter edge decides')
  assert.equal(p.getPrintResolutionInfo('custom', 2240, 3168), null)
  assert.throws(() => p.getPrintResolutionInfo('invalid', 1, 1), /Unknown print format/)
})

test('print: the compact catalog offers both orientations and keeps saved selections', () => {
  const visible = p.getPrintFormatOptions()
  assert.equal(visible.length, 10)
  assert.ok(visible.every(format => !format.legacy))
  for (const [portrait, landscape] of [['a4-portrait', 'a4-landscape'], ['dl-portrait', 'dl-landscape'], ['dl-105-portrait', 'dl-105-landscape'], ['business-card-portrait', 'business-card']]) {
    const tall = p.getPrintFormat(portrait)
    const wide = p.getPrintFormat(landscape)
    assert.deepEqual([tall.widthMm, tall.heightMm], [wide.heightMm, wide.widthMm])
  }
  assert.deepEqual([p.getPrintFormat('square-105').widthMm, p.getPrintFormat('square-105').heightMm], [105, 105])
  for (const legacy of ['a5-portrait', 'a5-landscape', 'a3-portrait', 'a3-landscape', 'square']) {
    assert.equal(p.getPrintFormatOptions(legacy).length, 11)
    assert.ok(p.getPrintFormatOptions(legacy).some(format => format.id === legacy))
    assert.ok(p.getPrintFormat(legacy).legacy)
  }
  assert.equal(p.getPrintFormat('square').widthMm, 148)
  assert.ok(visible.some(format => format.id === p.DEFAULT_PRINT_FORMAT))
  assert.ok(p.PRINT_STYLES.some(style => style.id === p.DEFAULT_PRINT_STYLE))
})
