import fs from 'node:fs'
import path from 'node:path'

function assertLocal(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
}

function extToMime(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  return ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
}

/**
 * Composites Reference + AOV passes (Beauty, Clay, Value, Roughness/Metal) into a labeled dark-studio grid.
 * @param {import('playwright').Browser} browser
 * @param {{ referencePath?: string, beautyBuf: Buffer, clayBuf: Buffer, valueBuf: Buffer, roughnessBuf: Buffer, outPath: string, title?: string }} opts
 */
export async function createAovContactSheet(browser, opts) {
  const { referencePath, beautyBuf, clayBuf, valueBuf, roughnessBuf, outPath, title = 'AOV DIAGNOSTIC SHEET' } = opts
  assertLocal(Buffer.isBuffer(beautyBuf), 'createAovContactSheet requires beautyBuf')
  assertLocal(Buffer.isBuffer(clayBuf), 'createAovContactSheet requires clayBuf')
  assertLocal(Buffer.isBuffer(valueBuf), 'createAovContactSheet requires valueBuf')
  assertLocal(Buffer.isBuffer(roughnessBuf), 'createAovContactSheet requires roughnessBuf')

  const toDataUrl = (buf, mime = 'image/png') => `data:${mime};base64,${buf.toString('base64')}`
  const refUrl = referencePath && fs.existsSync(referencePath)
    ? toDataUrl(fs.readFileSync(referencePath), extToMime(referencePath))
    : null

  const tiles = [
    { label: 'REFERENCE', sublabel: refUrl ? path.basename(referencePath) : 'missing', dataUrl: refUrl, accent: '#9ec7ec' },
    { label: 'BEAUTY', sublabel: 'Final graded output', dataUrl: toDataUrl(beautyBuf), accent: '#ffd29d' },
    { label: 'CLAY', sublabel: 'Matte neutral + CSM + N8AO', dataUrl: toDataUrl(clayBuf), accent: '#d8dee9' },
    { label: 'VALUE (LUMINANCE)', sublabel: 'Rec.709 value check', dataUrl: toDataUrl(valueBuf), accent: '#e5e9f0' },
    { label: 'ROUGHNESS / METAL', sublabel: 'R=rough  G=metal  B=0.18', dataUrl: toDataUrl(roughnessBuf), accent: '#a3be8c' },
  ]

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await ctx.newPage()
  try {
    await page.goto('about:blank')
    const pngBase64 = await page.evaluate(
      async ({ tiles, title }) => {
        const loadImg = (src) =>
          new Promise((resolve, reject) => {
            const img = new Image()
            img.onload = () => resolve(img)
            img.onerror = () => reject(new Error('Failed to decode image in AOV contact sheet'))
            img.src = src
          })

        const images = await Promise.all(tiles.map((t) => (t.dataUrl ? loadImg(t.dataUrl) : Promise.resolve(null))))
        const cols = 3, rows = 2, tileW = 640, tileH = 360, pad = 16, gap = 12, headerH = 50
        const canvas = document.createElement('canvas')
        canvas.width = pad * 2 + cols * tileW + (cols - 1) * gap
        canvas.height = headerH + pad * 2 + rows * tileH + (rows - 1) * gap
        const g = canvas.getContext('2d')

        g.fillStyle = '#0f131a'
        g.fillRect(0, 0, canvas.width, canvas.height)
        g.fillStyle = '#171d27'
        g.fillRect(0, 0, canvas.width, headerH)
        g.fillStyle = '#2d3748'
        g.fillRect(0, headerH - 1, canvas.width, 1)
        g.font = '700 18px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
        g.fillStyle = '#f3f6fb'
        g.textBaseline = 'middle'
        g.fillText(title, pad, headerH / 2)

        tiles.forEach((tile, i) => {
          const x = pad + (i % cols) * (tileW + gap)
          const y = headerH + pad + Math.floor(i / cols) * (tileH + gap)
          const img = images[i]

          g.fillStyle = '#090c11'
          g.fillRect(x, y, tileW, tileH)
          if (img) {
            const scale = Math.min(tileW / img.width, tileH / img.height)
            const dw = img.width * scale, dh = img.height * scale
            g.drawImage(img, x + (tileW - dw) / 2, y + (tileH - dh) / 2, dw, dh)
          } else {
            g.font = '600 16px ui-monospace, SFMono-Regular, Consolas, monospace'
            g.fillStyle = '#6c7a91'
            g.textAlign = 'center'
            g.textBaseline = 'middle'
            g.fillText('NO REFERENCE IMAGE', x + tileW / 2, y + tileH / 2)
            g.textAlign = 'left'
          }

          g.strokeStyle = '#313b4f'
          g.lineWidth = 2
          g.strokeRect(x + 1, y + 1, tileW - 2, tileH - 2)

          const px = x + 10, py = y + tileH - 54
          g.fillStyle = 'rgba(10, 13, 18, 0.84)'
          g.fillRect(px, py, 290, 44)
          g.strokeStyle = tile.accent
          g.lineWidth = 1
          g.strokeRect(px, py, 290, 44)

          g.textBaseline = 'top'
          g.font = '700 13px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
          g.fillStyle = tile.accent
          g.fillText(tile.label, px + 10, py + 7)
          g.font = '500 12px ui-monospace, SFMono-Regular, Consolas, monospace'
          g.fillStyle = '#d3dce8'
          g.fillText(tile.sublabel, px + 10, py + 24)
        })

        const lx = pad + 2 * (tileW + gap)
        const ly = headerH + pad + (tileH + gap)
        g.fillStyle = '#141a24'
        g.fillRect(lx, ly, tileW, tileH)
        g.strokeStyle = '#313b4f'
        g.lineWidth = 2
        g.strokeRect(lx + 1, ly + 1, tileW - 2, tileH - 2)

        g.textBaseline = 'top'
        g.font = '700 16px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
        g.fillStyle = '#ffd29d'
        g.fillText('AOV CHANNEL KEY', lx + 28, ly + 32)

        const notes = [
          ['REFERENCE', '#9ec7ec', 'Approved Vice Coast Golden Hour bar'],
          ['BEAUTY', '#ffd29d', 'ACES Filmic + Bloom + 32^3 LUT + SMAA'],
          ['CLAY', '#d8dee9', 'Neutral matte 0xb8b8b8 — shadows & N8AO'],
          ['VALUE', '#e5e9f0', 'Rec.709 luma — focal separation check'],
          ['ROUGH / METAL', '#a3be8c', 'Red = roughness  |  Green = metalness'],
        ]
        notes.forEach(([k, c, desc], idx) => {
          const ny = ly + 82 + idx * 46
          g.fillStyle = c
          g.fillRect(lx + 28, ny + 4, 12, 12)
          g.font = '700 13px ui-monospace, SFMono-Regular, Consolas, monospace'
          g.fillText(k, lx + 50, ny + 2)
          g.font = '400 13px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
          g.fillStyle = '#c0cbd9'
          g.fillText(desc, lx + 178, ny + 2)
        })

        return canvas.toDataURL('image/png').split(',')[1]
      },
      { tiles, title },
    )

    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, Buffer.from(pngBase64, 'base64'))
    return outPath
  } finally {
    await ctx.close()
  }
}

