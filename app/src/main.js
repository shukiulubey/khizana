import '@fontsource/amiri/arabic-400.css'
import '@fontsource/amiri/arabic-700.css'
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css'
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css'
import '@fontsource/ibm-plex-sans-arabic/latin-400.css'
import './style.css'
import { PAGES, count, normalize, num, percent } from './arabic.js'
import * as db from './db.js'
import { dialog, download, h, icon, iconButton, pickFiles, toast } from './dom.js'
import { chooseBook } from './add.js'
import { convertDialog, saveBook } from './convert.js'
import { coverOf, importFiles, openSiteBook, ornament, siteBooks } from './library.js'
import { FLAGS, STATUS, batch, install, status } from './ocr.js'
import { openReader } from './reader.js'
import * as device from './scan/device.js'

const root = document.getElementById('app')
let leave = null, visit = 0

// رمز الربط يأتي من نافذة الخدمة عند فتح التطبيق، ثم يُمحى من شريط العنوان
const link = location.hash.match(/^#token=([\w-]+)$/)
if (link) { db.settings.set({ token: link[1], server: '' }); history.replaceState(null, '', location.pathname) }

const ROUTES = [['', 'shelf', 'المكتبة'], ['review', 'flag', 'المراجعة'], ['settings', 'gear', 'الإعدادات']]
/** الهيكل المشترك: شريط جانبي على الشاشات الواسعة، وسفلي على الهاتف */
let hosted = false // موقع القراءة المنشور: لا خدمة استخراج فيه، فنخفي ما يحتاجها
const frame = (current, ...content) => h('div', { class: 'frame' },
  h('nav', { class: 'side', 'aria-label': 'أقسام التطبيق' }, h('a', { href: '#/', class: 'brand' }, 'خِزانة'),
    ROUTES.filter(([r]) => !hosted || r !== 'review').map(([r, i, label]) => h('a', { href: `#/${r}`, 'aria-current': r === current && 'page' }, icon(i), label)), ornament()),
  h('main', { class: 'page' }, content))

const addButton = () => h('button', { type: 'button', class: 'main', onclick: add }, icon('plus'), 'أضف كتاباً')
const pickBooks = () => pickFiles('.epub,.pdf,application/epub+zip,application/pdf,image/png,image/jpeg,image/webp', true)
async function add() {
  try {
    const files = await (hosted ? chooseBook(pickBooks) : pickBooks())
    if (files.length) await take(files)
  } catch (e) { console.error(e); toast(e.message, true) }
}
/** يضيف الكتب، ويعرض تحويل الكتاب المصور فوراً حتى لا يبحث القارئ عن الزر */
async function take(files) {
  toast('تجري إضافة الكتاب…')
  const ids = await importFiles(files)
  if (!location.hash.startsWith('#/book')) await route()
  const b = ids.length === 1 && await db.book(ids[0])
  if (!b) return
  if (b.format === 'epub') location.hash = `#/book/${b.id}`; else if (!batch.job && await device.available()) convertDialog(b)
}

const KINDS = { all: 'الكل', epub: 'كتب نصية', scan: 'كتب مصورة' }
let kind = 'all'
async function library() {
  const [all, pages, site, reader] = await Promise.all([db.books(), db.pageCounts(), siteBooks(), device.available()])
  if (!all.length && !site?.length) return frame('', h('section', { class: 'empty' }, coverOf({ title: 'كتابك الأول' }),
    h('div', {}, h('h1', {}, 'أضف أول كتاب إلى خزانتك'),
      h('p', {}, 'افتح كتاب EPUB واقرأه مباشرة، أو أضف كتاباً مصوراً (PDF أو صور صفحات) ليحوّله التطبيق إلى كتاب نصي مريح. كتبك تبقى على جهازك.'), addButton())))

  const last = all.find(b => b.openedAt)
  const grid = h('div', { class: 'shelf' }), tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'نوع الكتب' })
  const search = h('input', { type: 'search', placeholder: 'ابحث بالعنوان أو المؤلف', 'aria-label': 'ابحث في مكتبتك', oninput: () => draw() })
  const card = b => {
    const scan = b.format !== 'epub', done = pages.get(b.id) ?? 0, made = scan && all.find(x => x.convertedFrom === b.id)
    return h('article', { class: 'book' },
      h('a', { href: `#/book/${b.id}` }, coverOf(b), h('strong', {}, b.title), b.author && h('span', { class: 'author' }, b.author)),
      h('p', { class: 'facts' }, scan ? `${count(b.pages, PAGES)}${done ? `، استُخرج نص ${num(done)}` : ''}` : b.convertedFrom ? 'محوّل من كتاب مصور' : b.site ? 'محفوظ على جهازك' : 'كتاب نصي'),
      scan && !made && (!site || reader) && h('button', { type: 'button', onclick: () => convertDialog(b) }, site ? done ? 'أكمل التحويل' : 'حوّله إلى نص' : 'حوّل إلى EPUB'),
      made && reader && done < b.pages && h('button', { type: 'button', onclick: () => convertDialog(b) }, 'أكمل التحويل'),
      made && h('a', { class: 'button', href: `#/book/${made.id}` }, site ? 'اقرأ النص' : 'اقرأ نسخة EPUB'),
      iconButton('more', `خيارات ${b.title}`, () => edit(b), { class: 'icon menu' }))
  }
  const draw = () => {
    const want = normalize(search.value).text.trim()
    tabs.replaceChildren(...Object.entries(KINDS).map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(kind === k), onclick: () => { kind = k; draw() } }, l)))
    const list = all.filter(b => (kind === 'all' || (kind === 'epub') === (b.format === 'epub')) && normalize(`${b.title} ${b.author}`).text.includes(want))
    grid.replaceChildren(...(list.length ? list.map(card) : [h('p', { class: 'hint' }, want ? 'لا يوجد كتاب بهذا الاسم.' : 'لا توجد كتب من هذا النوع بعد.')]))
  }
  draw()
  const fresh = (site ?? []).filter(b => !all.some(x => x.id === `site-${b.id}`))
  const siteCard = b => {
    const go = h('button', { type: 'button', class: 'cover-button', onclick: async () => {
      go.disabled = true
      facts.textContent = 'يجري التنزيل…'
      try { location.hash = `#/book/${await openSiteBook(b)}` } catch (e) { toast(e.message, true); go.disabled = false; facts.textContent = about }
    } }, coverOf({ title: b.title, cover: b.cover ? `./library/${b.id}/cover.jpg?v=${b.version}` : null }), h('strong', {}, b.title), b.author && h('span', { class: 'author' }, b.author))
    const about = [count(b.pages, PAGES), `${num(Math.max(0.1, +(b.size / 1e6).toFixed(1)))} ميغابايت`, b.done < b.pages && `جاهز منها ${num(b.done)}`, b.manuscript && 'مخطوط غير محقق'].filter(Boolean).join('، ')
    const facts = h('p', { class: 'facts' }, about)
    return h('article', { class: 'book' }, go, facts)
  }
  return frame('',
    h('header', { class: 'top' }, h('h1', {}, 'المكتبة'), all.length > 0 && search, addButton()),
    last && h('section', { class: 'resume' }, h('a', { href: `#/book/${last.id}`, tabindex: '-1', 'aria-hidden': 'true' }, coverOf(last)),
      h('div', {}, h('h2', {}, last.title), last.author && h('p', { class: 'author' }, last.author),
        h('div', { class: 'bar' }, h('i', { style: `width:${last.progress * 100}%` })),
        h('p', { class: 'facts' }, last.progress >= 0.995 ? 'أنهيت هذا الكتاب' : `قرأت ${percent(last.progress)} منه`),
        h('a', { class: 'button main', href: `#/book/${last.id}` }, 'تابع القراءة'))),
    fresh.length > 0 && h('section', {}, h('h2', {}, 'كتب الموقع'), h('p', { class: 'lead' }, 'اختر كتاباً لتقرأه. يُحفظ على جهازك، فتقرؤه بعدها دون إنترنت.'), h('div', { class: 'shelf' }, fresh.map(siteCard))),
    all.length > 0 && [site && h('h2', {}, 'كتبي'), tabs, grid])
}

