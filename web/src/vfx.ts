import * as THREE from 'three'

export interface VfxCaps {
  car: number
  lampPool: number
  hydrant: number
  spark: number
  water: number
  smoke: number
  skid: number
  tracer: number
}

export interface VfxHandle {
  lampPoolMesh: THREE.InstancedMesh
  carHeadlightConePool: THREE.InstancedMesh
  carBlobPool: THREE.InstancedMesh
  puddlePool: THREE.InstancedMesh
  skidPool: THREE.InstancedMesh
  sparkPool: THREE.InstancedMesh
  woodChipPool?: THREE.InstancedMesh
  waterPool: THREE.InstancedMesh
  smokePool: THREE.InstancedMesh
  tracerPool: THREE.InstancedMesh
  allPools: THREE.InstancedMesh[]
  smokeOpacityAttr: THREE.InstancedBufferAttribute
  skidOpacityAttr: THREE.InstancedBufferAttribute
  hlOpacityUniform: { value: number }
  trackedTextures: THREE.Texture[]
  dispose: () => void
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

function createLampPoolTexture(): THREE.CanvasTexture {
  const size = 256
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const g = c.getContext('2d')!
  const id = g.createImageData(size, size)
  const d = id.data
  const half = (size - 1) * 0.5
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half
      const dy = (y - half) / half
      const r2 = dx * dx + dy * dy
      const r = Math.sqrt(r2)
      const i = (y * size + x) * 4
      if (r >= 1.0) {
        d[i] = 0; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = 0
        continue
      }
      // Ultra-soft inverse-square radial falloff with wide zero-derivative feather & spatial dither (eliminates oval banding).
      const fadeLinear = 1.0 - smoothstep(0.26, 1.0, r)
      const windowFade = fadeLinear * fadeLinear
      const falloff = (1.0 / (1.0 + 8.5 * r2)) * windowFade
      // Subtle multi-frequency pavement-grain breakup alpha modulation.
      const grainA = Math.sin(x * 0.37 + y * 0.19) * Math.cos(x * 0.23 - y * 0.41)
      const grainB = Math.sin(x * 0.89 - y * 0.73 + 1.4)
      const grainMod = 0.90 + 0.06 * grainA + 0.04 * grainB
      // Deterministic spatial hash dither breaks 8-bit concentric banding across dark asphalt & lane lines.
      const dither = (((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) + 1) % 1 - 0.5
      const peakAlpha = 0.21
      const warmth = smoothstep(0.0, 0.78, r)
      d[i] = 255
      d[i + 1] = Math.max(0, Math.min(255, Math.round(218 - warmth * 68 + dither * 1.4)))
      d[i + 2] = Math.max(0, Math.min(255, Math.round(154 - warmth * 92 + dither * 1.4)))
      d[i + 3] = Math.max(0, Math.min(255, Math.round(Math.max(0, Math.min(1.0, falloff * grainMod)) * peakAlpha * 255 + dither * 1.5)))
    }
  }
  g.putImageData(id, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createOrganicPuddleTextures(): { colorMap: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const size = 256
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const g = c.getContext('2d')!
  const id = g.createImageData(size, size)
  const d = id.data

  const nc = document.createElement('canvas')
  nc.width = size
  nc.height = size
  const ng = nc.getContext('2d')!
  const nid = ng.createImageData(size, size)
  const nd = nid.data

  const half = (size - 1) * 0.5
  const heightField = new Float32Array(size * size)

  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half
      // Slightly elongated along promenade (Z) axis so puddle hugs sidewalk naturally.
      const ex = nx * 1.12
      const ey = ny * 0.96
      const r = Math.sqrt(ex * ex + ey * ey)
      const angle = Math.atan2(ey, ex)

      // Multi-harmonic organic puddle boundary (no plain circular oval).
      const lobe =
        0.13 * Math.sin(angle * 3.0 + 0.6) +
        0.08 * Math.cos(angle * 5.0 - 1.1) +
        0.05 * Math.sin(angle * 7.0 + 2.3) +
        0.03 * Math.cos(angle * 11.0 - 0.4)
      const effR = r - lobe

      // Outer damp concrete soaking fringe + darker standing-water inner core (larger readable footprint).
      const dampMask = 1.0 - smoothstep(0.66, 0.94, effR)
      const coreMask = 1.0 - smoothstep(0.36, 0.72, effR)
      const edgeClamp = 1.0 - smoothstep(0.86, 0.995, Math.max(Math.abs(nx), Math.abs(ny)))
      const alpha = Math.max(0, Math.min(0.88, (dampMask * 0.54 + coreMask * 0.44) * edgeClamp))

      // Subtle concentric splash ripples radiating from hydrant side + faint organic micro-wave.
      const ripDist = Math.sqrt((nx + 0.14) * (nx + 0.14) + (ny - 0.04) * (ny - 0.04))
      const ripEnv = (1.0 - smoothstep(0.04, 0.80, ripDist)) * coreMask
      const hVal =
        Math.sin(ripDist * 52.0) * 0.68 * ripEnv +
        Math.sin(nx * 24.0 + ny * 15.0) * 0.22 * dampMask +
        Math.cos(nx * 13.0 - ny * 29.0) * 0.16 * dampMask
      heightField[y * size + x] = hVal

      const i = (y * size + x) * 4
      // Deep cool wet-slate tint (#101b26 family) catching bright sky reflections.
      const coreDark = 1.0 - coreMask * 0.36
      d[i] = Math.round(16 * coreDark)
      d[i + 1] = Math.round(27 * coreDark)
      d[i + 2] = Math.round(38 * coreDark)
      d[i + 3] = Math.round(alpha * 255)
    }
  }
  g.putImageData(id, 0, 0)