/**
 * Composites 3 reference images (row 1) over 3 live captures (row 2) into a 3x2 dark-studio triptych PNG.
 * @param {import('playwright').Browser} browser
 * @param {{ refPaths: [string, string, string], liveBufs: [Buffer, Buffer, Buffer], labels?: [string, string, string], refTitles?: [string, string, string], liveSublabel?: string, outPath: string, title?: string }} opts
 */
export async function createReferenceTriptychCompare(browser, opts) {
  const {
    refPaths,
    liveBufs,
    labels = ['01-golden-hero', '02-chase-action', '03-street-overview'],
    refTitles = ['REF 01: Hero 3/4', 'REF 02: Chase Action', 'REF 03: Street Overview'],
    liveSublabel = 'Golden Hour 17.6h (medium)',
    outPath,
    title = 'REFERENCE VS LIVE — 3×2 TRIPTYCH COMPARE',
  } = opts
  assertLocal(Array.isArray(refPaths) && refPaths.length === 3, 'createReferenceTriptychCompare requires 3 refPaths')
  assertLocal(Array.isArray(liveBufs) && liveBufs.length === 3 && liveBufs.every(Buffer.isBuffer), 'createReferenceTriptychCompare requires 3 liveBufs')

  const toDataUrl = (buf, mime = 'image/png') => `data:${mime};base64,${buf.toString('base64')}`
  const tiles = [
    ...refPaths.map((p, i) => ({
      label: refTitles[i],
      sublabel: p && fs.existsSync(p) ? path.basename(p) : 'missing',
      dataUrl: p && fs.existsSync(p) ? toDataUrl(fs.readFileSync(p), extToMime(p)) : null,
      accent: '#9ec7ec',
    })),
    ...liveBufs.map((buf, i) => ({
      label: `LIVE: ${labels[i] ?? `0${i + 1}`}`,
      sublabel: liveSublabel,
      dataUrl: toDataUrl(buf),
      accent: '#ffd29d',
    })),
  ]

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await ctx.newPage()
  try {
    await page.goto('about:blank')
    const pngBase64 = await page.evaluate(
      async ({ tiles, title }) => {
        const loadImg = (src) =>
          new Promise((resolve, reject) => {
            const img = new Image()
            img.onload = () => resolve(img)
            img.onerror = () => reject(new Error('Failed to decode image in triptych compare'))
            img.src = src
          })
        const images = await Promise.all(tiles.map((t) => (t.dataUrl ? loadImg(t.dataUrl) : Promise.resolve(null))))
        const cols = 3, rows = 2, tileW = 640, tileH = 360, pad = 16, gap = 12, headerH = 50
        const canvas = document.createElement('canvas')
        canvas.width = pad * 2 + cols * tileW + (cols - 1) * gap
        canvas.height = headerH + pad * 2 + rows * tileH + (rows - 1) * gap
        const g = canvas.getContext('2d')

        g.fillStyle = '#0f131a'
        g.fillRect(0, 0, canvas.width, canvas.height)
        g.fillStyle = '#171d27'
        g.fillRect(0, 0, canvas.width, headerH)
        g.fillStyle = '#2d3748'
        g.fillRect(0, headerH - 1, canvas.width, 1)
        g.font = '700 18px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
        g.fillStyle = '#f3f6fb'
        g.textBaseline = 'middle'
        g.fillText(title, pad, headerH / 2)

        tiles.forEach((tile, i) => {
          const x = pad + (i % cols) * (tileW + gap)
          const y = headerH + pad + Math.floor(i / cols) * (tileH + gap)
          const img = images[i]
          g.fillStyle = '#090c11'
          g.fillRect(x, y, tileW, tileH)
          if (img) {
            const scale = Math.min(tileW / img.width, tileH / img.height)
            const dw = img.width * scale, dh = img.height * scale
            g.drawImage(img, x + (tileW - dw) / 2, y + (tileH - dh) / 2, dw, dh)
          } else {
            g.font = '600 16px ui-monospace, SFMono-Regular, Consolas, monospace'
            g.fillStyle = '#6c7a91'
            g.textAlign = 'center'
            g.textBaseline = 'middle'
            g.fillText('NO REFERENCE IMAGE', x + tileW / 2, y + tileH / 2)
            g.textAlign = 'left'
          }
          g.strokeStyle = '#313b4f'
          g.lineWidth = 2
          g.strokeRect(x + 1, y + 1, tileW - 2, tileH - 2)

          const px = x + 10, py = y + tileH - 54
          g.fillStyle = 'rgba(10, 13, 18, 0.84)'
          g.fillRect(px, py, 286, 44)
          g.strokeStyle = tile.accent
          g.lineWidth = 1
          g.strokeRect(px, py, 286, 44)

          g.textBaseline = 'top'
          g.font = '700 13px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
          g.fillStyle = tile.accent
          g.fillText(tile.label, px + 10, py + 7)
          g.font = '500 12px ui-monospace, SFMono-Regular, Consolas, monospace'
          g.fillStyle = '#d3dce8'
          g.fillText(tile.sublabel, px + 10, py + 24)
        })

        return canvas.toDataURL('image/png').split(',')[1]
      },
      { tiles, title },
    )

    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, Buffer.from(pngBase64, 'base64'))
    return outPath
  } finally {
    await ctx.close()
  }
}
