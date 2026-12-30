import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateBytes } from 'gltf-validator'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')
const repoRoot = path.resolve(webRoot, '..')
const budgetsPath = path.join(repoRoot, 'assets', 'asset-budgets.json')
const assetsDir = path.join(webRoot, 'public', 'assets')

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

async function main() {
  assert(fs.existsSync(budgetsPath), `Missing ${budgetsPath}`)
  const config = JSON.parse(fs.readFileSync(budgetsPath, 'utf8'))
  const assetFilter = parseAssetFilter(process.argv.slice(2))
  const targetAssets = assetFilter
    ? config.assets.filter((spec) => assetFilter.has(spec.file))
    : config.assets
  assert(targetAssets.length > 0, `No matching assets for --asset filter`)
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  const results = []

  for (const spec of targetAssets) {
    const filePath = path.join(assetsDir, spec.file)
    assert(fs.existsSync(filePath), `Missing asset file: ${filePath}`)

    const bytes = fs.readFileSync(filePath)
    assert(bytes.byteLength <= spec.maxBytes, `${spec.file}: ${bytes.byteLength}B > maxBytes ${spec.maxBytes}B`)

    // 1. Khronos gltf-validator schema + buffer check.
    const validation = await validateBytes(new Uint8Array(bytes))
    assert(
      validation.issues.numErrors === 0,
      `${spec.file}: gltf-validator reported ${validation.issues.numErrors} error(s): ${JSON.stringify(
        validation.issues.messages.filter((m) => m.severity === 0),
      )}`,
    )

    // 2. gltf-transform structural, vertex-color, triangle & world-bounds check.
    const doc = await io.readBinary(new Uint8Array(bytes))
    const root = doc.getRoot()
    const meshesByName = new Map()
    for (const mesh of root.listMeshes()) {
      meshesByName.set(mesh.getName(), mesh)
    }

    for (const reqName of spec.requiredMeshes || []) {
      assert(meshesByName.has(reqName), `${spec.file}: missing required mesh '${reqName}' (found: ${Array.from(meshesByName.keys()).join(', ')})`)
    }

    for (const vcName of spec.vertexColorMeshes || []) {
      const mesh = meshesByName.get(vcName)
      assert(mesh, `${spec.file}: missing vertex-color mesh '${vcName}'`)
      const hasColor = mesh.listPrimitives().every((p) => p.getAttribute('COLOR_0') !== null)
      assert(hasColor, `${spec.file}: mesh '${vcName}' is missing COLOR_0 vertex color attribute`)
    }

    let totalTriangles = 0
    const warnings = []
    const box = {
      min: [Infinity, Infinity, Infinity],
      max: [-Infinity, -Infinity, -Infinity],
    }

    // 3. PBR & Geometry QA checks (materials cap, dielectric albedo range, ARM occlusion).
    const materials = root.listMaterials()
    const maxMaterials = spec.maxMaterials ?? 8
    assert(
      materials.length <= maxMaterials,
      `${spec.file}: materials=${materials.length} exceeds maxMaterials=${maxMaterials}`,
    )

    for (const mat of materials) {
      const matName = mat.getName() || '(unnamed)'
      const baseColor = mat.getBaseColorFactor()
      const emissive = mat.getEmissiveFactor()
      const metallic = mat.getMetallicFactor()
      const isEmissive = Math.max(emissive[0], emissive[1], emissive[2]) > 0.01
      const isTransparent = mat.getAlphaMode() === 'BLEND' || baseColor[3] < 0.99
      const isMetal = metallic > 0.35
      const hasBaseTex = mat.getBaseColorTexture() !== null

      if (!spec.tintable && !hasBaseTex && !isEmissive && !isTransparent && !isMetal) {
        const srgb = [linearToSrgbByte(baseColor[0]), linearToSrgbByte(baseColor[1]), linearToSrgbByte(baseColor[2])]
        const maxCh = Math.max(...srgb)
        const lumaSrgb = 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2]
        assert(
          lumaSrgb >= 38 && maxCh <= 235,
          `${spec.file}: dielectric material '${matName}' baseColorFactor sRGB=${JSON.stringify(srgb)} (luma=${lumaSrgb.toFixed(1)}) outside [38, 235]`,
        )
      }

      const mrTex = mat.getMetallicRoughnessTexture()
      const mrName = (mrTex?.getName() || '') + ' ' + (mrTex?.getURI() || '')
      const isArmTex = /\b(arm|orm)\b|_(arm|orm)([^a-z0-9]|$)/i.test(mrName)
      if (isArmTex && !mat.getOcclusionTexture()) {
        const msg = `${spec.file}: material '${matName}' uses ARM/ORM texture '${mrName.trim()}' without occlusionTexture`
        if (spec.requireOcclusion === true) {
          assert(false, msg)
        } else {
          warnings.push(msg)
        }
      }
    }

    const nodes = root.listNodes()
    for (const node of nodes) {
      const worldMat = node.getWorldMatrix()
      const det = mat3DeterminantFromMat4(worldMat)
      assert(
        det > -1e-6,
        `${spec.file}: node '${node.getName() || '(unnamed)'}' has negative scale determinant (${det.toFixed(4)})`,
      )
      const mesh = node.getMesh()
      if (!mesh) continue
      for (const prim of mesh.listPrimitives()) {
        const mat = prim.getMaterial()
        if (materialHasAnyTexture(mat)) {
          assert(
            prim.getAttribute('TEXCOORD_0') !== null,
            `${spec.file}: mesh '${mesh.getName()}' references textures on material '${mat.getName() || '(unnamed)'}' without TEXCOORD_0`,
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

    assert(totalTriangles > 0 && totalTriangles <= spec.maxTriangles, `${spec.file}: triangles=${totalTriangles} exceeds maxTriangles=${spec.maxTriangles}`)

    const widthX = box.max[0] - box.min[0]
    const heightY = box.max[1] - box.min[1]
    const lengthZ = box.max[2] - box.min[2]
    const minY = box.min[1]

    if (spec.bounds) {
      const [loMinY, hiMinY] = spec.bounds.minY
      assert(minY >= loMinY && minY <= hiMinY, `${spec.file}: minY=${minY.toFixed(4)} outside [${loMinY}, ${hiMinY}] (asset base must match declared minY ground/pivot contact)`)
      const [loW, hiW] = spec.bounds.widthX
      assert(widthX >= loW && widthX <= hiW, `${spec.file}: widthX=${widthX.toFixed(3)} outside [${loW}, ${hiW}]`)
      const [loH, hiH] = spec.bounds.heightY
      assert(heightY >= loH && heightY <= hiH, `${spec.file}: heightY=${heightY.toFixed(3)} outside [${loH}, ${hiH}]`)
      const [loL, hiL] = spec.bounds.lengthZ
      assert(lengthZ >= loL && lengthZ <= hiL, `${spec.file}: lengthZ=${lengthZ.toFixed(3)} outside [${loL}, ${hiL}]`)
    }

    results.push({
      file: spec.file,
      bytes: bytes.byteLength,
      triangles: totalTriangles,
      materials: materials.length,
      meshes: Array.from(meshesByName.keys()),
      validatorErrors: validation.issues.numErrors,
      validatorWarnings: validation.issues.numWarnings,
      qaWarnings: warnings,
      bounds: {
        minY: Number(minY.toFixed(4)),
        widthX: Number(widthX.toFixed(3)),
        heightY: Number(heightY.toFixed(3)),
        lengthZ: Number(lengthZ.toFixed(3)),
      },
    })
  }

  console.log(JSON.stringify({ ok: true, assets: results }, null, 2))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