  // Convert height field to tangent-space normal map.
  const strength = 3.2
  for (let y = 0; y < size; y++) {
    const ym = Math.max(0, y - 1)
    const yp = Math.min(size - 1, y + 1)
    for (let x = 0; x < size; x++) {
      const xm = Math.max(0, x - 1)
      const xp = Math.min(size - 1, x + 1)
      const dx = (heightField[y * size + xp] - heightField[y * size + xm]) * strength
      const dy = (heightField[yp * size + x] - heightField[ym * size + x]) * strength
      const dz = 1.0
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz)
      const i = (y * size + x) * 4
      nd[i] = Math.round((-dx * invLen * 0.5 + 0.5) * 255)
      nd[i + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255)
      nd[i + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255)
      nd[i + 3] = 255
    }
  }
  ng.putImageData(nid, 0, 0)

  const colorMap = new THREE.CanvasTexture(c)
  colorMap.colorSpace = THREE.SRGBColorSpace
  colorMap.needsUpdate = true
  const normalMap = new THREE.CanvasTexture(nc)
  normalMap.needsUpdate = true
  return { colorMap, normalMap }
}

function createBillowingSmokeTexture(): THREE.CanvasTexture {
  const size = 128
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const g = c.getContext('2d')!
  const rand = seededRand(42071)

  const drawLobe = (x: number, y: number, r: number, a: number, warm: boolean) => {
    const grad = g.createRadialGradient(x, y, r * 0.06, x, y, r)
    if (warm) {
      grad.addColorStop(0.0, `rgba(248, 244, 238, ${a})`)
      grad.addColorStop(0.42, `rgba(232, 230, 228, ${a * 0.55})`)
      grad.addColorStop(0.75, `rgba(216, 219, 225, ${a * 0.16})`)
      grad.addColorStop(1.0, 'rgba(210, 216, 224, 0)')
    } else {
      grad.addColorStop(0.0, `rgba(236, 238, 242, ${a})`)
      grad.addColorStop(0.45, `rgba(214, 218, 226, ${a * 0.48})`)
      grad.addColorStop(1.0, 'rgba(202, 208, 218, 0)')
    }
    g.fillStyle = grad
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fill()
  }

  // Soft overlapping multi-lobe billowing drift smoke cloud (never symmetric cotton-ball).
  drawLobe(64, 64, 46, 0.34, true)
  drawLobe(56, 62, 34, 0.26, true)
  drawLobe(73, 68, 32, 0.22, false)
  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2 + (rand() - 0.5) * 0.5
    const dist = 8 + rand() * 24
    const r = 20 + rand() * 20
    const a = 0.10 + rand() * 0.13
    drawLobe(64 + Math.cos(ang) * dist, 64 + Math.sin(ang) * dist * 0.90, r, a, i % 2 === 0)
  }

  // Soft perimeter fade so no quad border ever shows at low/high alpha.
  g.globalCompositeOperation = 'destination-in'
  const mask = g.createRadialGradient(64, 64, 14, 64, 64, 63)
  mask.addColorStop(0.0, 'rgba(255,255,255,1)')
  mask.addColorStop(0.58, 'rgba(255,255,255,0.88)')
  mask.addColorStop(0.84, 'rgba(255,255,255,0.34)')
  mask.addColorStop(1.0, 'rgba(255,255,255,0)')
  g.fillStyle = mask
  g.fillRect(0, 0, size, size)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createContactShadowTextureFromAo(aoTex: THREE.Texture): THREE.CanvasTexture {
  const img = aoTex.image as HTMLImageElement | ImageBitmap | HTMLCanvasElement
  const w = 128
  const h = 256
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  g.drawImage(img, 0, 0, w, h)
  const id = g.getImageData(0, 0, w, h)
  const d = id.data
  for (let y = 0; y < h; y++) {
    const ny = Math.abs((y / (h - 1)) * 2 - 1)
    const edgeY = 1.0 - smoothstep(0.76, 0.98, ny)
    for (let x = 0; x < w; x++) {
      const nx = Math.abs((x / (w - 1)) * 2 - 1)
      const edgeX = 1.0 - smoothstep(0.76, 0.98, nx)
      const i = (y * w + x) * 4
      const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255
      // Pure deep contact shadow black (zero white box border), crisp under tires & chassis.
      const rawShadow = Math.max(0, Math.min(1, (0.94 - lum) / 0.80))
      const shaped = Math.pow(rawShadow, 1.55)
      d[i] = 5
      d[i + 1] = 7
      d[i + 2] = 11
      d[i + 3] = Math.round(shaped * edgeX * edgeY * 226)
    }
  }
  g.putImageData(id, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createSoftSkidTexture(): THREE.CanvasTexture {
  const w = 64
  const h = 128
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!

  // Soft feathered twin-ribbed rubber tire track (subtle matte rubber, zero hard stripe edges).
  const gx = g.createLinearGradient(0, 0, w, 0)
  gx.addColorStop(0.00, 'rgba(14,15,18,0)')
  gx.addColorStop(0.14, 'rgba(14,15,18,0.34)')
  gx.addColorStop(0.28, 'rgba(12,13,16,0.72)')
  gx.addColorStop(0.42, 'rgba(15,16,19,0.46)')
  gx.addColorStop(0.50, 'rgba(12,13,16,0.76)')
  gx.addColorStop(0.58, 'rgba(15,16,19,0.46)')
  gx.addColorStop(0.72, 'rgba(12,13,16,0.72)')
  gx.addColorStop(0.86, 'rgba(14,15,18,0.34)')
  gx.addColorStop(1.00, 'rgba(14,15,18,0)')
  g.fillStyle = gx
  g.fillRect(0, 0, w, h)

  // Full-length very soft end feathering eliminates stepped ladder-banding between overlapping stamps.
  g.globalCompositeOperation = 'destination-in'
  const gy = g.createLinearGradient(0, 0, 0, h)
  gy.addColorStop(0.00, 'rgba(255,255,255,0)')
  gy.addColorStop(0.14, 'rgba(255,255,255,0.92)')
  gy.addColorStop(0.50, 'rgba(255,255,255,1)')
  gy.addColorStop(0.86, 'rgba(255,255,255,0.92)')
  gy.addColorStop(1.00, 'rgba(255,255,255,0)')
  g.fillStyle = gy
  g.fillRect(0, 0, w, h)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createWaterJetTexture(): THREE.CanvasTexture {
  const w = 128
  const h = 256
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  const rand = seededRand(99173)
  g.clearRect(0, 0, w, h)

  // Wide, rounded, feathery mist-and-spray water plume (ZERO sharp vertical icicle spikes when stacked!).
  const id = g.createImageData(w, h)
  const d = id.data
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1) // 0 = top, 1 = bottom
    const tUp = 1.0 - v
    // Rounded bell fade at bottom + very gentle feathered dissipation at top.
    const envY = smoothstep(0.0, 0.30, v) * smoothstep(0.0, 0.28, tUp)
    // Rich wide base blooming softly upward into airy mist.
    const baseBulb = Math.exp(-Math.pow((tUp - 0.16) / 0.16, 2.0)) * 0.16
    const sigmaX = 0.24 + Math.pow(tUp, 0.65) * 0.32 + baseBulb
    for (let x = 0; x < w; x++) {
      const u = (x / (w - 1)) * 2.0 - 1.0 // -1 .. +1
      const xn = u / sigmaX
      const gX = Math.exp(-xn * xn * 1.15)
      // Gentle swirling vapor breakup (no sharp vertical striations).
      const wisp =
        0.90 +
        0.07 * Math.sin(tUp * 11.0 + u * 4.2) +
        0.05 * Math.cos(tUp * 17.0 - u * 5.8)
      const edgeX = 1.0 - smoothstep(0.45, 0.98, Math.abs(u))
      const coreMix = Math.exp(-xn * xn * 2.6) * (1.0 - tUp * 0.45)
      const alpha = Math.max(0, Math.min(1.0, gX * envY * edgeX * wisp * (0.58 - tUp * 0.18)))
      const i = (y * w + x) * 4
      d[i + 0] = Math.round(196 + coreMix * 59)
      d[i + 1] = Math.round(234 + coreMix * 21)
      d[i + 2] = Math.round(252 + coreMix * 3)
      d[i + 3] = Math.round(alpha * 255)
    }
  }
  g.putImageData(id, 0, 0)

  // Soft billowing round mist puffs building a lush rounded spray base & translucent feathery fan.
  for (let i = 0; i < 48; i++) {
    const t = Math.pow(rand(), 1.15)
    const y = h * (0.86 - t * 0.66)
    const spread = (0.18 + Math.pow(t, 0.72) * 0.46) * (w * 0.52)
    const bias = (rand() + rand() - 1.0)
    const x = w * 0.5 + bias * spread
    const r = 10 + rand() * 14 + t * 8
    const edgeFade = 1.0 - smoothstep(0.0, 1.0, Math.abs(x - w * 0.5) / (w * 0.44))
    const vFade = smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.65, 1.0, t))
    const a = (0.06 + rand() * 0.08) * edgeFade * vFade
    if (a <= 0.01) continue
    const dg = g.createRadialGradient(x, y, 0.5, x, y, r)
    dg.addColorStop(0.0, `rgba(255, 255, 255, ${a})`)
    dg.addColorStop(0.50, `rgba(218, 244, 255, ${a * 0.48})`)
    dg.addColorStop(1.0, 'rgba(176, 224, 248, 0)')
    g.fillStyle = dg
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fill()
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function attachInstanceOpacityShader(mat: THREE.MeshBasicMaterial): void {
  mat.customProgramCacheKey = () => 'bloodgame-inst-opacity-v1'
  mat.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.vertexShader = 'attribute float aOpacity;\nvarying float vInstOpacity;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvInstOpacity = aOpacity;',
    )
    shader.fragmentShader = 'varying float vInstOpacity;\n' + shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      'diffuseColor.a *= vInstOpacity;\n#include <opaque_fragment>',
    )
  }
}

