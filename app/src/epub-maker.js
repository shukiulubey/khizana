// يصنع كتاب EPUB 3 من صفحات استُخرج نصها. لا يعتمد على المتصفح، فيُختبر وحده
import { strToU8, zipSync } from 'fflate'
import { num } from './arabic.js'

// eslint-disable-next-line no-control-regex
const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// randomUUID غير متاح عند فتح التطبيق من عنوان http على الشبكة
const uuid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((x, i) => (i === 6 ? x & 15 | 64 : i === 8 ? x & 63 | 128 : x).toString(16).padStart(2, '0') + ([3, 5, 7, 9].includes(i) ? '-' : '')).join('')
const ENDS = /[.؟!:؛…»)\]۔]\s*$/ // فقرة انتهت فعلاً، فلا تُوصل بما بعدها
const MARK = /[(\[⦗]\s*([0-9٠-٩۰-۹]{1,2}|\*)\s*[)\]⦘]/g
const FLOW = new Set(['text', 'matn', 'sharh'])
const PAGES_PER_PART = 20

const CSS = `@font-face{font-family:Amiri;src:url(fonts/amiri.woff2);font-weight:400}
@font-face{font-family:Amiri;src:url(fonts/amiri-bold.woff2);font-weight:700}
body{font-family:Amiri,serif;line-height:1.9;margin:0 5%;text-align:justify}
h1{font-size:1.5em;text-align:center;margin:2em 0 1.2em;line-height:1.5}
h2{font-size:1.2em;margin:1.5em 0 .6em;line-height:1.5}
p{margin:0;text-indent:1.4em}
h1+p,h2+p{text-indent:0}
.matn{font-weight:700}
.margin{font-size:.88em;margin:.6em 1.5em;text-indent:0}
.caption{font-size:.88em;text-align:center;text-indent:0;margin:.6em 0}
.verse{display:table;width:100%;table-layout:fixed;margin:.25em 0;text-align:center;page-break-inside:avoid}
.verse span{display:table-cell;padding:0 .6em}
table{border-collapse:collapse;margin:1em auto;font-size:.88em}
td{border:1px solid #8886;padding:.25em .7em}
.entry{display:table;width:100%}
.entry span{display:table-cell}
.entry span+span{text-align:left;width:4em}
.notes{margin-top:2em;border-top:1px solid #8886;padding-top:.6em;font-size:.84em}
.notes p{text-indent:0;margin-bottom:.35em}
a.note{text-decoration:none;font-size:.8em;vertical-align:super;line-height:0}
pre{text-align:left;white-space:pre-wrap}
figure{margin:0;text-align:center}
figure img{max-width:100%;max-height:95vh}
.about{text-align:center}
.about p{text-indent:0;margin-bottom:.8em}
.author{font-size:1.15em}`

