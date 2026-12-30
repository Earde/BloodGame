import fs from 'node:fs'
import path from 'node:path'

function assertLocal(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
}

function extToMime(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  return ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
}

function resolveImgDataUrl(imgSource, label) {
  if (Buffer.isBuffer(imgSource)) return `data:image/png;base64,${imgSource.toString('base64')}`
  assertLocal(fs.existsSync(imgSource), `Missing image for ${label}: ${imgSource}`)
  return `data:${extToMime(imgSource)};base64,${fs.readFileSync(imgSource).toString('base64')}`
}

async function sampleCanvasAt640(browser, imgSource, label, fn, extra = null) {
  const dataUrl = resolveImgDataUrl(imgSource, label)
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } })
  const page = await ctx.newPage()
  try {
    await page.goto('about:blank')
    return await page.evaluate(
      async ({ src, fnBody, extraArg }) => {
        const img = await new Promise((resolve, reject) => {
          const el = new Image()
          el.onload = () => resolve(el)
          el.onerror = () => reject(new Error('Failed to decode image'))
          el.src = src
        })
        const scale = Math.min(1, 640 / img.width, 360 / img.height)
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const g = canvas.getContext('2d')
        g.drawImage(img, 0, 0, w, h)
        const run = new Function('g', 'w', 'h', 'extra', fnBody)
        return run(g, w, h, extraArg)
      },
      { src: dataUrl, fnBody: fn, extraArg: extra },
    )
  } finally {
    await ctx.close()
  }
}

/**
 * Computes luminance zone histogram stats at max 640x360.
 * @param {import('playwright').Browser} browser
 * @param {string | Buffer} imgSource
 */
export async function computeZoneHistogram(browser, imgSource) {
  return sampleCanvasAt640(
    browser,
    imgSource,
    'computeZoneHistogram',
    `
      const rgba = g.getImageData(0, 0, w, h).data;
      const total = w * h;
      const hist = new Uint32Array(256);
      let crushed = 0, clipped = 0, sum = 0, sumSq = 0;
      for (let i = 0; i < total; i++) {
        const o = i * 4, r = rgba[o], gg = rgba[o + 1], b = rgba[o + 2];
        if (r <= 6 && gg <= 6 && b <= 6) crushed++;
        if (r >= 248 && gg >= 248 && b >= 248) clipped++;
        const l = (0.2126 * r + 0.7152 * gg + 0.0722 * b) / 255;
        hist[Math.min(255, Math.max(0, Math.round(l * 255)))]++;
        sum += l; sumSq += l * l;
      }
      const pct = (p) => {
        const target = total * p;
        let acc = 0;
        for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i / 255; }
        return 1;
      };
      const mean = sum / total;
      const p10 = pct(0.10), p50 = pct(0.50), p90 = pct(0.90);
      return {
        crushedBlackRatio: Number((crushed / total).toFixed(6)),
        clippedWhiteRatio: Number((clipped / total).toFixed(6)),
        p10: Number(p10.toFixed(4)), p50: Number(p50.toFixed(4)), p90: Number(p90.toFixed(4)),
        spread: Number((p90 - p10).toFixed(4)),
        stdDev: Number(Math.sqrt(Math.max(0, sumSq / total - mean * mean)).toFixed(4)),
      };
    `,
  )
}

/**
 * Computes roughness AOV channel statistics (R=roughness, G=metalness) at max 640x360.
 * @param {import('playwright').Browser} browser
 * @param {string | Buffer} imgSource
 */
export async function computeRoughnessAovStats(browser, imgSource) {
  return sampleCanvasAt640(
    browser,
    imgSource,
    'computeRoughnessAovStats',
    `
      const rgba = g.getImageData(0, 0, w, h).data;
      const total = w * h;
      const histR = new Uint32Array(256);
      let sumR = 0, sumG = 0, sumB = 0, sumRSq = 0;
      for (let i = 0; i < total; i++) {
        const o = i * 4, r = rgba[o] / 255;
        sumR += r; sumG += rgba[o + 1] / 255; sumB += rgba[o + 2] / 255; sumRSq += r * r;
        histR[rgba[o]]++;
      }
      const pctR = (p) => {
        const target = total * p;
        let acc = 0;
        for (let i = 0; i < 256; i++) { acc += histR[i]; if (acc >= target) return i / 255; }
        return 1;
      };
      const meanR = sumR / total;
      return {
        stdDev: Number(Math.sqrt(Math.max(0, sumRSq / total - meanR * meanR)).toFixed(4)),
        meanR: Number(meanR.toFixed(4)), meanG: Number((sumG / total).toFixed(4)), meanB: Number((sumB / total).toFixed(4)),
        p10: Number(pctR(0.10).toFixed(4)), p90: Number(pctR(0.90).toFixed(4)),
      };
    `,
  )
}

/**
 * Measures calibration grey18 center luminance and chrome sphere contrast (p99 - p50).
 * @param {import('playwright').Browser} browser
 * @param {string | Buffer} imgSource
 * @param {[number, number, number, number]} greyRect
 * @param {[number, number, number, number]} chromeRect
 */
