import type { NormalSigns } from '../../lib/depth-maps'
import { logger } from '../../lib/logger'
import { DEPTH_FRAGMENT_SHADER, DEPTH_VERTEX_SHADER, DEPTH_VIEWS, type DepthView } from './DepthShaders'

/** An error whose message is the German text shown on the stage. */
export class DepthStageError extends Error {}

export type DepthPixels = HTMLImageElement | HTMLCanvasElement

/** Everything the stage draws from. Kept on the CPU so a restored context can be filled again. */
export interface DepthTextures {
  color: DepthPixels
  colorWidth: number
  colorHeight: number
  /** Two floats per pixel: nearness (1 near … 0 far) and sky (0 or 1). */
  depth: Float32Array
  depthWidth: number
  depthHeight: number
  normals: DepthPixels | Uint8Array
  normalsWidth: number
  normalsHeight: number
  normalSigns: NormalSigns
  rawDepth: DepthPixels
}

/** One look of the stage. Positions are picture coordinates (0 … 1, origin top left). */
export interface DepthFrame {
  view: DepthView
  /** Displacement of the nearest surface against the farthest, in picture coordinates. */
  shift: [number, number]
  zoom: number
  /** x, y in picture coordinates; z as height above the farthest surface, in picture heights. */
  light: [number, number, number]
  /** Linear RGB. */
  lightColor: [number, number, number]
  /** Linear share of the picture's own lighting that stays. */
  ambient: number
  /** Nearness that is in focus. */
  focus: number
  /** Largest blur radius as a share of the picture height. */
  blur: number
}

const UNIFORMS = [
  'uColor', 'uDepth', 'uNormals', 'uRawDepth', 'uView', 'uAspect', 'uOutputSize', 'uDepthTexel', 'uGuardTexel',
  'uShift', 'uZoom', 'uLight', 'uLightColor', 'uAmbient', 'uNormalSign',
  'uFocus', 'uBlurPx', 'uBaseLod', 'uTapLod', 'uTaps',
] as const
type UniformName = (typeof UNIFORMS)[number]

const DISPLAY_TAPS = 96
const CAPTURE_TAPS = 192
// A full-resolution capture shades up to 16 million pixels with a hundred
// lookups each. Drawn as one call it can outlast the GPU watchdog of a weak
// device; drawn in strips every call stays short.
const CAPTURE_STRIPS = 16

interface Resources {
  program: WebGLProgram
  vertexArray: WebGLVertexArrayObject
  uniforms: Record<UniformName, WebGLUniformLocation | null>
  color: WebGLTexture
  depth: WebGLTexture
  normals: WebGLTexture
  rawDepth: WebGLTexture
}

/**
 * Draws the depth stage with raw WebGL2. The renderer owns its canvas: a
 * released context cannot be reused, so every instance starts with a fresh one.
 */
export class DepthRenderer {
  readonly canvas: HTMLCanvasElement
  /** Largest edge a texture or a capture may have on this device, at most 4096. */
  readonly maxEdge: number
  private readonly gl: WebGL2RenderingContext
  private resources: Resources | null = null
  private textures: DepthTextures | null = null

