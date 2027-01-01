import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { Document, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { auditGlbBuffer, auditLod1Buffer } from './verify-assets.mjs'

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  CRC_TABLE[i] = c >>> 0
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

function encodeRgbPng(width, height, pixelFn) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bitDepth
  ihdr[9] = 2 // RGB
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowStride = 1 + width * 3
  const raw = Buffer.alloc(height * rowStride)
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowStride
    raw[rowStart] = 0 // filter None
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelFn(x, y)
      const p = rowStart + 1 + x * 3
      raw[p] = r
      raw[p + 1] = g
      raw[p + 2] = b
    }
  }
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))])
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)

async function buildGlb({
  baseColorFactor = [0.25, 0.25, 0.25, 1],
  roughnessFactor = 0.65,
  uvs = [0, 0, 1, 0, 0, 1],
  colors = null,
  normalPng = null,
  armPng = null,
  armName = 'wood_arm_1k',
  attachOcclusion = false,
  materialCount = 1,
  withSkin = false,
  jointCount = 2,
  animations = [],
} = {}) {
  const doc = new Document()
  const buf = doc.createBuffer()
  const scene = doc.createScene('scene')
  const mesh = doc.createMesh('test_mesh')

  for (let m = 0; m < materialCount; m++) {
    const mat = doc.createMaterial(`mat_${m}`)
      .setBaseColorFactor(baseColorFactor)
      .setMetallicFactor(0.0)
      .setRoughnessFactor(roughnessFactor)
    if (normalPng) {
      const tex = doc.createTexture(`norm_${m}`).setImage(normalPng).setMimeType('image/png')
      mat.setNormalTexture(tex)
    }
    if (armPng) {
      const tex = doc.createTexture(`${armName}_${m}`).setImage(armPng).setMimeType('image/png')
      mat.setMetallicRoughnessTexture(tex)
      if (attachOcclusion) mat.setOcclusionTexture(tex)
    }

    const pos = doc.createAccessor(`pos_${m}`).setBuffer(buf).setType('VEC3').setArray(
      new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    )
    const norm = doc.createAccessor(`nrm_${m}`).setBuffer(buf).setType('VEC3').setArray(
      new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    )
    const idx = doc.createAccessor(`idx_${m}`).setBuffer(buf).setType('SCALAR').setArray(
      new Uint16Array([0, 1, 2]),
    )
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', pos)
      .setAttribute('NORMAL', norm)
      .setIndices(idx)
      .setMaterial(mat)

    if (uvs) {
      prim.setAttribute('TEXCOORD_0', doc.createAccessor(`uv_${m}`).setBuffer(buf).setType('VEC2').setArray(new Float32Array(uvs)))
    }
    if (colors) {
      prim.setAttribute('COLOR_0', doc.createAccessor(`col_${m}`).setBuffer(buf).setType('VEC4').setArray(new Float32Array(colors)))
    }
    if (withSkin) {
      prim.setAttribute('JOINTS_0', doc.createAccessor(`jnt_${m}`).setBuffer(buf).setType('VEC4').setArray(new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])))
      prim.setAttribute('WEIGHTS_0', doc.createAccessor(`wgt_${m}`).setBuffer(buf).setType('VEC4').setArray(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])))
    }
    mesh.addPrimitive(prim)
  }

  const meshNode = doc.createNode('node_0').setMesh(mesh)
  scene.addChild(meshNode)

  let rootJoint = null
  if (withSkin) {
    const skin = doc.createSkin('skin_0')
    for (let j = 0; j < jointCount; j++) {
      const joint = doc.createNode(`joint_${j}`)
      if (!rootJoint) {
        rootJoint = joint
        scene.addChild(joint)
      } else {
        rootJoint.addChild(joint)
      }
      skin.addJoint(joint)
    }
    meshNode.setSkin(skin)
  }

  for (const animSpec of animations) {
    const anim = doc.createAnimation(animSpec.name)
    const duration = animSpec.duration ?? 1.0
    const targetNode = rootJoint || meshNode
    const input = doc.createAccessor(`anim_in_${animSpec.name}`).setBuffer(buf).setType('SCALAR').setArray(
      new Float32Array(duration <= 0 ? [0, 0.0005] : [0, duration]),
    )
    const output = doc.createAccessor(`anim_out_${animSpec.name}`).setBuffer(buf).setType('VEC3').setArray(new Float32Array([0, 0, 0, 0, 0.1, 0]))
    const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR')
    const ch = doc.createAnimationChannel().setTargetNode(targetNode).setTargetPath('translation').setSampler(sampler)
    anim.addSampler(sampler).addChannel(ch)
  }

  return io.writeBinary(doc)
}

