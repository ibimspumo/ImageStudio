// Shared harness of the real-Electron suites: a disposable profile, a provider that only exists
// inside the launched app, and one MCP client. Nothing here can reach fal.ai.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import sharp from 'sharp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

export const ROOT = resolve(import.meta.dirname, '..')
export const ENDPOINTS = {
  generate: 'google/nano-banana-3',
  edit: 'google/nano-banana-3/edit',
  upsample: 'google/nano-banana-3/upsample',
  svgLayering: 'google/nano-banana-3/svg-layering',
  layerDecomposition: 'google/nano-banana-3/layer-decomposition',
  segment: 'google/nano-banana-3/segment',
  densePerception: 'google/nano-banana-3/dense-perception',
}
export const MOCK_KEY = 'mock-key-never-sent'
/** The list price the mocked provider reports for every request, deliberately unlike any estimate. */
export const MOCK_COST = 0.0777
export const SECTION_LABELS = { image: 'Bild', thumbnail: 'Thumbnail', logo: 'Logo', print: 'Print', library: 'Mediathek', references: 'Referenzen', styles: 'Stile & Vorlagen', projects: 'Projekte', activity: 'Aktivität', settings: 'Einstellungen' }

/**
 * Pictures that are cheap to make and distinct enough to judge a layout by. Stringified into the
 * Electron entry as well, so fixtures and mocked provider results come from the same painter.
 */
