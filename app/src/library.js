import * as db from './db.js'
import { epubMeta, openEpub } from './epub.js'
import { h, toast } from './dom.js'
import { openPages } from './pages.js'

// crypto.subtle غير متاح عند فتح التطبيق من عنوان http على الشبكة
async function idFor(blobs) {
  if (crypto.subtle) {
    const parts = await Promise.all(blobs.map(async b => new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))))
    const all = parts.length === 1 ? parts[0] : new Uint8Array(await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer()))
    return [...all.slice(0, 16)].map(x => x.toString(16).padStart(2, '0')).join('')
  }
  return [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('')
}

async function thumbnail(draw) {
  try {
    const canvas = document.createElement('canvas')
    await draw(canvas)
    return await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.82))
  } catch { return null }
}
const fromBlob = blob => thumbnail(async canvas => {
  const b = await createImageBitmap(blob)
  const s = Math.min(1, 360 / b.width)
  canvas.width = b.width * s; canvas.height = b.height * s
  canvas.getContext('2d').drawImage(b, 0, 0, canvas.width, canvas.height)
})

async function build(files) {
  const first = files[0]
  const record = { addedAt: Date.now(), progress: 0, title: first.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '), author: '' }
  if (/\.epub$/i.test(first.name)) {
    const book = await openEpub(first)
    const meta = epubMeta(book)
    const cover = await Promise.resolve(book.getCover?.()).catch(() => null)
    return { ...record, format: 'epub', title: meta.title || record.title, author: meta.author, cover: cover ? await fromBlob(cover) : null }
  }
  record.format = /\.pdf$/i.test(first.name) ? 'pdf' : 'images'
  const src = await openPages(record, files)
  const meta = await src.meta()
  const cover = await thumbnail(c => src.render(1, c, { width: 360 }))
  if (!cover) { src.close(); throw new Error('unreadable') }
  // عناوين ملفات PDF كثيراً ما تكون اسم برنامج أو ملف وورد، فلا نقبل إلا عنواناً عربياً
  const title = /[\u0620-\u064a]{2}/.test(meta.Title ?? '') ? meta.Title : record.title
  const out = { ...record, title, author: /[\u0620-\u064a]{2}/.test(meta.Author ?? '') ? meta.Author : '', pages: src.count, cover }
  src.close()
  return out
}

export async function importFiles(list, extra = {}) {
  const files = [...list]
  const images = files.filter(f => f.type.startsWith('image/')).sort((a, b) => a.name.localeCompare(b.name, 'ar', { numeric: true }))
  const groups = [...files.filter(f => /\.(epub|pdf)$/i.test(f.name)).map(f => [f]), ...(images.length ? [images] : [])]
  if (!groups.length) { toast('الصيغ المدعومة الآن: EPUB و PDF والصور.', true); return [] }
  navigator.storage?.persist?.()
  const added = []
  for (const g of groups) {
    try {
      const id = await idFor(g)
      if (await db.book(id)) { toast(`«${(await db.book(id)).title}» موجود في مكتبتك.`); continue }
      await db.addBook({ id, ...await build(g), ...extra }, g.map(f => new Blob([f], { type: f.type })))
      added.push(id)
    } catch (e) {
      console.error(e)
      toast(e.name === 'QuotaExceededError' ? 'لا توجد مساحة كافية على الجهاز.'
        : e.name === 'PasswordException' ? `«${g[0].name}» محمي بكلمة مرور.` : `تعذّر فتح «${g[0].name}»: الملف تالف أو غير مدعوم.`, true)
    }
  }
  if (added.length && !extra.convertedFrom) toast(added.length === 1 ? 'أُضيف الكتاب.' : 'أُضيفت الكتب.')
  return added
}

/** كتب الموقع المنشورة معه. التطبيق المثبّت على الجهاز ليس فيه هذا الفهرس، فيعيد null */
let site
export const siteBooks = () => site ??= location.protocol.startsWith('http')
  ? fetch('./library/index.json').then(r => r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : null).catch(() => null) : Promise.resolve(null)

/** ينزّل كتاباً من الموقع مرة واحدة، ثم يُقرأ دون إنترنت. موضع القراءة يبقى عند تحديث الكتاب */
export async function openSiteBook(b) {
  const id = `site-${b.id}`, have = await db.book(id)
  if (have?.version === b.version) return id
  const file = async name => { const r = await fetch(`./library/${b.id}/${name}?v=${b.version}`); if (!r.ok) throw new Error('missing'); return r.blob() }
  try {
    const [epub, cover] = await Promise.all([file('book.epub'), b.cover ? file('cover.jpg').catch(() => null) : null])
    navigator.storage?.persist?.()
    await db.addBook({ progress: 0, addedAt: Date.now(), ...have, id, format: 'epub', title: b.title, author: b.author, cover, version: b.version, site: true }, [epub])
  } catch (e) {
    if (have) return id // النسخة المحفوظة تكفي عند انقطاع الشبكة
    console.error(e)
    throw new Error('تعذّر تنزيل الكتاب. تحقق من الاتصال وأعد المحاولة.')
  }
  return id
}

// غلاف على هيئة تجليد التراث (إطار وشمسة) لكل كتاب بلا غلاف
const LEATHERS = ['#1e4a40', '#6b2320', '#23395b', '#4a3420', '#3c2b4f', '#2f3b34']
const LOBES = 'M50 44c5 9 14 10 17 19 3 7-1 11-1 17s4 10 1 17c-3 9-12 10-17 19-5-9-14-10-17-19-3-7 1-11 1-17s-4-10-1-17c3-9 12-10 17-19z'
/** الشمسة: زخرفة التجليد نفسها، تُستعمل مرة واحدة في الشريط الجانبي */
export function ornament() {
  const el = h('div', { class: 'ornament', 'aria-hidden': 'true' })
  el.innerHTML = `<svg viewBox="25 30 50 90"><path d="${LOBES}"/><path d="${LOBES}" transform="translate(50 80) scale(.72) translate(-50 -80)"/><path d="${LOBES}" transform="translate(50 80) scale(.4) translate(-50 -80)"/><path d="M50 32v12M50 116v12"/></svg>`
  return el
}
export function coverOf(book) {
  if (typeof book.cover === 'string') return h('img', { class: 'cover', src: book.cover, alt: '', loading: 'lazy' })
  if (book.cover) {
    const url = URL.createObjectURL(book.cover)
    return h('img', { class: 'cover', src: url, alt: '', onload: () => URL.revokeObjectURL(url) })
  }
  const hash = [...book.title].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7)
  const el = h('div', { class: 'cover binding', style: `--leather:${LEATHERS[hash % LEATHERS.length]}` })
  el.innerHTML = `<svg viewBox="0 0 100 150" aria-hidden="true"><path d="M7 7h86v136H7z M10 10h80v130H10z"/><path d="${LOBES}" class="fill"/><path d="M50 36v8M50 116v8"/><path d="M10 28Q24 26 28 10M90 28Q76 26 72 10M10 122Q24 124 28 140M90 122Q76 124 72 140"/></svg>`
  el.append(h('span', {}, book.title))
  return el
}
