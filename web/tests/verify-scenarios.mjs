import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  ARTIFACTS_DIR,
  BASELINES_DIR,
  DIST_DIR,
  TESTS_DIR,
  assert,
  attachErrorListeners,
  launchBrowser,
  loadPerfBudgets,
  startStaticServer,
} from './lib/harness.mjs'

async function main() {
  assert(fs.existsSync(path.join(DIST_DIR, 'index.html')), `Missing build output at ${DIST_DIR}`)
  const scenariosDir = path.join(TESTS_DIR, 'scenarios')
  assert(fs.existsSync(scenariosDir), `Missing scenarios directory at ${scenariosDir}`)

  const files = fs
    .readdirSync(scenariosDir)
    .filter((f) => f.endsWith('.mjs'))
    .sort((a, b) => a.localeCompare(b))

  assert(files.length > 0, `No feature scenarios (*.mjs) found in ${scenariosDir}`)

  const budgets = loadPerfBudgets()
  const scenariosOutRoot = path.join(ARTIFACTS_DIR, 'scenarios')
  fs.mkdirSync(scenariosOutRoot, { recursive: true })

  const loadedScenarios = []
  const activeNames = new Set()
  for (const file of files) {
    const fullPath = path.join(scenariosDir, file)
    const mod = await import(pathToFileURL(fullPath).href)
    const scenario = mod.default || mod
    const stem = path.basename(file, '.mjs')
    const name = scenario.name || stem
    assert(typeof scenario.run === 'function', `Scenario ${file} must export run(ctx)`)
    activeNames.add(stem)
    activeNames.add(name)
    loadedScenarios.push({ file, scenario, name })
  }

  for (const entry of fs.readdirSync(scenariosOutRoot, { withFileTypes: true })) {
    if (entry.isDirectory() && !activeNames.has(entry.name)) {
      fs.rmSync(path.join(scenariosOutRoot, entry.name), { recursive: true, force: true })
    }
  }

  const { server, url } = await startStaticServer(DIST_DIR)
  let browser
  const results = []
  let hadFailure = false

  try {
    browser = await launchBrowser()

    for (const { scenario, name } of loadedScenarios) {
      const outDir = path.join(scenariosOutRoot, name)
      fs.mkdirSync(outDir, { recursive: true })

      const errors = { consoleErrors: [], pageErrors: [], failedRequests: [] }
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
      const page = await context.newPage()
      attachErrorListeners(page, name, errors)

      try {
        await page.goto(url, { waitUntil: 'networkidle' })
        await page.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), undefined, { timeout: 60000 })

        const report = await scenario.run({
          page,
          browser,
          url,
          outDir,
          baselinesDir: BASELINES_DIR,
          budgets,
        })

        assert(errors.consoleErrors.length === 0, `Console errors: ${errors.consoleErrors.join(' | ')}`)
        assert(errors.pageErrors.length === 0, `Page errors: ${errors.pageErrors.join(' | ')}`)
        assert(errors.failedRequests.length === 0, `Failed requests: ${errors.failedRequests.join(' | ')}`)

        const fullReport = {
          name,
          description: scenario.description || '',
          ok: true,
          ...report,
          errors,
        }
        fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(fullReport, null, 2))
        results.push({ name, ok: true, reportPath: `web/test-artifacts/scenarios/${name}/report.json`, artifacts: fullReport.artifacts || [] })
      } catch (err) {
        hadFailure = true
        const failReport = {
          name,
          description: scenario.description || '',
          ok: false,
          error: String(err?.stack || err),
          errors,
        }
        fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(failReport, null, 2))
        results.push({ name, ok: false, error: String(err?.message || err), reportPath: `web/test-artifacts/scenarios/${name}/report.json` })
        console.error(`Scenario FAILED: ${name}`, err)
      } finally {
        await context.close()
      }
    }
  } finally {
    if (browser) await browser.close()
    server.close()
  }

  const summary = {
    ok: !hadFailure,
    scenarioCount: results.length,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  }
  fs.writeFileSync(path.join(ARTIFACTS_DIR, 'scenarios-summary.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify(summary, null, 2))

  if (hadFailure) {
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
