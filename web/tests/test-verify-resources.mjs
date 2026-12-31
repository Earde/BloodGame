import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runResourceChecks } from './verify-resources.mjs'

function writeFixtureFile(root, rel, content) {
  const full = path.join(root, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content, 'utf8')
}

function makeCleanFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodgame-res-test-'))
  writeFixtureFile(root, 'assets/manifest.json', JSON.stringify({
    hdris: [{ id: 'sunset_hdri', outFile: 'web/public/assets/sunset.hdr' }],
    textures: [{ id: 'asphalt_01', outDir: 'web/public/assets/pbr/asphalt_01' }],
    models: [{ id: 'car', outFile: 'web/public/assets/car.glb' }],
  }, null, 2))
  writeFixtureFile(root, 'assets/asset-budgets.json', JSON.stringify({
    assets: [{ file: 'prop.glb' }],
  }, null, 2))
  writeFixtureFile(root, 'web/public/assets/sunset.hdr', 'hdr')
  writeFixtureFile(root, 'web/public/assets/pbr/asphalt_01/diffuse.jpg', 'jpg')
  writeFixtureFile(root, 'web/public/assets/car.glb', 'glb')
  writeFixtureFile(root, 'web/public/assets/prop.glb', 'glb')
  writeFixtureFile(root, 'assets/scripts/build.py', "TEX = 'asphalt_01'\n")
  writeFixtureFile(root, 'web/src/engine/sky.ts', [
    "const HDR = 'sunset.hdr'",
    'const FRAG = `',
    '  uniform float uIntensity;',
    '  varying vec3 vDir;',
    '  void main() {',
    '    float d = clamp(dot(normalize(vDir), vec3(0.0, 1.0, 0.0)), 0.0, 1.0);',
    '    float g = pow(max(d, 0.0001), 4.0) * pow(2.0, 0.5) * pow(clamp(d, 0.0, 1.0), 1.5);',
    '    float h = 1.0 - smoothstep(-0.35, 0.0, vDir.y);',
    '    // pow(rawVar, 2.0) and smoothstep(1.0, 0.0, x) and fract(sin(dot(p, q))) in comments are safe',
    '    gl_FragColor = vec4(vec3(g * h * uIntensity), 1.0);',
    '  }',
    '`',
    'export function sky() { return HDR + FRAG }',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/slices/env.ts', [
    'export function setupEnv(setupMaterial, applyMacroVariationPatch, mat) {',
    '  setupMaterial(mat)',
    "  applyMacroVariationPatch(mat, 'macro')",
    '}',
    'export function otherFn(chainOnBeforeCompile, matB) {',
    "  chainOnBeforeCompile(matB, 'k', (shader) => {",
    "    shader.fragmentShader = 'uniform float uFade;\\n' + shader.fragmentShader.replace('#include <opaque_fragment>', 'float f = pow(abs(vUv.x), 2.0) * uFade;')",
    '  })',
    '}',
    '',
  ].join('\n'))
  return root
}

const results = []