  constructor(private readonly onContextChange: (available: boolean) => void) {
    this.canvas = document.createElement('canvas')
    this.canvas.style.cssText = 'display:block;width:100%;height:100%'
    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    if (!gl) throw new DepthStageError('Diese Ansicht braucht WebGL 2. Auf diesem Gerät steht es nicht zur Verfügung.')
    this.gl = gl
    this.maxEdge = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number)
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost)
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored)
    try {
      this.resources = this.createResources()
    } catch (error) {
      this.dispose()
      throw error
    }
  }

  get ready(): boolean {
    return this.resources !== null && this.textures !== null
  }

  setTextures(textures: DepthTextures): void {
    this.textures = textures
    if (this.resources) this.upload(this.resources, textures)
  }

  /** Replaces the picture, for example with its full resolution before a capture. */
  setColor(color: DepthPixels, width: number, height: number): void {
    if (!this.textures) return
    this.textures = { ...this.textures, color, colorWidth: width, colorHeight: height }
    if (this.resources) this.uploadColor(this.resources, this.textures)
  }

  resize(width: number, height: number): void {
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
  }

  draw(frame: DepthFrame): void {
    this.render(frame, DISPLAY_TAPS, 1)
  }

  /** Renders the frame at the given size, returns it as a PNG and goes back to the display size. */
  capture(frame: DepthFrame, width: number, height: number): Promise<Blob> {
    if (!this.ready) return Promise.reject(new Error('The depth stage has no WebGL context to capture from'))
    const displayWidth = this.canvas.width
    const displayHeight = this.canvas.height
    this.resize(width, height)
    this.render(frame, CAPTURE_TAPS, CAPTURE_STRIPS)
    const lost = this.gl.isContextLost()
    // The canvas is copied when toBlob is called; only the encoding happens later.
    const encoded = new Promise<Blob>((resolve, reject) => {
      if (lost) reject(new Error('The WebGL context was lost while capturing'))
      else this.canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The canvas could not be encoded as PNG'))), 'image/png')
    })
    this.resize(displayWidth, displayHeight)
    this.render(frame, DISPLAY_TAPS, 1)
    return encoded
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost)
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored)
    const { gl, resources } = this
    if (resources) {
      gl.deleteTexture(resources.color)
      gl.deleteTexture(resources.depth)
      gl.deleteTexture(resources.normals)
      gl.deleteTexture(resources.rawDepth)
      gl.deleteVertexArray(resources.vertexArray)
      gl.deleteProgram(resources.program)
    }
    this.resources = null
    this.textures = null
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    this.canvas.remove()
  }

  private readonly handleContextLost = (event: Event): void => {
    // Without this the browser never restores the context.
    event.preventDefault()
    this.resources = null
    this.onContextChange(false)
  }

  private readonly handleContextRestored = (): void => {
    try {
      this.resources = this.createResources()
      if (this.textures) this.upload(this.resources, this.textures)
      this.onContextChange(true)
    } catch (error) {
      this.resources = null
      logger.error('DepthStage', 'Restoring the WebGL context failed', error)
    }
  }

  private createResources(): Resources {
    const { gl } = this
    const program = gl.createProgram()
    const vertex = this.compile(gl.VERTEX_SHADER, DEPTH_VERTEX_SHADER)
    const fragment = this.compile(gl.FRAGMENT_SHADER, DEPTH_FRAGMENT_SHADER)
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    gl.deleteShader(vertex)
    gl.deleteShader(fragment)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Depth stage program failed to link: ${gl.getProgramInfoLog(program) ?? 'no log'}`)
    }
    const uniforms = Object.fromEntries(UNIFORMS.map(name => [name, gl.getUniformLocation(program, name)])) as Resources['uniforms']
    gl.useProgram(program)
    gl.uniform1i(uniforms.uColor, 0)
    gl.uniform1i(uniforms.uDepth, 1)
    gl.uniform1i(uniforms.uNormals, 2)
    gl.uniform1i(uniforms.uRawDepth, 3)
    return {
      program,
      vertexArray: gl.createVertexArray(),
      uniforms,
      color: gl.createTexture(),
      depth: gl.createTexture(),
      normals: gl.createTexture(),
      rawDepth: gl.createTexture(),
    }
  }

  private compile(type: number, source: string): WebGLShader {
    const { gl } = this
    const shader = gl.createShader(type)
    if (!shader) throw new Error('The WebGL context refused to create a shader')
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(`Depth stage shader failed to compile: ${gl.getShaderInfoLog(shader) ?? 'no log'}`)
    }
    return shader
  }

  private upload(resources: Resources, textures: DepthTextures): void {
    const { gl } = this
    this.uploadColor(resources, textures)

    // Maps are data: a colour profile must not touch their values.
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)

    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, resources.depth)
    // 32-bit floats filter linearly only with the extension; half floats always do.
    const depthFormat = gl.getExtension('OES_texture_float_linear') ? gl.RG32F : gl.RG16F
    gl.texImage2D(gl.TEXTURE_2D, 0, depthFormat, textures.depthWidth, textures.depthHeight, 0, gl.RG, gl.FLOAT, textures.depth)
    this.sampling(gl.LINEAR, gl.LINEAR)

    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, resources.normals)
    if (textures.normals instanceof Uint8Array) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, textures.normalsWidth, textures.normalsHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, textures.normals)
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, textures.normals)
    }
    this.sampling(gl.LINEAR, gl.LINEAR)

    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, resources.rawDepth)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, textures.rawDepth)
    // Blending two depth colours would show a depth that is not in the map.
    this.sampling(gl.NEAREST, gl.NEAREST)

    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL)
  }

  private uploadColor(resources: Resources, textures: DepthTextures): void {
    const { gl } = this
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, resources.color)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, textures.color)
    gl.generateMipmap(gl.TEXTURE_2D)
    this.sampling(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR)
  }

  private sampling(minify: number, magnify: number): void {
    const { gl } = this
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minify)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magnify)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  private render(frame: DepthFrame, taps: number, strips: number): void {
    const { gl, resources, textures } = this
    if (!resources || !textures) return
    const width = gl.drawingBufferWidth
    const height = gl.drawingBufferHeight
    const u = resources.uniforms
    const blurPx = frame.blur * height

    gl.viewport(0, 0, width, height)
    gl.disable(gl.BLEND)
    gl.disable(gl.SCISSOR_TEST)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(resources.program)
    gl.bindVertexArray(resources.vertexArray)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, resources.color)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, resources.depth)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, resources.normals)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, resources.rawDepth)

    gl.uniform1i(u.uView, DEPTH_VIEWS.indexOf(frame.view))
    gl.uniform1f(u.uAspect, textures.colorWidth / textures.colorHeight)
    gl.uniform2f(u.uOutputSize, width, height)
    gl.uniform2f(u.uDepthTexel, 1 / textures.depthWidth, 1 / textures.depthHeight)
    gl.uniform2f(
      u.uGuardTexel,
      Math.max(1.5 / textures.depthWidth, 2 / textures.colorWidth),
      Math.max(1.5 / textures.depthHeight, 2 / textures.colorHeight),
    )
    gl.uniform2f(u.uShift, frame.shift[0], frame.shift[1])
    gl.uniform1f(u.uZoom, frame.zoom)
    gl.uniform3f(u.uLight, frame.light[0], frame.light[1], frame.light[2])
    gl.uniform3f(u.uLightColor, frame.lightColor[0], frame.lightColor[1], frame.lightColor[2])
    gl.uniform1f(u.uAmbient, frame.ambient)
    gl.uniform2f(u.uNormalSign, textures.normalSigns.x, textures.normalSigns.y)
    gl.uniform1f(u.uFocus, frame.focus)
    gl.uniform1f(u.uBlurPx, blurPx)
    gl.uniform1f(u.uBaseLod, Math.log2(textures.colorHeight / height))
    // Each tap stands for an equal share of the blur disc. Reading it one mip
    // level below that share lets neighbouring taps overlap into a smooth disc
    // without the blocks of a coarser level.
    gl.uniform1f(u.uTapLod, Math.max(0, 0.5 * Math.log2(Math.max(1, (Math.PI * blurPx * blurPx) / taps)) - 1))
    gl.uniform1i(u.uTaps, taps)

    if (strips === 1) {
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      return
    }
    gl.enable(gl.SCISSOR_TEST)
    for (let strip = 0; strip < strips; strip++) {
      const from = Math.floor((height * strip) / strips)
      const to = Math.floor((height * (strip + 1)) / strips)
      gl.scissor(0, from, width, to - from)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.flush()
    }
    gl.disable(gl.SCISSOR_TEST)
  }
}
