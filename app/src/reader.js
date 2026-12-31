import 'foliate-js/view.js'
import { PAGES, count, excerpt, findAll, num, percent } from './arabic.js'
import * as db from './db.js'
import { dialog, download, h, iconButton, pickFiles, toast } from './dom.js'
import { convertDialog } from './convert.js'
import { FONTS, THEMES, loadFonts, openEpub, readerCSS, searchEpub } from './epub.js'
import { siteBooks } from './library.js'
import { available } from './scan/device.js'
import { ENGINE, FLAGS, STATUS, batch, plain, recognize } from './ocr.js'
import { openPages } from './pages.js'

export async function openReader(root, book, startPage) {
  const blobs = await db.files(book.id)
  if (!blobs) throw new Error('ملف الكتاب غير موجود.')
  const stage = h('main', { class: 'stage', tabindex: '-1' })
  const where = h('span', { class: 'where' })
  const slider = h('input', { type: 'range', min: '0', max: '1', step: 'any', 'aria-label': 'الموضع في الكتاب' })
  const panel = h('aside', { class: 'panel', hidden: true })
  const tools = h('div', { class: 'tools' })
  const shell = h('div', { class: 'reader' },
    h('header', {}, iconButton('back', 'المكتبة', () => { location.hash = '#/' }), h('h1', {}, book.title), tools),
    h('div', { class: 'body' }, stage, panel),
    h('footer', {}, iconButton('prev', 'السابقة', () => ctl.prev()), slider, where, iconButton('next', 'التالية', () => ctl.next())))
  root.replaceChildren(shell)

  const applyTheme = () => {
    const t = THEMES[db.settings.get().theme]
    shell.style.cssText = `--bg:${t.bg};--fg:${t.fg};--link:${t.link};color-scheme:${t.scheme}`
  }
  applyTheme()

  const key = e => {
    if (e.target?.closest?.('input,textarea,select,dialog') || e.ctrlKey || e.metaKey || e.altKey) return
    const act = { ArrowLeft: 'left', ArrowRight: 'right', PageDown: 'next', ' ': 'next', PageUp: 'prev' }[e.key]
    if (act) { e.preventDefault(); ctl[act]() }
    if (e.key === 'Escape') { panel.hidden ? shell.classList.remove('focus') : closePanel() }
  }
  let openPanelName = null
  const closePanel = () => { panel.hidden = true; openPanelName = null }
  const showPanel = (name, title, fill) => {
    if (openPanelName === name) return closePanel()
    openPanelName = name
    const body = h('div', { class: 'panel-body' })
    panel.replaceChildren(h('div', { class: 'panel-head' }, h('h2', {}, title), iconButton('close', 'إغلاق', closePanel)), body)
    panel.hidden = false
    fill(body)
  }
  const go = t => { ctl.goTo(t); if (innerWidth < 900) closePanel() }

  let saveTimer
  const moved = (progress, position, label) => {
    where.textContent = label
    if (document.activeElement !== slider) slider.value = progress
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => db.patchBook(book.id, { progress, position, openedAt: Date.now() }), 400)
  }
  const api = { book, blobs, stage, shell, moved, key, startPage, tools }
  let ctl
  try {
    ctl = book.format === 'epub' ? await epubController(api) : await scanController(api)
  } catch (e) { console.error(e); throw new Error('تعذّر فتح هذا الكتاب: الملف تالف أو غير مدعوم.') }
  slider.addEventListener('change', () => ctl.seek(+slider.value))

  tools.append(
    iconButton('toc', 'الفهرس', () => showPanel('toc', 'الفهرس', async body => {
      const toc = await ctl.toc()
      const list = items => h('ul', { class: 'toc' }, items.map(i => h('li', {},
        h('button', { type: 'button', disabled: i.target == null, onclick: () => go(i.target) }, i.label), i.items?.length ? list(i.items) : null)))
      body.append(toc.length ? list(toc) : h('p', { class: 'hint' }, 'لا يحتوي هذا الملف على فهرس.'))
    })),
    iconButton('search', 'بحث في الكتاب', () => showPanel('search', 'بحث في الكتاب', body => {
      const results = h('ul', { class: 'results' }), note = h('p', { class: 'hint', role: 'status' }, 'البحث يتجاهل التشكيل واختلاف رسم الهمزات.')
      let run = 0
      const input = h('input', { type: 'search', placeholder: 'كلمة أو عبارة', 'aria-label': 'نص البحث' })
      body.append(h('form', {
        class: 'search', onsubmit: async e => {
          e.preventDefault()
          const mine = ++run
          let n = 0
          results.replaceChildren()
          note.textContent = 'يجري البحث…'
          for await (const r of ctl.search(input.value)) {
            if (mine !== run || n >= 300) break
            n++
            results.append(h('li', {}, h('button', { type: 'button', onclick: () => go(r.target) },
              r.label && h('small', {}, r.label), h('span', {}, r.parts[0], h('mark', {}, r.parts[1]), r.parts[2]))))
          }
          if (mine === run) note.textContent = n ? count(n, ['نتيجة واحدة', 'نتيجتان', 'نتائج', 'نتيجة']) + (n >= 300 ? ' (أول النتائج فقط)' : '') : ctl.emptySearch
        },
      }, input, h('button', { type: 'submit' }, 'بحث')), note, results)
      input.focus()
    })),
    iconButton('gear', 'المظهر', () => showPanel('look', 'المظهر', body => {
      const set = patch => { db.settings.set(patch); applyTheme(); ctl.restyle(); draw() }
      const pick = (label, options, field) => h('fieldset', {}, h('legend', {}, label), h('div', { class: 'choices' },
        Object.entries(options).map(([v, o]) => h('button', {
          type: 'button', 'aria-pressed': String(db.settings.get()[field] === v), onclick: () => set({ [field]: v }),
          style: o.bg ? `background:${o.bg};color:${o.fg}` : '',
        }, o.label))))
      const step = (label, field, by, min, max, show) => h('fieldset', {}, h('legend', {}, label), h('div', { class: 'stepper' },
        h('button', { type: 'button', 'aria-label': `${label}: أقل`, onclick: () => set({ [field]: Math.max(min, +(db.settings.get()[field] - by).toFixed(2)) }) }, '−'),
        h('output', {}, show(db.settings.get()[field])),
        h('button', { type: 'button', 'aria-label': `${label}: أكثر`, onclick: () => set({ [field]: Math.min(max, +(db.settings.get()[field] + by).toFixed(2)) }) }, '+')))
      const draw = () => body.replaceChildren(
        pick('الخلفية', THEMES, 'theme'), pick('الخط', FONTS, 'font'),
        step('حجم الخط', 'size', 1, 14, 40, num), step('تباعد الأسطر', 'leading', 0.1, 1.4, 2.8, v => num(v)),
        book.format === 'epub' ? pick('التقليب', { paginated: { label: 'صفحات' }, scrolled: { label: 'تمرير' } }, 'flow')
          : h('p', { class: 'hint' }, 'الخط يخص النص المستخرج. صورة الصفحة تبقى كما هي.'))
      draw()
    })))
  if (ctl.menu) tools.append(iconButton('more', 'خيارات الكتاب', ctl.menu))
  addEventListener('keydown', key)
  return () => { removeEventListener('keydown', key); ctl.close() }
}

