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
