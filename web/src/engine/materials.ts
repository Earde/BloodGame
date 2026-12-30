import * as THREE from 'three'
import { chainOnBeforeCompile } from './shader-utils'

export interface PbrTextureSet {
  map: THREE.Texture
  normalMap: THREE.Texture
  armMap: THREE.Texture
}

export async function loadPbrSet(
  loader: THREE.TextureLoader,
  dir: string,
  id: string,
  repeatX: number,
  repeatY: number,
  maxAniso: number,
): Promise<PbrTextureSet> {
  const base = `${dir}/${id}`
  const [map, normalMap, armMap] = await Promise.all([
    loader.loadAsync(`${base}_diffuse_1k.jpg`),
    loader.loadAsync(`${base}_nor_gl_1k.jpg`),
    loader.loadAsync(`${base}_arm_1k.jpg`),
  ])
  map.colorSpace = THREE.SRGBColorSpace
  for (const t of [map, normalMap, armMap]) {
    t.wrapS = THREE.RepeatWrapping
    t.wrapT = THREE.RepeatWrapping
    t.repeat.set(repeatX, repeatY)
    t.anisotropy = Math.min(8, maxAniso)
    t.needsUpdate = true
  }
  return { map, normalMap, armMap }
}

export function applyMacroVariationPatch(
  mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  cacheKey = 'asphalt-macro',
): void {
  chainOnBeforeCompile(mat, cacheKey, (shader) => {
    shader.vertexShader = 'varying vec3 vRoadWp;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvRoadWp = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;',
    )
    shader.fragmentShader = 'varying vec3 vRoadWp;\n' + shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float laneWear = 1.0 - smoothstep(0.25, 1.5, abs(abs(vRoadWp.x) - 4.2));
        float macroA = sin(vRoadWp.z * 0.065 + vRoadWp.x * 0.14);
        float macroB = cos(vRoadWp.z * 0.032 - vRoadWp.x * 0.08 + 1.1);
        float macro = clamp(0.94 + macroA * 0.04 + macroB * 0.03, 0.86, 1.04);
        vec3 warmShift = mix(vec3(0.98, 0.99, 1.01), vec3(1.03, 1.01, 0.97), clamp(macroA * 0.5 + 0.5, 0.0, 1.0));
        diffuseColor.rgb = max(diffuseColor.rgb * mix(1.0, 0.86, laneWear * 0.40) * macro * warmShift, vec3(0.0));`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float trackPolish = 1.0 - smoothstep(0.20, 1.4, abs(abs(vRoadWp.x) - 4.2));
        roughnessFactor = clamp(roughnessFactor - trackPolish * 0.04 + 0.02 * sin(vRoadWp.z * 0.09), 0.84, 0.99);`,
      )
  })
}

export interface FoliageWindHandle {
  uTime: { value: number }
  uStrength: { value: number }
}

export function applyFoliageWindPatch(
  mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  cacheKey = 'foliage-wind',
): FoliageWindHandle {
  const uTime = { value: 0 }
  const uStrength = { value: 0.14 }
  chainOnBeforeCompile(mat, cacheKey, (shader) => {
    shader.uniforms.uWindTime = uTime
    shader.uniforms.uWindStrength = uStrength
    shader.vertexShader =
      'uniform float uWindTime;\nuniform float uWindStrength;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float windMask = clamp(position.y * 0.25, 0.0, 1.0);
        transformed.x += sin(uWindTime * 1.6 + position.z * 0.7) * uWindStrength * windMask;
        transformed.z += cos(uWindTime * 1.2 + position.x * 0.6) * uWindStrength * 0.65 * windMask;`,
      )
  })
  return { uTime, uStrength }
}
