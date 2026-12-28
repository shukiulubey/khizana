import '@fontsource/amiri/arabic-400.css'
import '@fontsource/amiri/arabic-700.css'
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css'
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css'
import '@fontsource/ibm-plex-sans-arabic/latin-400.css'
import './style.css'
import { PAGES, count, normalize, num, percent } from './arabic.js'
import * as db from './db.js'
import { dialog, download, h, icon, iconButton, pickFiles, toast } from './dom.js'
import { coverOf, importFiles } from './library.js'
import { ENGINE, FLAGS, STATUS, batch, status } from './ocr.js'
import { openReader } from './reader.js'

const root = document.getElementById('app')
let leave = null, visit = 0

// رمز الربط يأتي من نافذة الخدمة عند فتح التطبيق، ثم يُمحى من شريط العنوان
const link = location.hash.match(/^#token=([\w-]+)$/)
if (link) { db.settings.set({ token: link[1], server: '' }); history.replaceState(null, '', location.pathname) }

const nav = () => h('nav', {},
  h('a', { href: '#/', class: 'brand' }, 'خِزانة'),
  h('a', { href: '#/review' }, 'المراجعة'), h('a', { href: '#/settings' }, 'الإعدادات'),
  h('button', { type: 'button', class: 'main', onclick: add }, icon('plus'), 'أضف كتاباً'))

async function add() {
  const files = await pickFiles('.epub,.pdf,application/epub+zip,application/pdf,image/png,image/jpeg,image/webp', true)
  if (files.length) { toast('تجري إضافة الكتاب…'); await importFiles(files); route() }
}

async function library() {
  const all = await db.books()
  const page = h('div', { class: 'page' }, nav())
  if (!all.length) {
    page.append(h('section', { class: 'empty' }, coverOf({ title: 'كتابك الأول' }),
      h('div', {}, h('h1', {}, 'الخزانة فارغة'),
        h('p', {}, 'أضف كتاب EPUB، أو كتاباً مصوراً بصيغة PDF، أو صور صفحات. الكتب تبقى على جهازك.'),
        h('button', { type: 'button', class: 'main', onclick: add }, icon('plus'), 'أضف كتاباً'))))
    return page
  }
  const [last] = all
  if (last.openedAt) page.append(h('a', { class: 'resume', href: `#/book/${last.id}` }, coverOf(last),
    h('div', {}, h('small', {}, 'تابع القراءة'), h('h1', {}, last.title), last.author && h('p', {}, last.author),
      h('div', { class: 'bar' }, h('i', { style: `width:${last.progress * 100}%` })), h('small', {}, percent(last.progress)))))
  const grid = h('div', { class: 'shelf' })
  const draw = q => {
    const want = normalize(q).text.trim()
    const list = all.filter(b => normalize(`${b.title} ${b.author}`).text.includes(want))
    grid.replaceChildren(...list.map(b => h('div', { class: 'book' },
      h('a', { href: `#/book/${b.id}` }, coverOf(b), h('strong', {}, b.title), b.author && h('span', {}, b.author),
        h('small', {}, [{ epub: 'EPUB', pdf: 'PDF', images: 'صور' }[b.format], b.pages && count(b.pages, PAGES), b.manuscript && 'مخطوط'].filter(Boolean).join('، '))),
      iconButton('more', `خيارات ${b.title}`, () => edit(b)))))
    if (!list.length) grid.append(h('p', { class: 'hint' }, 'لا يوجد كتاب بهذا الاسم.'))
  }
  page.append(h('div', { class: 'shelf-head' }, h('h2', {}, `الكتب (${num(all.length)})`),
    h('input', { type: 'search', placeholder: 'ابحث في مكتبتك', 'aria-label': 'ابحث في مكتبتك', oninput: e => draw(e.target.value) })), grid)
  draw('')
  return page
}

async function edit(b) {
  const title = h('input', { value: b.title }), author = h('input', { value: b.author ?? '' })
  title.value = b.title
  const act = await dialog('بيانات الكتاب', h('div', { class: 'form' }, h('label', {}, 'العنوان', title), h('label', {}, 'المؤلف', author)),
    [{ label: 'احفظ', value: 'save', class: 'main' }, { label: 'احذف الكتاب', value: 'delete', class: 'danger' }])
  if (act === 'save') await db.patchBook(b.id, { title: title.value.trim() || b.title, author: author.value.trim() })
  if (act === 'delete') {
    const sure = await dialog(`حذف «${b.title}»؟`, h('p', {}, 'يُحذف الكتاب من التطبيق مع نصه المستخرج ومراجعاتك. ملفك الأصلي خارج التطبيق لا يتأثر.'),
      [{ label: 'احذف الكتاب', value: 'yes', class: 'danger' }])
    if (sure === 'yes') { if (batch.job?.id === b.id) batch.job.stop.abort(); await db.removeBook(b.id) }
  }
  if (act) route()
}

async function review() {
  const names = new Map((await db.books()).map(b => [b.id, b.title]))
  const all = (await db.allPages()).filter(p => names.has(p.book))
  const waiting = all.filter(p => p.status === 'to_check' || p.status === 'unverified_manuscript')
  const page = h('div', { class: 'page' }, nav(), h('h1', {}, 'سجل المراجعة'),
    h('p', { class: 'lead' }, waiting.length ? `تنتظر المراجعة: ${count(waiting.length, PAGES)}. مجموع ما استُخرج نصه: ${count(all.length, PAGES)}.`
      : 'لا توجد صفحات تنتظر المراجعة. الصفحات التي فيها جداول أو أرقام أو أبيات، وكل صفحات المخطوطات، تظهر هنا بعد استخراج نصها.'))
  if (!waiting.length) return page
  const body = h('tbody')
  const draw = f => body.replaceChildren(...waiting.filter(p => !f || p.flags.includes(f)).map(p => h('tr', {},
    h('td', {}, h('a', { href: `#/book/${p.book}/${p.page}` }, names.get(p.book))), h('td', {}, num(p.page)),
    h('td', {}, h('span', { class: `state ${p.status}` }, STATUS[p.status])),
    h('td', {}, p.flags.map(x => h('span', { class: 'flag' }, FLAGS[x]))))))
  const present = Object.entries(FLAGS).filter(([k]) => waiting.some(p => p.flags.includes(k)))
  const filter = h('select', { 'aria-label': 'السبب', onchange: e => draw(e.target.value) }, h('option', { value: '' }, 'كل الأسباب'), present.map(([k, l]) => h('option', { value: k }, l)))
  draw('')
  page.append(h('div', { class: 'row' }, filter, h('button', {
    type: 'button', onclick: () => download('to_check.json', waiting.map(({ book, page, status, flags, engine }) => ({ book: names.get(book), page, status, flags, engine }))),
  }, 'صدّر to_check.json')),
  h('div', { class: 'table-wrap' }, h('table', { class: 'log' }, h('thead', {}, h('tr', {}, ['الكتاب', 'الصفحة', 'الحالة', 'السبب'].map(x => h('th', {}, x)))), body)))
  return page
}

async function settingsPage() {
  const s = db.settings.get()
  const engines = h('div', { class: 'engines', role: 'status' }, 'يجري الاتصال بالخدمة…')
  const server = h('input', { value: s.server, dir: 'ltr', placeholder: 'http://192.168.1.20:8765', inputmode: 'url' })
  const token = h('input', { value: s.token, dir: 'ltr', autocomplete: 'off' })
  const engine = h('select', { onchange: () => { db.settings.set({ engine: engine.value }) } }, Object.entries(ENGINE).map(([v, l]) => h('option', { value: v, selected: v === s.engine }, l)))
  const check = async () => {
    try {
      const st = await status()
      engines.replaceChildren(...Object.entries(st.engines).map(([n, e]) => h('div', { class: e.ready ? 'ok' : 'off' }, h('strong', {}, n), h('span', {}, e.ready ? 'جاهز' : e.reason))),
        st.paused ? h('p', {}, 'المعالجة متوقفة مؤقتاً حتى يُوصل الشاحن.') : '')
      if (!st.engines.waraqa.ready) setTimeout(() => engines.isConnected && check(), 3000) // نتابع تقدم التنزيل
    } catch (e) { engines.replaceChildren(h('div', { class: 'off' }, h('span', {}, e.message))) }
  }
  check()
  return h('div', { class: 'page narrow' }, nav(), h('h1', {}, 'الإعدادات'),
    h('section', {}, h('h2', {}, 'استخراج النص من الصور'), h('p', { class: 'lead' }, 'القراءة تعمل دون هذه الخدمة. تحتاجها فقط لتحويل الصفحات المصورة إلى نص.'),
      engines, h('div', { class: 'form' }, h('label', {}, 'المحرك', engine,
        h('small', {}, 'التلقائي يستعمل waraqa للمطبوع و nuqta للمخطوط إن كان يعمل، ولا يرفع شيئاً إلى الإنترنت.')),
      h('label', {}, 'عنوان الخدمة', server, h('small', {}, 'اتركه فارغاً إذا كانت الخدمة تعمل على هذا الحاسوب نفسه.')), h('label', {}, 'رمز الربط', token, h('small', {}, 'يظهر في نافذة الخدمة عند تشغيلها.')),
      h('button', { type: 'button', class: 'main', onclick: () => {
        const v = server.value.trim()
        if (v && !/^https?:\/\/[^\s/]+/.test(v)) return toast('اكتب العنوان كاملاً، ويبدأ بـ http://', true)
        db.settings.set({ server: v, token: token.value.trim() }); check()
      } }, 'احفظ واختبر الاتصال'))),
    h('section', {}, h('h2', {}, 'نسخة احتياطية'), h('p', { class: 'lead' }, 'تشمل موضع القراءة والنصوص المستخرجة وتصحيحاتك. لا تشمل ملفات الكتب: أضفها إلى الجهاز الآخر أولاً، ثم استعد النسخة.'),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: backup }, 'احفظ نسخة'), h('button', { type: 'button', onclick: restore }, 'استعد نسخة'))))
}

