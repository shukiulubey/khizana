// تحويل كتاب مصور إلى EPUB: استخراج النص، ثم صنع الكتاب، ثم إضافته إلى المكتبة
import amiri from '@fontsource/amiri/files/amiri-arabic-400-normal.woff2?url'
import amiriBold from '@fontsource/amiri/files/amiri-arabic-700-normal.woff2?url'
import fontLicense from '@fontsource/amiri/LICENSE?raw'
import { PAGES, count, num } from './arabic.js'
import * as db from './db.js'
import { dialog, h, saveFile, toast } from './dom.js'
import { makeEpub } from './epub-maker.js'
import { importFiles } from './library.js'
import { batch, status } from './ocr.js'
import { openPages } from './pages.js'
import * as device from './scan/device.js'
import { dropHeaders } from './scan/text.js'

const bytes = async src => new Uint8Array(await (typeof src === 'string' ? await fetch(src) : src).arrayBuffer())

/** صفحة لم يُعثر فيها على نص (غلاف أو لوحة): نضع صورتها بدل أن تضيع، إلا إن كانت بيضاء */
async function pageImage(source, n) {
  const canvas = document.createElement('canvas')
  await source.render(n, canvas, { width: 1100 })
  const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
  let dark = 0
  for (let i = 0; i < d.length; i += 64) if (d[i] + d[i + 1] + d[i + 2] < 480) dark++
  if (dark < d.length / 64 * 0.004) return null
  return bytes(await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.8)))
}

export async function buildEpub(book, first = 1, last = Infinity) {
  const records = dropHeaders((await db.pages(book.id)).sort((a, b) => a.page - b.page)).filter(p => p.page >= first && p.page <= last)
  if (!records.length) throw new Error('لا توجد صفحات استُخرج نصها.')
  const source = await openPages(book, await db.files(book.id))
  try {
    for (const p of records) if (p.edited == null && !p.blocks.length) p.image = await pageImage(source, p.page)
  } finally { source.close() }
  const data = makeEpub(book, records, {
    fonts: { 'amiri.woff2': await bytes(amiri), 'amiri-bold.woff2': await bytes(amiriBold) }, fontLicense, cover: book.cover ? await bytes(book.cover) : null,
  })
  return new File([data], `${book.title}.epub`, { type: 'application/epub+zip' })
}

async function convert(book, options) {
  const finished = await batch.start(book, options)
  if (!finished) return toast('أوقفت التحويل. ما استُخرج من الصفحات محفوظ، وسيكمل من حيث توقف.')
  toast('يُصنع كتاب EPUB…')
  book = await db.book(book.id) // ربما تغيّر العنوان أثناء العمل
  if (!book) return
  const file = await buildEpub(book, options.first, options.last)
  const older = (await db.books()).filter(b => b.convertedFrom === book.id)
  const [id] = await importFiles([file], { convertedFrom: book.id })
  if (!id) return
  for (const b of older) await db.removeBook(b.id)
  batch.dispatchEvent(new Event('converted'))
  if (await dialog('الكتاب جاهز', h('p', {}, `حُوّل «${book.title}» إلى EPUB وأُضيف إلى مكتبتك.`),
    [{ label: 'اقرأ الآن', value: 'read', class: 'main' }, { label: 'نزّل الملف', value: 'save' }]).then(x => x === 'save' ? saveFile(file) : x) === 'read') location.hash = `#/book/${id}`
}

export async function saveBook(b) {
  const [blob] = await db.files(b.id)
  await saveFile(new File([blob], `${b.title}.epub`, { type: 'application/epub+zip' }))
}

