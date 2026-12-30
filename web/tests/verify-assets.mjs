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
    const box = {
      min: [Infinity, Infinity, Infinity],
      max: [-Infinity, -Infinity, -Infinity],
    }

    const nodes = root.listNodes()
    for (const node of nodes) {
      const mesh = node.getMesh()
      if (!mesh) continue
      const worldMat = node.getWorldMatrix()
      for (const prim of mesh.listPrimitives()) {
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
      meshes: Array.from(meshesByName.keys()),
      validatorErrors: validation.issues.numErrors,
      validatorWarnings: validation.issues.numWarnings,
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