async function backup() {
  const list = (await db.books()).map(({ cover, ...b }) => b)
  download('khizana-backup.json', { format: 'khizana-backup/1', books: list, pages: await db.allPages() })
}
async function restore() {
  const [f] = await pickFiles('.json')
  if (!f) return
  try {
    const d = JSON.parse(await f.text())
    if (d.format !== 'khizana-backup/1') throw new Error('format')
    const have = new Set((await db.books()).map(b => b.id))
    const found = d.books.filter(b => have.has(b.id))
    for (const b of found) await db.patchBook(b.id, { title: String(b.title), author: String(b.author ?? ''), progress: +b.progress || 0, position: b.position, manuscript: !!b.manuscript })
    for (const p of d.pages) {
      if (!have.has(p.book) || !Array.isArray(p.blocks) || !Array.isArray(p.flags) || !(p.status in STATUS)) continue
      if ((await db.page(p.book, p.page))?.status !== 'reviewed') await db.putPage(p) // لا نمحو مراجعة موجودة على هذا الجهاز
    }
    const missing = d.books.length - found.length
    toast(`الكتب التي استُعيدت بياناتها: ${num(found.length)}.` + (missing ? ` وغير الموجودة على هذا الجهاز: ${num(missing)}.` : ''))
  } catch (e) { console.error(e); toast('هذا الملف ليس نسخة احتياطية صالحة.', true) }
}