async function edit(b) {
  const title = h('input', { value: b.title }), author = h('input', { value: b.author ?? '' })
  title.value = b.title
  const act = await dialog('بيانات الكتاب', h('div', { class: 'form' }, h('label', {}, 'العنوان', title), h('label', {}, 'المؤلف', author)),
    [{ label: 'احفظ', value: 'save', class: 'main' }, b.format === 'epub' && { label: 'نزّل ملف EPUB', value: 'file' }, { label: 'احذف الكتاب', value: 'delete', class: 'danger' }].filter(Boolean))
  if (act === 'file') return saveBook(b)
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
  const content = [h('header', { class: 'top' }, h('h1', {}, 'المراجعة')),
    h('p', { class: 'lead' }, waiting.length ? `تنتظر المراجعة: ${count(waiting.length, PAGES)}. مجموع ما استُخرج نصه: ${count(all.length, PAGES)}.`
      : 'لا توجد صفحات تنتظر المراجعة. الصفحات التي فيها جداول أو أرقام أو أبيات، وكل صفحات المخطوطات، تظهر هنا بعد استخراج نصها.')]
  if (!waiting.length) return frame('review', ...content)
  const body = h('tbody')
  const draw = f => body.replaceChildren(...waiting.filter(p => !f || p.flags.includes(f)).map(p => h('tr', {},
    h('td', {}, h('a', { href: `#/book/${p.book}/${p.page}` }, names.get(p.book))), h('td', {}, num(p.page)),
    h('td', {}, h('span', { class: `state ${p.status}` }, STATUS[p.status])),
    h('td', {}, p.flags.map(x => h('span', { class: 'flag' }, FLAGS[x]))))))
  const present = Object.entries(FLAGS).filter(([k]) => waiting.some(p => p.flags.includes(k)))
  const filter = h('select', { 'aria-label': 'السبب', onchange: e => draw(e.target.value) }, h('option', { value: '' }, 'كل الأسباب'), present.map(([k, l]) => h('option', { value: k }, l)))
  draw('')
  content.push(h('div', { class: 'row' }, filter, h('button', {
    type: 'button', onclick: () => download('to_check.json', waiting.map(({ book, page, status, flags, engine }) => ({ book: names.get(book), page, status, flags, engine }))),
  }, 'صدّر to_check.json')),
  h('div', { class: 'table-wrap' }, h('table', { class: 'log' }, h('thead', {}, h('tr', {}, ['الكتاب', 'الصفحة', 'الحالة', 'السبب'].map(x => h('th', {}, x)))), body)))
  return frame('review', ...content)
}