function painter(sharp) {
  const hash = text => { let value = 2166136261; for (const char of String(text)) value = Math.imul(value ^ char.charCodeAt(0), 16777619); return value >>> 0 }
  const PALETTES = [
    ['#16324f', '#f2a65a', '#ffe9b0', '#0d1b2a'], ['#2d6a4f', '#95d5b2', '#f8f9fa', '#1b4332'], ['#3a0ca3', '#f72585', '#ffd23f', '#240046'],
    ['#0b132b', '#5bc0be', '#ffd166', '#1c2541'], ['#005f73', '#94d2bd', '#e9d8a6', '#001219'], ['#7f1d1d', '#fb923c', '#fef3c7', '#450a0a'],
  ]
  const escape = text => String(text).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])
  function sceneSvg({ width: w, height: h, seed = '', kind, transparent = false, headline }) {
    const [deep, mid, light, dark] = PALETTES[hash(seed) % PALETTES.length]
    const motif = kind ?? ['landscape', 'product', 'poster'][hash(`${seed}·`) % 3]
    const unit = Math.min(w, h)
    const ground = transparent ? '' : `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${deep}"/><stop offset="1" stop-color="${mid}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>`
    const body = motif === 'landscape'
      ? `<circle cx="${w * 0.68}" cy="${h * 0.38}" r="${unit * 0.2}" fill="${light}"/><polygon points="0,${h} ${w * 0.3},${h * 0.5} ${w * 0.62},${h}" fill="${dark}" opacity=".85"/><polygon points="${w * 0.35},${h} ${w * 0.72},${h * 0.58} ${w},${h * 0.86} ${w},${h}" fill="${dark}"/>`
      : motif === 'product'
        ? `<rect x="0" y="${h * 0.72}" width="${w}" height="${h * 0.28}" fill="${dark}" opacity=".7"/><rect x="${w * 0.5 - unit * 0.16}" y="${h * 0.2}" width="${unit * 0.32}" height="${h * 0.58}" rx="${unit * 0.06}" fill="${light}"/><rect x="${w * 0.5 - unit * 0.07}" y="${h * 0.1}" width="${unit * 0.14}" height="${h * 0.12}" rx="${unit * 0.02}" fill="${dark}"/>`
        : motif === 'logo'
          ? `<circle cx="${w / 2}" cy="${h / 2}" r="${unit * 0.3}" fill="${mid}"/><circle cx="${w / 2}" cy="${h / 2}" r="${unit * 0.15}" fill="${light}"/>`
          : `<circle cx="${w * 0.5}" cy="${h * 0.42}" r="${unit * 0.28}" fill="${light}"/><rect x="${w * 0.12}" y="${h * 0.78}" width="${w * 0.76}" height="${h * 0.05}" fill="${dark}"/><rect x="${w * 0.12}" y="${h * 0.86}" width="${w * 0.5}" height="${h * 0.03}" fill="${dark}" opacity=".7"/>`
    const caption = headline ? `<text x="${w * 0.07}" y="${h * 0.2}" font-family="Helvetica, Arial, sans-serif" font-weight="800" font-size="${unit * 0.11}" fill="${light}">${escape(headline)}</text>` : ''
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${ground}${body}${caption}</svg>`
  }
  /**
   * Near to far along the documented colour path, every pixel exactly on it. `horizon` is where the
   * ground begins (a fraction of the height); `objects` are discs that stand nearer than the ground.
   */
  function mapPixels(task, w, h, { horizon = 0.12, objects = [{ x: 0.5, y: 0.45, r: 0.24, depth: 0.22 }] } = {}) {
    const PATH = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]]
    const data = Buffer.alloc(w * h * 3)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w, v = (y + 0.5) / h
      const object = objects.find(item => Math.hypot((u - item.x) * (w / h), v - item.y) < item.r)
      let rgb
      if (task === 'metric_depth') {
        const depth = object ? object.depth : v < horizon ? 1 : 0.8 - (v - horizon) / (1 - horizon) * 0.55
        const position = Math.min(6.9999, depth * 7), edge = Math.floor(position), along = position - edge
        rgb = depth >= 1 ? [255, 255, 255] : PATH[edge].map((from, channel) => Math.round((from + (PATH[edge + 1][channel] - from) * along) * 255))
      } else if (task === 'surface_normals') {
        const nx = object ? (u - object.x) * (w / h) / object.r * 0.8 : 0, ny = object ? (v - object.y) / object.r * 0.8 : v < horizon ? 0 : -0.6
        const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny))
        rgb = [nx, ny, nz].map(value => Math.round((value * 0.5 + 0.5) * 255))
      } else rgb = object ? [255, 80, 80] : [0, 0, 0]
      data.set(rgb, (y * w + x) * 3)
    }
    return { data, raw: { width: w, height: h, channels: 3 } }
  }
  return {
    hash, sceneSvg,
    scene: options => sharp(Buffer.from(sceneSvg(options))).png().toBuffer(),
    /** Painted at up to 1600 px and enlarged without blending, so no colour leaves the path. */
    async map(task, width, height, scene) {
      const grid = Math.min(width, 1600)
      const painted = mapPixels(task, grid, Math.max(2, Math.round(grid * height / width)), scene)
      return sharp(painted.data, { raw: painted.raw }).resize(width, height, { kernel: 'nearest', fit: 'fill' }).png().toBuffer()
    },
    /** A layered SVG: background, one shape and live text, part of it inside a tspan. */
    vectorSvg({ width: w, height: h, seed = '', texts }) {
      const [deep, mid, light] = PALETTES[hash(seed) % PALETTES.length]
      const size = Math.min(w, h)
      const lines = texts.map((text, index) => index === 0
        ? `<text id="headline" x="${w * 0.08}" y="${h * 0.3}" font-size="${size * 0.13}" font-weight="800" fill="${light}">${escape(text)}</text>`
        : `<text x="${w * 0.08}" y="${h * (0.3 + index * 0.14)}" font-size="${size * 0.06}" fill="#ffffff"><tspan>${escape(text)}</tspan></text>`).join('')
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><g id="background"><rect width="100%" height="100%" fill="${deep}"/></g><g id="shapes"><circle cx="${w * 0.78}" cy="${h * 0.62}" r="${size * 0.24}" fill="${mid}"/></g><g id="copy" font-family="Helvetica, Arial, sans-serif">${lines}</g></svg>`
    },
  }
}

/**
 * The Electron entry of every suite. It points the app at the disposable profile, replaces the
 * fal.ai client inside this process with a local one and refuses every other outbound request.
 */