/** التحويل على جهاز القارئ: بلا رفع وبلا إعدادات */
async function deviceDialog(book) {
  const source = await openPages(book, await db.files(book.id))
  const digital = await device.isDigital(source).catch(() => false)
  source.close()
  const done = (await db.pages(book.id)).length, left = digital ? 0 : await device.missing()
  const manuscript = h('input', { type: 'checkbox', checked: !!book.manuscript })
  const last = h('input', { type: 'number', min: '1', max: String(book.pages), value: String(book.pages) }), first = h('input', { type: 'number', min: '1', max: String(book.pages), value: '1' })
  const form = h('form', { class: 'form' },
    digital ? h('p', {}, 'نص هذا الكتاب موجود داخل الملف، فالتحويل يستغرق ثوانٍ.')
      : h('div', {}, h('p', {}, 'يقرأ جهازك صور الصفحات ويحوّلها إلى نص. الكتاب لا يُرفع إلى أي مكان.'),
        h('p', { class: 'hint' }, left ? `أول مرة فقط: يُنزّل ملف القراءة (${num(Math.ceil(left / 1e6))} ميغابايت)، ويكمل من حيث توقف إن انقطعت الشبكة. بعدها تحوّل أي كتاب دون إنترنت.` : 'ملف القراءة موجود على جهازك، ولا حاجة إلى الإنترنت.')),
    done > 0 && h('p', { class: 'hint' }, `استُخرج سابقاً: ${count(done, PAGES)}. يكمل التحويل ما بقي.`),
    h('fieldset', {}, h('legend', {}, 'الصفحات'), h('div', { class: 'range' }, h('label', {}, 'من', first), h('label', {}, 'إلى', last)),
      !digital && h('p', { class: 'hint' }, 'جرّب عشر صفحات أولاً لترى الجودة والسرعة على جهازك.')),
    !digital && h('label', { class: 'check' }, manuscript, h('span', {}, 'هذا مخطوط بخط اليد', h('small', {}, 'النتيجة تقريبية، وتُوسم «غير محقق».'))))
  if (await dialog(`حوّل «${book.title}» إلى كتاب مريح للقراءة`, form, [{ label: done && done < book.pages ? 'أكمل التحويل' : 'ابدأ التحويل', value: 'go', class: 'main' }]) !== 'go') return
  if (batch.job) return toast('يجري الآن تحويل كتاب آخر.', true)
  const at = (x, d) => Math.min(book.pages, Math.max(1, Math.round(+x.value) || d)), a = at(first, 1), b = at(last, book.pages)
  if (manuscript.checked !== !!book.manuscript) { await db.setManuscript(book, manuscript.checked); book.manuscript = manuscript.checked }
  if (!digital) toast('بدأ التحويل. أبقِ هذه الصفحة مفتوحة، والأفضل أن يكون الجهاز على الشاحن.')
  convert(book, { first: Math.min(a, b), last: Math.max(a, b), digital }).catch(e => { console.error(e); toast(e.message, true) })
}

const radio = (name, value, label, text, props = {}) => h('label', { class: 'option' }, h('input', { type: 'radio', name, value, ...props }), h('span', {}, h('strong', {}, label), text && h('small', {}, text)))

export async function convertDialog(book) {
  if (batch.job) return toast(`يجري الآن العمل على «${batch.job.title}». انتظر حتى ينتهي أو أوقفه.`, true)
  if (await device.available()) return deviceDialog(book)
  let st
  try { st = await status() } catch (e) { return toast(e.message, true) }
  const { waraqa, nuqta } = st.engines
  if (!waraqa.ready && !nuqta.ready) return toast(waraqa.reason, true)
  const done = (await db.pages(book.id)).length
  const first = h('input', { type: 'number', min: '1', max: String(book.pages), value: '1' }), last = h('input', { type: 'number', min: '1', max: String(book.pages), value: String(book.pages) })
  const redo = h('input', { type: 'checkbox' })
  const form = h('form', { class: 'form' },
    h('fieldset', {}, h('legend', {}, 'نوع الكتاب'),
      radio('type', 'print', 'مطبوع', 'حديث أو طبعة قديمة.', { checked: !book.manuscript }),
      radio('type', 'manuscript', 'مخطوط', 'النتيجة تقريبية، وتُوسم «غير محقق».', { checked: !!book.manuscript })),
    h('fieldset', {}, h('legend', {}, 'المحرك'),
      radio('engine', 'waraqa', 'ورقة', waraqa.ready ? 'سريع: ثوانٍ للصفحة. الأنسب للطبعات القديمة.' : waraqa.reason, { checked: waraqa.ready, disabled: !waraqa.ready }),
      radio('engine', 'nuqta', 'نقطة', nuqta.ready ? 'كما في شرح Python Arabic: نحو دقيقة للصفحة. الأنسب للطباعة الحديثة والجداول.' : nuqta.progress?.running ? nuqta.reason : 'نزّله أولاً من الإعدادات.', { checked: !waraqa.ready, disabled: !nuqta.ready })),
    h('fieldset', {}, h('legend', {}, 'الصفحات'), h('div', { class: 'range' }, h('label', {}, 'من', first), h('label', {}, 'إلى', last)),
      h('p', { class: 'hint' }, 'جرّب عشر صفحات أولاً لترى الجودة، ثم حوّل الكتاب كله.')),
    done > 0 && h('label', { class: 'check' }, redo, h('span', {}, `أعد استخراج ما سبق (${count(done, PAGES)})`, h('small', {}, 'الصفحات التي راجعتها بنفسك لا تتغير.'))))
  if (await dialog(`حوّل «${book.title}» إلى EPUB`, form, [{ label: 'ابدأ التحويل', value: 'go', class: 'main' }]) !== 'go') return
  const v = new FormData(form), clamp = (x, d) => Math.min(book.pages, Math.max(1, Math.round(+x) || d))
  const a = clamp(first.value, 1), b = clamp(last.value, book.pages)
  const manuscript = v.get('type') === 'manuscript'
  if (manuscript !== !!book.manuscript) await db.setManuscript(book, manuscript)
  toast(`بدأ التحويل: ${count(Math.abs(b - a) + 1, PAGES)}. أبقِ التطبيق مفتوحاً.`)
  convert(book, { engine: v.get('engine'), first: Math.min(a, b), last: Math.max(a, b), redo: redo.checked }).catch(e => { console.error(e); toast(e.message, true) })
}
