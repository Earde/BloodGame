import * as THREE from 'three'
import { FLAG_EMISSIVE } from '../../engine/abi'
import { applyAtmosphericHeightFog, createAtmosphereFog, updateAtmosphereFog } from '../../engine/atmosphere'
import { loadPbrSet } from '../../engine/materials'
import { composeInstanceMatrix, createMeshPool, flushMeshPools } from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import { createSkySystem } from '../../engine/sky'
import type { AtmosphereState, InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import { applyWetAsphaltPatch } from '../../engine/surface-patches'
import { createStylizedWater } from '../../engine/water'
import { MESH_BOX, MESH_ROAD } from '../world-abi'
import { createCoastalBackdrop } from './backdrop'

const CAP_BOX = 64
const CAP_ROAD = 4

export interface EnvironmentHost {
  renderer: THREE.WebGLRenderer
  updateSunDirection: (dir: THREE.Vector3, color?: THREE.ColorRepresentation, intensity?: number) => void
  setNightMix: (mix01: number) => void
}

export interface EnvironmentSliceHandle extends RenderSlice {
  boxFallbackHandler: InstanceHandler
  extraVramBytes: number
  applyAtmosphere: (timeOfDay: number, headlightIntensity: number, out: AtmosphereState) => AtmosphereState
}

export async function createEnvironmentSlice(
  ctx: SliceContext,
  host: EnvironmentHost,
  texLoader: THREE.TextureLoader,
  loadingManager?: THREE.LoadingManager,
): Promise<EnvironmentSliceHandle> {
  const { scene, setupMaterial, maxAniso } = ctx
  const { renderer } = host

  const fog = new THREE.Fog('#e69c79', 90, 290)
  scene.fog = fog

  const hemi = new THREE.HemisphereLight('#88beff', '#5f4d50', 0.92)
  scene.add(hemi)

  const sunDir = new THREE.Vector3(0.76, 0.26, -0.58).normalize()
  // Plain color state passed to csm.lights (medium/high) or lowSunLight (low) without allocating a detached light node.
  const sunColor = new THREE.Color('#ffca82')
  const fogUniforms = createAtmosphereFog({
    density: 0.0042,
    heightFalloff: 0.055,
    baseY: 0.0,
    horizonColor: '#e8a67c',
    zenithColor: '#5578a8',
    sunScatterColor: '#ffb878',
    sunDir,
    scatterStrength: 0.42,
  })

  const rimFill = new THREE.DirectionalLight('#6c9be8', 0.75)
  rimFill.position.set(-26, 18, 28)
  scene.add(rimFill)

  const [sky, asphaltTex] = await Promise.all([
    createSkySystem(
      renderer,
      scene,
      './assets/env/qwantani_sunset_puresky_1k.hdr',
      1200,
      loadingManager,
    ),
    loadPbrSet(texLoader, './assets/textures/asphalt_02', 'asphalt_02', 14, 52, maxAniso),
  ])

  const roadMat = new THREE.MeshStandardMaterial({
    color: '#cfd5df',
    map: asphaltTex.map,
    normalMap: asphaltTex.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: asphaltTex.armMap,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.14,
  })
  setupMaterial(roadMat)
  applyWetAsphaltPatch(roadMat, {
    puddleScale: 0.075,
    wetness: 0.24,
    dryRoughness: 0.90,
    wetRoughness: 0.26,
  })
  applyAtmosphericHeightFog(roadMat, fogUniforms)

  const boxMatteMat = new THREE.MeshStandardMaterial({
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.16,
  })
  setupMaterial(boxMatteMat)
  applyAtmosphericHeightFog(boxMatteMat, fogUniforms)
  const boxEmissiveMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })

  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1)
  const boxMattePool = createMeshPool(unitBoxGeo, boxMatteMat, CAP_BOX, { receiveShadow: true, scene })
  const boxEmissivePool = createMeshPool(unitBoxGeo, boxEmissiveMat, CAP_BOX, { scene })
  const roadPool = createMeshPool(unitBoxGeo, roadMat, CAP_ROAD, { receiveShadow: true, scene })
  const pools: THREE.InstancedMesh[] = [boxMattePool, boxEmissivePool, roadPool]

  const water = createStylizedWater({
    width: 640,
    depth: 760,
    segmentsX: 48,
    segmentsZ: 40,
    position: new THREE.Vector3(360, -0.35, -40),
    shoreMode: 'eastCoast',
    shoreEastX: 52.0,
    fogDensity: 0.0042,
  })
  scene.add(water.mesh)
  const backdrop = createCoastalBackdrop(scene, fogUniforms, asphaltTex)

  const tmpPos = new THREE.Vector3()
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  const tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3()
  const tmpMat = new THREE.Matrix4()
  const tmpColor = new THREE.Color()
  tmpColor.setRGB(1, 1, 1)
  boxMattePool.setColorAt(0, tmpColor)
  boxEmissivePool.setColorAt(0, tmpColor)

  let bm = 0
  let be = 0
  let rd = 0

  const handleRoad: InstanceHandler = (buf, o) => {
    if (rd >= CAP_ROAD) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    roadPool.setMatrixAt(rd++, tmpMat)
  }

  const handleBox: InstanceHandler = (buf, o) => {
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    const r = buf[o + 10]
    const g = buf[o + 11]
    const b = buf[o + 12]
    const flags = Math.round(buf[o + 13])
    if ((flags & FLAG_EMISSIVE) !== 0) {
      if (be >= CAP_BOX) return
      tmpColor.setRGB(r, g, b)
      boxEmissivePool.setMatrixAt(be, tmpMat)
      boxEmissivePool.setColorAt(be, tmpColor)
      be++
    } else if (bm < CAP_BOX) {
      tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace)
      boxMattePool.setMatrixAt(bm, tmpMat)
      boxMattePool.setColorAt(bm, tmpColor)
      bm++
    }
  }

  const cFogDay = new THREE.Color('#c2e0fa')
  const cFogGold = new THREE.Color('#e8a67c')
  const cFogNight = new THREE.Color('#0f2345')
  const cZenithDay = new THREE.Color('#4a86cf')
  const cZenithGold = new THREE.Color('#5578a8')
  const cZenithNight = new THREE.Color('#091326')
  const cScatterDay = new THREE.Color('#ffecc4')
  const cScatterGold = new THREE.Color('#ffb878')
  const cScatterNight = new THREE.Color('#557cc4')
  const cTmpHorizon = new THREE.Color()
  const cTmpZenith = new THREE.Color()
  const cTmpScatter = new THREE.Color()
  const cSunDay = new THREE.Color('#fff2d6')
  const cSunGold = new THREE.Color('#ffca82')
  const cMoon = new THREE.Color('#92baff')
  const cHemiDay = new THREE.Color('#8bc8ff')
  const cHemiGold = new THREE.Color('#7ebaff')
  const cHemiNight = new THREE.Color('#4a6ea8')
  const cGroundDay = new THREE.Color('#5a5a60')
  const cGroundGold = new THREE.Color('#665256')
  const cGroundNight = new THREE.Color('#283244')
  const cRoadDay = new THREE.Color('#cfd5df')
  const cRoadNight = new THREE.Color('#94a2b8')

  let currentEnvMode: 'day' | 'golden' | 'night' | null = null
  let baseEnvIntensity = 0.86

  const applyQuality = (tier: QualityTier) => {
    baseEnvIntensity = tier === 'low' ? 0.80 : tier === 'medium' ? 0.86 : 0.90
    scene.environmentIntensity = currentEnvMode === 'night'
      ? Math.max(baseEnvIntensity, 0.92)
      : baseEnvIntensity
    backdrop.applyQuality(tier)
  }

  const applyAtmosphere = (
    timeOfDay: number,
    headlightIntensity: number,
    out: AtmosphereState,
  ): AtmosphereState => {
    const h = ((timeOfDay % 24) + 24) % 24
    const night = Math.max(0, Math.min(1, headlightIntensity))
    const isGolden = h >= 16.5 && h <= 18.8
    const wantMode: 'day' | 'golden' | 'night' = night > 0.50 ? 'night' : isGolden ? 'golden' : 'day'

    if (wantMode !== currentEnvMode) {
      currentEnvMode = wantMode
      scene.environment = wantMode === 'night'
        ? sky.envTextures.night
        : wantMode === 'golden'
          ? sky.envTextures.golden
          : sky.envTextures.day
    }

    const skyU = sky.uniforms
    let sunIntensity = 2.45
    if (night > 0.25) {
      const k = Math.min(1, (night - 0.25) / 0.75)
      skyU.uHorizonTint.value.set('#ffaa72').lerp(cFogNight, k)
      skyU.uSunGlow.value.set('#ffc478').lerp(cMoon, k)
      skyU.uGroundTint.value.set('#463840').lerp(cGroundNight, k)
      skyU.uSunDir.value.copy(sky.sunDirs.golden)
      skyU.uMoonDir.value.copy(sky.sunDirs.moon)
      skyU.uSunIntensity.value = THREE.MathUtils.lerp(0.65, 0.0, k)
      skyU.uMoonIntensity.value = k
      skyU.uNightMix.value = k
      skyU.uHdrYaw.value = THREE.MathUtils.lerp(1.15, 0.4, k)

      fog.color.copy(cFogGold).lerp(cFogNight, k)
      fog.near = 60
      fog.far = 240
      sunColor.copy(cSunGold).lerp(cMoon, k)
      sunIntensity = THREE.MathUtils.lerp(1.65, 0.92, k)
      sunDir.copy(sky.sunDirs.golden).lerp(sky.sunDirs.moon, k).normalize()
      hemi.color.copy(cHemiGold).lerp(cHemiNight, k)
      hemi.groundColor.copy(cGroundGold).lerp(cGroundNight, k)
      hemi.intensity = THREE.MathUtils.lerp(0.96, 1.08, k)
      rimFill.intensity = THREE.MathUtils.lerp(0.85, 1.15, k)
      scene.environmentIntensity = THREE.MathUtils.lerp(baseEnvIntensity, 0.98, k)
      renderer.toneMappingExposure = 1.04
      roadMat.color.copy(cRoadDay).lerp(cRoadNight, k)
      backdrop.setNightMix(k)
      sky.starOpacityUniform.value = k * 0.95
      updateAtmosphereFog(fogUniforms, {
        sunDir,
        horizonColor: cTmpHorizon.copy(cFogGold).lerp(cFogNight, k),
        zenithColor: cTmpZenith.copy(cZenithGold).lerp(cZenithNight, k),
        sunScatterColor: cTmpScatter.copy(cScatterGold).lerp(cScatterNight, k),
        density: THREE.MathUtils.lerp(0.0042, 0.0056, k),
        scatterStrength: THREE.MathUtils.lerp(0.42, 0.22, k),
      })
      host.setNightMix(k)
    } else if (isGolden) {
      sky.applyGolden()
      fog.color.copy(cFogGold)
      fog.near = 90
      fog.far = 290
      sunColor.copy(cSunGold)
      sunIntensity = 2.75
      sunDir.copy(sky.sunDirs.golden)
      hemi.color.copy(cHemiGold)
      hemi.groundColor.copy(cGroundGold)
      hemi.intensity = 0.96
      rimFill.intensity = 0.85
      scene.environmentIntensity = baseEnvIntensity
      renderer.toneMappingExposure = 0.96
      roadMat.color.copy(cRoadDay)
      backdrop.setNightMix(0.0)
      sky.starOpacityUniform.value = 0.0
      updateAtmosphereFog(fogUniforms, {
        sunDir,
        horizonColor: cFogGold,
        zenithColor: cZenithGold,
        sunScatterColor: cScatterGold,
        density: 0.0042,
        scatterStrength: 0.42,
      })
      host.setNightMix(0.0)
    } else {
      sky.applyDay()
      fog.color.copy(cFogDay)
      fog.near = 100
      fog.far = 310
      sunColor.copy(cSunDay)
      sunIntensity = 2.30
      sunDir.copy(sky.sunDirs.day)
      hemi.color.copy(cHemiDay)
      hemi.groundColor.copy(cGroundDay)
      hemi.intensity = 0.90
      rimFill.intensity = 0.55
      scene.environmentIntensity = baseEnvIntensity
      renderer.toneMappingExposure = 0.92
      roadMat.color.copy(cRoadDay)
      backdrop.setNightMix(0.0)
      sky.starOpacityUniform.value = 0.0
      updateAtmosphereFog(fogUniforms, {
        sunDir,
        horizonColor: cFogDay,
        zenithColor: cZenithDay,
        sunScatterColor: cScatterDay,
        density: 0.0032,
        scatterStrength: 0.30,
      })
      host.setNightMix(0.0)
    }

    host.updateSunDirection(sunDir, sunColor, sunIntensity)
    sky.stars.visible = sky.starOpacityUniform.value > 0.02
    water.update(timeOfDay * 12.0, sunDir, sunColor, fogUniforms.uHorizonFog.value, night > 0.25 ? Math.min(1, (night - 0.25) / 0.75) : 0.0)

    out.timeOfDay = timeOfDay
    out.headlightIntensity = headlightIntensity
    out.hlBoost = night > 0.01 ? 2.6 + night * 1.4 : 0.0
    out.tlBaseBoost = 2.45
    out.tlBrakeBoost = 3.6
    return out
  }

  const trackedTextures: THREE.Texture[] = [
    asphaltTex.map,
    asphaltTex.normalMap,
    asphaltTex.armMap,
    ...sky.trackedTextures,
    ...backdrop.trackedTextures,
  ]

  return {
    id: 'sandbox-environment',
    handlers: [
      [MESH_ROAD, handleRoad],
      [MESH_BOX, handleBox],
    ],
    boxFallbackHandler: handleBox,
    trackedTextures,
    extraVramBytes: sky.pmremVramBytes,
    beginFrame() {
      bm = 0
      be = 0
      rd = 0
    },
    endFrame() {
      boxMattePool.count = bm
      boxEmissivePool.count = be
      roadPool.count = rd
      flushMeshPools(pools)
    },
    applyQuality,
    applyAtmosphere,
    dispose() {
      for (const p of pools) scene.remove(p)
      scene.remove(water.mesh)
      water.dispose()
      backdrop.dispose()
      scene.remove(hemi)
      scene.remove(rimFill)
      sky.dispose()
      unitBoxGeo.dispose()
      roadMat.dispose()
      boxMatteMat.dispose()
      boxEmissiveMat.dispose()
      asphaltTex.map.dispose()
      asphaltTex.normalMap.dispose()
      asphaltTex.armMap.dispose()
    },
  }
}