const baseSpec = { file: 'fixture.glb', maxBytes: 1024 * 1024, maxTriangles: 100 }
let passed = 0

// (a) Valid GLB passes
{
  const glb = await buildGlb({
    baseColorFactor: [0.3, 0.25, 0.2, 1],
    roughnessFactor: 0.72,
    colors: [0.2, 0.2, 0.2, 1, 0.6, 0.6, 0.6, 1, 0.9, 0.9, 0.9, 1],
  })
  const res = await auditGlbBuffer(glb, baseSpec)
  assert.equal(res.triangles, 1)
  assert.equal(res.materials, 1)
  assert.deepEqual(res.roughnessRange, [0.72, 0.72])
  passed++
}

// (b) Dielectric albedo outside [38, 230] fails (both too dark and clipped white)
{
  const darkGlb = await buildGlb({ baseColorFactor: [0.005, 0.005, 0.005, 1] })
  await assert.rejects(() => auditGlbBuffer(darkGlb, baseSpec), /outside \[38, 230\]/)

  const whiteGlb = await buildGlb({ baseColorFactor: [0.95, 0.95, 0.95, 1] })
  await assert.rejects(() => auditGlbBuffer(whiteGlb, baseSpec), /outside \[38, 230\]/)
  passed++
}

// (c) Collapsed zero-area TEXCOORD_0 fails
{
  const badUvGlb = await buildGlb({ uvs: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5] })
  await assert.rejects(() => auditGlbBuffer(badUvGlb, baseSpec), /collapsed zero-area TEXCOORD_0/)
  passed++
}

// (d) Uniform constant COLOR_0 fails
{
  const flatColGlb = await buildGlb({
    colors: [0.5, 0.5, 0.5, 1, 0.5, 0.5, 0.5, 1, 0.5, 0.5, 0.5, 1],
  })
  await assert.rejects(() => auditGlbBuffer(flatColGlb, baseSpec), /uniform constant COLOR_0/)
  passed++
}

// (e) Bad normal PNG (meanB < 180) fails while valid tangent-space normal PNG passes
{
  const badNormal = encodeRgbPng(4, 4, () => [200, 100, 50])
  const badGlb = await buildGlb({ normalPng: badNormal })
  await assert.rejects(() => auditGlbBuffer(badGlb, baseSpec), /meanB=.*< 180/)

  const goodNormal = encodeRgbPng(4, 4, (x, y) => [124 + (x % 3) * 4, 124 + (y % 3) * 4, 255])
  const goodGlb = await buildGlb({ normalPng: goodNormal })
  const res = await auditGlbBuffer(goodGlb, baseSpec)
  assert.equal(res.qaWarnings.length, 0)
  passed++
}

// (f) Archetype 'building' allows 12 materials by default while 'prop' caps at 6
{
  const twelveMatGlb = await buildGlb({ materialCount: 12 })
  const res = await auditGlbBuffer(twelveMatGlb, { ...baseSpec, archetype: 'building' })
  assert.equal(res.materials, 12)
  await assert.rejects(
    () => auditGlbBuffer(twelveMatGlb, { ...baseSpec, archetype: 'prop' }),
    /exceeds maxMaterials=6/,
  )
  passed++
}

// (g) ARM/ORM metallicRoughnessTexture requires occlusionTexture by default
{
  const armPng = encodeRgbPng(4, 4, () => [220, 180, 0])
  const missingOccGlb = await buildGlb({ armPng, armName: 'wood_arm_1k', attachOcclusion: false })
  await assert.rejects(
    () => auditGlbBuffer(missingOccGlb, baseSpec),
    /without occlusionTexture/,
  )
  const validOccGlb = await buildGlb({ armPng, armName: 'wood_arm_1k', attachOcclusion: true })
  const res = await auditGlbBuffer(validOccGlb, baseSpec)
  assert.equal(res.qaWarnings.length, 0)
  passed++
}

// (h) requireSkin, maxJoints, and requiredAnimations checks
{
  const noSkinGlb = await buildGlb()
  await assert.rejects(
    () => auditGlbBuffer(noSkinGlb, { ...baseSpec, requireSkin: true }),
    /no skins/,
  )
  const riggedGlb = await buildGlb({
    withSkin: true,
    jointCount: 4,
    animations: [{ name: 'Idle', duration: 1.2 }, { name: 'Walk', duration: 0.9 }],
  })
  const okRes = await auditGlbBuffer(riggedGlb, {
    ...baseSpec,
    requireSkin: true,
    maxJoints: 6,
    requiredAnimations: ['Idle', 'Walk'],
  })
  assert.equal(okRes.skins, 1)
  assert.equal(okRes.maxJoints, 4)
  assert.deepEqual(okRes.animations, ['Idle', 'Walk'])
  await assert.rejects(
    () => auditGlbBuffer(riggedGlb, { ...baseSpec, requireSkin: true, maxJoints: 2 }),
    /exceeds maxJoints=2/,
  )
  await assert.rejects(
    () => auditGlbBuffer(riggedGlb, { ...baseSpec, requiredAnimations: ['Idle', 'Run'] }),
    /missing required animation 'Run'/,
  )
  const zeroDurGlb = await buildGlb({ withSkin: true, animations: [{ name: 'Idle', duration: 0 }] })
  await assert.rejects(
    () => auditGlbBuffer(zeroDurGlb, { ...baseSpec, requiredAnimations: ['Idle'] }),
    /zero\/non-positive duration/,
  )
  passed++
}

