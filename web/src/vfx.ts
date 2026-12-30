import * as THREE from 'three'
import { createVfxAtlas } from './vfx-atlas'

export interface VfxCaps {
  car: number
  smoke: number
  skid: number
}

export interface VfxHandle {
  carHeadlightConePool: THREE.InstancedMesh
  carBlobPool: THREE.InstancedMesh
  skidPool: THREE.InstancedMesh
  smokePool: THREE.InstancedMesh
  allPools: THREE.InstancedMesh[]
  smokeOpacityAttr: THREE.InstancedBufferAttribute
  skidOpacityAttr: THREE.InstancedBufferAttribute
  hlOpacityUniform: { value: number }
  trackedTextures: THREE.Texture[]
  dispose: () => void
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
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

function attachInstanceOpacityShader(mat: THREE.MeshBasicMaterial, cacheKey: string): void {
  mat.customProgramCacheKey = () => cacheKey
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
  sharedDiscGeo: THREE.BufferGeometry,
): VfxHandle {
  const atlas = createVfxAtlas()

  const makePool = (geo: THREE.BufferGeometry, mat: THREE.Material, cap: number) => {
    const mesh = new THREE.InstancedMesh(geo, mat, cap)
    mesh.count = 0
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.frustumCulled = false
    scene.add(mesh)
    return mesh
  }

  // Road-clamped night headlight ground falloff beams.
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
        float trackMask = smoothstep(24.2, 23.0, abs(vWp.x)) * smoothstep(90.5, 88.5, abs(vWp.z));
        float fwd = smoothstep(0.0, 0.06, vUv.y) * pow(max(0.0, 1.0 - vUv.y), 1.15) * smoothstep(1.0, 0.52, vUv.y);
        float cL = mix(0.33, 0.22, vUv.y);
        float cR = mix(0.67, 0.78, vUv.y);
        float w = 0.105 + vUv.y * 0.28;
        float bL = exp(-pow((vUv.x - cL) / w, 2.0));
        float bR = exp(-pow((vUv.x - cR) / w, 2.0));
        float centerFill = exp(-pow((vUv.x - 0.50) / (0.18 + vUv.y * 0.24), 2.0)) * 0.36;
        float beam = min(1.0, bL + bR + centerFill);
        float centerWarm = smoothstep(0.0, 0.42, beam);
        vec3 col = mix(vec3(1.0, 0.89, 0.68), vec3(1.0, 0.97, 0.90), centerWarm);
        float alpha = beam * fwd * trackMask * uOpacity * 0.58;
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
    opacity: 0.92,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  })
  const carBlobPool = makePool(sharedDiscGeo, carBlobMat, caps.car)

  // Per-instance fading dark rubber skid marks.
  const skidTex = createSoftSkidTexture()
  const skidGeo = sharedDiscGeo.clone()
  const skidOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(caps.skid), 1)
  skidGeo.setAttribute('aOpacity', skidOpacityAttr)
  const skidMat = new THREE.MeshBasicMaterial({
    map: skidTex,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  })
  attachInstanceOpacityShader(skidMat, 'bloodgame-skid-opacity-v3')
  const skidPool = makePool(skidGeo, skidMat, caps.skid)

  // Dual-wheel soft billowing drift smoke using VFX atlas smokePuffTex + per-instance aOpacity fade.
  const smokeGeo = new THREE.PlaneGeometry(2.1, 2.1)
  const smokeOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(caps.smoke), 1)
  smokeGeo.setAttribute('aOpacity', smokeOpacityAttr)
  const smokeMat = new THREE.MeshBasicMaterial({
    map: atlas.smokePuffTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.68,
    side: THREE.DoubleSide,
  })
  attachInstanceOpacityShader(smokeMat, 'bloodgame-smoke-opacity-v3')
  const smokePool = makePool(smokeGeo, smokeMat, caps.smoke)

  const allPools = [carHeadlightConePool, carBlobPool, skidPool, smokePool]
  const trackedTextures = [carContactAoTex, skidTex, ...atlas.trackedTextures]

  const dispose = () => {
    hlConeGeo.dispose()
    hlConeMat.dispose()
    carBlobMat.dispose()
    skidGeo.dispose()
    skidMat.dispose()
    smokeGeo.dispose()
    smokeMat.dispose()
    carContactAoTex.dispose()
    skidTex.dispose()
    atlas.dispose()
  }

  return {
    carHeadlightConePool,
    carBlobPool,
    skidPool,
    smokePool,
    allPools,
    smokeOpacityAttr,
    skidOpacityAttr,
    hlOpacityUniform,
    trackedTextures,
    dispose,
  }
}