const page = (title, body) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="ar" xml:lang="ar" dir="rtl">
<head><meta charset="UTF-8"/><title>${esc(title)}</title><link rel="stylesheet" href="style.css"/></head>
<body>
${body}
</body>
</html>`

/** تصحيح القارئ نص حر: كل سطر فقرة */
const blocksOf = p => p.edited != null
  ? p.edited.split('\n').filter(l => l.trim()).map(text => ({ type: 'text', text: text.trim() }))
  : p.blocks.map(b => b.type === 'heading' && (b.text.match(/\p{L}/gu) ?? []).length < 3 ? { ...b, type: 'text' } : b) // حرف أو حرفان: شائبة قراءة لا عنوان

/** يرتب الكتل في فصول. الفصل يبدأ عند عنوان، وإن خلا الكتاب من العناوين فكل عشرين صفحة جزء */
export function chapters(records) {
  const titled = records.some(p => blocksOf(p).some(b => b.type === 'heading'))
  const list = []
  let ch = null
  const open = title => list.push(ch = { title, items: [], notes: [], first: null, last: null })
  records.forEach((p, i) => {
    if (!titled && i % PAGES_PER_PART === 0) open(null)
    let marked = false
    const mark = () => { if (!marked) { ch.items.push({ type: 'page', page: p.page }); marked = true; ch.first ??= p.page; ch.last = p.page } }
    if (p.image) { if (!ch) open(null); mark(); ch.items.push({ type: 'image', page: p.page, src: p.image }) }
    for (const b of blocksOf(p)) {
      if (b.type === 'footnote') { if (!ch) open(null); mark(); ch.notes.push({ ...b, page: p.page }); continue }
      if (b.type === 'heading') {
        const written = ch?.items.some(x => x.type !== 'page' && x.type !== 'heading')
        if (!ch || written || ch.title == null) {
          // علامة صفحة وحيدة في آخر الفصل السابق تنتقل مع العنوان
          const moved = ch?.items.at(-1)?.type === 'page' && ch.items.at(-1).page === p.page ? ch.items.pop() : null
          if (ch && !ch.items.length && !ch.notes.length) list.pop()
          open(b.text)
          if (moved) { ch.items.push(moved); ch.first = ch.last = p.page }
          mark()
          continue
        }
      }
      if (!ch) open(null)
      const at = ch.items.length
      const prev = ch.items[at - 1]
      if (!marked && FLOW.has(b.type) && prev?.type === b.type && !ENDS.test(prev.parts.at(-1).text)) {
        prev.parts.push({ page: p.page, text: b.text }) // الفقرة انقسمت بين صفحتين
        marked = true
        ch.last = p.page
        continue
      }
      mark()
      ch.items.push(FLOW.has(b.type) ? { type: b.type, parts: [{ text: b.text, page: p.page, start: true }] } : { ...b, page: p.page })
    }
    if (ch) mark()
  })
  return list
}

const range = c => c.first === c.last ? `صفحة ${num(c.first)}` : `الصفحات ${num(c.first)} إلى ${num(c.last)}`
const normMark = s => s.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15))

function chapterBody(c, title, used) {
  const pb = n => { used.add(n); return `<span epub:type="pagebreak" role="doc-pagebreak" id="p${n}" aria-label="${n}"></span>` }
  const notes = c.notes.map((n, i) => ({ ...n, id: `n${i + 1}`, mark: normMark(n.text.match(/^\s*[(\[⦗]?\s*([0-9٠-٩۰-۹]{1,2}|\*)\s*[)\]⦘ـ-]/)?.[1] ?? '') }))
  // ربط علامة الحاشية (١) في المتن بحاشيتها في الصفحة نفسها
  const inline = (text, pageNo) => esc(text).replace(MARK, (all, m) => {
    const n = notes.find(x => !x.linked && x.mark && x.mark === normMark(m) && x.page === pageNo)
    if (!n) return all
    n.linked = true
    return `<a class="note" epub:type="noteref" role="doc-noteref" id="r-${n.id}" href="#${n.id}">${all}</a>`
  })
  const items = [...c.items]
  let out = '', pending = ''
  const take = () => { const x = pending; pending = ''; return x }
  if (items[0]?.type === 'page') pending += pb(items.shift().page)
  out += `<h1>${take()}${esc(title)}</h1>\n`
  for (const b of items) {
    if (b.type === 'page') pending += pb(b.page)
    else if (b.type === 'heading') out += `<h2>${take()}${inline(b.text, b.page)}</h2>\n`
    else if (b.type === 'verse') out += `<p class="verse">${take()}${b.halves.map(x => `<span>${inline(x, b.page)}</span>`).join('')}</p>\n`
    else if (b.type === 'entry') out += `<p class="entry">${take()}<span>${esc(b.text)}</span><span>${esc(b.pageText ?? '')}</span></p>\n`
    else if (b.type === 'table') {
      const cols = Math.max(1, ...b.rows.map(r => r.length))
      out += `<div>${take()}<table>${b.rows.map(r => `<tr>${Array.from({ length: cols }, (_, i) => `<td>${inline(r[i] ?? '', b.page)}</td>`).join('')}</tr>`).join('')}</table></div>\n`
    } else if (b.type === 'image') out += `<figure>${take()}<img src="${b.src}" alt="صورة الصفحة ${num(b.page)}"/></figure>\n`
    else if (b.type === 'code') out += `<div>${take()}<pre dir="ltr">${esc(b.text)}</pre></div>\n`
    else if (b.parts) out += `<p${b.type === 'text' ? '' : ` class="${b.type}"`}>${take()}${b.parts.map(x => (x.start ? '' : ` ${pb(x.page)}`) + inline(x.text, x.page)).join('')}</p>\n`
    else out += `<p class="${b.type}">${take()}${inline(b.text, b.page)}</p>\n`
  }
  if (pending) out += `<p>${take()}</p>\n`
  if (notes.length) out += `<section class="notes">\n${notes.map(n => {
    const body = `${esc(n.text)}${n.linked ? ` <a href="#r-${n.id}" role="doc-backlink">↩</a>` : ''}`
    return `<aside epub:type="footnote" role="doc-footnote" id="${n.id}"><p>${body}</p></aside>`
  }).join('\n')}\n</section>\n`
  return out
}

/**
 * @param book     { title, author }
 * @param records  صفحات بالترتيب: { page, status, blocks, edited?, image? } و image بيانات JPEG لصفحة بلا نص
 * @param assets   { fonts: {اسم: بيانات}, cover?: بيانات JPEG, fontLicense }
 */
export function makeEpub(book, records, assets = {}, { id = uuid(), now = new Date() } = {}) {
  const files = {}
  const images = []
  records = records.map(p => {
    if (!p.image) return p
    const name = `images/page-${p.page}.jpg`
    files[`OEBPS/${name}`] = [p.image, { level: 0 }]
    images.push(name)
    return { ...p, image: name }
  // رقم الصفحة في سطر الفهرس اسمه page أيضاً، فنفصله عن رقم صفحة الكتاب
  }).map(p => ({ ...p, blocks: (p.blocks ?? []).map(b => b.type === 'entry' ? { ...b, pageText: b.page } : b) }))

  const used = new Set()
  const list = chapters(records).map((c, i) => {
    const title = c.title ?? range(c)
    return { file: `c${i + 1}.xhtml`, title, xhtml: page(title, chapterBody(c, title, used)) }
  })
  const reviewed = records.filter(p => p.status === 'reviewed').length
  const manuscript = records.some(p => p.status === 'unverified_manuscript')
  const about = `<section class="about"><h1>${esc(book.title)}</h1>
