// عامل في الخلفية: ينزّل نموذج القراءة مرة واحدة ثم يقرأ الصفحات على جهاز القارئ. لا شيء يُرفع
import { boxesFromMap, detectorInput, lineInput, missedLines, removeRules, splitAtRules } from './image.js'
import { classify, decode, pageBlocks } from './text.js'

const CACHE = 'khizana-ocr'
let base, manifest, ort, lines, reader

async function part(cache, p) {
  const url = base + p.file, hit = await cache.match(url)
  if (hit) return hit.arrayBuffer()
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url)
      if (!r.ok) throw new Error(`رمز ${r.status}`)
      const data = await r.arrayBuffer()
      if (crypto.subtle) {
        const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(x => x.toString(16).padStart(2, '0')).join('')
        if (sha !== p.sha256) throw new Error('جزء تالف')
      }
      await cache.put(url, new Response(data))
      return data
    } catch (e) {
      if (e.name === 'QuotaExceededError') throw new Error('لا توجد مساحة كافية على الجهاز لملف القراءة.')
      if (attempt >= 8) throw new Error('انقطع تنزيل ملف القراءة. ما نُزّل محفوظ، وسيكمل من حيث توقف.')
      postMessage({ type: 'retry' })
      await new Promise(r => setTimeout(r, Math.min(30, 2 ** attempt) * 1000))
    }
  }
}

async function load(threads) {
  const cache = await caches.open(CACHE)
  const wanted = new Set(manifest.files.flatMap(f => f.parts.map(p => base + p.file)))
  for (const k of await cache.keys()) if (!wanted.has(k.url)) await cache.delete(k) // نسخة أقدم من النموذج
  const total = manifest.files.reduce((s, f) => s + f.size, 0), model = {}
  let done = 0
  for (const f of manifest.files) {
    const data = new Uint8Array(f.size)
    let at = 0
    for (const p of f.parts) {
      data.set(new Uint8Array(await part(cache, p)), at)
      at += p.size; done += p.size
      postMessage({ type: 'download', progress: done / total })
    }
    model[f.name] = data
  }
  ort = await import(/* @vite-ignore */ `${base}ort.wasm.min.mjs`)
  ort.env.wasm.wasmPaths = base
  ort.env.wasm.numThreads = self.crossOriginIsolated ? threads : 1
  const open = data => ort.InferenceSession.create(data, { executionProviders: ['wasm'] })
  lines = await open(model.lines)
  reader = await open(model.reader)
}

async function read({ data, w, h, manuscript }) {
  const { img, rules } = removeRules({ data, w, h }), d = detectorInput(img)
  const [map] = Object.values(await lines.run({ [lines.inputNames[0]]: new ort.Tensor('float32', d.data, [1, 3, d.h, d.w]) }))
  let boxes = splitAtRules(boxesFromMap(map.data, d.w, d.h, w, h), rules)
  boxes = [...boxes, ...splitAtRules(missedLines(img, boxes, rules), rules)]
  const found = []
  for (const box of boxes) {
    const x = lineInput(img, box, boxes, manifest.height, manifest.maxWidth)
    if (!x) continue
    const out = await reader.run({ image: new ort.Tensor('float32', x.data, [1, 1, manifest.height, x.w]), widths: new ort.Tensor('int64', BigInt64Array.of(BigInt(x.width)), [1]) })
    const l = decode(out.logprobs.data, Number(out.lengths.data[0]), out.logprobs.dims[2], manifest.alphabet)
    if (l.text && l.confidence > 0.35) found.push({ box, ...l })
  }
  const blocks = pageBlocks(found, h), n = found.reduce((s, l) => s + l.text.length, 0)
  const confidence = n ? found.reduce((s, l) => s + l.confidence * l.text.length, 0) / n : 1
  return {
    engine: 'device', blocks, ...classify(blocks, manuscript, confidence),
    lines: found.map(l => ({ text: l.text, box: [l.box[0] / w, l.box[1] / h, l.box[2] / w, l.box[3] / h].map(v => +v.toFixed(5)) })),
  }
}

onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'load') { base = m.base; manifest = m.manifest; await load(m.threads); postMessage({ type: 'done', id: m.id }) }
    else postMessage({ type: 'done', id: m.id, result: await read(m) })
  } catch (e) { console.error(e); postMessage({ type: 'error', id: m.id, page: m.type === 'page', message: /[\u0620-\u064a]/.test(e.message) ? e.message : '', detail: String(e) }) }
}
