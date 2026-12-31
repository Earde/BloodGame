import * as THREE from 'three'
import { composeInstanceMatrix, createMeshPool, flushMeshPools } from '../../engine/pool'
import { chainOnBeforeCompile } from '../../engine/shader-utils'
import type { InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import { createVfxAtlas } from '../../engine/vfx-atlas'
import { MESH_SKID, MESH_SMOKE } from '../world-abi'

const CAP_SMOKE = 64
const CAP_SKID = 128

function createSoftSkidTexture(): THREE.CanvasTexture {
  const w = 64
  const h = 128
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!

  const gx = g.createLinearGradient(0, 0, w, 0)
  gx.addColorStop(0.00, 'rgba(10,12,16,0)')
  gx.addColorStop(0.14, 'rgba(10,12,16,0.42)')
  gx.addColorStop(0.28, 'rgba(8,10,14,0.82)')
  gx.addColorStop(0.42, 'rgba(10,12,16,0.52)')
  gx.addColorStop(0.50, 'rgba(8,10,14,0.84)')
  gx.addColorStop(0.58, 'rgba(10,12,16,0.52)')
  gx.addColorStop(0.72, 'rgba(8,10,14,0.82)')
  gx.addColorStop(0.86, 'rgba(10,12,16,0.42)')
  gx.addColorStop(1.00, 'rgba(10,12,16,0)')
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
  chainOnBeforeCompile(mat, cacheKey, (shader) => {
    shader.vertexShader = 'attribute float aOpacity;\nvarying float vInstOpacity;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvInstOpacity = aOpacity;',
    )
    shader.fragmentShader = 'varying float vInstOpacity;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>',
      '#include <map_fragment>\ndiffuseColor.a *= vInstOpacity;',
    )
  })
}

function attachSmokePlumeShader(
  mat: THREE.MeshBasicMaterial,
  noiseAtlasTex: THREE.DataTexture,
  cacheKey: string,
): void {
  chainOnBeforeCompile(mat, cacheKey, (shader) => {
    shader.uniforms.uNoiseAtlas = { value: noiseAtlasTex }
    shader.vertexShader = [
      'attribute float aOpacity;',
      'attribute float aRot;',
      'varying float vInstOpacity;',
      'varying float vWorldY;',
      'varying float vCamDist;',
      'varying vec2 vSmokeUv;',
      'varying float vSmokeRot;',
      '',
    ].join('\n') + shader.vertexShader.replace(
      '#include <begin_vertex>',
      [
        '#include <begin_vertex>',
        'vInstOpacity = aOpacity;',
        'vSmokeUv = uv;',
        'vSmokeRot = aRot;',
        'vec4 wpSmoke = vec4(transformed, 1.0);',
        '#ifdef USE_INSTANCING',
        '  wpSmoke = instanceMatrix * wpSmoke;',
        '#endif',
        'wpSmoke = modelMatrix * wpSmoke;',
        'vWorldY = wpSmoke.y;',
        'vCamDist = length(wpSmoke.xyz - cameraPosition);',
      ].join('\n'),
    )
    shader.fragmentShader = [
      'uniform sampler2D uNoiseAtlas;',
      'varying float vInstOpacity;',
      'varying float vWorldY;',
      'varying float vCamDist;',
      'varying vec2 vSmokeUv;',
      'varying float vSmokeRot;',
      '',
    ].join('\n') + shader.fragmentShader.replace(
      '#include <map_fragment>',
      [
        '  vec2 eUv = (vSmokeUv - vec2(0.5)) * vec2(0.92, 1.08);',
        '  float eDist = length(eUv);',
        '  float age = clamp(1.0 - vInstOpacity, 0.0, 1.0);',
        '  vec2 drift = vec2(vSmokeRot * 0.035, -age * 0.22);',
        '  vec2 seedOff = vec2(cos(vSmokeRot) * 0.41, sin(vSmokeRot * 1.13) * 0.37);',
        '  vec2 baseUv = vSmokeUv * 0.62 + seedOff + drift;',
        '  vec2 warpSample = texture2D(uNoiseAtlas, baseUv * 0.72 + vec2(0.19, -0.31)).rg - vec2(0.5);',
        '  vec2 warpedUv = baseUv + warpSample * (0.24 + age * 0.10);',
        '  float nCoarse = texture2D(uNoiseAtlas, warpedUv).r;',
        '  float nStreak = texture2D(uNoiseAtlas, warpedUv * 1.35 + vec2(0.43, -age * 0.30)).g;',
        '  float nDetail = texture2D(uNoiseAtlas, warpedUv * 2.15 - vec2(age * 0.18, 0.27)).b;',
        '  float billow = clamp(nCoarse * 0.44 + nStreak * 0.30 + nDetail * 0.26, 0.0, 1.0);',
        '  float curlContrast = smoothstep(0.24, 0.78, billow);',
        '  float ellipFade = max(0.0, 1.0 - smoothstep(0.06, 0.46, eDist));',
        '  float softMask = ellipFade * ellipFade;',
        '  float erodeLo = 0.14 + age * 0.48;',
        '  float wisp = smoothstep(erodeLo, erodeLo + 0.34, curlContrast * (0.62 + 0.68 * ellipFade)) * softMask * 1.18;',
        '  float coreLift = ellipFade * 0.42 + smoothstep(0.08, 0.86, vWorldY) * 0.38;',
        '  vec3 coolBase = vec3(0.68, 0.72, 0.79);',
        '  vec3 warmTop = vec3(1.0, 0.94, 0.86);',
        '  vec3 smokeRgb = mix(coolBase, warmTop, clamp(curlContrast * 0.68 + coreLift * 0.42, 0.0, 1.0));',
        '  diffuseColor.rgb *= smokeRgb;',
        '  diffuseColor.a *= wisp;',
      ].join('\n'),
    ).replace(
      '#include <opaque_fragment>',
      [
        'float groundFade = smoothstep(0.0, 0.08, vWorldY);',
        'float camFade = smoothstep(0.9, 3.6, vCamDist);',
        'diffuseColor.a *= vInstOpacity * groundFade * camFade;',
        '#include <opaque_fragment>',
      ].join('\n'),
    )
  })
}

