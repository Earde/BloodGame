import * as THREE from 'three'
import { chainOnBeforeCompile } from './shader-utils'

export interface AtmosphereFogUniforms {
  uFogDensity: { value: number }
  uHeightFalloff: { value: number }
  uFogBaseY: { value: number }
  uHorizonFog: { value: THREE.Color }
  uZenithFog: { value: THREE.Color }
  uSunScatterColor: { value: THREE.Color }
  uSunDir: { value: THREE.Vector3 }
  uSunScatterStrength: { value: number }
  uInteriorFogSuppress: { value: number }
}

export interface AtmosphereFogInit {
  density?: number
  heightFalloff?: number
  baseY?: number
  horizonColor?: THREE.ColorRepresentation
  zenithColor?: THREE.ColorRepresentation
  sunScatterColor?: THREE.ColorRepresentation
  sunDir?: THREE.Vector3
  scatterStrength?: number
}

export interface AtmosphereFogUpdate {
  sunDir?: THREE.Vector3
  horizonColor?: THREE.ColorRepresentation
  zenithColor?: THREE.ColorRepresentation
  sunScatterColor?: THREE.ColorRepresentation
  density?: number
  heightFalloff?: number
  baseY?: number
  scatterStrength?: number
  interiorSuppress?: number
}

export function createAtmosphereFog(initial?: AtmosphereFogInit): AtmosphereFogUniforms {
  return {
    uFogDensity: { value: initial?.density ?? 0.0042 },
    uHeightFalloff: { value: initial?.heightFalloff ?? 0.055 },
    uFogBaseY: { value: initial?.baseY ?? 0.0 },
    uHorizonFog: { value: new THREE.Color(initial?.horizonColor ?? '#e9a47e') },
    uZenithFog: { value: new THREE.Color(initial?.zenithColor ?? '#5578a8') },
    uSunScatterColor: { value: new THREE.Color(initial?.sunScatterColor ?? '#ffb878') },
    uSunDir: {
      value: (initial?.sunDir?.clone() ?? new THREE.Vector3(0.76, 0.26, -0.58)).normalize(),
    },
    uSunScatterStrength: { value: initial?.scatterStrength ?? 0.42 },
    uInteriorFogSuppress: { value: 0.0 },
  }
}

export function updateAtmosphereFog(
  u: AtmosphereFogUniforms,
  opts: AtmosphereFogUpdate,
): void {
  if (opts.sunDir !== undefined) u.uSunDir.value.copy(opts.sunDir).normalize()
  if (opts.horizonColor !== undefined) u.uHorizonFog.value.set(opts.horizonColor)
  if (opts.zenithColor !== undefined) u.uZenithFog.value.set(opts.zenithColor)
  if (opts.sunScatterColor !== undefined) u.uSunScatterColor.value.set(opts.sunScatterColor)
  if (opts.density !== undefined) u.uFogDensity.value = opts.density
  if (opts.heightFalloff !== undefined) u.uHeightFalloff.value = opts.heightFalloff
  if (opts.baseY !== undefined) u.uFogBaseY.value = opts.baseY
  if (opts.scatterStrength !== undefined) u.uSunScatterStrength.value = opts.scatterStrength
  if (opts.interiorSuppress !== undefined) {
    u.uInteriorFogSuppress.value = Math.max(0, Math.min(1, opts.interiorSuppress))
  }
}

const patchedMaterials = new WeakSet<THREE.Material>()

/**
 * Patches a Three.js material with analytical exponential height fog
 * (Wenzel / Quilez integral) plus Rayleigh zenith blend and Mie sun inscatter.
 * Call after `setupMaterial(mat)` so CSM chaining remains intact.
 */
export function applyAtmosphericHeightFog(
  mat: THREE.Material,
  uniforms: AtmosphereFogUniforms,
): void {
  if (patchedMaterials.has(mat)) return
  patchedMaterials.add(mat)

  if ('fog' in mat) {
    (mat as THREE.MeshStandardMaterial).fog = true
  }

  chainOnBeforeCompile(mat, 'atmo-height-fog', (shader) => {
    shader.uniforms.uFogDensity = uniforms.uFogDensity
    shader.uniforms.uHeightFalloff = uniforms.uHeightFalloff
    shader.uniforms.uFogBaseY = uniforms.uFogBaseY
    shader.uniforms.uHorizonFog = uniforms.uHorizonFog
    shader.uniforms.uZenithFog = uniforms.uZenithFog
    shader.uniforms.uSunScatterColor = uniforms.uSunScatterColor
    shader.uniforms.uSunDir = uniforms.uSunDir
    shader.uniforms.uSunScatterStrength = uniforms.uSunScatterStrength
    shader.uniforms.uInteriorFogSuppress = uniforms.uInteriorFogSuppress

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vAtmoWorldPos;',
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
        #include <project_vertex>
        vec4 atmoWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          atmoWp = instanceMatrix * atmoWp;
        #endif
        atmoWp = modelMatrix * atmoWp;
        vAtmoWorldPos = atmoWp.xyz;
        `,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uFogDensity;
        uniform float uHeightFalloff;
        uniform float uFogBaseY;
        uniform vec3 uHorizonFog;
        uniform vec3 uZenithFog;
        uniform vec3 uSunScatterColor;
        uniform vec3 uSunDir;
        uniform float uSunScatterStrength;
        uniform float uInteriorFogSuppress;
        varying vec3 vAtmoWorldPos;
        `,
      )
      .replace(
        '#include <fog_fragment>',
        /* glsl */ `
        vec3 atmoToFrag = vAtmoWorldPos - cameraPosition;
        float atmoDist = length(atmoToFrag);
        vec3 atmoDir = atmoToFrag / max(atmoDist, 0.0001);
        float atmoH0 = max(cameraPosition.y - uFogBaseY, -4.0);
        float atmoH1 = max(vAtmoWorldPos.y - uFogBaseY, -4.0);
        float atmoK = max(uHeightFalloff, 0.0001);
        float atmoDh = atmoH1 - atmoH0;
        float atmoOpt = (abs(atmoDh) > 0.001)
          ? uFogDensity * atmoDist * (exp(-atmoK * atmoH0) - exp(-atmoK * atmoH1)) / (atmoK * atmoDh)
          : uFogDensity * atmoDist * exp(-atmoK * atmoH0);
        atmoOpt = clamp(atmoOpt, 0.0, 8.0);
        float atmoSuppress = 1.0 - clamp(uInteriorFogSuppress, 0.0, 1.0);
        float atmoFactor = clamp((1.0 - exp(-atmoOpt)) * atmoSuppress, 0.0, 0.96);
        float atmoElev = clamp(atmoDir.y, 0.0, 1.0);
        vec3 atmoBaseCol = mix(uHorizonFog, uZenithFog, smoothstep(0.0, 0.45, atmoElev));
        float atmoSunAmt = pow(max(dot(atmoDir, normalize(uSunDir + vec3(1e-5))), 0.0001), 8.0);
        vec3 atmoCol = atmoBaseCol + uSunScatterColor * atmoSunAmt * uSunScatterStrength;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, atmoCol, atmoFactor);
        `,
      )
  })
}