${book.author ? `<p class="author">${esc(book.author)}</p>\n` : ''}<p>${reviewed === records.length ? 'نص راجعه القارئ على صور الصفحات.'
    : manuscript ? 'نص مستخرج آلياً من مخطوط، وهو غير محقق.' : 'نص مستخرج آلياً من صور الصفحات، وقد يحوي أخطاء. راجعه على الأصل قبل النقل منه.'}</p>
<p>عدد الصفحات: ${num(records.length)}. راجع القارئ منها: ${num(reviewed)}.</p></section>`

  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
    '<item id="about" href="about.xhtml" media-type="application/xhtml+xml"/>',
    ...list.map((c, i) => `<item id="c${i + 1}" href="${c.file}" media-type="application/xhtml+xml"/>`),
    ...images.map((n, i) => `<item id="img${i + 1}" href="${n}" media-type="image/jpeg"/>`),
    ...Object.keys(assets.fonts ?? {}).map((n, i) => `<item id="f${i + 1}" href="fonts/${n}" media-type="font/woff2"/>`),
    assets.fontLicense && '<item id="ofl" href="fonts/OFL.txt" media-type="text/plain"/>',
    assets.cover && '<item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>',
  ].filter(Boolean).join('\n')
  const numbered = records.filter(p => used.has(p.page))
  const fileOf = n => list.find(c => c.xhtml.includes(`id="p${n}"`)).file

  const out = {
    // mimetype يجب أن يكون الأول وبلا ضغط
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/book.opf': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="ar" dir="rtl">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">urn:uuid:${id}</dc:identifier>
<dc:title>${esc(book.title)}</dc:title>
<dc:language>ar</dc:language>
${book.author ? `<dc:creator>${esc(book.author)}</dc:creator>\n` : ''}<meta property="dcterms:modified">${now.toISOString().slice(0, 19)}Z</meta>
</metadata>
<manifest>
${manifest}
</manifest>
<spine page-progression-direction="rtl">
<itemref idref="about"/>
${list.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('\n')}
</spine>
</package>`),
    'OEBPS/nav.xhtml': strToU8(page('الفهرس', `<nav epub:type="toc" id="toc"><h1>الفهرس</h1><ol>
${list.map(c => `<li><a href="${c.file}">${esc(c.title)}</a></li>`).join('\n')}
</ol></nav>
${numbered.length ? `<nav epub:type="page-list" hidden="hidden"><h2>الصفحات</h2><ol>
${numbered.map(p => `<li><a href="${fileOf(p.page)}#p${p.page}">${num(p.page)}</a></li>`).join('\n')}
</ol></nav>` : ''}`)),
    'OEBPS/about.xhtml': strToU8(page(book.title, about)),
    'OEBPS/style.css': strToU8(CSS),
    ...Object.fromEntries(list.map(c => [`OEBPS/${c.file}`, strToU8(c.xhtml)])),
    ...Object.fromEntries(Object.entries(assets.fonts ?? {}).map(([n, d]) => [`OEBPS/fonts/${n}`, [d, { level: 0 }]])),
    ...files,
  }
  if (assets.fontLicense) out['OEBPS/fonts/OFL.txt'] = strToU8(assets.fontLicense)
  if (assets.cover) out['OEBPS/cover.jpg'] = [assets.cover, { level: 0 }]
  return zipSync(out)
}