export function createVfxSlice(
  ctx: SliceContext,
  _sharedDiscGeo: THREE.BufferGeometry,
): RenderSlice {
  const { scene, camera } = ctx
  const atlas = createVfxAtlas()

  const skidTex = createSoftSkidTexture()
  const skidGeo: THREE.BufferGeometry = new THREE.PlaneGeometry(1, 1)
  skidGeo.rotateX(-Math.PI / 2)
  const skidOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP_SKID), 1)
  skidGeo.setAttribute('aOpacity', skidOpacityAttr)
  const skidMat = new THREE.MeshBasicMaterial({
    map: skidTex,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  })
  attachInstanceOpacityShader(skidMat, 'bloodgame-skid-opacity-v7')
  const skidPool = createMeshPool(skidGeo, skidMat, CAP_SKID, { scene })
  skidPool.renderOrder = 1

  const smokeGeo = new THREE.PlaneGeometry(3.6, 2.2)
  const smokeOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP_SMOKE), 1)
  const smokeRotAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP_SMOKE), 1)
  smokeGeo.setAttribute('aOpacity', smokeOpacityAttr)
  smokeGeo.setAttribute('aRot', smokeRotAttr)
  const smokeMat = new THREE.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    opacity: 0.15,
    side: THREE.DoubleSide,
  })
  attachSmokePlumeShader(smokeMat, atlas.noiseAtlasTex, 'bloodgame-smoke-fbm-v10')
  const smokePool = createMeshPool(smokeGeo, smokeMat, CAP_SMOKE, { scene })
  smokePool.renderOrder = 3

  const pools = [skidPool, smokePool]
  const tmpPos = new THREE.Vector3()
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  const tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3()
  const tmpMat = new THREE.Matrix4()
  const tmpColor = new THREE.Color()
  smokePool.setColorAt(0, tmpColor.setRGB(1, 1, 1))

  let sm = 0
  let sk = 0

  const handleSkid: InstanceHandler = (buf, o) => {
    if (sk >= CAP_SKID) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    skidPool.setMatrixAt(sk, tmpMat)
    skidOpacityAttr.setX(sk, Math.max(0.05, Math.min(1.0, buf[o + 13])))
    sk++
  }

  const handleSmoke: InstanceHandler = (buf, o) => {
    if (sm >= CAP_SMOKE) return
    const op = Math.max(0.0, Math.min(1.0, buf[o + 13]))
    const age = 1 - op
    const grow = 1.25 + age * 1.15
    tmpPos.set(buf[o + 1] + Math.sin(sm * 2.39996 + buf[o + 3]) * 0.28 * age, buf[o + 2], buf[o + 3])
    tmpQuat.copy(camera.quaternion)
    tmpScale.set(buf[o + 7] * grow * 1.22, buf[o + 8] * grow * 0.86, buf[o + 9] * grow)
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12])
    smokePool.setMatrixAt(sm, tmpMat)
    smokePool.setColorAt(sm, tmpColor)
    smokeOpacityAttr.setX(sm, op)
    smokeRotAttr.setX(sm, sm * 2.39996 + (buf[o + 1] + buf[o + 3]) * 0.7)
    sm++
  }

  return {
    id: 'sandbox-vfx',
    handlers: [
      [MESH_SKID, handleSkid],
      [MESH_SMOKE, handleSmoke],
    ],
    trackedTextures: [skidTex, ...atlas.trackedTextures],
    beginFrame() {
      sm = 0
      sk = 0
    },
    endFrame() {
      skidPool.count = sk
      smokePool.count = sm
      if (sm > 0) { smokeOpacityAttr.needsUpdate = true; smokeRotAttr.needsUpdate = true }
      if (sk > 0) skidOpacityAttr.needsUpdate = true
      flushMeshPools(pools)
    },
    dispose() {
      for (const p of pools) scene.remove(p)
      skidGeo.dispose()
      skidMat.dispose()
      smokeGeo.dispose()
      smokeMat.dispose()
      skidTex.dispose()
      atlas.dispose()
    },
  }
}
