import type * as THREE from 'three'
import type { QualityTier } from './renderer-core'
import type { SimTelemetry } from './wasm'

export interface AtmosphereState {
  timeOfDay: number
  headlightIntensity: number
  hlBoost: number
  tlBaseBoost: number
  tlBrakeBoost: number
}

export interface SliceContext {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  setupMaterial: (mat: THREE.Material) => void
  maxAniso: number
}

export type InstanceHandler = (buf: Float32Array, offset: number) => void

export interface RenderSlice {
  readonly id: string
  readonly handlers: ReadonlyArray<readonly [number, InstanceHandler]>
  readonly trackedTextures: readonly THREE.Texture[]
  beginFrame?: (atmosphere: AtmosphereState, telemetry: SimTelemetry) => void
  endFrame?: () => void
  applyQuality?: (tier: QualityTier) => void
  dispose: () => void
}

export function buildDispatchTable(
  slices: readonly RenderSlice[],
): Array<InstanceHandler | undefined> {
  const table: Array<InstanceHandler | undefined> = []
  for (const slice of slices) {
    for (const [kind, handler] of slice.handlers) {
      table[kind] = handler
    }
  }
  return table
}

export function dispatchInstances(
  buf: Float32Array,
  count: number,
  stride: number,
  table: ReadonlyArray<InstanceHandler | undefined>,
  fallback?: InstanceHandler,
): void {
  for (let i = 0; i < count; i++) {
    const offset = i * stride
    const kind = Math.round(buf[offset])
    const handler = kind >= 0 && kind < table.length ? table[kind] : undefined
    if (handler) {
      handler(buf, offset)
    } else if (fallback) {
      fallback(buf, offset)
    }
  }
}