/** نقرة على طرف الصفحة تقلبها، وعلى وسطها تخفي الأشرطة */
const tap = (x, ctl, shell) => {
  const f = x / innerWidth
  if (f < 0.25) ctl.left()
  else if (f > 0.75) ctl.right()
  else shell.classList.toggle('focus')
}

async function epubController({ book, blobs, stage, shell, moved, key }) {
  const opened = await openEpub(blobs[0])
  const view = document.createElement('foliate-view')
  stage.append(view)
  const restyle = () => {
    const s = db.settings.get()
    view.renderer.setAttribute('flow', s.flow)
    view.renderer.setAttribute('max-inline-size', `${Math.round(s.size * 32)}px`)
    view.renderer.setAttribute('margin', innerWidth < 600 ? '20px' : '36px')
    view.renderer.setAttribute('gap', '7%')
    loadFonts(s.font).then(() => view.renderer?.setStyles?.(readerCSS(db.settings.get())))
  }
  const ctl = {
    next: () => view.next(), prev: () => view.prev(), left: () => view.goLeft(), right: () => view.goRight(),
    goTo: t => String(t).startsWith('epubcfi') ? view.select(t) : view.goTo(t),
    seek: f => view.goToFraction(f),
    toc: async () => { const map = l => (l ?? []).map(i => ({ label: i.label?.trim() || '—', target: i.href, items: map(i.subitems) })); return map(opened.toc) },
    search: q => searchEpub(view, q), emptySearch: 'لا توجد نتائج.', restyle, close: () => view.close(),
  }
  view.addEventListener('load', ({ detail: { doc } }) => {
    doc.addEventListener('keydown', key)
    doc.addEventListener('click', e => {
      if (e.target.closest?.('a[href]') || !doc.defaultView.getSelection().isCollapsed) return
      tap(e.clientX + doc.defaultView.frameElement.getBoundingClientRect().left, ctl, shell)
    })
  })
  view.addEventListener('relocate', ({ detail: d }) => {
    const f = d.fraction ?? 0
    moved(f, d.cfi, [percent(f), d.tocItem?.label?.trim()].filter(Boolean).join('، '))
  })
  await Promise.all([view.open(opened), loadFonts(db.settings.get().font)])
  restyle()
  await view.init({ lastLocation: book.position, showTextStart: false })
  return ctl
}

