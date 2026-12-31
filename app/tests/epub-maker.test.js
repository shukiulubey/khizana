import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { chapters, makeEpub } from '../src/epub-maker.js'

const P = (page, blocks, extra = {}) => ({ page, status: 'to_check', blocks, ...extra })
const T = text => ({ type: 'text', text })
const H = text => ({ type: 'heading', text })
const font = readFileSync('node_modules/@fontsource/amiri/files/amiri-arabic-400-normal.woff2')
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+v//Z', 'base64')

const pages = [
  P(1, [], { image: JPG }),
  P(2, [H('مقدمة'), T('قال المصنف (١) رحمه الله وهذا كلام'), { type: 'footnote', text: '(١) هو <فلان> & غيره' }]),
  P(3, [T('متصل بما قبله. انتهى.'), T('فقرة جديدة\u0001'), { type: 'verse', halves: ['صدر', 'عجز'] }]),
  P(4, [H('الباب الأول'), H('فصل'), { type: 'table', rows: [['أ', 'ب'], ['ج']] }, { type: 'entry', text: 'باب', page: '١٢' }]),
  P(5, [T('قديم')], { status: 'reviewed', edited: 'سطر أول\n\nسطر ثان' }),
]
const build = () => makeEpub({ title: 'كتاب "التجربة" & <x>', author: 'مؤلف' }, pages,
  { fonts: { 'amiri.woff2': font, 'amiri-bold.woff2': font }, cover: JPG, fontLicense: 'OFL' }, { id: '0b0e7a52-3f0c-4d8e-9d0b-111111111111' })
const text = (z, n) => strFromU8(z[`OEBPS/${n}`])

test('الفصول والفقرات المتصلة والحواشي', () => {
  const z = unzipSync(build())
  const c2 = text(z, 'c2.xhtml')
  assert.match(c2, /<h1><span[^>]*id="p2"[^>]*><\/span>مقدمة<\/h1>/)
  assert.match(c2, /وهذا كلام <span[^>]*id="p3"[^>]*><\/span>متصل بما قبله\. انتهى\.<\/p>/)
  assert.match(c2, /<a class="note"[^>]*href="#n1">\(١\)<\/a>/)
  assert.match(c2, /&lt;فلان&gt; &amp; غيره <a href="#r-n1"/)
  assert.ok(!c2.includes('\u0001'))
  const c3 = text(z, 'c3.xhtml')
  assert.match(c3, /الباب الأول<\/h1>\n<h2>فصل/)
  assert.match(c3, /<span>باب<\/span><span>١٢<\/span>/)
  assert.match(c3, /سطر أول<\/p>\n<p>سطر ثان/)
  assert.ok(!c3.includes('قديم'))
  assert.match(text(z, 'nav.xhtml'), /c3\.xhtml#p5/)
  assert.match(text(z, 'about.xhtml'), /قد يحوي أخطاء/)
  assert.match(text(z, 'book.opf'), /page-progression-direction="rtl"/)
})
test('كتاب بلا عناوين يقسم إلى أجزاء', () => {
  const c = chapters(Array.from({ length: 45 }, (_, i) => P(i + 1, [T(`نص ${i}.`)])))
  assert.deepEqual(c.map(x => [x.first, x.last]), [[1, 20], [21, 40], [41, 45]])
})
test('المخطوط يبقى موسوماً داخل الكتاب الناتج', () => {
  const z = unzipSync(makeEpub({ title: 'م' }, [P(1, [T('نص')], { status: 'unverified_manuscript' })]))
  assert.match(text(z, 'about.xhtml'), /غير محقق/)
})
if (process.env.EPUB_OUT) writeFileSync(process.env.EPUB_OUT, build())
