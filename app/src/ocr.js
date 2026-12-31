// الاتصال بخدمة OCR. التطبيق لا يعرف أي محرك يعمل خلفها
import * as db from './db.js'
import { openPages } from './pages.js'
import * as device from './scan/device.js'

export const FLAGS = { manuscript: 'مخطوط', table: 'جدول', numbers: 'أرقام', verse: 'أبيات', empty: 'بلا نص', unreliable: 'قراءة غير موثوقة' }
export const STATUS = {
  auto: 'نص آلي', to_check: 'يحتاج مراجعة', unverified_manuscript: 'مخطوط غير محقق', reviewed: 'راجعته بنفسك',
}
export const ENGINE = { auto: 'تلقائي', waraqa: 'ورقة', nuqta: 'نقطة', mistral: 'Mistral', device: 'على جهازك', pdf: 'نص الملف نفسه' }

async function call(path, init = {}) {
  const { server, token } = db.settings.get()
  let res
  try {
    res = await fetch((server || (location.protocol === 'app:' ? 'http://127.0.0.1:8765' : location.origin)).replace(/\/$/, '') + path, { ...init, headers: { 'X-Token': token, ...init.headers } })
  } catch { throw new Error('خدمة التعرف على النص غير متصلة. شغّل ملف start على حاسوبك ثم أعد المحاولة.') }
  const type = res.headers.get('content-type') ?? ''
  if (!type.includes('json')) throw new Error('لا توجد خدمة تعرف على النص في هذا العنوان. راجع الإعدادات.')
  const data = await res.json()
  if (!res.ok) throw new Error(res.status === 401 ? 'رمز الربط غير صحيح. راجع الإعدادات.' : data.error)
  return data
}

export const status = () => call('/api/status')
export const install = name => call(`/api/engines/${name}/install`, { method: 'POST' })

export async function recognize(book, n, source, { batch = false, signal, engine = db.settings.get().engine, digital = false } = {}) {
  if (digital || await device.available()) {
    const record = { book: book.id, page: n, at: Date.now(), ...digital ? await device.readDigital(source, n) : await device.read(source, n, book.manuscript) }
    if (signal?.aborted) throw new DOMException('', 'AbortError')
    await db.putPage(record)
    return record
  }
  const canvas = document.createElement('canvas')
  await source.render(n, canvas, { pixels: 4e6 })
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'))
  canvas.width = canvas.height = 0
  const q = new URLSearchParams({ engine, batch: +batch, manuscript: +!!book.manuscript, allow_upload: +!!book.allowUpload })
  let job = await call(`/api/ocr?${q}`, { method: 'POST', body: blob, headers: { 'Content-Type': 'image/png' } })
  while (job.state === 'queued' || job.state === 'running') {
    if (signal?.aborted) {
      call(`/api/ocr/${job.id}`, { method: 'DELETE' }).catch(() => {})
      throw new DOMException('', 'AbortError')
    }
    await new Promise(r => setTimeout(r, 700))
    job = await call(`/api/ocr/${job.id}`)
  }
  if (job.state !== 'done') throw new Error(job.error ?? 'أُلغيت المعالجة.')
  const record = { book: book.id, page: n, at: Date.now(), ...job.result }
  await db.putPage(record)
  return record
}

export const plain = p => p.edited ?? p.blocks.map(b =>
  b.type === 'verse' ? b.halves.join('    ') : b.type === 'table' ? b.rows.map(r => r.join('\t')).join('\n') : b.type === 'entry' ? `${b.text}\t${b.page}` : b.text).join('\n')

// معالجة الكتاب كاملاً في الخلفية. تبقى تعمل عند التنقل داخل التطبيق، وتكمل من حيث توقفت
export const batch = Object.assign(new EventTarget(), {
  job: null,
  /** redo: يعيد الصفحات المستخرجة سابقاً، إلا ما راجعه القارئ بنفسه */
  async start(book, { engine, first = 1, last = Infinity, redo = false, digital = false } = {}) {
    if (this.job) throw new Error(`تجري الآن معالجة «${this.job.title}». أوقفها أولاً.`)
    const stop = new AbortController()
    this.job = { id: book.id, title: book.title, done: 0, total: Math.min(last, book.pages) - first + 1, stop, read: 0, began: Date.now() }
    const changed = page => this.dispatchEvent(new CustomEvent('change', { detail: { page } }))
    let source, error, awake
    const lock = async () => { try { if (!document.hidden) awake = await navigator.wakeLock?.request('screen') } catch { /* غير مدعوم أو البطارية ضعيفة */ } }
    lock()
    document.addEventListener('visibilitychange', lock) // الشاشة المطفأة توقف العمل على الهاتف
    const speed = () => changed(null)
    stop.signal.addEventListener('abort', () => device.close())
    device.progress.addEventListener('change', speed)
    try {
      source = await openPages(book, await db.files(book.id))
      const have = new Set((await db.pages(book.id)).filter(p => !redo || p.status === 'reviewed').map(p => p.page))
      for (let n = first; n <= Math.min(last, source.count) && !stop.signal.aborted; n++) {
        const page = have.has(n) ? null : await recognize(book, n, source, { batch: true, signal: stop.signal, engine, digital })
        this.job.done = n - first + 1
        if (page) { this.job.read++; this.job.left = (Date.now() - this.job.began) / this.job.read * (this.job.total - this.job.done) } else this.job.began = Date.now()
        changed(page)
      }
    } catch (e) { if (e.name !== 'AbortError') error = e }
    source?.close()
    device.progress.removeEventListener('change', speed)
    document.removeEventListener('visibilitychange', lock)
    awake?.release().catch(() => {})
    if (await device.available()) device.close()
    this.job = null
    changed(null)
    if (error) throw error
    return !stop.signal.aborted
  },
})