async function scanController({ book, blobs, stage, shell, moved, key, startPage, tools }) {
  const src = await openPages(book, blobs)
  let n = Math.min(src.count, Math.max(1, startPage ?? book.position ?? 1))
  let mode = startPage ? 'both' : book.mode ?? 'image'
  let data = null, busy = false, editing = false, drawn = 0
  const canvas = h('canvas', { role: 'img' }), layer = h('div', { class: 'layer' })
  const sheet = h('div', { class: 'sheet' }, canvas, layer)
  const imagePane = h('div', { class: 'image-pane' }, sheet), textPane = h('section', { class: 'text-pane', 'aria-label': 'النص المستخرج' })
  const modes = h('div', { class: 'modes', role: 'group', 'aria-label': 'طريقة العرض' })
  stage.append(h('div', { class: 'scan' }, imagePane, textPane))
  const hosted = !!await siteBooks() && !await available()
  tools.append(modes, !hosted && h('button', { type: 'button', class: 'main convert', onclick: () => convertDialog(book) }, await available() ? 'حوّله إلى نص' : 'حوّل إلى EPUB') || '')

  const drawModes = () => modes.replaceChildren(...[['image', 'صورة'], ['both', 'صورة ونص'], ['text', 'نص']].map(([v, l]) =>
    h('button', { type: 'button', 'aria-pressed': String(mode === v), onclick: () => { mode = v; book.mode = v; db.patchBook(book.id, { mode }); show() } }, l)))

  async function show() {
    const mine = ++drawn
    drawModes()
    stage.firstChild.dataset.mode = mode
    moved(src.count > 1 ? (n - 1) / (src.count - 1) : 1, n, `${num(n)} من ${num(src.count)}`)
    data = await db.page(book.id, n) ?? null
    if (mine !== drawn) return
    drawText()
    if (mode === 'text') return
    const ratio = await src.ratio(n)
    if (mine !== drawn) return
    const box = imagePane.getBoundingClientRect()
    const width = Math.floor(Math.min(box.width - 24, Math.max((box.height - 24) / ratio, Math.min(box.width - 24, 520))))
    sheet.style.width = `${width}px`
    sheet.style.aspectRatio = `${1 / ratio}`
    layer.replaceChildren()
    layer.className = 'layer'
    canvas.setAttribute('aria-label', `صورة الصفحة ${num(n)}`)
    try { await src.render(n, canvas, { width: width * Math.min(devicePixelRatio, 2.5) }) }
    catch (e) { if (e.name === 'RenderingCancelledException') return; console.error(e); toast('تعذّر عرض صورة هذه الصفحة.', true) }
    if (mine !== drawn) return
    if (data?.lines?.length) drawLines(width, width * ratio)
    else { layer.className = 'layer native'; await src.textLayer(n, layer, width).catch(() => {}) }
  }

  /** نص شفاف فوق الصورة، ليُحدَّد ويُنسخ من الصفحة الأصلية */
  function drawLines(w, height) {
    const m = document.createElement('canvas').getContext('2d')
    for (const l of data.lines) {
      const [x0, y0, x1, y1] = l.box, size = (y1 - y0) * height * 0.7
      m.font = `${size}px "Amiri"`
      const s = h('span', { style: `right:${(1 - x1) * 100}%;top:${y0 * 100}%;font-size:${size}px;line-height:${(y1 - y0) * height}px;transform:scaleX(${(x1 - x0) * w / (m.measureText(l.text).width || 1)})` }, l.text)
      layer.append(s, h('br'))
    }
  }

  function drawText() {
    const s = db.settings.get()
    textPane.style.cssText = `font-size:${s.size}px;line-height:${s.leading};font-family:${FONTS[s.font].css ?? '"Amiri Reader"'},"Amiri",serif`
    if (!data) {
      textPane.replaceChildren(h('div', { class: 'blank' },
        h('p', {}, busy ? 'يجري استخراج نص هذه الصفحة…' : hosted ? 'استخراج النص غير متاح في الموقع. صورة الصفحة تبقى مقروءة.' : 'لم يُستخرج نص هذه الصفحة بعد.'),
        !busy && !hosted && h('button', { type: 'button', class: 'main', onclick: run }, 'استخرج النص')))
      return
    }
    const reviewed = data.status === 'reviewed'
    const bar = h('div', { class: `verdict ${data.status}` }, h('strong', {}, STATUS[data.status]),
      !reviewed && data.flags.filter(f => f !== 'manuscript').map(f => h('span', { class: 'flag' }, FLAGS[f])),
      h('span', { class: 'by' }, `المحرك: ${ENGINE[data.engine] ?? data.engine}`),
      editing ? null : h('button', { type: 'button', onclick: () => { editing = true; drawText() } }, 'صحّح'),
      !editing && !reviewed && h('button', { type: 'button', onclick: () => saveReview() }, 'راجعته'),
      !editing && h('button', { type: 'button', disabled: busy, onclick: rerun }, busy ? 'يعالج…' : 'أعد الاستخراج'))
    if (editing) {
      const area = h('textarea', { 'aria-label': 'تصحيح النص' })
      area.value = plain(data)
      textPane.replaceChildren(bar, area, h('div', { class: 'edit-actions' },
        h('button', { type: 'button', class: 'main', onclick: () => saveReview(area.value) }, 'احفظ التصحيح'),
        h('button', { type: 'button', onclick: () => { editing = false; drawText() } }, 'إلغاء')))
      return
    }
    textPane.replaceChildren(bar, h('article', {}, data.edited != null
      ? data.edited.split('\n').map(l => h('p', {}, l)) : data.blocks.map(block)))
  }
  const block = b => b.type === 'verse'
    ? h('div', { class: 'verse' }, b.halves.map(x => h('span', {}, x)))
    : b.type === 'table' ? h('div', { class: 'table' }, h('table', {}, b.rows.map(r => h('tr', {}, r.map(c => h('td', {}, c))))))
      : b.type === 'entry' ? h('div', { class: 'entry' }, h('span', {}, b.text), h('span', {}, b.page))
      : h(b.type === 'heading' ? 'h3' : 'p', { class: b.type }, b.text)

  async function saveReview(text) {
    data = { ...data, status: 'reviewed', reviewedAt: Date.now(), ...(text != null && text !== plain(data) ? { edited: text } : {}) }
    editing = false
    await db.putPage(data)
    drawText()
  }
  const consent = async () => {
    if (db.settings.get().engine !== 'mistral' || book.allowUpload) return true
    const ok = await dialog('رفع صفحات هذا الكتاب؟', h('p', {}, 'المحرك المختار Mistral سحابي: سترسل صور صفحات هذا الكتاب إلى خوادم شركة Mistral. الموافقة تخص هذا الكتاب وحده.'),
      [{ label: 'أوافق على الرفع', value: 'yes', class: 'main' }])
    if (ok !== 'yes') return false
    book.allowUpload = true
    await db.patchBook(book.id, { allowUpload: true })
    return true
  }
  async function rerun() {
    if (data.edited != null && await dialog('استبدال تصحيحك؟', h('p', {}, 'لهذه الصفحة تصحيح كتبته بنفسك، وإعادة الاستخراج تحذفه.'),
      [{ label: 'احذف التصحيح وأعد الاستخراج', value: 'yes', class: 'danger' }]) !== 'yes') return
    run()
  }
  async function run() {
    if (busy || !await consent()) return
    const page = n
    busy = true
    if (mode === 'image') mode = 'both'
    drawText()
    try { await recognize(book, page, src) } catch (e) { toast(e.message, true) }
    busy = false
    page === n ? show() : drawText()
  }

  const onBatch = e => { if (e.detail.page?.book === book.id && e.detail.page.page === n && !editing) show() }
  batch.addEventListener('change', onBatch)
  let resizeTimer, lastWidth = 0
  const observer = new ResizeObserver(([e]) => {
    if (Math.abs(e.contentRect.width - lastWidth) < 2) return
    lastWidth = e.contentRect.width
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => editing || show(), 120)
  })
  const move = p => {
    p = Math.min(src.count, Math.max(1, p))
    if (p === n) return
    if (editing) return toast('احفظ التصحيح أو ألغه قبل الانتقال.')
    n = p
    imagePane.scrollTop = textPane.scrollTop = 0
    return show()
  }
  const ctl = {
    next: () => move(n + 1), prev: () => move(n - 1), left: () => move(n + 1), right: () => move(n - 1),
    goTo: move, seek: f => move(1 + Math.round(f * (src.count - 1))), toc: () => src.toc(), restyle: drawText,
    emptySearch: 'لا توجد نتائج في الصفحات التي استُخرج نصها.',
    async* search(q) {
      for (const p of await db.pages(book.id)) for (const hit of findAll(plain(p), q, 20))
        yield { target: p.page, parts: excerpt(plain(p), hit), label: `صفحة ${num(p.page)}` }
    },
    async menu() {
      const running = batch.job?.id === book.id
      const manuscript = h('input', { type: 'checkbox', checked: !!book.manuscript })
      manuscript.addEventListener('change', async () => {
        await db.setManuscript(book, manuscript.checked)
        if (!editing) show()
      })
      const choice = await dialog('خيارات الكتاب', h('div', {},
        h('label', { class: 'check' }, manuscript, h('span', {}, 'هذا الكتاب مخطوط', h('small', {}, 'تُوسم كل صفحاته «غير محقق» حتى تراجعها أنت.'))),
        !await available() && h('p', { class: 'hint' }, `المحرك الحالي: ${ENGINE[db.settings.get().engine]}. يمكنك تغييره من الإعدادات.`)),
      [!hosted && !batch.job && { label: 'حوّل إلى EPUB', value: 'convert', class: 'main' }, running && { label: 'أوقف معالجة الكتاب', value: 'stop' },
        { label: 'استورد نتائج Colab', value: 'import' }, { label: 'صدّر النص والمراجعات', value: 'export' }].filter(Boolean))
      if (choice === 'stop') batch.job?.stop.abort()
      if (choice === 'convert') convertDialog(book)
      if (choice === 'export') download(`${book.title}.ocr.json`, { format: 'khizana-ocr/1', book: { id: book.id, title: book.title }, pages: await db.pages(book.id) })
      if (choice === 'import') {
        const [f] = await pickFiles('.json')
        if (f) try { toast(`تم الاستيراد: ${count(await importOcr(book, JSON.parse(await f.text()), src.count), PAGES)}.`); show() }
        catch (e) { console.error(e); toast('هذا الملف ليس نتائج صالحة لهذا الكتاب.', true) }
      }
    },
    close() { drawn++; observer.disconnect(); batch.removeEventListener('change', onBatch); src.close() },
  }
  sheet.addEventListener('click', e => { if (getSelection().isCollapsed && mode === 'image') tap(e.clientX, ctl, shell) })
  observer.observe(stage)
  return ctl
}