function electronEntry(config) {
  const { app, session, BrowserWindow } = require('electron')
  const { createHash } = require('node:crypto')
  const load = name => require(require.resolve(name, { paths: [config.root] }))
  const sharp = load('sharp')
  const { fal } = load('@fal-ai/client')
  app.setPath('userData', config.profile)
  // The window must not take the keyboard of whoever works on this machine: their keystrokes would
  // reach the app under test. It is shown without focus and keeps rendering while it is covered.
  app.setActivationPolicy?.('accessory')
  BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive
  for (const flag of ['disable-backgrounding-occluded-windows', 'disable-renderer-backgrounding', 'disable-background-timer-throttling']) app.commandLine.appendSwitch(flag)
  // `PAINTER` stands for the painter above; `startStudio` puts its source here when it writes the entry.
  const paint = PAINTER(sharp)

  const files = new Map()
  const AREA = { '1K': 1.05e6, '2K': 2.3e6, '4K': 9e6, '8K': 34.5e6 }
  const IMAGE_TOKENS = { '1K': 1120, '2K': 1680, '4K': 3780, '8K': 11340 }
  const TYPES = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' }
  const COLORS = ['#ff5a4d', '#ffd23f', '#5fd68a', '#4fd3e6', '#5b7cff', '#e06bf0']
  let stored = 0
  async function put(kind, data, type) {
    const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' }[type] ?? 'bin'
    const url = `https://mock.fal.invalid/${kind}/${++stored}.${extension}`
    const meta = /^image\/(png|jpeg|webp)$/.test(type) ? await sharp(data).metadata() : undefined
    files.set(url, { data, type, meta })
    return url
  }
  const sizeFor = (ratio, resolution) => { const width = Math.round(Math.sqrt(AREA[resolution] * ratio)); return { width, height: Math.round(width / ratio) } }
  function ratioFor(aspect, source) {
    if (aspect && aspect !== 'auto') { const [w, h] = aspect.split(':').map(Number); return w / h }
    return source?.meta ? source.meta.width / source.meta.height : 1
  }
  const encode = (image, format = 'png') => (format === 'jpeg' ? image.flatten({ background: '#ffffff' }).jpeg({ quality: 90 }) : format === 'webp' ? image.webp({ quality: 90 }) : image.png({ compressionLevel: 3 })).toBuffer()
  const output = async (data, type = 'image/png') => ({ url: await put('result', data, type), content_type: type })

  async function respond(endpoint, input, number) {
    const source = files.get(input.image_urls?.[0] ?? input.image_url)
    const resolution = input.resolution ?? '2K'
    const { width, height } = sizeFor(ratioFor(input.aspect_ratio, source), resolution)
    const base = () => sharp(source.data).resize(width, height, { fit: 'fill' })
    const format = input.output_format ?? 'png'
    if (endpoint === config.endpoints.generate || endpoint === config.endpoints.edit) {
      const image = source?.meta
        ? base().modulate({ hue: 40 + (number * 47) % 280 })
        : sharp(await paint.scene({ width, height, seed: input.prompt, transparent: input.background === 'transparent' }))
      return { files: 1, body: { images: [await output(await encode(image, format), TYPES[format])], description: `Mocked result ${number}.` } }
    }
    if (endpoint === config.endpoints.upsample) return { files: 1, body: { images: [await output(await encode(base(), format), TYPES[format])] } }
    if (endpoint === config.endpoints.svgLayering) {
      const quoted = [...String(input.prompt).matchAll(/[„“"]([^„“”"]{2,60})[“”"]/g)].map(match => match[1])
      const svg = paint.vectorSvg({ width, height, seed: input.prompt, texts: quoted.length ? quoted : ['ImageStudio', 'Vektor mit echtem Text'] })
      return { files: 1, body: { svg: await output(Buffer.from(svg), 'image/svg+xml'), preview_image: await output(await sharp(Buffer.from(svg)).png().toBuffer()), description: `Mocked vector ${number}.` } }
    }
    if (endpoint === config.endpoints.segment) {
      const objects = input.objects?.length ? input.objects : ['main subject']
      const cutouts = await Promise.all(objects.map(async (_object, index) => {
        const cx = width * (index + 1) / (objects.length + 1), radius = Math.min(width / (objects.length + 1), height) * 0.36
        const hole = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><circle cx="${cx}" cy="${height / 2}" r="${radius}" fill="#fff"/></svg>`)
        const cut = await base().ensureAlpha().composite([{ input: hole, blend: 'dest-in' }]).png().toBuffer()
        if (input.placement !== 'centered') return output(cut)
        return output(await sharp(cut).extract({ left: Math.max(0, Math.round(cx - radius)), top: Math.max(0, Math.round(height / 2 - radius)), width: Math.round(radius * 2), height: Math.round(radius * 2) }).png().toBuffer())
      }))
      return { files: cutouts.length, body: { images: cutouts } }
    }
    if (endpoint === config.endpoints.layerDecomposition) {
      const count = input.layers?.length ?? input.num_layers
      const layers = [await output(await base().flatten({ background: '#808080' }).blur(8).png().toBuffer())]
      for (let index = 1; index < count; index++) {
        // One round object per layer at a known place, so a test can find it without reading pixels.
        const shape = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><circle cx="${width * index / count}" cy="${height / 2}" r="${Math.min(height * 0.17, width / count * 0.4)}" fill="${COLORS[(index - 1) % COLORS.length]}"/></svg>`
        layers.push(await output(await sharp(Buffer.from(shape)).png().toBuffer()))
      }
      return { files: layers.length, body: { layers } }
    }
    if (endpoint === config.endpoints.densePerception) return { files: 1, body: { image: await output(await paint.map(input.task, width, height)) } }
    throw Object.assign(new Error('Not found'), { body: { detail: `The mocked provider has no endpoint ${endpoint}.` } })
  }

  const mock = globalThis.__mock = {
    calls: [], uploads: [], blocked: [], billing: {}, billingRequests: [], cancelled: [],
    cost: config.cost,
    /** An endpoint id or `*`: matching requests wait in the queue until `release()`. */
    hold: null,
    /** `{ endpoint, detail }`: the next matching request fails the way fal.ai reports errors. */
    failure: null,
    held: [],
    release() { this.hold = null; for (const go of this.held.splice(0)) go() },
    /** Type, byte count and pixel size of an uploaded or returned file. */
    describe(url) {
      const file = files.get(url)
      return file ? { type: file.type, bytes: file.data.length, width: file.meta?.width, height: file.meta?.height, hasAlpha: file.meta?.hasAlpha, sha: createHash('sha256').update(file.data).digest('hex') } : null
    },
    bytes: url => files.get(url)?.data.toString('base64'),
  }

  const aborted = () => Object.assign(new Error('Request aborted'), { name: 'AbortError' })
  fal.subscribe = async (endpoint, options = {}) => {
    const call = { number: mock.calls.length + 1, endpoint, input: structuredClone(options.input ?? {}), requestId: `mock-${mock.calls.length + 1}`, state: 'queued' }
    mock.calls.push(call)
    if (options.abortSignal?.aborted) throw aborted()
    options.onEnqueue?.(call.requestId)
    options.onQueueUpdate?.({ status: 'IN_QUEUE', request_id: call.requestId })
    options.onQueueUpdate?.({ status: 'IN_PROGRESS', request_id: call.requestId })
    if (mock.hold === '*' || mock.hold === endpoint) {
      await new Promise((go, stop) => {
        mock.held.push(go)
        options.abortSignal?.addEventListener('abort', () => stop(aborted()), { once: true })
      }).catch(error => { call.state = 'aborted'; throw error })
    }
    if (mock.failure && (mock.failure.endpoint === '*' || mock.failure.endpoint === endpoint)) {
      const { detail } = mock.failure
      mock.failure = null
      call.state = 'failed'
      throw Object.assign(new Error('Unprocessable Entity'), { status: 422, body: { detail } })
    }
    const result = await respond(endpoint, call.input, call.number)
    call.state = 'done'
    return { requestId: call.requestId, data: { ...result.body, usage: { input_tokens: 1290, output_text_tokens: 310, output_image_tokens: IMAGE_TOKENS[call.input.resolution ?? '2K'] * result.files, cost: mock.cost } } }
  }
  const refused = name => () => { throw new Error(`The mocked fal.ai client does not implement ${name}.`) }
  fal.run = refused('run')
  fal.stream = refused('stream')
  Object.defineProperty(fal, 'storage', { value: {
    async upload(blob) {
      const url = await put('upload', Buffer.from(await blob.arrayBuffer()), blob.type)
      mock.uploads.push(url)
      return url
    },
  } })
  Object.defineProperty(fal, 'queue', { value: { cancel: async (_endpoint, { requestId }) => { mock.cancelled.push(requestId) } } })

  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'object' && 'url' in input ? input.url : String(input))
    if (url.hostname === 'mock.fal.invalid') {
      const file = files.get(url.href)
      return file ? new Response(file.data, { status: 200, headers: { 'Content-Type': file.type } }) : new Response('unknown mock file', { status: 404 })
    }
    if (url.hostname === 'api.fal.ai' && url.pathname === '/v1/models/billing-events') {
      const ids = (url.searchParams.get('request_id') ?? '').split(',')
      mock.billingRequests.push({ ids, authorization: new Headers(init?.headers).get('authorization') })
      const events = ids.filter(id => id in mock.billing).map(id => ({ request_id: id, cost_total: mock.billing[id] }))
      return new Response(JSON.stringify({ billing_events: events, has_more: false, next_cursor: null }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.hostname !== '127.0.0.1') {
      mock.blocked.push(url.href)
      throw new Error(`Outbound request refused in a test run: ${url.href}`)
    }
    return realFetch(input, init)
  }
  void app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, respond) => {
      const allowed = new URL(details.url).hostname === '127.0.0.1'
      if (!allowed) mock.blocked.push(details.url)
      respond({ cancel: !allowed })
    })
  })
  require(config.entry)
}

