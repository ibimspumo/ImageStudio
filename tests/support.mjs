import { after } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Swaps every import matching `filter` for inline source. */
export function replace(filter, contents) {
  const namespace = `replaced-${filter.source}`
  return {
    name: namespace,
    setup(builder) {
      builder.onResolve({ filter }, args => ({ path: args.path, namespace }))
      builder.onLoad({ filter: /.*/, namespace }, () => ({ contents, resolveDir: process.cwd() }))
    },
  }
}

/** The fal client, routed to `globalThis.falMock` so no test can reach the paid provider. */
export const falClient = replace(/^@fal-ai\/client$/, `export const fal = {
  config() {},
  storage: { upload: blob => globalThis.falMock.upload(blob) },
  subscribe: (endpoint, options) => globalThis.falMock.subscribe(endpoint, options),
  queue: { cancel: (endpoint, options) => globalThis.falMock.cancel(endpoint, options) },
}`)

/** The gallery directory, routed to `globalThis.testImagesDirectory` instead of the user's profile. */
export const imageStore = replace(/\/image-store$/, 'export function getImagesDir() { return globalThis.testImagesDirectory }')

/**
 * Bundles TypeScript sources of the app into a disposable ES module and imports it.
 * The directory sits inside node_modules so the bundle resolves the repo's packages.
 */
export async function bundle(name, source, plugins = []) {
  const directory = await mkdtemp(join(process.cwd(), 'node_modules', `.${name}-tests-`))
  after(() => rm(directory, { recursive: true, force: true }))
  const outfile = join(directory, 'bundle.mjs')
  await build({
    stdin: { contents: source, resolveDir: process.cwd(), loader: 'ts' },
    outfile, bundle: true, packages: 'external', platform: 'node', format: 'esm', logLevel: 'silent', plugins,
  })
  return { module: await import(pathToFileURL(outfile).href), directory }
}