const KNOWN = new Set(['heading', 'text', 'matn', 'sharh', 'margin', 'footnote', 'caption', 'verse', 'table', 'code', 'entry'])
const str = x => typeof x === 'string' ? x : ''
/** يفحص الملف حقلاً حقلاً، ولا يستبدل صفحة راجعها القارئ */
async function importOcr(book, file, count) {
  if (file.format !== 'khizana-ocr/1' || !Array.isArray(file.pages) || file.pages.some(p => p.page > count)) throw new Error('format')
  const mine = new Map((await db.pages(book.id)).map(p => [p.page, p]))
  let n = 0
  for (const p of file.pages) {
    if (!Number.isInteger(p.page) || p.page < 1 || mine.get(p.page)?.status === 'reviewed') continue
    const blocks = p.blocks.filter(b => KNOWN.has(b.type)).map(b => b.type === 'verse' ? { type: 'verse', halves: b.halves.map(str) }
      : b.type === 'table' ? { type: 'table', rows: b.rows.map(r => r.map(str)) }
      : b.type === 'entry' ? { type: 'entry', text: str(b.text), page: str(b.page) } : { type: b.type, text: str(b.text) })
    const flags = p.flags.filter(f => f in FLAGS && f !== 'manuscript')
    const own = p.book === book.id && p.status === 'reviewed' // نسخة صدّرها القارئ نفسه
    const status = own ? 'reviewed' : book.manuscript ? 'unverified_manuscript' : flags.length ? 'to_check' : 'auto'
    await db.putPage({
      book: book.id, page: p.page, at: Date.now(), engine: str(p.engine), blocks, status,
      flags: book.manuscript ? ['manuscript', ...flags] : flags, ...(typeof p.edited === 'string' ? { edited: p.edited } : {}),
      lines: (p.lines ?? []).filter(l => l.box?.length === 4 && l.box.every(Number.isFinite)).map(l => ({ text: str(l.text), box: l.box })),
    })
    n++
  }
  return n
}
