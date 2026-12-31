// استخراج النص على جهاز القارئ نفسه. متاح في الموقع المنشور، حيث يوجد ملف ocr/manifest.json
import { classify, pageBlocks } from './text.js'

const base = new URL('./ocr/', document.baseURI).href
let found, worker, ready, seq = 0
const waiting = new Map()
export const progress = Object.assign(new EventTarget(), { value: null })
const tell = value => { progress.value = value; progress.dispatchEvent(new Event('change')) }

/** وصف النموذج، أو null إن لم يكن هذا الموقع يوفّره */
export const available = () => found ??= location.protocol.startsWith('http') && 'caches' in globalThis
  ? fetch(`${base}manifest.json`).then(r => r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : null).catch(() => { found = null; return null }) : Promise.resolve(null)

/** ما بقي تنزيله من ملف القراءة بالبايت */
export async function missing() {
  const m = await available()
  if (!m) return 0
  const have = new Set((await (await caches.open('khizana-ocr')).keys()).map(k => k.url))
  const parts = m.files.flatMap(f => f.parts), left = parts.filter(p => !have.has(base + p.file)).reduce((s, p) => s + p.size, 0)
  return left && left === parts.reduce((s, p) => s + p.size, 0) ? m.size : left
}

const ask = (message, transfer) => new Promise((ok, no) => { const id = ++seq; waiting.set(id, { ok, no }); worker.postMessage({ ...message, id }, transfer) })

function start() {
  return ready ??= (async () => {
    const manifest = await available()
    if (!manifest) throw new Error('ملف القراءة غير متاح. اتصل بالإنترنت وأعد المحاولة.')
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    const fail = message => { for (const w of waiting.values()) w.no(new Error(message)); waiting.clear(); close() }
    worker.onerror = e => { console.error(e); fail('توقفت القراءة. قد تكون ذاكرة الجهاز امتلأت: أغلق التطبيقات الأخرى وأعد المحاولة، وسيكمل من حيث توقف.') }
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'download') return tell({ download: m.progress })
      if (m.type === 'retry') return tell({ ...progress.value, retry: true })
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      if (m.type === 'done') w?.ok(m.result); else w?.no(Object.assign(new Error(m.message || 'تعذّرت القراءة على هذا الجهاز. حدّث المتصفح أو أغلق التطبيقات الأخرى، ثم أعد المحاولة.'), { page: m.page }))
    }
    try { await ask({ type: 'load', base, manifest, threads: Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) }) }
    catch (e) { close(); throw e }
    tell(null)
  })()
}

/** يوقف العامل ويحرر الذاكرة */
export function close() {
  worker?.terminate()
  worker = ready = null
  for (const w of waiting.values()) w.no(new DOMException('', 'AbortError'))
  waiting.clear()
  tell(null)
}

export async function read(source, n, manuscript) {
  await start()
  const canvas = document.createElement('canvas'), r = await source.ratio(n)
  await source.render(n, canvas, { width: r > 1 ? Math.round(2200 / r) : 2200 })
  const { width: w, height: h } = canvas, px = canvas.getContext('2d').getImageData(0, 0, w, h).data, data = new Uint8Array(w * h)
  canvas.width = canvas.height = 0
  for (let i = 0, j = 0; i < data.length; i++, j += 4) { const a = px[j + 3] / 255; data[i] = (px[j] * 0.299 + px[j + 1] * 0.587 + px[j + 2] * 0.114) * a + 255 * (1 - a) }
  try { return await ask({ type: 'page', data, w, h, manuscript: !!manuscript }, [data.buffer]) } catch (e) {
    if (!e.page) throw e
    return { engine: 'device', blocks: [], lines: [], flags: ['empty', 'unreliable'], status: manuscript ? 'unverified_manuscript' : 'to_check' } // صفحة متعثرة لا توقف الكتاب، وتبقى صورتها
  }
}

const COMMON = new Set('في من على إلى الى أن ان إن ما لا هذا هذه التي الذي عن أو او ثم كان قال مع ذلك كل بين وهو بن هو لم قد به له'.split(' '))
const words = lines => lines.flatMap(l => l.text.split(/\s+/)).filter(w => /\p{Script=Arabic}/u.test(w))
/** نص سليم مرتب: فيه كلمات العربية الشائعة. كثير من ملفات PDF نصها معكوس أو مشفّر، فلا نثق بها */
const sound = lines => { const w = words(lines); return w.length >= 25 && w.filter(x => COMMON.has(x)).length / w.length > 0.04 }

/** هل الكتاب نص رقمي سليم داخل الملف؟ عندها لا حاجة لقراءة الصور أصلاً */
export async function isDigital(source) {
  if (!source.textLines) return false
  const pick = [...new Set([0.15, 0.3, 0.5, 0.7, 0.85].map(f => Math.min(source.count, Math.max(1, Math.round(f * source.count)))))]
  let good = 0, seen = 0
  for (const n of pick) {
    const t = await source.textLines(n, true)
    if (t.scan) return false
    if (words(t.lines).length < 10) continue
    seen++
    if (sound(t.lines)) good++
  }
  return seen > 0 && good === seen
}

export async function readDigital(source, n) {
  const { lines, w, h } = await source.textLines(n), blocks = pageBlocks(lines, h)
  return { engine: 'pdf', blocks, ...classify(blocks, false), lines: lines.map(l => ({ text: l.text, box: [l.box[0] / w, l.box[1] / h, l.box[2] / w, l.box[3] / h].map(v => +v.toFixed(5)) })) }
}