function runCase(name, mutate, assertFn) {
  const root = makeCleanFixture()
  try {
    mutate(root)
    const report = runResourceChecks(root)
    assertFn(report)
    results.push({ name, ok: true })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

runCase('clean-valid-fixture', () => {}, (report) => {
  assert.equal(report.ok, true)
  assert.deepEqual(report.issues, [])
  assert.equal(report.assetFilesChecked, 4)
  assert.equal(report.manifestEntriesChecked, 2)
  assert.ok(report.shadersChecked >= 2)
})

runCase('untracked-asset-file', (root) => {
  writeFixtureFile(root, 'web/public/assets/orphan.glb', 'orphan')
}, (report) => {
  assert.equal(report.ok, false)
  assert.ok(report.issues.some((i) => i.kind === 'untracked-asset-file' && i.file === 'web/public/assets/orphan.glb'))
})

runCase('unused-manifest-entry', (root) => {
  writeFixtureFile(root, 'assets/manifest.json', JSON.stringify({
    hdris: [{ id: 'sunset_hdri', outFile: 'web/public/assets/sunset.hdr' }],
    textures: [
      { id: 'asphalt_01', outDir: 'web/public/assets/pbr/asphalt_01' },
      { id: 'dead_tex_99', outDir: 'web/public/assets/pbr/dead_tex_99' },
    ],
    models: [{ id: 'car', outFile: 'web/public/assets/car.glb' }],
  }, null, 2))
}, (report) => {
  assert.equal(report.ok, false)
  assert.ok(report.issues.some((i) => i.kind === 'unused-manifest-entry' && i.id === 'dead_tex_99'))
})

runCase('unused-glsl-uniform', (root) => {
  writeFixtureFile(root, 'web/src/slices/dead_u.ts', [
    'const FRAG = `',
    '  uniform float uDead;',
    '  void main() { gl_FragColor = vec4(1.0); }',
    '`',
    'export const F = FRAG',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  assert.ok(report.issues.some((i) => i.kind === 'unused-glsl-uniform' && i.uniform === 'uDead'))
})

runCase('inverted-smoothstep', (root) => {
  writeFixtureFile(root, 'web/src/slices/bad_ss.ts', [
    'const FRAG = `',
    '  varying float vX;',
    '  void main() {',
    '    float a = smoothstep(1.5, 0.25, vX);',
    '    float b = smoothstep(0.0, -0.35, vX);',
    '    float c = smoothstep(0.5, 0.5, vX);',
    '    float ok = smoothstep(-0.35, 0.0, vX);',
    '    gl_FragColor = vec4(a + b + c + ok);',
    '  }',
    '`',
    'export const F = FRAG',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  const hits = report.issues.filter((i) => i.kind === 'inverted-smoothstep')
  assert.equal(hits.length, 3)
  assert.deepEqual(hits.map((h) => [h.edge0, h.edge1]), [[1.5, 0.25], [0, -0.35], [0.5, 0.5]])
})

runCase('driver-unsafe-cell-hash-sky-and-ocean', (root) => {
  writeFixtureFile(root, 'web/src/engine/sky.ts', [
    "const HDR = 'sunset.hdr'",
    'const FRAG = `',
    '  void main() { float n = fract(sin(dot(vec2(1.0), vec2(12.9898, 78.233))) * 43758.5); gl_FragColor = vec4(n); }',
    '`',
    'export const S = HDR + FRAG',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/slices/fx.ts', [
    'const FRAG = `',
    '  varying vec3 vOceanNormal;',
    '  void main() {',
    '    float h = fract(sin(dot(vOceanNormal.xz, vec2(12.9898, 78.233))) * 43758.5);',
    '    gl_FragColor = vec4(h);',
    '  }',
    '`',
    'export const W = FRAG',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/slices/ocean_mesh.ts', [
    'const helper = "fract(sin(dot(p, q)))"',
    'export const H = helper',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  const hits = report.issues.filter((i) => i.kind === 'driver-unsafe-cell-hash')
  assert.equal(hits.length, 3)
  assert.ok(hits.some((h) => h.file.endsWith('sky.ts')))
  assert.ok(hits.some((h) => h.file.endsWith('fx.ts')))
  assert.ok(hits.some((h) => h.file.endsWith('ocean_mesh.ts')))
})

runCase('unsafe-glsl-pow', (root) => {
  writeFixtureFile(root, 'web/src/slices/bad_pow.ts', [
    'const FRAG = `',
    '  varying float vD;',
    '  void main() {',
    '    float bad1 = pow(vD, 6.0);',
    '    float bad2 = pow(-2.0, vD);',
    '    float bad3 = pow(0.0, vD);',
    '    float bad4 = pow(maxVal, 2.0);',
    '    float ok1 = pow(max(vD, 0.0001), 6.0);',
    '    float ok2 = pow(clamp(vD, 0.0, 1.0), 2.0);',
    '    float ok3 = pow(abs(vD), 2.0);',
    '    float ok4 = pow(10.0, vD);',
    '    float ok5 = pow(0.5, vD);',
    '    gl_FragColor = vec4(bad1 + bad2 + bad3 + bad4 + ok1 + ok2 + ok3 + ok4 + ok5);',
    '  }',
    '`',
    'export const F = FRAG',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/slices/bad_pow_patch.ts', [
    'export function patch(chainOnBeforeCompile, mat) {',
    "  chainOnBeforeCompile(mat, 'k', (shader) => {",
    "    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', 'float p = pow(sunDot, 4.0);')",
    '  })',
    '}',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  const hits = report.issues.filter((i) => i.kind === 'unsafe-glsl-pow')
  assert.equal(hits.length, 5)
  assert.deepEqual(hits.map((h) => h.arg), ['vD', '-2.0', '0.0', 'maxVal', 'sunDot'])
})

runCase('csm-chain-order-fail-and-cross-scope-pass', (root) => {
  writeFixtureFile(root, 'web/src/slices/bad_csm.ts', [
    'export function build(setupMaterial, csm, applyMacroVariationPatch, applyAlbedoLiftPatch, chainOnBeforeCompile) {',
    '  const matA = {}',
    "  applyMacroVariationPatch(matA, 'a')",
    '  setupMaterial(matA)',
    '  const matB = {}',
    '  if (true) {',
    "    applyAlbedoLiftPatch(matB, 'b')",
    '  }',
    '  csm.setupMaterial(matB)',
    '  const matC = {}',
    "  chainOnBeforeCompile(matC, 'c', () => {})",
    '  setupMaterial(matC)',
    '}',
    'export function okSeparateA(applyMacroVariationPatch, mat) {',
    "  applyMacroVariationPatch(mat, 'x')",
    '}',
    'export function okSeparateB(setupMaterial, mat) {',
    '  setupMaterial(mat)',
    '}',
    'export function okIfElse(applyMacroVariationPatch, setupMaterial, mat) {',
    '  if (Math.random() > 0.5) {',
    "    applyMacroVariationPatch(mat, 'y')",
    '  } else {',
    '    setupMaterial(mat)',
    '  }',
    '}',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  const hits = report.issues.filter((i) => i.kind === 'csm-chain-order')
  assert.deepEqual(hits.map((h) => [h.variable, h.patchHelper]), [
    ['matA', 'applyMacroVariationPatch'],
    ['matB', 'applyAlbedoLiftPatch'],
    ['matC', 'chainOnBeforeCompile'],
  ])
})

runCase('nondeterministic-slice-clock', (root) => {
  writeFixtureFile(root, 'web/src/engine/clock_helper.ts', [
    'export function nowMs() { return performance.now() + Date.now() + Math.random() }',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/slices/bad_clock.ts', [
    '// performance.now() and Date.now() and Math.random() in comments are safe',
    'export const doc = "performance.now() Date.now() Math.random()"',
    'export function update() {',
    '  const a = performance.now()',
    '  const b = Date.now()',
    '  const c = Math.random()',
    '  return a + b + c',
    '}',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  const hits = report.issues.filter((i) => i.kind === 'nondeterministic-slice-clock')
  assert.equal(hits.length, 3)
  assert.ok(hits.every((h) => h.file === 'web/src/slices/bad_clock.ts'))
  assert.deepEqual(hits.map((h) => h.call), ['performance.now', 'Date.now', 'Math.random'])
})

runCase('unsafe-glsl-normalize', (root) => {
  writeFixtureFile(root, 'web/src/slices/bad_norm.ts', [
    'const FRAG = `',
    '  uniform vec3 uSunDir;',
    '  varying vec3 vA; varying vec3 vB;',
    '  void main() {',
    '    vec3 h = normalize(vA + vB);',
    '    vec3 l = normalize(uSunDir);',
    '    vec3 ok = normalize(vA + vB + vec3(1e-5));',
    '    gl_FragColor = vec4(h + l + ok, 1.0);',
    '  }',
    '`',
    'export const F = FRAG',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  const hits = report.issues.filter((i) => i.kind === 'unsafe-glsl-normalize')
  assert.deepEqual(hits.map((h) => h.arg), ['vA + vB', 'uSunDir'])
})

runCase('csm-chain-order-extended-patch-helpers', (root) => {
  writeFixtureFile(root, 'web/src/slices/bad_csm_ext.ts', [
    'export function bad(setupMaterial, applyWetAsphaltPatch, applyWorldWeatheringPatch, matA, matB) {',
    '  applyWetAsphaltPatch(matA, {})',
    '  setupMaterial(matA)',
    '  applyWorldWeatheringPatch(matB, {})',
    '  setupMaterial(matB)',
    '}',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  const hits = report.issues.filter((i) => i.kind === 'csm-chain-order')
  assert.deepEqual(hits.map((h) => [h.variable, h.patchHelper]), [
    ['matA', 'applyWetAsphaltPatch'],
    ['matB', 'applyWorldWeatheringPatch'],
  ])
})

runCase('unsafe-glsl-normalize-in-chain-patch', (root) => {
  writeFixtureFile(root, 'web/src/slices/bad_norm_patch.ts', [
    'export function patch(chainOnBeforeCompile, mat) {',
    "  chainOnBeforeCompile(mat, 'k', (shader) => {",
    "    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', 'vec3 n = normalize(vA + vB);')",
    '  })',
    '}',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  const hits = report.issues.filter((i) => i.kind === 'unsafe-glsl-normalize')
  assert.deepEqual(hits.map((h) => h.arg), ['vA + vB'])
})

runCase('driver-unsafe-cell-hash-global-and-playable-ts-prop', (root) => {
  writeFixtureFile(root, 'web/src/slices/sandbox/backdrop.ts', [
    'const PLANTERS = [[0, 0, 1, 1]]',
    "const frag = 'float h = fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5);'",
    'export { PLANTERS, frag }',
    '',
  ].join('\n'))
}, (report) => {
  assert.equal(report.ok, false)
  assert.ok(report.issues.some((i) => i.kind === 'driver-unsafe-cell-hash' && i.file.endsWith('backdrop.ts')))
  assert.ok(report.issues.some((i) => i.kind === 'playable-zone-ts-prop' && i.file.endsWith('backdrop.ts')))
})

console.log(JSON.stringify({ ok: true, passed: results.length, cases: results }, null, 2))
