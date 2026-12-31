import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxesFromMap, lineInput, removeRules } from '../src/scan/image.js'
import { classify, decode, dropHeaders, logical, pageBlocks } from '../src/scan/text.js'

const L = (text, y, x0 = 100, x1 = 900, h = 30) => ({ text, box: [x0, y, x1, y + h], confidence: 1 })
const long = 'هذا سطر طويل من نص الكتاب يملأ عرض الصفحة كاملاً بلا انقطاع'

test('ترتيب القراءة: الأرقام والأقواس واللاتيني', () => {
  assert.equal(logical('ةنس ١٣٠٠ (قالوب)'), '(بولاق) ١٣٠٠ سنة')
  assert.equal(logical('PDF فلم'), 'ملف PDF')
  assert.equal(logical('(ـه ١٣٢٤-١٢٦٢)'), '(١٢٦٢-١٣٢٤ هـ)')
  assert.equal(logical('٣٫٥ ةبسن'), 'نسبة ٣٫٥')
})
test('فك CTC يدمج التكرار ويتجاوز الفراغ', () => {
  const hot = [1, 1, 0, 1, 2, 2], p = new Float32Array(18).fill(-9)
  hot.forEach((k, t) => { p[t * 3 + k] = 0 })
  assert.equal(decode(p, 6, 3, ['ا', 'ب']).text, 'باا')
})
test('عنوان وفقرات وحاشية ورقم صفحة', () => {
  const b = pageBlocks([L('٥', 20, 480, 520), L('باب العلم', 90, 400, 600), L(long, 150, 100, 860), L(long, 200), L('تمام الكلام.', 250, 600, 900), L(long, 300, 100, 860), L(long, 350), L('(١) حاشية', 450, 500, 900, 24), L('بقية الحاشية', 485, 500, 900, 24)], 1400)
  assert.deepEqual(b.map(x => x.type), ['heading', 'text', 'text', 'footnote'])
  assert.equal(b[3].text, '(١) حاشية بقية الحاشية')
})
test('عمودان يُقرأ الأيمن أولاً، والشعر يبقى شطرين', () => {
  const cols = Array.from({ length: 8 }, (_, i) => [L(`يمين الصفحة ${'أبتثجحخد'[i]}`, 100 + i * 50, 520, 900), L(`يسار الصفحة ${'سشصضطظعغ'[i]}`, 100 + i * 50, 100, 470)]).flat()
  const t = pageBlocks(cols, 1400).map(x => x.text).join(' ')
  assert.ok(t.lastIndexOf('يمين') < t.indexOf('يسار'))
  const v = Array.from({ length: 5 }, (_, i) => [L('قفا نبك من ذكرى حبيب', 100 + i * 50, 520, 900), L('بسقط اللوى بين الدخول فحومل', 100 + i * 50, 100, 470)]).flat()
  assert.ok(pageBlocks(v, 1400).every(x => x.type === 'verse' && x.halves[0].startsWith('قفا')))
})
test('المخطوط لا يوسم إلا غير محقق', () => assert.equal(classify([{ type: 'text', text: 'نص' }], true).status, 'unverified_manuscript'))
test('حذف خط الإطار، وصندوق من خريطة الاحتمال، ومدخل السطر', () => {
  const w = 600, h = 900, data = new Uint8Array(w * h).fill(250)
  for (let y = 50; y < 850; y++) data.fill(10, y * w + 40, y * w + 44)
  for (let y = 300; y < 330; y++) for (let x = 200; x < 400; x += 6) data.fill(10, y * w + x, y * w + x + 3)
  const { img, rules } = removeRules({ data, w, h })
  assert.equal(rules.length, 1)
  assert.equal(img.data[400 * w + 41], 250)
  assert.equal(img.data[310 * w + 200], 10)
  const map = new Float32Array(w * h)
  for (let y = 305; y < 325; y++) map.fill(0.9, y * w + 200, y * w + 400)
  const [box] = boxesFromMap(map, w, h, w, h)
  assert.ok(box[0] < 200 && box[1] < 300 && box[2] > 399 && box[3] > 329)
  const line = lineInput(img, box, [box])
  assert.equal(line.data.length, line.w * 96)
  assert.ok(line.w % 4 === 0 && Math.max(...line.data) > 0.8)
})
test('الترويسة المتكررة تُحذف وعنوان الفصل يبقى', () => {
  const p = t => ({ blocks: [{ type: 'heading', text: t, top: true }, { type: 'text', text: long }] })
  const out = dropHeaders([p('كتاب الطهارة'), p('كتاب الطهاره'), p('باب المياه وأحكامها'), p('كتاب الطهارة')])
  assert.deepEqual(out.map(x => x.blocks.length), [1, 1, 2, 1])
})
test('روابط archive.org بأشكالها تقود إلى المسار المسموح', async () => {
  const { resolveLink } = await import('../src/add.js')
  for (const u of ['https://dn721906.ca.archive.org/0/items/abc/x%20y.pdf', 'https://ia600704.us.archive.org/35/items/abc/x%20y.pdf', 'https://archive.org/download/abc/x%20y.pdf'])
    assert.equal(await resolveLink(u), 'https://archive.org/cors/abc/x%20y.pdf')
  assert.equal(await resolveLink('https://notarchive.org/details/a'), 'https://notarchive.org/details/a')
  await assert.rejects(resolveLink('javascript:alert(1)'))
})
test('ثلاثة أبيات بين النثر، والفراغ بين الشطرين ضيق', () => {
  const v = [['أيهجرني قومي عفا الله عنهم', 'إلى لغة لم تتصل برواة'], ['سرت لوثة الإفرنج فيها كما سرى', 'لعاب الأفاعي في مسيل فرات'], ['فجاءت كثوب ضم سبعين رقعة', 'مشكلة الألوان مختلفات']]
  const lines = [L(long, 100), L(long, 150), ...v.flatMap(([a, b], i) => [L(a, 200 + i * 50, 520, 870), L(b, 203 + i * 50, 150, 509)]), L(long, 350), L(long, 400)]
  assert.equal(pageBlocks(lines, 1400).filter(x => x.type === 'verse').length, 3)
})