const ABOUT = {
  auto: ['تلقائي', 'يختار المحرك المناسب، ولا يرفع شيئاً إلى الإنترنت.'],
  waraqa: ['ورقة', 'سريع: ثوانٍ للصفحة. مناسب للكتب المطبوعة، ومعه قارئ خاص بالطبعات القديمة.'],
  nuqta: ['نقطة', 'المحرك الذي توصي به قناة Python Arabic. دقيق في المطبوع الحديث والتشكيل والجداول، وأبطأ: نحو دقيقة للصفحة. يحتاج ذاكرة نحو ٢ غيغابايت.'],
  mistral: ['Mistral', 'سحابي مدفوع. يرسل صور الصفحات إلى الإنترنت بعد موافقتك.'],
}
async function settingsPage() {
  const s = db.settings.get()
  const engines = h('div', { class: 'engines', role: 'radiogroup', 'aria-label': 'محرك استخراج النص' }), note = h('p', { class: 'hint', role: 'status' }, 'يجري الاتصال بالخدمة…')
  const server = h('input', { value: s.server, dir: 'ltr', placeholder: 'http://192.168.1.20:8765', inputmode: 'url' })
  const token = h('input', { value: s.token, dir: 'ltr', autocomplete: 'off' })
  let seen = ''
  const draw = st => {
    const sig = JSON.stringify([st, db.settings.get().engine])
    if (sig === seen) return // لا نعيد الرسم بلا تغيير، حتى لا يضيع التركيز
    seen = sig
    engines.replaceChildren(...Object.entries(ABOUT).map(([name, [label, text]]) => {
      const e = st?.engines[name], p = e?.progress
      const input = h('input', { type: 'radio', name: 'engine', value: name, checked: db.settings.get().engine === name, disabled: name !== 'auto' && !e?.ready, onchange: () => { db.settings.set({ engine: name }); toast(`المحرك المستعمل: ${label}`) } })
      return h('div', { class: 'engine' }, h('label', {}, input, h('span', {}, h('strong', {}, label), h('small', {}, text))),
        p?.running ? h('div', { class: 'progress' }, h('div', { class: 'bar' }, h('i', { style: `width:${p.percent}%` })),
          h('small', {}, p.error ? `${p.error}. تُعاد المحاولة تلقائياً.` : `${percent(p.percent / 100)} من ${num(p.megabytes)} ميغابايت، بسرعة ${num(p.speed)} كيلوبايت في الثانية`))
          : p ? h('button', { type: 'button', onclick: async () => { try { await install(name); check() } catch (x) { toast(x.message, true) } } }, `نزّل (${num(p.megabytes)} ميغابايت)`)
            : e && (e.ready ? h('small', { class: 'ok' }, 'جاهز') : h('small', {}, e.reason)))
    }))
  }
  const check = async (loop = false) => {
    try {
      const st = await status()
      note.textContent = st.paused ? 'المعالجة متوقفة مؤقتاً حتى يُوصل الشاحن.' : 'الخدمة متصلة.'
      draw(st)
    } catch (e) { note.textContent = e.message; draw(null) }
    if (loop) setTimeout(() => engines.isConnected && check(true), 2500)
  }
  draw(null)
  if (!hosted) setTimeout(() => check(true))
  return frame('settings', h('header', { class: 'top' }, h('h1', {}, 'الإعدادات')),
    !hosted && h('section', { class: 'narrow' }, h('h2', {}, 'محرك استخراج النص'), h('p', { class: 'lead' }, 'يحوّل صور الصفحات إلى نص. القراءة نفسها لا تحتاجه.'), engines, note,
      h('details', {}, h('summary', {}, 'ربط الهاتف أو جهاز آخر'), h('div', { class: 'form' },
        h('label', {}, 'عنوان الخدمة', server, h('small', {}, 'اتركه فارغاً إذا كانت الخدمة تعمل على هذا الجهاز نفسه.')),
        h('label', {}, 'رمز الربط', token, h('small', {}, 'يظهر في نافذة الخدمة عند تشغيلها.')),
        h('button', { type: 'button', class: 'main', onclick: () => {
          const v = server.value.trim()
          if (v && !/^https?:\/\/[^\s/]+/.test(v)) return toast('اكتب العنوان كاملاً، ويبدأ بـ http://', true)
          db.settings.set({ server: v, token: token.value.trim() }); check()
        } }, 'احفظ واختبر الاتصال')))),
    h('section', { class: 'narrow' }, h('h2', {}, 'نسخة احتياطية'), h('p', { class: 'lead' }, 'تشمل موضع القراءة والنصوص المستخرجة وتصحيحاتك. لا تشمل ملفات الكتب: أضفها إلى الجهاز الآخر أولاً، ثم استعد النسخة.'),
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
  const d = device.progress.value
  const left = j?.read > 1 && j.left > 60000 ? `، بقي نحو ${j.left > 5.4e6 ? count(Math.round(j.left / 3.6e6), ['ساعة', 'ساعتين', 'ساعات', 'ساعة']) : count(Math.round(j.left / 60000), ['دقيقة', 'دقيقتين', 'دقائق', 'دقيقة'])}` : ''
  if (j) strip.replaceChildren(h('span', {}, d ? d.retry ? 'انقطعت الشبكة. يعيد المحاولة وسيكمل من حيث توقف…' : `تنزيل ملف القراءة: ${percent(d.download)} (مرة واحدة فقط)`
    : `تحويل «${j.title}»: ${num(j.done)} من ${num(j.total)}${left}`), h('button', { type: 'button', onclick: () => j.stop.abort() }, 'أوقف'))
})

async function route() {
  const mine = ++visit
  hosted = !!await siteBooks()
  if (mine !== visit) return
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

batch.addEventListener('converted', () => { if (!location.hash.startsWith('#/book')) route() })
addEventListener('hashchange', route)
addEventListener('dragover', e => e.preventDefault())
addEventListener('drop', async e => { e.preventDefault(); if (e.dataTransfer.files.length) { await take(e.dataTransfer.files) } })
document.body.append(strip)
// الموقع المنشور يعمل دون إنترنت بعد أول زيارة
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) siteBooks().then(async s => {
  if (!s) return
  const first = !navigator.serviceWorker.controller
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // إعادة تحميل واحدة في أول زيارة، لتعمل القراءة على كل أنوية المعالج
    if (first && !batch.job && !document.querySelector('dialog') && !location.hash.startsWith('#/book')) location.reload()
  }, { once: true })
  await navigator.serviceWorker.register('./sw.js').catch(e => console.warn(e))
})
route()
