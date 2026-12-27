import test from 'node:test'
import assert from 'node:assert/strict'
import { findAll, isArabic, normalize } from '../src/arabic.js'

const find = (t, q) => findAll(t, q).map(([a, b]) => t.slice(a, b))

test('يتجاهل التشكيل ويعيد الكلمة الأصلية بتشكيلها', () => {
  assert.deepEqual(find('قَالَ الْمُصَنِّفُ رَحِمَهُ اللَّهُ', 'المصنف'), ['الْمُصَنِّفُ'])
})
test('الهمزات والتاء والألف المقصورة والتطويل', () => {
  assert.deepEqual(find('إلى المدرســة', 'الي المدرسه'), ['إلى المدرســة'])
})
test('الأرقام العربية والهندية', () => assert.deepEqual(find('سنة ٧٢٨ هـ', '728'), ['٧٢٨']))
test('الفراغات المتعددة وأكثر من نتيجة', () => {
  assert.deepEqual(find('باب\n  العلم ثم باب العلم', 'باب العلم'), ['باب\n  العلم', 'باب العلم'])
})
test('بحث فارغ أو تشكيل فقط', () => { assert.deepEqual(find('نص', ' '), []); assert.deepEqual(find('نص', 'َ'), []) })
test('معرفة لغة الكتاب', () => {
  assert.ok(isArabic('هذا كتاب عربي فيه كلمات كثيرة وبعض English'))
  assert.ok(!isArabic('An English book with كلمة'))
})
test('طول الخريطة يساوي طول النص', () => { const n = normalize('ﷺ İ أبٌ'); assert.equal(n.text.length, n.map.length) })