export async function computeCalibrationSphereStats(browser, imgSource, greyRect, chromeRect) {
  return sampleCanvasAt640(
    browser,
    imgSource,
    'computeCalibrationSphereStats',
    `
      const sampleRect = (rect) => {
        const x0 = Math.max(0, Math.min(w - 1, Math.floor(rect[0] * w)));
        const y0 = Math.max(0, Math.min(h - 1, Math.floor(rect[1] * h)));
        const x1 = Math.max(x0 + 1, Math.min(w, Math.ceil(rect[2] * w)));
        const y1 = Math.max(y0 + 1, Math.min(h, Math.ceil(rect[3] * h)));
        const rgba = g.getImageData(x0, y0, x1 - x0, y1 - y0).data;
        const count = (x1 - x0) * (y1 - y0);
        const hist = new Uint32Array(256);
        let sum = 0;
        for (let i = 0; i < count; i++) {
          const o = i * 4;
          const l = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
          sum += l; hist[Math.min(255, Math.max(0, Math.round(l * 255)))]++;
        }
        const pct = (p) => {
          const t = count * p; let acc = 0;
          for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= t) return i / 255; }
          return 1;
        };
        const p50 = pct(0.50), p99 = pct(0.99);
        return {
          meanLuma: Number((sum / count).toFixed(4)),
          p50: Number(p50.toFixed(4)), p99: Number(p99.toFixed(4)),
          chromeContrast: Number((p99 - p50).toFixed(4)),
        };
      };
      return { grey: sampleRect(extra.gRect), chrome: sampleRect(extra.cRect) };
    `,
    { gRect: greyRect, cRect: chromeRect },
  )
}

/**
 * Composites Reference + 5 live AOV passes (Beauty, Clay, Value, Roughness/Metal, Normal) into a 3x2 labeled grid.
 * @param {import('playwright').Browser} browser
 * @param {{ referencePath?: string, beautyBuf: Buffer, clayBuf: Buffer, valueBuf: Buffer, roughnessBuf: Buffer, normalBuf?: Buffer | null, outPath: string, title?: string }} opts
 */
export async function createAovContactSheet(browser, opts) {
  const {
    referencePath,
    beautyBuf,
    clayBuf,
    valueBuf,
    roughnessBuf,
    normalBuf = null,
    outPath,
    title = 'AOV DIAGNOSTIC SHEET',
  } = opts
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
    { label: 'BEAUTY', sublabel: 'AgX + Bloom + 32^3 LUT + SMAA', dataUrl: toDataUrl(beautyBuf), accent: '#ffd29d' },
    { label: 'CLAY', sublabel: 'Matte 0xb8b8b8 + CSM + N8AO', dataUrl: toDataUrl(clayBuf), accent: '#d8dee9' },
    { label: 'VALUE (LUMA)', sublabel: 'Rec.709 focal separation', dataUrl: toDataUrl(valueBuf), accent: '#e5e9f0' },
    { label: 'ROUGH / METAL', sublabel: 'R=rough  G=metal  B=0.18', dataUrl: toDataUrl(roughnessBuf), accent: '#a3be8c' },
    { label: 'NORMAL', sublabel: 'View-space surface normals', dataUrl: Buffer.isBuffer(normalBuf) ? toDataUrl(normalBuf) : null, accent: '#b48ead' },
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
        const cols = 3, rows = 2, tileW = 640, tileH = 360, pad = 16, gap = 12, headerH = 50, footerH = 30
        const canvas = document.createElement('canvas')
        canvas.width = pad * 2 + cols * tileW + (cols - 1) * gap
        canvas.height = headerH + pad * 2 + rows * tileH + (rows - 1) * gap + footerH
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
            g.fillText(`NO ${tile.label} IMAGE`, x + tileW / 2, y + tileH / 2)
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

        // Tiny channel caption bar at the bottom.
        const fy = canvas.height - footerH
        g.fillStyle = '#141a24'
        g.fillRect(0, fy, canvas.width, footerH)
        g.fillStyle = '#2d3748'
        g.fillRect(0, fy, canvas.width, 1)
        g.font = '500 11px ui-monospace, SFMono-Regular, Consolas, monospace'
        g.fillStyle = '#b6c2d2'
        g.textBaseline = 'middle'
        g.fillText(
          'CHANNELS:   REF = Approved Bar   |   BEAUTY = AgX + Bloom + LUT3D + SMAA   |   CLAY = Neutral 0xb8b8b8 + N8AO   |   VALUE = Rec.709   |   ROUGH/METAL = R:rough G:metal B:0.18   |   NORMAL = View-space XYZ',
          pad,
          fy + footerH / 2,
        )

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
        const cols = 3, rows = 2, tileW = 640, tileH = 360, pad = 16, gap = 12, headerH = 50, footerH = 30
        const canvas = document.createElement('canvas')
        canvas.width = pad * 2 + cols * tileW + (cols - 1) * gap
        canvas.height = headerH + pad * 2 + rows * tileH + (rows - 1) * gap + footerH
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