export function createVfx(
  scene: THREE.Scene,
  ferrariAoTex: THREE.Texture,
  caps: VfxCaps,
  sharedBoxGeo: THREE.BufferGeometry,
  sharedDiscGeo: THREE.BufferGeometry,
): VfxHandle {
  const makePool = (geo: THREE.BufferGeometry, mat: THREE.Material, cap: number) => {
    const mesh = new THREE.InstancedMesh(geo, mat, cap)
    mesh.count = 0
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.frustumCulled = false
    scene.add(mesh)
    return mesh
  }

  // Dual sidewalk + road amber streetlamp ground glow pools (soft golden falloff, no orange blowout).
  const lampPoolTex = createLampPoolTexture()
  const lampPoolMat = new THREE.MeshBasicMaterial({
    map: lampPoolTex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: true,
  })
  const lampPoolMesh = makePool(sharedDiscGeo, lampPoolMat, caps.lampPool)

  // Road-clamped night headlight ground beam shader (wide warm-white tapered asphalt-clamped cones).
  const hlOpacityUniform = { value: 0.0 }
  const hlConeGeo = new THREE.PlaneGeometry(4.8, 14.0)
  hlConeGeo.rotateX(-Math.PI / 2)
  const hlConeMat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: hlOpacityUniform },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: true,
    vertexShader: `varying vec2 vUv; varying vec3 vWp; void main(){ vUv = uv; vec4 wp = modelMatrix * instanceMatrix * vec4(position,1.0); vWp = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `
      uniform float uOpacity; varying vec2 vUv; varying vec3 vWp;
      void main(){
        // Clamp cleanly inside painted lane edges & ±7.4m curbs so beams never bleed onto sidewalks or sand.
        float curbMask = smoothstep(7.18, 6.45, abs(vWp.x));
        // vUv.y = 0 at front bumper, vUv.y = 1 far ahead (-Z).
        float fwd = smoothstep(0.0, 0.06, vUv.y) * pow(max(0.0, 1.0 - vUv.y), 1.15) * smoothstep(1.0, 0.54, vUv.y);
        float cL = mix(0.33, 0.22, vUv.y);
        float cR = mix(0.67, 0.78, vUv.y);
        float w = 0.105 + vUv.y * 0.28;
        float bL = exp(-pow((vUv.x - cL) / w, 2.0));
        float bR = exp(-pow((vUv.x - cR) / w, 2.0));
        // Soft center fill bridges the gap between left and right headlight beams (zero harsh dark split).
        float centerFill = exp(-pow((vUv.x - 0.50) / (0.18 + vUv.y * 0.24), 2.0)) * 0.36;
        float beam = min(1.0, bL + bR + centerFill);
        float centerWarm = smoothstep(0.0, 0.42, beam);
        vec3 col = mix(vec3(1.0, 0.89, 0.68), vec3(1.0, 0.97, 0.90), centerWarm);
        float alpha = beam * fwd * curbMask * uOpacity * 0.58;
        gl_FragColor = vec4(col * alpha, alpha);
      }`,
  })
  const carHeadlightConePool = makePool(hlConeGeo, hlConeMat, caps.car)

  // Baked Ferrari ground contact AO on ALL presets.
  const carContactAoTex = createContactShadowTextureFromAo(ferrariAoTex)
  const carBlobMat = new THREE.MeshBasicMaterial({
    map: carContactAoTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.90,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  })
  const carBlobPool = makePool(sharedDiscGeo, carBlobMat, caps.car)

  // Dark low-roughness reflective wet-concrete puddle (NormalBlending darkening tiles + ripple sky glint).
  const puddleTex = createOrganicPuddleTextures()
  const puddleMat = new THREE.MeshStandardMaterial({
    map: puddleTex.colorMap,
    normalMap: puddleTex.normalMap,
    normalScale: new THREE.Vector2(0.26, 0.26),
    color: '#101b26',
    roughness: 0.03,
    metalness: 0.24,
    envMapIntensity: 2.4,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  })
  const puddlePool = makePool(sharedDiscGeo, puddleMat, caps.hydrant)

  // True per-instance alpha-fading rubber tire skids (smooth high-overlap continuous marks).
  const skidTex = createSoftSkidTexture()
  const skidGeo = sharedDiscGeo.clone()
  const skidOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(caps.skid), 1)
  skidGeo.setAttribute('aOpacity', skidOpacityAttr)
  const skidMat = new THREE.MeshBasicMaterial({
    map: skidTex,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  })
  attachInstanceOpacityShader(skidMat)
  const skidPool = makePool(skidGeo, skidMat, caps.skid)

  // Emissive metallic sparks pool + lit cedar wood-chip splinter pool (non-emissive, catches real scene lighting).
  const sparkGeo = new THREE.BoxGeometry(0.45, 0.45, 1.0)
  const sparkMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })
  const sparkPool = makePool(sparkGeo, sparkMat, caps.spark)
  const woodChipMat = new THREE.MeshStandardMaterial({ color: '#c08244', roughness: 0.85, metalness: 0.0 })
  const woodChipPool = makePool(sparkGeo, woodChipMat, caps.spark)

  // Continuous soft feathered pressurized water geyser plume & translucent rounded spray mist.
  const waterTex = createWaterJetTexture()
  const waterGeo = new THREE.PlaneGeometry(1.42, 1.60)
  const waterMat = new THREE.MeshBasicMaterial({
    map: waterTex,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    opacity: 0.42,
    toneMapped: true,
  })
  const waterPool = makePool(waterGeo, waterMat, caps.water)

  // True per-instance alpha-fading billowing drift tire smoke.
  const smokeTex = createBillowingSmokeTexture()
  const smokeGeo = new THREE.PlaneGeometry(2.35, 2.35)
  smokeGeo.rotateX(-Math.PI / 2)
  const smokeOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(caps.smoke), 1)
  smokeGeo.setAttribute('aOpacity', smokeOpacityAttr)
  const smokeMat = new THREE.MeshBasicMaterial({
    map: smokeTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
  })
  attachInstanceOpacityShader(smokeMat)
  const smokePool = makePool(smokeGeo, smokeMat, caps.smoke)

  // Crisp tracer beam.
  const tracerMat = new THREE.MeshBasicMaterial({ color: '#fff0b8', toneMapped: false })
  const tracerPool = makePool(sharedBoxGeo, tracerMat, caps.tracer)

  const allPools = [
    lampPoolMesh,
    carHeadlightConePool,
    carBlobPool,
    puddlePool,
    skidPool,
    sparkPool,
    woodChipPool,
    waterPool,
    smokePool,
    tracerPool,
  ]
  const trackedTextures = [
    lampPoolTex,
    carContactAoTex,
    puddleTex.colorMap,
    puddleTex.normalMap,
    skidTex,
    waterTex,
    smokeTex,
  ]

  const dispose = () => {
    // Dispose ONLY owned geometries/materials/textures (never double-dispose sharedBoxGeo/sharedDiscGeo!).
    hlConeGeo.dispose()
    hlConeMat.dispose()
    lampPoolMat.dispose()
    carBlobMat.dispose()
    puddleMat.dispose()
    skidGeo.dispose()
    skidMat.dispose()
    sparkGeo.dispose()
    sparkMat.dispose()
    woodChipMat.dispose()
    waterGeo.dispose()
    waterMat.dispose()
    smokeGeo.dispose()
    smokeMat.dispose()
    tracerMat.dispose()
    for (const t of trackedTextures) t.dispose()
  }

  return {
    lampPoolMesh,
    carHeadlightConePool,
    carBlobPool,
    puddlePool,
    skidPool,
    sparkPool,
    woodChipPool,
    waterPool,
    smokePool,
    tracerPool,
    allPools,
    smokeOpacityAttr,
    skidOpacityAttr,
    hlOpacityUniform,
    trackedTextures,
    dispose,
  }
}
