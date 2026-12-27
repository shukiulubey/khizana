// بحث عربي يتجاهل التشكيل والتطويل واختلاف رسم الهمزة والتاء المربوطة والألف المقصورة
const DROP = /[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed\u200b-\u200f\u202a-\u202e\u2066-\u2069]/
const MAP = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ی': 'ي', 'ئ': 'ي', 'ؤ': 'و', 'ة': 'ه', 'ک': 'ك' }
const digit = c => c >= '٠' && c <= '٩' ? String(c.charCodeAt(0) - 0x660) : c >= '۰' && c <= '۹' ? String(c.charCodeAt(0) - 0x6f0) : null

/** يعيد النص المطبّع، ومعه موضع كل حرف في النص الأصلي */
export function normalize(text) {
  let out = ''
  const map = []
  let space = true
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (DROP.test(c)) continue
    if (/\s/.test(c)) {
      if (space) continue
      space = true
      out += ' '
    } else {
      space = false
      out += MAP[c] ?? digit(c) ?? (c.toLowerCase().length === 1 ? c.toLowerCase() : c)
    }
    map.push(i)
  }
  return { text: out, map }
}

/** مواضع العبارة في النص الأصلي: [بداية، نهاية) */
export function findAll(text, query, limit = Infinity) {
  const q = normalize(query).text.trim()
  if (!q) return []
  const { text: t, map } = normalize(text)
  const hits = []
  for (let i = t.indexOf(q); i >= 0 && hits.length < limit; i = t.indexOf(q, i + q.length)) {
    let end = map[i + q.length - 1] + 1
    while (end < text.length && DROP.test(text[end])) end++
    hits.push([map[i], end])
  }
  return hits
}

export function excerpt(text, [start, end], around = 45) {
  const clean = s => s.replace(/\s+/g, ' ')
  return [clean(text.slice(Math.max(0, start - around), start)), clean(text.slice(start, end)), clean(text.slice(end, end + around))]
}

export function isArabic(text) {
  const ar = (text.match(/[\u0620-\u064a\u0671-\u06d3]/g) ?? []).length
  const la = (text.match(/[A-Za-z\u00c0-\u024f]/g) ?? []).length
  return ar > 20 && ar > la
}

export const num = n => new Intl.NumberFormat('ar-EG', { useGrouping: false }).format(n)
const rules = new Intl.PluralRules('ar')
/** العدد مع المعدود: صفحة واحدة، صفحتان، ٣ صفحات، ١١ صفحة */
export function count(n, [one, two, few, many]) {
  const r = rules.select(n)
  return r === 'one' ? one : r === 'two' ? two : `${num(n)} ${r === 'few' ? few : many}`
}
export const PAGES = ['صفحة واحدة', 'صفحتان', 'صفحات', 'صفحة']
export const percent = f => new Intl.NumberFormat('ar-EG', { style: 'percent' }).format(f)