const paint = painter(sharp)
export const sceneImage = options => paint.scene(options)
export const mapImage = (task, width, height, scene) => paint.map(task, width, height, scene)
export const vectorSvg = options => paint.vectorSvg(options)

/** RGB at a place of an image (a path or its bytes), given as fractions of its width and height. */
export async function pixelAt(source, x, y) {
  const image = sharp(source)
  const { width, height } = await image.metadata()
  const left = Math.min(width - 1, Math.max(0, Math.round(x * width))), top = Math.min(height - 1, Math.max(0, Math.round(y * height)))
  return [...await image.removeAlpha().extract({ left, top, width: 1, height: 1 }).raw().toBuffer()]
}
/** Share of the pixels of an image that are within `tolerance` of a colour on every channel. */
export async function colorShare(source, [red, green, blue], tolerance = 0) {
  const { data, info } = await sharp(source).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  let hits = 0
  for (let offset = 0; offset < data.length; offset += 3) {
    if (Math.abs(data[offset] - red) <= tolerance && Math.abs(data[offset + 1] - green) <= tolerance && Math.abs(data[offset + 2] - blue) <= tolerance) hits++
  }
  return hits / (info.width * info.height)
}
export const near = (actual, expected, tolerance) => actual.every((value, index) => Math.abs(value - expected[index]) <= tolerance)

