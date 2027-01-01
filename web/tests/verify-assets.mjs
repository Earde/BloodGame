import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { validateBytes } from 'gltf-validator'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { inspectNormalTexture, inspectPrimitiveUvAndVcol } from './lib/gltf-qa.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')
const repoRoot = path.resolve(webRoot, '..')
const budgetsPath = path.join(repoRoot, 'assets', 'asset-budgets.json')
const palettePath = path.join(repoRoot, 'assets', 'material-palette.json')
const assetsDir = path.join(webRoot, 'public', 'assets')

export const ARCHETYPE_MAX_MATERIALS = {
  building: 14,
  interior: 14,
  vehicle: 10,
  character: 10,
  weapon: 8,
  prop: 6,
  foliage: 6,
}

const DEFAULT_ALBEDO_BOUNDS = { minSrgb: 38, maxSrgb: 230 }

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSET GATE FAILED: ${msg}`)
}

function expandBounds(box, x, y, z) {
  if (x < box.min[0]) box.min[0] = x
  if (y < box.min[1]) box.min[1] = y
  if (z < box.min[2]) box.min[2] = z
  if (x > box.max[0]) box.max[0] = x
  if (y > box.max[1]) box.max[1] = y
  if (z > box.max[2]) box.max[2] = z
}

function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ]
}

function linearToSrgbByte(v) {
  const c = Math.max(0, Math.min(1, v))
  const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.round(srgb * 255)
}

function mat3DeterminantFromMat4(m) {
  return (
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[4] * (m[1] * m[10] - m[2] * m[9]) +
    m[8] * (m[1] * m[6] - m[2] * m[5])
  )
}

function materialHasAnyTexture(mat) {
  if (!mat) return false
  return Boolean(
    mat.getBaseColorTexture() ||
    mat.getMetallicRoughnessTexture() ||
    mat.getNormalTexture() ||
    mat.getOcclusionTexture() ||
    mat.getEmissiveTexture(),
  )
}

function parseAssetFilter(argv) {
  const idx = argv.indexOf('--asset')
  if (idx === -1 || !argv[idx + 1]) return null
  return new Set(
    argv[idx + 1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
}

export async function auditGlbBuffer(bytes, spec, palette = null) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const fileName = spec.file || '(buffer)'
  if (spec.maxBytes !== undefined) {
    assert(buf.byteLength <= spec.maxBytes, `${fileName}: ${buf.byteLength}B > maxBytes ${spec.maxBytes}B`)
  }

  // 1. Khronos gltf-validator schema + buffer check.
  const validation = await validateBytes(buf)
  assert(
    validation.issues.numErrors === 0,
    `${fileName}: gltf-validator reported ${validation.issues.numErrors} error(s): ${JSON.stringify(
      validation.issues.messages.filter((m) => m.severity === 0),
    )}`,
  )

  // 2. gltf-transform structural, vertex-color, triangle & world-bounds check.
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  const doc = await io.readBinary(buf)
  const root = doc.getRoot()
  const meshesByName = new Map()
  for (const mesh of root.listMeshes()) {
    meshesByName.set(mesh.getName(), mesh)
  }

  for (const reqName of spec.requiredMeshes || []) {
    assert(meshesByName.has(reqName), `${fileName}: missing required mesh '${reqName}' (found: ${Array.from(meshesByName.keys()).join(', ')})`)
  }

  for (const vcName of spec.vertexColorMeshes || []) {
    const mesh = meshesByName.get(vcName)
    assert(mesh, `${fileName}: missing vertex-color mesh '${vcName}'`)
    const hasColor = mesh.listPrimitives().every((p) => p.getAttribute('COLOR_0') !== null)
    assert(hasColor, `${fileName}: mesh '${vcName}' is missing COLOR_0 vertex color attribute`)
  }

  const skins = root.listSkins()
  const maxJointCount = skins.reduce((mx, s) => Math.max(mx, s.listJoints().length), 0)
  if (spec.requireSkin) {
    assert(skins.length > 0, `${fileName}: requireSkin=true but GLB has no skins`)
    const skinNodeNames = new Set(
      root.listNodes().filter((n) => n.getSkin() !== null && n.getMesh() !== null).map((n) => n.getMesh().getName()),
    )
    assert(skinNodeNames.size > 0, `${fileName}: requireSkin=true but no mesh node references a skin`)
    for (const node of root.listNodes()) {
      if (!node.getSkin() || !node.getMesh()) continue
      for (const prim of node.getMesh().listPrimitives()) {
        assert(
          prim.getAttribute('JOINTS_0') !== null && prim.getAttribute('WEIGHTS_0') !== null,
          `${fileName}: skinned mesh '${node.getMesh().getName()}' is missing JOINTS_0 or WEIGHTS_0`,
        )
      }
    }
  }
  if (spec.maxJoints !== undefined) {
    assert(maxJointCount <= spec.maxJoints, `${fileName}: skin joints=${maxJointCount} exceeds maxJoints=${spec.maxJoints}`)
  }

  const animations = root.listAnimations()
  const animNames = animations.map((a) => a.getName())
  if (Array.isArray(spec.requiredAnimations) && spec.requiredAnimations.length > 0) {
    const animByName = new Map(animations.map((a) => [a.getName(), a]))
    for (const reqAnim of spec.requiredAnimations) {
      const anim = animByName.get(reqAnim)
      assert(anim, `${fileName}: missing required animation '${reqAnim}' (found: ${animNames.join(', ')})`)
      const channels = anim.listChannels()
      assert(channels.length > 0, `${fileName}: animation '${reqAnim}' has no channels`)
      let maxTime = 0
      for (const ch of channels) {
        const input = ch.getSampler()?.getInput()
        if (!input || input.getCount() === 0) continue
        const lastT = input.getElement(input.getCount() - 1, [0])[0]
        if (lastT > maxTime) maxTime = lastT
      }
      assert(maxTime > 0.001, `${fileName}: animation '${reqAnim}' has zero/non-positive duration (${maxTime})`)
    }
  }

  let totalTriangles = 0
  const warnings = []
  const box = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  }

  // 3. PBR & Geometry QA checks (materials cap, dielectric albedo range, ARM occlusion, normal maps, roughness range).
  const boundsCfg = palette?.dielectricAlbedoBounds ?? DEFAULT_ALBEDO_BOUNDS
  const minSrgb = boundsCfg.minSrgb ?? DEFAULT_ALBEDO_BOUNDS.minSrgb
  const maxSrgb = boundsCfg.maxSrgb ?? DEFAULT_ALBEDO_BOUNDS.maxSrgb
  const materials = root.listMaterials()
  const maxMaterials = spec.maxMaterials ?? ARCHETYPE_MAX_MATERIALS[spec.archetype] ?? 8
  assert(
    materials.length <= maxMaterials,
    `${fileName}: materials=${materials.length} exceeds maxMaterials=${maxMaterials}`,
  )

  let minRough = Infinity
  let maxRough = -Infinity
  for (const mat of materials) {
    const matName = mat.getName() || '(unnamed)'
    const baseColor = mat.getBaseColorFactor()
    const emissive = mat.getEmissiveFactor()
    const metallic = mat.getMetallicFactor()
    const rough = mat.getRoughnessFactor()
    if (rough < minRough) minRough = rough
    if (rough > maxRough) maxRough = rough

    const isEmissive = Math.max(emissive[0], emissive[1], emissive[2]) > 0.01
    const isTransparent = mat.getAlphaMode() === 'BLEND' || baseColor[3] < 0.99
    const isMetal = metallic > 0.35
    const hasBaseTex = mat.getBaseColorTexture() !== null

    if (!spec.tintable && !hasBaseTex && !isEmissive && !isTransparent && !isMetal) {
      const srgb = [linearToSrgbByte(baseColor[0]), linearToSrgbByte(baseColor[1]), linearToSrgbByte(baseColor[2])]
      const maxCh = Math.max(...srgb)
      const lumaSrgb = 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2]
      assert(
        lumaSrgb >= minSrgb && maxCh <= maxSrgb,
        `${fileName}: dielectric material '${matName}' baseColorFactor sRGB=${JSON.stringify(srgb)} (luma=${lumaSrgb.toFixed(1)}) outside [${minSrgb}, ${maxSrgb}]`,
      )
    }

    const mrTex = mat.getMetallicRoughnessTexture()
    const mrName = (mrTex?.getName() || '') + ' ' + (mrTex?.getURI() || '')
    const isArmTex = /\b(arm|orm)\b|_(arm|orm)([^a-z0-9]|$)/i.test(mrName)
    if (isArmTex && !mat.getOcclusionTexture()) {
      const msg = `${fileName}: material '${matName}' uses ARM/ORM texture '${mrName.trim()}' without occlusionTexture`
      if (spec.requireOcclusion === false) {
        warnings.push(msg)
      } else {
        assert(false, msg)
      }
    }

    const normTex = mat.getNormalTexture()
    if (normTex) {
      const normRes = inspectNormalTexture(normTex, matName, fileName)
      warnings.push(...normRes.warnings)
    }
  }

  for (const mesh of root.listMeshes()) {
    const meshName = mesh.getName() || '(unnamed)'
    for (const prim of mesh.listPrimitives()) {
      const qaRes = inspectPrimitiveUvAndVcol(prim, meshName, fileName, spec)
      warnings.push(...qaRes.warnings)
    }
  }

  const nodes = root.listNodes()
  for (const node of nodes) {
    const worldMat = node.getWorldMatrix()
    const det = mat3DeterminantFromMat4(worldMat)
    assert(
      det > -1e-6,
      `${fileName}: node '${node.getName() || '(unnamed)'}' has negative scale determinant (${det.toFixed(4)})`,
    )
    const mesh = node.getMesh()
    if (!mesh) continue
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial()
      if (materialHasAnyTexture(mat)) {
        assert(
          prim.getAttribute('TEXCOORD_0') !== null,
          `${fileName}: mesh '${mesh.getName()}' references textures on material '${mat.getName() || '(unnamed)'}' without TEXCOORD_0`,
        )
      }
      const pos = prim.getAttribute('POSITION')
      const idx = prim.getIndices()
      if (idx) totalTriangles += Math.floor(idx.getCount() / 3)
      else if (pos) totalTriangles += Math.floor(pos.getCount() / 3)

      if (pos) {
        const v = [0, 0, 0]
        for (let i = 0; i < pos.getCount(); i++) {
          pos.getElement(i, v)
          const [wx, wy, wz] = transformPoint(worldMat, v[0], v[1], v[2])
          expandBounds(box, wx, wy, wz)
        }
      }
    }
  }

  assert(
    totalTriangles > 0 && (spec.maxTriangles === undefined || totalTriangles <= spec.maxTriangles),
    `${fileName}: triangles=${totalTriangles} exceeds maxTriangles=${spec.maxTriangles}`,
  )

  const widthX = box.max[0] - box.min[0]
  const heightY = box.max[1] - box.min[1]
  const lengthZ = box.max[2] - box.min[2]
  const minY = box.min[1]

  if (spec.bounds) {
    if (spec.bounds.minY) {
      const [loMinY, hiMinY] = spec.bounds.minY
      assert(minY >= loMinY && minY <= hiMinY, `${fileName}: minY=${minY.toFixed(4)} outside [${loMinY}, ${hiMinY}] (asset base must match declared minY ground/pivot contact)`)
    }
    const [loW, hiW] = spec.bounds.widthX
    assert(widthX >= loW && widthX <= hiW, `${fileName}: widthX=${widthX.toFixed(3)} outside [${loW}, ${hiW}]`)
    const [loH, hiH] = spec.bounds.heightY
    assert(heightY >= loH && heightY <= hiH, `${fileName}: heightY=${heightY.toFixed(3)} outside [${loH}, ${hiH}]`)
    const [loL, hiL] = spec.bounds.lengthZ
    assert(lengthZ >= loL && lengthZ <= hiL, `${fileName}: lengthZ=${lengthZ.toFixed(3)} outside [${loL}, ${hiL}]`)
  }

  const roughnessRange = materials.length > 0
    ? [Number(minRough.toFixed(4)), Number(maxRough.toFixed(4))]
    : [0, 0]

  return {
    file: fileName,
    bytes: buf.byteLength,
    triangles: totalTriangles,
    materials: materials.length,
    skins: skins.length,
    maxJoints: maxJointCount,
    animations: animNames,
    meshes: Array.from(meshesByName.keys()),
    validatorErrors: validation.issues.numErrors,
    validatorWarnings: validation.issues.numWarnings,
    qaWarnings: warnings,
    roughnessRange,
    bounds: {
      minY: Number(minY.toFixed(4)),
      widthX: Number(widthX.toFixed(3)),
      heightY: Number(heightY.toFixed(3)),
      lengthZ: Number(lengthZ.toFixed(3)),
    },
  }
}

export async function auditLod1Buffer(bytes, lod0Result, spec = {}) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const fileName = spec.lod1File || (spec.file ? spec.file.replace(/\.glb$/i, '_lod1.glb') : '(lod1-buffer)')
  const maxBytes = spec.lod1MaxBytes ?? 2_097_152
  assert(buf.byteLength <= maxBytes, `${fileName}: ${buf.byteLength}B > lod1MaxBytes ${maxBytes}B`)

  const validation = await validateBytes(buf)
  assert(
    validation.issues.numErrors === 0,
    `${fileName}: gltf-validator reported ${validation.issues.numErrors} error(s): ${JSON.stringify(
      validation.issues.messages.filter((m) => m.severity === 0),
    )}`,
  )

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  const doc = await io.readBinary(buf)
  const root = doc.getRoot()
  const meshes = root.listMeshes().map((m) => m.getName())
  const materials = root.listMaterials().map((m) => m.getName())
  const suffixRe = /\.\d{3}$/

  for (const matName of materials) {
    assert(!suffixRe.test(matName), `${fileName}: LOD1 material '${matName}' leaks Blender numeric suffix`)
  }
  if (spec.requireCleanLod1MeshNames === true) {
    for (const meshName of meshes) {
      assert(!suffixRe.test(meshName), `${fileName}: LOD1 mesh '${meshName}' leaks Blender numeric suffix`)
    }
  }

  let lod1Triangles = 0
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices()
      const pos = prim.getAttribute('POSITION')
      if (indices) lod1Triangles += indices.getCount() / 3
      else if (pos) lod1Triangles += pos.getCount() / 3
    }
  }
  lod1Triangles = Math.round(lod1Triangles)
  assert(
    lod1Triangles > 0 && lod1Triangles <= lod0Result.triangles,
    `${fileName}: lod1Triangles=${lod1Triangles} must be in (0, ${lod0Result.triangles}]`,
  )

  return { file: fileName, bytes: buf.byteLength, triangles: lod1Triangles, meshes, materials }
}

async function main() {
  assert(fs.existsSync(budgetsPath), `Missing ${budgetsPath}`)
  const config = JSON.parse(fs.readFileSync(budgetsPath, 'utf8'))
  const palette = fs.existsSync(palettePath) ? JSON.parse(fs.readFileSync(palettePath, 'utf8')) : null
  const assetFilter = parseAssetFilter(process.argv.slice(2))
  const targetAssets = assetFilter
    ? config.assets.filter((spec) => assetFilter.has(spec.file))
    : config.assets
  assert(targetAssets.length > 0, `No matching assets for --asset filter`)
  const results = []

  for (const spec of targetAssets) {
    const filePath = path.join(assetsDir, spec.file)
    assert(fs.existsSync(filePath), `Missing asset file: ${filePath}`)
    const bytes = fs.readFileSync(filePath)
    const res = await auditGlbBuffer(bytes, spec, palette)
    const lod1File = spec.file.replace(/\.glb$/i, '_lod1.glb')
    const lod1Path = path.join(assetsDir, lod1File)
    if (fs.existsSync(lod1Path)) {
      res.lod1 = await auditLod1Buffer(fs.readFileSync(lod1Path), res, { ...spec, lod1File })
    }
    results.push(res)
  }

  console.log(JSON.stringify({ ok: true, assets: results }, null, 2))
}

const isDirectRun = Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
if (isDirectRun) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