// (i) lod1-clean-pass: valid reduced LOD1 passes with lod1MaxBytes and requireCleanLod1MeshNames
{
  const lod1Doc = new Document()
  const buf = lod1Doc.createBuffer()
  const scene = lod1Doc.createScene('scene')
  const mesh = lod1Doc.createMesh('shop_walls')
  const mat = lod1Doc.createMaterial('shop_walls_mat').setBaseColorFactor([0.5, 0.5, 0.5, 1])
  const prim = lod1Doc.createPrimitive()
    .setAttribute('POSITION', lod1Doc.createAccessor('pos').setBuffer(buf).setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])))
    .setAttribute('NORMAL', lod1Doc.createAccessor('nrm').setBuffer(buf).setType('VEC3').setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])))
    .setIndices(lod1Doc.createAccessor('idx').setBuffer(buf).setType('SCALAR').setArray(new Uint16Array([0, 1, 2])))
    .setMaterial(mat)
  mesh.addPrimitive(prim)
  scene.addChild(lod1Doc.createNode('node_0').setMesh(mesh))
  const lod1Glb = await io.writeBinary(lod1Doc)
  const res = await auditLod1Buffer(lod1Glb, { triangles: 4 }, {
    file: 'coastal_shop.glb',
    lod1MaxBytes: lod1Glb.byteLength + 1024,
    requireCleanLod1MeshNames: true,
  })
  assert.equal(res.triangles, 1)
  assert.deepEqual(res.meshes, ['shop_walls'])
  assert.deepEqual(res.materials, ['shop_walls_mat'])
  passed++
}

// (j) lod1-exceeds-max-bytes-fail
{
  const lod1Glb = await buildGlb()
  await assert.rejects(
    () => auditLod1Buffer(lod1Glb, { triangles: 4 }, { file: 'coastal_shop.glb', lod1MaxBytes: lod1Glb.byteLength - 1 }),
    /lod1MaxBytes/,
  )
  passed++
}

// (k) lod1-suffix-leak-fail: .001 material suffix always fails, .001 mesh suffix fails when opted in
{
  const makeSuffixedGlb = async (meshName, matName) => {
    const doc = new Document()
    const buf = doc.createBuffer()
    const scene = doc.createScene('scene')
    const mesh = doc.createMesh(meshName)
    const mat = doc.createMaterial(matName).setBaseColorFactor([0.5, 0.5, 0.5, 1])
    mesh.addPrimitive(
      doc.createPrimitive()
        .setAttribute('POSITION', doc.createAccessor('pos').setBuffer(buf).setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])))
        .setAttribute('NORMAL', doc.createAccessor('nrm').setBuffer(buf).setType('VEC3').setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])))
        .setIndices(doc.createAccessor('idx').setBuffer(buf).setType('SCALAR').setArray(new Uint16Array([0, 1, 2])))
        .setMaterial(mat),
    )
    scene.addChild(doc.createNode('node_0').setMesh(mesh))
    return io.writeBinary(doc)
  }
  const badMatGlb = await makeSuffixedGlb('clean_mesh', 'wall_mat.001')
  await assert.rejects(
    () => auditLod1Buffer(badMatGlb, { triangles: 4 }, { file: 'coastal_shop.glb' }),
    /LOD1 material 'wall_mat\.001' leaks Blender numeric suffix/,
  )
  const badMeshGlb = await makeSuffixedGlb('wall_mesh.001', 'clean_mat')
  const allowedRes = await auditLod1Buffer(badMeshGlb, { triangles: 4 }, { file: 'legacy.glb' })
  assert.equal(allowedRes.triangles, 1)
  await assert.rejects(
    () => auditLod1Buffer(badMeshGlb, { triangles: 4 }, { file: 'coastal_shop.glb', requireCleanLod1MeshNames: true }),
    /LOD1 mesh 'wall_mesh\.001' leaks Blender numeric suffix/,
  )
  passed++
}

console.log(JSON.stringify({ ok: true, passed }))