/** A profile directory nobody else uses, with the folders the app expects. */
export async function createProfile({ settings = {}, key = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'imagestudio-test-'))
  const profile = join(root, 'profile')
  const images = join(profile, 'ImageStudio', 'images'), history = join(profile, 'ImageStudio', 'history')
  await mkdir(images, { recursive: true })
  await mkdir(history, { recursive: true })
  await writeFile(join(profile, 'imagestudio-settings.json'), JSON.stringify({ ...(key ? { falApiKey: MOCK_KEY } : {}), autoCheckUpdates: false, antiDetection: false, ...settings }))
  return { root, profile, images, history }
}

/**
 * Launches the built app on a profile. `mcp: false` leaves the local AI connection off.
 * The returned object is what every check works with.
 */
export async function startStudio({ profile: given, settings, key, mcp = true, timeout = 30000 } = {}) {
  const profile = given ?? await createProfile({ settings, key })
  const entry = join(profile.root, 'launch.cjs')
  const config = { root: ROOT, profile: profile.profile, entry: join(ROOT, 'out/main/index.js'), endpoints: ENDPOINTS, cost: MOCK_COST }
  await writeFile(entry, `(${electronEntry.toString().replace('PAINTER(sharp)', `(${painter.toString()})(sharp)`)})(${JSON.stringify(config)})\n`)
  const mediaFiles = new Map()
  const mediaServer = createServer((request, response) => {
    const file = mediaFiles.get(request.url)
    if (!file) { response.statusCode = 404; response.end(); return }
    response.setHeader('Content-Type', file.type)
    response.end(file.data)
  })
  await new Promise(done => mediaServer.listen(0, '127.0.0.1', done))

  const app = await electron.launch({ args: [entry], cwd: ROOT, timeout })
  const mainLog = []
  app.process().stderr?.on('data', chunk => mainLog.push(String(chunk)))
  let client
  const problems = []
  const tolerated = []
  const studio = {
    app, profile, problems, mainLog, tools: [],
    /** Quits the app and keeps the profile, so a second start can read what the first one left. */
    async quit() {
      await client?.close().catch(() => {})
      await app.close().catch(() => {})
      await new Promise(done => mediaServer.close(done))
    },
    async close() {
      await studio.quit()
      await rm(profile.root, { recursive: true, force: true })
    },
  }
  try {
    const page = studio.page = await app.firstWindow()
    page.on('pageerror', error => problems.push(`pageerror: ${error.message}`))
    page.on('console', message => {
      if (message.type() !== 'error') return
      const text = message.text()
      if (!tolerated.some(pattern => pattern.test(text))) problems.push(`console.error: ${text}`)
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    // Polled from here: waitForFunction takes the promise of an async predicate as a truthy result.
    const deadline = Date.now() + timeout
    while (!await page.evaluate(() => window.api.getAutomationStatus().then(status => status.rendererReady))) {
      if (Date.now() > deadline) throw new Error(`The renderer did not become ready within ${timeout} ms`)
      await page.waitForTimeout(100)
    }
    if (mcp) {
      const reservation = createServer()
      await new Promise(done => reservation.listen(0, '127.0.0.1', done))
      const { port } = reservation.address()
      await new Promise(done => reservation.close(done))
      assert.equal((await page.evaluate(() => window.api.getAutomationStatus())).enabled, false, 'A fresh profile starts with the AI connection off')
      const connection = studio.connection = await page.evaluate(port => window.api.configureAutomation({ enabled: true, port }), port)
      assert.equal(connection.running, true)
      client = studio.client = new Client({ name: 'imagestudio-app-test', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(connection.url), { requestInit: { headers: { Authorization: `Bearer ${connection.token}` } } }))
      studio.tools = (await client.listTools()).tools
    }
  } catch (error) {
    await studio.close()
    throw error
  }
  const { page } = studio

  /** Calls a tool that has to succeed and returns its JSON result. */
  studio.call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args })
    assert.ok(!result.isError, `${name} ${JSON.stringify(args).slice(0, 300)}: ${JSON.stringify(result.content)}`)
    const text = result.content.find(item => item.type === 'text')?.text
    return text ? JSON.parse(text) : result
  }
  /** Calls a tool that has to be refused and returns the message; `pattern` is what it must say. */
  studio.refused = async (name, args = {}, pattern) => {
    const result = await client.callTool({ name, arguments: args })
    const text = result.content.find(item => item.type === 'text')?.text ?? ''
    assert.equal(result.isError, true, `${name} ${JSON.stringify(args).slice(0, 300)} should be refused, got: ${text.slice(0, 300)}`)
    if (pattern) assert.match(text, pattern, `${name} refusal`)
    return text
  }
  studio.raw = (name, args = {}) => client.callTool({ name, arguments: args })
  studio.mock = {
    calls: endpoint => app.evaluate((_electron, endpoint) => globalThis.__mock.calls.filter(call => !endpoint || call.endpoint === endpoint), endpoint),
    count: () => app.evaluate(() => globalThis.__mock.calls.length),
    since: mark => app.evaluate((_electron, mark) => globalThis.__mock.calls.slice(mark), mark),
    uploads: () => app.evaluate(() => globalThis.__mock.uploads),
    describe: url => app.evaluate((_electron, url) => globalThis.__mock.describe(url), url),
    /** The bytes of an uploaded or returned file. */
    file: async url => Buffer.from(await app.evaluate((_electron, url) => globalThis.__mock.bytes(url), url), 'base64'),
    cancelled: () => app.evaluate(() => globalThis.__mock.cancelled),
    hold: endpoint => app.evaluate((_electron, endpoint) => { globalThis.__mock.hold = endpoint }, endpoint),
    release: () => app.evaluate(() => globalThis.__mock.release()),
    held: () => app.evaluate(() => globalThis.__mock.held.length),
    failNext: (endpoint, detail) => app.evaluate((_electron, failure) => { globalThis.__mock.failure = failure }, { endpoint, detail }),
    setBilling: billing => app.evaluate((_electron, billing) => { Object.assign(globalThis.__mock.billing, billing) }, billing),
    billingRequests: () => app.evaluate(() => globalThis.__mock.billingRequests),
    blocked: () => app.evaluate(() => globalThis.__mock.blocked),
    /** The next save dialog answers with this path instead of opening. */
    saveDialog: filePath => app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => (filePath ? { canceled: false, filePath } : { canceled: true }) }, filePath),
  }
  /** Serves bytes from the loopback media server and returns their URL. */
  studio.serve = (name, data, type = 'image/png') => { mediaFiles.set(`/${name}`, { data, type }); return `http://127.0.0.1:${mediaServer.address().port}/${name}` }
  /** A fixture picture as a file in the disposable profile, outside the library. */
  studio.fixtureFile = async (name, options) => {
    const directory = join(profile.root, 'fixtures')
    await mkdir(directory, { recursive: true })
    const filePath = join(directory, name)
    await writeFile(filePath, await sceneImage(options))
    return filePath
  }
  /** The texts of a list that may still be appearing: waits for its first entry. */
  studio.texts = async locator => { await locator.first().waitFor(); return locator.allTextContents() }
  studio.button = (name, scope = page) => scope.getByRole('button', { name, exact: typeof name === 'string' })
  studio.editor = () => page.getByRole('dialog', { name: 'Bild bearbeiten', exact: true })
  studio.prompt = () => page.getByRole('textbox', { name: 'Bildbeschreibung', exact: true }).last()
  studio.sheet = section => page.getByRole('region', { name: SECTION_LABELS[section], exact: true })
  /** Opens a place through the one menu of the top bar, the way a person does. */
  studio.openFromMenu = async section => {
    await studio.button('Menü').click()
    await page.locator(`[role="menuitem"][data-studio-section="${section}"]`).click()
    // The menu leaves with a short transition; until then its entries are still in the document.
    await page.getByRole('menuitem').first().waitFor({ state: 'detached' })
    if (section !== 'library') await studio.sheet(section).waitFor()
  }
  /** Clicks an action that only shows while the pointer is over its card or row. */
  studio.clickOnHover = async locator => {
    await locator.hover({ force: true })
    await locator.click()
  }
  /** A search rests as a magnifier and opens into a field when it is clicked; this types into it. */
  studio.searchFor = async (field, text) => {
    if (!await field.isVisible()) await field.locator('xpath=ancestor::label').click()
    await field.fill(text)
  }
  /** Opens the search of the top bar together with its filters. */
  studio.openSearch = async () => {
    const field = page.getByRole('textbox', { name: 'Mediathek durchsuchen', exact: true })
    await field.locator('xpath=ancestor::label').click()
    await page.getByRole('group', { name: 'Eingrenzen', exact: true }).waitFor()
    return field
  }
  studio.closeSheet = async section => {
    await studio.sheet(section).getByRole('button', { name: 'Schließen', exact: true }).click()
    await studio.sheet(section).waitFor({ state: 'hidden' })
  }
  studio.openOptions = async () => {
    const toggle = page.getByTitle('Alle weiteren Einstellungen', { exact: true }).last()
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
    const drawer = page.getByRole('region', { name: 'Alle weiteren Einstellungen', exact: true }).last()
    await drawer.waitFor()
    return drawer
  }
  studio.closeOptions = async () => {
    const toggle = page.getByTitle('Alle weiteren Einstellungen', { exact: true }).last()
    if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click()
  }
  /**
   * Opens a mode with nothing left over from an earlier group: empty prompt, default options,
   * no style, no search, no open folder or project. `patch` sets what the group needs.
   */
  studio.freshComposer = async (mode, patch = {}) => {
    await studio.call('navigate', { target: 'close_panels' })
    await studio.call('navigate', { target: mode })
    await studio.call('gallery_filters', { clear: true })
    await studio.call('presets', { action: 'select', id: '' })
    const vector = (await studio.call('get_draft', { mode })).result === 'vector'
    const defaults = { prompt: '', references: [], collectionIds: [], imageCount: 1, thinkingLevel: 'medium', clearSeed: true, result: mode === 'logo' ? 'transparent' : 'image' }
    if (vector) await studio.call('update_draft', { mode, patch: { result: defaults.result } })
    return studio.call('update_draft', { mode, patch: { ...defaults, webSearch: false, imageSearch: false, videoUrl: '', pdfUrl: '', ...(mode === 'thumbnail' ? {} : { resolution: '1K', ...(mode === 'print' ? {} : { aspectRatio: '1:1' }) }), ...patch } })
  }
  /** Waits until the jobs stopped running and returns them in the order of `ids`; a failed job fails the check. */
  studio.finished = async ids => {
    for (let round = 0; round < 12; round++) {
      const status = await studio.call('wait_for_jobs', { ids, timeoutMs: 20000 })
      if (!status.completed) continue
      for (const job of status.jobs) assert.equal(job.status, 'completed', `Job ${job.id} (${job.prompt}): ${job.error ?? job.status}`)
      assert.deepEqual(status.dropped, [], 'Every announced file arrived')
      return ids.map(id => status.jobs.find(job => job.id === id))
    }
    throw new Error(`Jobs did not finish: ${ids.join(', ')}`)
  }
  studio.image = async id => {
    const { jobs } = await studio.call('get_status', { ids: [id] })
    return jobs[0]
  }
  /** Gallery ids that were added while `action` ran, newest first, including building blocks. */
  studio.added = async (action, { count = 1, timeoutMs = 15000 } = {}) => {
    const listing = () => studio.call('list_images', { includeBuildingBlocks: true, limit: 200 })
    const before = new Set((await listing()).images.map(image => image.id))
    await action()
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const fresh = (await listing()).images.filter(image => !before.has(image.id))
      if (fresh.length >= count) return fresh.map(image => image.id)
      if (Date.now() > deadline) throw new Error(`Expected ${count} new gallery entries, found ${fresh.length}`)
      await page.waitForTimeout(60)
    }
  }
  /**
   * Where something on the picture of the editor is on screen, once the frame has come to rest.
   * A tool panel turns the frame away until the pointer is over the stage, so it goes there first.
   */
  studio.onPicture = async (locator = studio.editor().locator('[data-tilt]')) => {
    const stage = await studio.editor().getByRole('main').boundingBox()
    await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height - 4)
    let box = await locator.boundingBox()
    for (let round = 0; round < 40; round++) {
      await page.waitForTimeout(90)
      const next = await locator.boundingBox()
      const settled = ['x', 'y', 'width', 'height'].every(key => Math.abs(next[key] - box[key]) < 0.05)
      box = next
      if (settled) break
    }
    return { ...box, at: (x, y) => [box.x + x * box.width, box.y + y * box.height] }
  }
  /** A screenshot for the product owner, taken only when IMAGESTUDIO_TEST_SHOTS names a directory. */
  studio.shot = async name => {
    if (!process.env.IMAGESTUDIO_TEST_SHOTS) return
    await mkdir(process.env.IMAGESTUDIO_TEST_SHOTS, { recursive: true })
    await page.waitForTimeout(700)
    await page.screenshot({ path: join(process.env.IMAGESTUDIO_TEST_SHOTS, `final-${name}.png`) })
  }
  /** Polls a condition that depends on app state reaching the other interface. */
  studio.eventually = async (read, accept, message, timeoutMs = 10000) => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const value = await read()
      if (accept(value)) return value
      if (Date.now() > deadline) throw new Error(`${message}; last value: ${JSON.stringify(value)?.slice(0, 400)}`)
      await page.waitForTimeout(80)
    }
  }
  /** Runs a check that provokes errors on purpose; console errors matching `pattern` are part of it. */
  studio.expectingErrors = async (pattern, action) => {
    tolerated.push(pattern)
    try { return await action() } finally {
      await page.waitForTimeout(100)
      tolerated.splice(tolerated.indexOf(pattern), 1)
    }
  }
  /** No uncaught page error, no error-level console message and no refused outbound request so far. */
  studio.assertClean = async label => {
    assert.deepEqual(problems, [], `${label}: page errors or error-level console messages`)
    assert.deepEqual(await studio.mock.blocked(), [], `${label}: outbound requests`)
  }
  studio.step = async (name, run) => {
    const started = Date.now()
    try {
      await run()
    } catch (error) {
      const shot = join(tmpdir(), `imagestudio-failed-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`)
      await page.screenshot({ path: shot }).catch(() => {})
      console.error(`FAIL ${name}\n  screenshot: ${shot}${problems.length ? `\n  page problems:\n    ${problems.join('\n    ')}` : ''}`)
      throw error
    }
    await studio.assertClean(name)
    console.log(`PASS ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
  }
  return studio
}
