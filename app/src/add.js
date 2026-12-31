// إضافة كتاب من ملف على الجهاز أو من رابط على الإنترنت
import { dialog, h, toast } from './dom.js'
import { num, percent } from './arabic.js'

/** رابط archive.org بأي شكل ← رابط الملف في مسار cors، وهو المسار الذي يسمح للمواقع الأخرى بجلب الملفات */
export async function resolveLink(text) {
  let u
  try { u = new URL(text.trim()) } catch { throw new Error('هذا ليس رابطاً صحيحاً. انسخ الرابط كاملاً ويبدأ بـ https://') }
  if (!/^https?:$/.test(u.protocol)) throw new Error('الرابط يجب أن يبدأ بـ https://')
  if (!/(^|\.)archive\.org$/.test(u.hostname)) return u.href
  const direct = u.pathname.match(/^\/(?:\d+\/items|download|cors)\/([^/]+\/.+)$/)
  if (direct) return `https://archive.org/cors/${direct[1]}`
  const id = u.pathname.match(/^\/(?:details|download)\/([^/]+)\/?/)?.[1]
  if (!id) return u.href
  const { files = [] } = await (await fetch(`https://archive.org/metadata/${id}`)).json()
  const pdfs = files.filter(f => /\.pdf$/i.test(f.name) && !/_text\.pdf$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name, 'ar', { numeric: true }))
  if (!pdfs.length) throw new Error('لا يوجد ملف PDF في هذه الصفحة.')
  if (pdfs.length === 1) return `https://archive.org/cors/${id}/${encodeURIComponent(pdfs[0].name)}`
  const list = h('select', { 'aria-label': 'الجزء' }, pdfs.map(f => h('option', { value: f.name }, `${f.name} (${num(Math.ceil(f.size / 1e6))} ميغابايت)`)))
  if (await dialog('أي ملف تريد؟', h('div', { class: 'form' }, list), [{ label: 'أضفه', value: 'ok', class: 'main' }]) !== 'ok') return null
  return `https://archive.org/cors/${id}/${encodeURIComponent(list.value)}`
}

async function download(text) {
  const url = await resolveLink(text)
  if (!url) return []
  const stop = new AbortController(), state = h('p', { role: 'status' }, 'يجري الاتصال…'), bar = h('i')
  dialog('تنزيل الكتاب', h('div', {}, state, h('div', { class: 'bar' }, bar)), [], 'ألغِ التنزيل').then(() => stop.abort())
  const finish = () => document.querySelector('dialog[open]')?.close('')
  try {
    let res
    try { res = await fetch(url, { signal: stop.signal, referrerPolicy: 'no-referrer' }) } catch (e) {
      if (e.name === 'AbortError') throw e
      throw new Error('هذا الموقع لا يسمح بجلب الكتاب مباشرة. نزّل الكتاب من متصفحك، ثم أضفه من «ملف على جهازي».')
    }
    if (!res.ok) throw new Error(res.status === 404 ? 'لا يوجد كتاب في هذا الرابط.' : `رفض الموقع التنزيل (رمز ${res.status}).`)
    const total = +res.headers.get('content-length') || 0, parts = []
    let r = res.body.getReader()
    for (let got = 0, tries = 0; ;) {
      let step
      try { step = await r.read(); if (step.done && total && got < total && !res.headers.get('content-encoding')) throw new TypeError('cut') } catch (e) {
        // انقطعت الشبكة: نكمل من البايت الذي توقفنا عنده
        if (e.name === 'AbortError') throw e
        if (++tries > 10 || !total) throw new Error('انقطع تنزيل الكتاب. تحقق من الشبكة وأعد المحاولة.')
        state.textContent = 'انقطعت الشبكة. يكمل من حيث توقف…'
        await new Promise(ok => setTimeout(ok, Math.min(20, 2 ** tries) * 1000))
        const again = await fetch(url, { signal: stop.signal, referrerPolicy: 'no-referrer', headers: { Range: `bytes=${got}-` } }).catch(x => { if (x.name === 'AbortError') throw x })
        if (!again?.ok) continue
        if (again.status !== 206) { parts.length = 0; got = 0 }
        r = again.body.getReader()
        continue
      }
      const { done, value } = step
      if (done) break
      parts.push(value); got += value.length; tries = 0
      bar.style.width = total ? `${got / total * 100}%` : '50%'
      state.textContent = `${num(+(got / 1e6).toFixed(1))}${total ? ` من ${num(+(total / 1e6).toFixed(1))}` : ''} ميغابايت${total ? ` (${percent(got / total)})` : ''}`
    }
    const blob = new Blob(parts), head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer()), text = String.fromCharCode(...head)
    const kind = text.includes('%PDF') ? 'pdf' : text.startsWith('PK') ? 'epub' : null
    if (!kind) throw new Error('الرابط لا يقود إلى ملف PDF أو EPUB مباشرة. افتح الكتاب، وانسخ رابط التنزيل نفسه.')
    let name = 'كتاب'
    try { name = decodeURIComponent(new URL(url).pathname.split('/').at(-1)).replace(/\.\w+$/, '') || name } catch { /* اسم غير مقروء */ }
    finish()
    return [new File([blob], `${name}.${kind}`, { type: kind === 'pdf' ? 'application/pdf' : 'application/epub+zip' })]
  } catch (e) { finish(); if (e.name === 'AbortError') return []; throw e }
}

/** يعيد الملفات المختارة */
export async function chooseBook(pickFiles) {
  const link = h('input', { type: 'url', dir: 'ltr', placeholder: 'https://', 'aria-label': 'رابط الكتاب' })
  let files = null
  const pick = h('button', { type: 'button', class: 'main', onclick: () => { files = pickFiles(); pick.closest('dialog').close('file') } }, 'اختر ملفاً من جهازي')
  const act = await dialog('أضف كتاباً', h('div', { class: 'form' }, h('div', {}, pick, h('p', { class: 'hint' }, 'PDF أو EPUB أو صور صفحات. الكتاب يبقى على جهازك ولا يُرفع.')),
    h('label', {}, 'أو الصق رابط الكتاب', link, h('small', {}, 'مثل روابط archive.org'))), [{ label: 'أضف من الرابط', value: 'link' }])
  if (act === 'file') return files
  if (act !== 'link') return []
  if (!link.value.trim()) { toast('الصق رابط الكتاب أولاً.', true); return [] }
  return download(link.value)
}
