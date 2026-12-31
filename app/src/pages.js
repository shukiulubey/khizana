// مصدر صفحات موحّد للكتب المصورة: PDF أو مجموعة صور. الصورة الأصلية لا تُعدَّل أبداً
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.min.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const asset = d => new URL(`./pdfjs/${d}/`, document.baseURI).href

const scaleFor = (w, h, { width, pixels }) => {
  const s = pixels ? Math.sqrt(pixels / (w * h)) : width / w
  return Math.min(s, Math.sqrt(16e6 / (w * h))) // حد لذاكرة الهواتف
}

async function openPdf(blob) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: asset('cmaps'), standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'), iccUrl: asset('iccs'), isEvalSupported: false,
  })
  const pdf = await task.promise
  const active = new WeakMap()
  return {
    count: pdf.numPages,
    async meta() { return (await pdf.getMetadata().catch(() => null))?.info ?? {} },
    async ratio(n) { const v = (await pdf.getPage(n)).getViewport({ scale: 1 }); return v.height / v.width },
    async render(n, canvas, opts) {
      const page = await pdf.getPage(n)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: scaleFor(base.width, base.height, opts) })
      active.get(canvas)?.cancel()
      await active.get(canvas)?.promise.catch(() => {})
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      canvas.dir = 'ltr' // اتجاه rtl الموروث من الواجهة يفكك حروف PDF العربية
      const t = page.render({ canvas, viewport })
      active.set(canvas, t)
      await t.promise
    },
    /** طبقة النص الموجودة أصلاً في PDF الرقمي */
    async textLayer(n, container, width) {
      const page = await pdf.getPage(n)
      const content = await page.getTextContent()
      if (!content.items.some(i => i.str?.trim())) return false
      const scale = width / page.getViewport({ scale: 1 }).width
      container.style.setProperty('--total-scale-factor', scale)
      await new pdfjs.TextLayer({ textContentSource: content, container, viewport: page.getViewport({ scale }) }).render()
      return true
    },
    /** أسطر النص الرقمي بمواضعها. scan: الصفحة صورة، فنصها إن وُجد من آلة أخرى */
    async textLines(n, probe = false) {
      const page = await pdf.getPage(n), view = page.getViewport({ scale: 1 }), { width: w, height: h } = view
      let scan = false
      if (probe) {
        const { fnArray: f, argsArray: a } = await page.getOperatorList(), O = pdfjs.OPS
        const image = new Set([O.paintImageXObject, O.paintInlineImageXObject, O.paintImageMaskXObject, O.paintImageXObjectRepeat, O.paintImageMaskXObjectGroup])
        scan = f.some(x => image.has(x)) && (f.some((x, i) => x === O.setTextRenderingMode && a[i][0] === 3) || !f.includes(O.showText))
      }
      const { items } = await page.getTextContent(), rows = []
      for (const i of items) {
        if (!i.str?.trim()) continue
        const [, , c, d, e, y] = pdfjs.Util.transform(view.transform, i.transform), size = Math.hypot(c, d) || i.height
        const text = i.str.replace(/[\ufb50-\ufdff\ufe70-\ufeff]+/g, s => s.normalize('NFKC')).replace(/\s+/g, ' ')
        const it = { text, x0: e, x1: e + i.width, y, size }
        const r = rows.find(r => Math.abs(r.y - y) < 0.45 * Math.max(size, r.size))
        if (r) { r.items.push(it); r.size = Math.max(r.size, size) } else rows.push({ y, size, items: [it] })
      }
      const lines = []
      for (const r of rows) {
        let l = null
        for (const i of r.items.sort((a, b) => b.x1 - a.x1)) {
          const gap = l ? l.x0 - i.x1 : 0
          if (!l || gap > 2 * r.size) lines.push(l = { text: i.text, x0: i.x0, x1: i.x1 })
          else { l.text += (gap > 0.12 * r.size && !/\s$/.test(l.text) && !/^\s/.test(i.text) ? ' ' : '') + i.text; l.x0 = Math.min(l.x0, i.x0) }
          l.box = [l.x0, r.y - 0.8 * r.size, l.x1, r.y + 0.25 * r.size]
        }
      }
      return { lines: lines.map(l => ({ text: l.text.trim(), box: l.box, confidence: 1 })), w, h, scan }
    },
    async toc() {
      const walk = async items => Promise.all((items ?? []).map(async i => {
        let page = null
        try {
          const dest = typeof i.dest === 'string' ? await pdf.getDestination(i.dest) : i.dest
          if (dest) page = typeof dest[0] === 'number' ? dest[0] + 1 : await pdf.getPageIndex(dest[0]) + 1
        } catch { /* وجهة تالفة في الملف */ }
        return { label: i.title, target: page, items: await walk(i.items) }
      }))
      return walk(await pdf.getOutline().catch(() => null))
    },
    close: () => task.destroy(),
  }
}

function openImages(blobs) {
  const load = n => createImageBitmap(blobs[n - 1])
  return {
    count: blobs.length,
    meta: async () => ({}),
    async ratio(n) { const b = await load(n); const r = b.height / b.width; b.close(); return r },
    async render(n, canvas, opts) {
      const b = await load(n)
      const s = Math.min(1, scaleFor(b.width, b.height, opts))
      canvas.width = Math.round(b.width * s)
      canvas.height = Math.round(b.height * s)
      const c = canvas.getContext('2d')
      c.imageSmoothingQuality = 'high'
      c.drawImage(b, 0, 0, canvas.width, canvas.height)
      b.close()
    },
    textLayer: async () => false,
    toc: async () => [],
    close() {},
  }
}

export const openPages = (book, blobs) => book.format === 'pdf' ? openPdf(blobs[0]) : openImages(blobs)
