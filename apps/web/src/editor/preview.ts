// Live WebGL2 preview of the generated GLSL fragment shader. The renderer
// owns sphere, plane, and box meshes, a camera, and the compiled program;
// syncPreview() is called after every model update so graph edits appear on
// the next frame.

type Vec3 = readonly [number, number, number]
type PreviewMesh = 'sphere' | 'plane' | 'box'

interface PreviewCamera {
  yaw: number
  pitch: number
  distance: number
}

const CAMERA_KEY = 'hlsl-editor:preview-camera:v1'
const PITCH_LIMIT = 1.25
const MIN_DISTANCE = 1.8
const MAX_DISTANCE = 8

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function defaultCamera(mesh: PreviewMesh): PreviewCamera {
  if (mesh === 'plane') {
    // Look straight at the quad so its UV grid is easy to inspect.
    return { yaw: 0, pitch: 0, distance: 3.25 }
  }
  if (mesh === 'box') {
    // Three-quarter view shows the top and two sides.
    return { yaw: 0.72, pitch: 0.3, distance: 3.25 }
  }
  return { yaw: 0.55, pitch: 0.16, distance: 3.25 }
}

function parseCamera(raw: unknown): PreviewCamera | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  if (!('yaw' in raw) || !('pitch' in raw) || !('distance' in raw)) {
    return null
  }
  if (
    typeof raw.yaw !== 'number' ||
    !Number.isFinite(raw.yaw) ||
    typeof raw.pitch !== 'number' ||
    !Number.isFinite(raw.pitch) ||
    typeof raw.distance !== 'number' ||
    !Number.isFinite(raw.distance)
  ) {
    return null
  }
  return {
    yaw: raw.yaw,
    pitch: clamp(raw.pitch, -PITCH_LIMIT, PITCH_LIMIT),
    distance: clamp(raw.distance, MIN_DISTANCE, MAX_DISTANCE),
  }
}

function loadCamera(): PreviewCamera | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null
    }
    const raw = localStorage.getItem(CAMERA_KEY)
    if (raw === null) {
      return null
    }
    return parseCamera(JSON.parse(raw))
  } catch {
    return null
  }
}

function saveCamera(camera: PreviewCamera): void {
  try {
    if (typeof localStorage === 'undefined') {
      return
    }
    localStorage.setItem(CAMERA_KEY, JSON.stringify({ version: 1, ...camera }))
  } catch {
    // A blocked storage area must not break orbiting or zooming.
  }
}

const VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;

uniform mat4 uProjection;
uniform mat4 uView;

out vec2 vUv;
out vec3 vWorldNormal;
out vec3 vWorldPosition;

