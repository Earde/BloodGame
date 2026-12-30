import fs from 'node:fs'
import path from 'node:path'
import { ARTIFACTS_DIR, BASELINES_DIR, assert } from './lib/harness.mjs'

function copyIfExists(relPath, promoted) {
  const src = path.join(ARTIFACTS_DIR, relPath)
  if (!fs.existsSync(src)) return
  const dst = path.join(BASELINES_DIR, relPath)
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.copyFileSync(src, dst)
  promoted.push(`web/test-baselines/${relPath.replace(/\\/g, '/')}`)
}

function main() {
  assert(fs.existsSync(ARTIFACTS_DIR), `Missing artifacts directory at ${ARTIFACTS_DIR} — run verify.ps1 first`)
  const promoted = []

  // Core solo + P2P reference baselines.
  copyIfExists('01-start-chase.png', promoted)
  copyIfExists('02-after-chase.png', promoted)
  copyIfExists('p2p-05-host-overview.png', promoted)

  // Every scenario's hero + filmstrip baselines.
  const scenariosDir = path.join(ARTIFACTS_DIR, 'scenarios')
  if (fs.existsSync(scenariosDir)) {
    const entries = fs
      .readdirSync(scenariosDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      copyIfExists(path.join('scenarios', entry.name, '01-hero-3quarter.png'), promoted)
      copyIfExists(path.join('scenarios', entry.name, '04-filmstrip.png'), promoted)
    }
  }

  assert(promoted.length > 0, 'No artifacts found to promote to baselines')
  fs.mkdirSync(BASELINES_DIR, { recursive: true })
  const manifest = {
    updatedAt: new Date().toISOString(),
    count: promoted.length,
    files: promoted,
  }
  fs.writeFileSync(path.join(BASELINES_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(JSON.stringify(manifest, null, 2))
}

main()