const strip = h('div', { class: 'batch', hidden: true })
batch.addEventListener('change', () => {
  const j = batch.job
  strip.hidden = !j
  if (j) strip.replaceChildren(h('span', {}, `استخراج نص «${j.title}»: ${num(j.done)} من ${num(j.total)}`), h('button', { type: 'button', onclick: () => j.stop.abort() }, 'أوقف'))
})

async function route() {
  const mine = ++visit
  leave?.(); leave = null
  const [, name, id, pageNo] = location.hash.split('/')
  document.title = 'خِزانة'
  try {
    if (name === 'book') {
      const book = await db.book(id)
      if (!book) { location.hash = '#/'; return }
      document.title = `${book.title} | خِزانة`
      root.replaceChildren(h('p', { class: 'loading' }, 'يُفتح الكتاب…'))
      const close = await openReader(root, book, pageNo ? +pageNo : null)
      if (mine === visit) leave = close; else close()
      return
    }
    const view = await (name === 'review' ? review() : name === 'settings' ? settingsPage() : library())
    if (mine === visit) { root.replaceChildren(view); scrollTo(0, 0) }
  } catch (e) {
    console.error(e)
    toast(e.message, true)
    if (name === 'book') location.hash = '#/'
  }
}

addEventListener('hashchange', route)
addEventListener('dragover', e => e.preventDefault())
addEventListener('drop', async e => { e.preventDefault(); if (e.dataTransfer.files.length) { await importFiles(e.dataTransfer.files); if (!location.hash.startsWith('#/book')) route() } })
document.body.append(strip)
route()