void main() {
  vUv = aUv;
  vWorldNormal = normalize(aNormal);
  vWorldPosition = aPosition;
  gl_Position = uProjection * uView * vec4(aPosition, 1.0);
}
`

const IDENTITY = new Float32Array([
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
])

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / length, v[1] / length, v[2] / length]
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

// Column-major perspective matrix, ready for uniformMatrix4fv(false).
function perspective(
  fovy: number,
  aspect: number,
  near: number,
  far: number,
): Float32Array {
  const f = 1 / Math.tan(fovy / 2)
  const nf = 1 / (near - far)
  const out = new Float32Array(16)
  out[0] = f / aspect
  out[5] = f
  out[10] = (far + near) * nf
  out[11] = -1
  out[14] = 2 * far * near * nf
  return out
}

// Column-major look-at matrix, ready for uniformMatrix4fv(false).
function lookAt(eye: Vec3, center: Vec3, up: Vec3): Float32Array {
  const z = normalize(subtract(eye, center))
  const x = normalize(cross(up, z))
  const y = cross(z, x)
  const out = new Float32Array(16)
  out[0] = x[0]
  out[1] = y[0]
  out[2] = z[0]
  out[3] = 0
  out[4] = x[1]
  out[5] = y[1]
  out[6] = z[1]
  out[7] = 0
  out[8] = x[2]
  out[9] = y[2]
  out[10] = z[2]
  out[11] = 0
  out[12] = -dot(x, eye)
  out[13] = -dot(y, eye)
  out[14] = -dot(z, eye)
  out[15] = 1
  return out
}

interface MeshData {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  indices: Uint16Array
}

function createSphere(segments = 64, rings = 48): MeshData {
  const positions: Array<number> = []
  const normals: Array<number> = []
  const uvs: Array<number> = []
  const indices: Array<number> = []

  for (let y = 0; y <= rings; y += 1) {
    const v = y / rings
    const phi = v * Math.PI
    for (let x = 0; x <= segments; x += 1) {
      const u = x / segments
      const theta = u * Math.PI * 2
      const px = Math.sin(phi) * Math.cos(theta)
      const py = Math.cos(phi)
      const pz = Math.sin(phi) * Math.sin(theta)
      positions.push(px, py, pz)
      normals.push(px, py, pz)
      uvs.push(u, 1 - v)
    }
  }

  for (let y = 0; y < rings; y += 1) {
    for (let x = 0; x < segments; x += 1) {
      const a = y * (segments + 1) + x
      const b = a + segments + 1
      indices.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  }
}

// A flat quad facing +Z. Linear UVs preserve the 2D grid instead of wrapping
// it around a sphere, which is what tiling and texture examples need.
function createPlane(halfSize = 0.95): MeshData {
  return {
    positions: new Float32Array([
      -halfSize,
      -halfSize,
      0,
      halfSize,
      -halfSize,
      0,
      halfSize,
      halfSize,
      0,
      -halfSize,
      halfSize,
      0,
    ]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
  }
}

// Six independent quads keep the normals flat so each cube face catches the
// light differently. Every face gets a full 0..1 UV tile.
function createBox(halfSize = 0.68): MeshData {
  const h = halfSize
  const faces: ReadonlyArray<{
    normal: Vec3
    corners: ReadonlyArray<Vec3>
  }> = [
    {
      normal: [0, 0, 1],
      corners: [
        [-h, -h, h],
        [h, -h, h],
        [h, h, h],
        [-h, h, h],
      ],
    },
    {
      normal: [0, 0, -1],
      corners: [
        [h, -h, -h],
        [-h, -h, -h],
        [-h, h, -h],
        [h, h, -h],
      ],
    },
    {
      normal: [1, 0, 0],
      corners: [
        [h, -h, h],
        [h, -h, -h],
        [h, h, -h],
        [h, h, h],
      ],
    },
    {
      normal: [-1, 0, 0],
      corners: [
        [-h, -h, -h],
        [-h, -h, h],
        [-h, h, h],
        [-h, h, -h],
      ],
    },
    {
      normal: [0, 1, 0],
      corners: [
        [-h, h, h],
        [h, h, h],
        [h, h, -h],
        [-h, h, -h],
      ],
    },
    {
      normal: [0, -1, 0],
      corners: [
        [-h, -h, -h],
        [h, -h, -h],
        [h, -h, h],
        [-h, -h, h],
      ],
    },
  ]

  const positions: Array<number> = []
  const normals: Array<number> = []
  const uvs: Array<number> = []
  const indices: Array<number> = []
  for (const face of faces) {
    const base = positions.length / 3
    for (const corner of face.corners) {
      positions.push(corner[0], corner[1], corner[2])
      normals.push(face.normal[0], face.normal[1], face.normal[2])
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1)
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  }
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | string {
  const shader = gl.createShader(type)
  if (shader === null) {
    return 'Could not allocate a shader.'
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'Unknown shader compile error.'
    gl.deleteShader(shader)
    return log.trim()
  }
  return shader
}

function previewErrorElement(): HTMLElement | null {
  return document.getElementById('preview-error')
}

function showPreviewError(message: string | null): void {
  const element = previewErrorElement()
  if (element === null) {
    if (message !== null) {
      console.warn(`[preview] ${message}`)
    }
    return
  }
  element.textContent = message ?? ''
  element.classList.toggle('visible', message !== null && message !== '')
}

interface SamplerBinding {
  location: WebGLUniformLocation
  unit: number
  cube: boolean
}

interface MeshResources {
  vao: WebGLVertexArrayObject
  indexCount: number
}

export class PreviewRenderer {
  readonly canvas: HTMLCanvasElement

  private readonly gl: WebGL2RenderingContext
  private readonly meshes: Record<PreviewMesh, MeshResources>
  private readonly uniformLocations = new Map<string, WebGLUniformLocation>()
  private readonly samplers = new Map<string, SamplerBinding>()
  private readonly checker: WebGLTexture
  private readonly cube: WebGLTexture
  private readonly start = performance.now()
  private program: WebGLProgram | null = null
  private lastCode = ''
  private activeMesh: PreviewMesh = 'sphere'
  private disposed = false
  private raf = 0
  private yaw = 0.55
  private pitch = 0.16
  private distance = 3.25
  private dragging = false
  private lastPointerX = 0
  private lastPointerY = 0
  private saveTimer: number | null = null

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: true,
      premultipliedAlpha: false,
    })
    if (gl === null) {
      throw new Error('WebGL2 is not available in this browser.')
    }
    this.gl = gl

    gl.disable(gl.CULL_FACE)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)

    this.meshes = {
      sphere: this.createMeshResources(createSphere()),
      plane: this.createMeshResources(createPlane()),
      box: this.createMeshResources(createBox()),
    }
    this.checker = this.createCheckerTexture()
    this.cube = this.createCubeTexture()

    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerUp)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })

    this.raf = requestAnimationFrame(this.frame)
  }

  setMesh(mesh: PreviewMesh): void {
    if (mesh === this.activeMesh) {
      return
    }
    this.activeMesh = mesh
    this.setCamera(defaultCamera(mesh))
  }

  setCamera(camera: PreviewCamera): void {
    this.yaw = camera.yaw
    this.pitch = clamp(camera.pitch, -PITCH_LIMIT, PITCH_LIMIT)
    this.distance = clamp(camera.distance, MIN_DISTANCE, MAX_DISTANCE)
    this.persistCamera()
  }

  private currentCamera(): PreviewCamera {
    return {
      yaw: this.yaw,
      pitch: this.pitch,
      distance: this.distance,
    }
  }

  private persistCamera(): void {
    saveCamera(this.currentCamera())
  }

  private scheduleCameraSave(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer)
    }
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null
      this.persistCamera()
    }, 200)
  }

  setShader(code: string): void {
    if (code === this.lastCode) {
      return
    }
    this.lastCode = code
    const program = this.compile(code)
    if (program === null) {
      return
    }
    const previous = this.program
    this.program = program
    if (previous !== null) {
      this.gl.deleteProgram(previous)
    }
    this.installProgram(program)
    showPreviewError(null)
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    cancelAnimationFrame(this.raf)
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    this.persistCamera()
    const gl = this.gl
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointermove', this.onPointerMove)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointercancel', this.onPointerUp)
    this.canvas.removeEventListener('wheel', this.onWheel)
    if (this.program !== null) {
      gl.deleteProgram(this.program)
      this.program = null
    }
    for (const mesh of Object.values(this.meshes)) {
      gl.deleteVertexArray(mesh.vao)
    }
    gl.deleteTexture(this.checker)
    gl.deleteTexture(this.cube)
  }

  private createMeshResources(mesh: MeshData): MeshResources {
    return {
      vao: this.createVao(mesh),
      indexCount: mesh.indices.length,
    }
  }

  private createVao(mesh: MeshData): WebGLVertexArrayObject {
    const gl = this.gl
    const vao = gl.createVertexArray()
    if (vao === null) {
      throw new Error('Could not allocate a vertex array.')
    }
    gl.bindVertexArray(vao)

    const buffers: Array<[Float32Array, number, number]> = [
      [mesh.positions, 0, 3],
      [mesh.normals, 1, 3],
      [mesh.uvs, 2, 2],
    ]
    for (const [data, location, size] of buffers) {
      const buffer = gl.createBuffer()
      if (buffer === null) {
        throw new Error('Could not allocate a vertex buffer.')
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0)
    }

    const indexBuffer = gl.createBuffer()
    if (indexBuffer === null) {
      throw new Error('Could not allocate an index buffer.')
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW)
    gl.bindVertexArray(null)
    return vao
  }

  private createCheckerTexture(): WebGLTexture {
    const gl = this.gl
    const size = 64
    const cell = 8
    const data = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const light = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0
        const value = light ? 214 : 92
        const offset = (y * size + x) * 4
        data[offset] = value
        data[offset + 1] = value
        data[offset + 2] = value
        data[offset + 3] = 255
      }
    }
    const texture = gl.createTexture()
    if (texture === null) {
      throw new Error('Could not allocate a texture.')
    }
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      size,
      size,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data,
    )
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR,
    )
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
    return texture
  }

  private createCubeTexture(): WebGLTexture {
    const gl = this.gl
    const texture = gl.createTexture()
    if (texture === null) {
      throw new Error('Could not allocate a cubemap.')
    }
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture)
    const faces: ReadonlyArray<readonly [number, number, number, number]> = [
      [58, 74, 96, 255],
      [96, 74, 58, 255],
      [72, 92, 74, 255],
      [92, 72, 92, 255],
      [40, 44, 52, 255],
      [124, 132, 144, 255],
    ]
    for (let i = 0; i < faces.length; i += 1) {
      const face = faces[i] ?? [0, 0, 0, 255]
      gl.texImage2D(
        gl.TEXTURE_CUBE_MAP_POSITIVE_X + i,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array(face),
      )
    }
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
    return texture
  }

  private compile(fragmentSource: string): WebGLProgram | null {
    const gl = this.gl
    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
    if (typeof vertex === 'string') {
      showPreviewError(`Vertex shader error:\n${vertex}`)
      return null
    }
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource)
    if (typeof fragment === 'string') {
      gl.deleteShader(vertex)
      showPreviewError(`GLSL compile error:\n${fragment}`)
      return null
    }
    const program = gl.createProgram()
    if (program === null) {
      gl.deleteShader(vertex)
      gl.deleteShader(fragment)
      showPreviewError('Could not allocate a WebGL program.')
      return null
    }
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    gl.deleteShader(vertex)
    gl.deleteShader(fragment)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? 'Unknown link error.'
      gl.deleteProgram(program)
      showPreviewError(`GLSL link error:\n${log.trim()}`)
      return null
    }
    return program
  }

  private installProgram(program: WebGLProgram): void {
    const gl = this.gl
    this.uniformLocations.clear()
    this.samplers.clear()
    gl.useProgram(program)

    const count = Number(gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS))
    let unit = 0
    const maxUnits = Number(
      gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS),
    )
    for (let i = 0; i < count; i += 1) {
      const info = gl.getActiveUniform(program, i)
      if (info === null) {
        continue
      }
      const name = info.name.replace(/\[0\]$/, '')
      const location = gl.getUniformLocation(program, info.name)
      if (location === null) {
        continue
      }
      const cube = info.type === gl.SAMPLER_CUBE
      if (info.type === gl.SAMPLER_2D || cube) {
        if (unit >= maxUnits) {
          continue
        }
        this.samplers.set(name, { location, unit, cube })
        gl.uniform1i(location, unit)
        unit += 1
      } else {
        this.uniformLocations.set(name, location)
      }
    }
  }

  private frame = (): void => {
    if (this.disposed) {
      return
    }
    this.render()
    this.raf = requestAnimationFrame(this.frame)
  }

  private render(): void {
    const gl = this.gl
    const width = Math.round(
      this.canvas.clientWidth * Math.min(window.devicePixelRatio || 1, 2),
    )
    const height = Math.round(
      this.canvas.clientHeight * Math.min(window.devicePixelRatio || 1, 2),
    )
    if (width <= 0 || height <= 0) {
      return
    }
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    gl.viewport(0, 0, width, height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    const program = this.program
    if (program === null) {
      return
    }

    const eyeHeight = Math.sin(this.pitch) * this.distance
    const eyeRadius = Math.cos(this.pitch) * this.distance
    const eye: Vec3 = [
      Math.sin(this.yaw) * eyeRadius,
      eyeHeight,
      Math.cos(this.yaw) * eyeRadius,
    ]
    const projection = perspective(
      (38 * Math.PI) / 180,
      width / height,
      0.1,
      50,
    )
    const view = lookAt(eye, [0, 0, 0], [0, 1, 0])

    gl.useProgram(program)
    this.setMatrix('uProjection', projection)
    this.setMatrix('uView', view)
    this.setMatrix('uWorldToObject', IDENTITY)
    this.setVec3('uCameraPosition', eye)
    // Kept for graphs saved before the per-fragment camera/normal ABI.
    this.setVec3('uCameraDirection', normalize([-eye[0], -eye[1], -eye[2]]))
    this.setVec3('uNormalVector', [0, 0, 1])
    this.setVec3('uMainLightDirection', normalize([0.45, 0.8, 0.55]))
    this.setFloat('uTime', (performance.now() - this.start) / 1000)

    for (const sampler of this.samplers.values()) {
      gl.activeTexture(gl.TEXTURE0 + sampler.unit)
      gl.bindTexture(
        sampler.cube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D,
        sampler.cube ? this.cube : this.checker,
      )
    }

    gl.bindVertexArray(this.meshes[this.activeMesh].vao)
    gl.drawElements(
      gl.TRIANGLES,
      this.meshes[this.activeMesh].indexCount,
      gl.UNSIGNED_SHORT,
      0,
    )
    gl.bindVertexArray(null)
  }

  private setMatrix(name: string, value: Float32Array): void {
    const location = this.uniformLocations.get(name)
    if (location !== undefined) {
      this.gl.uniformMatrix4fv(location, false, value)
    }
  }

  private setVec3(
    name: string,
    value: readonly [number, number, number],
  ): void {
    const location = this.uniformLocations.get(name)
    if (location !== undefined) {
      this.gl.uniform3f(location, value[0], value[1], value[2])
    }
  }

  private setFloat(name: string, value: number): void {
    const location = this.uniformLocations.get(name)
    if (location !== undefined) {
      this.gl.uniform1f(location, value)
    }
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return
    }
    this.dragging = true
    this.lastPointerX = event.clientX
    this.lastPointerY = event.clientY
    this.canvas.setPointerCapture(event.pointerId)
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.dragging) {
      return
    }
    const dx = event.clientX - this.lastPointerX
    const dy = event.clientY - this.lastPointerY
    this.lastPointerX = event.clientX
    this.lastPointerY = event.clientY
    this.yaw -= dx * 0.009
    this.pitch = clamp(this.pitch + dy * 0.009, -PITCH_LIMIT, PITCH_LIMIT)
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    const wasDragging = this.dragging
    this.dragging = false
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId)
    }
    if (wasDragging) {
      this.persistCamera()
    }
  }

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault()
    this.distance = Math.max(
      MIN_DISTANCE,
      Math.min(MAX_DISTANCE, this.distance * Math.exp(event.deltaY * 0.001)),
    )
    this.scheduleCameraSave()
  }
}

let renderer: PreviewRenderer | null = null
let pendingCode: string | null = null
let pendingMesh: PreviewMesh = 'sphere'
let scheduled = false
let enabled = false

/** Called by the browser entry point; tests render the view without a GPU. */
export function enablePreview(): void {
  enabled = true
}

function applyPending(): void {
  scheduled = false
  const canvas = document.getElementById('preview-canvas')
  if (!(canvas instanceof HTMLCanvasElement)) {
    return
  }
  if (renderer === null || renderer.canvas !== canvas) {
    renderer?.dispose()
    const initialCamera = loadCamera()
    try {
      renderer = new PreviewRenderer(canvas)
    } catch (error) {
      renderer = null
      showPreviewError(error instanceof Error ? error.message : String(error))
      return
    }
    renderer.setMesh(pendingMesh)
    if (initialCamera !== null) {
      renderer.setCamera(initialCamera)
    }
  } else {
    renderer.setMesh(pendingMesh)
  }
  if (pendingCode !== null) {
    renderer.setShader(pendingCode)
  }
}

/**
 * Push a freshly generated GLSL fragment shader into the live viewport.
 * `null` keeps the last good program (used while the graph is invalid), so a
 * temporary error does not blank the preview.
 */
export function syncPreview(
  code: string | null,
  mesh: PreviewMesh = 'sphere',
): void {
  if (!enabled) {
    return
  }
  pendingCode = code
  pendingMesh = mesh
  if (scheduled) {
    return
  }
  scheduled = true
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(applyPending)
  } else {
    applyPending()
  }
}
