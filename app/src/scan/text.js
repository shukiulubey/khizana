// من أرقام نموذج القراءة إلى نص، ثم من الأسطر إلى فقرات وعناوين وحواشٍ
import { median } from './image.js'

const MIRROR = Object.fromEntries('()[]{}<>«»‹›'.match(/../g).flatMap(([a, b]) => [[a, b], [b, a]]))
// كلمة لاتينية وما يتصل بها، أو عدد. الشرطة بين عددين عربيين لا تصلهما: ١٢٦٢-١٣٢٤ يُطبع أولهما يميناً
const ISLAND = /[\p{Script=Latin}\p{Script=Greek}](?:[^\p{Script=Arabic}]*[\p{Script=Latin}\p{Script=Greek}0-9])?|[0-9٠-٩۰-۹]+(?:[.,:/٫٬][0-9٠-٩۰-۹]+)*/gu

/** النموذج يقرأ السطر من اليسار إلى اليمين. نعيده إلى ترتيب القراءة، والأعداد والكلمات اللاتينية تبقى بترتيبها */
export function logical(visual) {
  if (!/(?![٠-٩۰-۹])\p{Script=Arabic}/u.test(visual) && /[a-z]/i.test(visual)) return visual
  const out = []
  let at = 0
  const flip = s => { for (const c of s) out.push(MIRROR[c] ?? c) }
  for (const m of visual.matchAll(ISLAND)) {
    if (m.index < at) continue
    flip(visual.slice(at, m.index))
    let text = m[0], end = m.index + text.length
    const open = () => [...text].reduce((n, c) => n + '([{'.includes(c) - ')]}'.includes(c), 0)
    while (end < visual.length && ')]}'.includes(visual[end]) && open() > 0) text += visual[end++]
    out.push(text)
    at = end
  }
  flip(visual.slice(at))
  return out.reverse().join('')
}

/** فك CTC: الصنف ٠ فراغ، والتكرار المتصل حرف واحد */
export function decode(logprobs, steps, classes, alphabet) {
  let prev = 0, text = '', sum = 0, n = 0
  for (let t = 0; t < steps; t++) {
    let k = 0, best = -Infinity
    for (let c = 0; c < classes; c++) { const v = logprobs[t * classes + c]; if (v > best) { best = v; k = c } }
    if (k && k !== prev) { text += alphabet[k - 1]; sum += Math.exp(best); n++ }
    prev = k
  }
  return { text: logical(text.trim()).trim(), confidence: n ? sum / n : 0 }
}

const letters = s => (s.match(/\p{L}/gu) ?? []).length
const MARKS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g
const NUMBER = /^[\s\-–—_.*]*[0-9٠-٩۰-۹]{1,4}[\s\-–—_.*]*$/
const NOTE = /^\s*[(\[⦗]?\s*([0-9٠-٩۰-۹]{1,2}|\*)\s*[)\]⦘ـ\-–]/
const ITEM = /^[0-9٠-٩۰-۹]{1,4}\s*\p{Script=Arabic}/u
const FULL = /[.؟!:؛»)\]۔]\s*$/
const rhyme = s => s.replace(MARKS, '').replace(/ى/g, 'ي').replace(/ة/g, 'ت').match(/\p{Script=Arabic}(?=[^\p{L}]*$)/u)?.[0]
const cy = l => (l.box[1] + l.box[3]) / 2

function rowsOf(lines, hm) {
  const rows = []
  for (const l of [...lines].sort((a, b) => cy(a) - cy(b))) {
    const r = rows.at(-1)
    if (r && Math.abs(cy(l) - r.y) < 0.5 * hm) r.lines.push(l); else rows.push({ y: cy(l), lines: [l] })
  }
  for (const r of rows) r.lines.sort((a, b) => b.box[2] - a.box[2])
  return rows
}

/** أبيات الشعر: صفوف من شطرين بينهما فراغ في الموضع نفسه، ولها قافية */
function verses(rows, hm) {
  const space = r => r.lines[0].box[0] - r.lines[1].box[2]
  const two = rows.filter(r => r.lines.length === 2 && space(r) > 0.25 * hm && r.lines.every(l => letters(l.text) >= 5))
  if (two.length < 2 || two.length < 3 && two.some(r => space(r) < 0.8 * hm)) return new Set()
  const gap = r => (r.lines[0].box[0] + r.lines[1].box[2]) / 2, mid = median(two.map(gap))
  const found = two.filter(r => Math.abs(gap(r) - mid) < 2.5 * hm)
  const width = l => l.box[2] - l.box[0], even = found.filter(r => { const [a, b] = r.lines.map(width); return Math.min(a, b) / Math.max(a, b) > 0.62 })
  if (even.length < 0.7 * found.length) return new Set()
  if (found.length < 3) return found.length === rows.filter(r => r.lines.length > 1).length ? new Set(found) : new Set()
  const ends = found.map(r => r.lines.map(l => rhyme(l.text)))
  const inner = ends.filter(([a, b]) => a && a === b).length, count = {}
  for (const [, b] of ends) if (b) count[b] = (count[b] ?? 0) + 1
  return inner >= 0.65 * found.length || Math.max(0, ...Object.values(count)) >= 0.6 * found.length ? new Set(found) : new Set()
}

/** موضع الفاصل بين عمودين (أو صفحتين متقابلتين)، أو null */
function gutter(rows, hm, x0, x1) {
  const split = rows.filter(r => r.lines.length >= 2)
  if (split.length < 6 || split.length < 0.4 * rows.length) return null
  let best = null
  for (let x = x0 + 0.25 * (x1 - x0); x < x0 + 0.75 * (x1 - x0); x += hm / 3) {
    const cut = rows.filter(r => r.lines.some(l => l.box[0] < x - 0.1 * hm && l.box[2] > x + 0.1 * hm)).length
    const both = rows.filter(r => r.lines.some(l => l.box[2] <= x + 0.1 * hm) && r.lines.some(l => l.box[0] >= x - 0.1 * hm)).length
    if (cut < 0.25 * rows.length && both > 0.4 * rows.length && (!best || cut - both < best.score)) best = { x, score: cut - both }
  }
  return best?.x ?? null
}

/** عمود واحد ← كتل */
function flow(rows, hm, out) {
  if (!rows.length) return
  const all = rows.flatMap(r => r.lines), wide = all.filter(l => letters(l.text) > 12)
  const edge = (i, pick) => median((wide.length > 2 ? wide : all).map(l => l.box[i]).sort((a, b) => pick * (a - b)).slice(0, Math.ceil((wide.length > 2 ? wide : all).length / 2)))
  const right = edge(2, -1), left = edge(0, 1), full = Math.max(1, right - left)
  const steps = rows.slice(1).map((r, i) => r.y - rows[i].y), step = median(steps) || hm
  // الحواشي: أول سطر مرقّم في النصف الأسفل بعده أسطر أصغر، أو قبله فراغ واضح
  const size = rs => median(rs.flatMap(r => r.lines.map(l => l.box[3] - l.box[1])))
  let notes = rows.length
  for (let i = Math.max(1, rows.length >> 2); i < rows.length; i++) {
    const m = rows[i].lines[0].text.match(NOTE)
    if (!m || !/^[1١۱*]$/.test(m[1])) continue
    if (rows[i].y - rows[i - 1].y > 1.35 * step || size(rows.slice(i)) < 0.86 * size(rows.slice(0, i))) { notes = i; break }
  }
  const poem = verses(rows.slice(0, notes), hm)
  const index = rows.filter(r => ITEM.test(r.lines[0].text)).length >= 5 // سطر فهرس رقمه في أوله
  let para = null, before = null
  rows.forEach((r, i) => {
    if (poem.has(r)) { out.push({ type: 'verse', halves: r.lines.map(l => l.text) }); para = before = null; return }
    const text = r.lines.map(l => l.text).filter(Boolean).join(' ')
    if (!text) return
    const x1 = r.lines[0].box[2], x0 = Math.min(...r.lines.map(l => l.box[0])), space = i ? r.y - rows[i - 1].y : 0
    if (i >= notes) {
      if (para?.type !== 'footnote' || NOTE.test(text)) out.push(para = { type: 'footnote', text }); else para.text += ` ${text}`
      return
    }
    const middle = right - x1 > 0.13 * full && x0 - left > 0.13 * full && Math.abs((right - x1) - (x0 - left)) < 0.16 * full
    if (middle && letters(text) >= 3 && !/[.،؛]\s*$/.test(text)) {
      if (para?.type === 'heading' && space < 1.7 * step) para.text += ` ${text}`; else out.push(para = { type: 'heading', text })
      before = null
      return
    }
    const start = !para || para.type !== 'text' || index && ITEM.test(text) || space > 1.6 * step || right - x1 > 0.9 * hm && right - x1 < 0.3 * full
      || before && before.x0 - left > 2.2 * hm && (FULL.test(before.text) || before.x0 - left > 0.3 * full)
    if (start) out.push(para = { type: 'text', text }); else para.text += ` ${text}`
    before = { x0, text }
  })
}

/** أسطر الصفحة { text, box, confidence } ← كتل مرتبة كما تُقرأ */
export function pageBlocks(lines, pageH) {
  lines = lines.filter(l => l.text)
  if (!lines.length) return []
  const hm = median(lines.map(l => l.box[3] - l.box[1]))
  let rows = rowsOf(lines, hm)
  // رقم الصفحة وترويستها ليسا من النص
  const edge = r => r.lines.every(l => NUMBER.test(l.text)) || r.lines.length > 1 && r.lines.length <= 3 && r.lines.some(l => NUMBER.test(l.text)) && letters(r.lines.map(l => l.text).join('')) < 60
  if (rows.length > 3 && edge(rows[0]) && rows[0].y < 0.2 * pageH) rows = rows.slice(1)
  if (rows.length > 3 && rows.at(-1).lines.every(l => NUMBER.test(l.text))) rows = rows.slice(0, -1)
  // سطر قصير منفصل فوق النص كله: عنوان فصل، أو ترويسة تتكرر في كل صفحة. نضع عليه علامة، ويحسم dropHeaders الأمر
  const out = []
  if (rows.length > 6 && rows[0].y < 0.13 * pageH && rows[1].y - rows[0].y > 1.5 * median(rows.slice(2).map((r, i) => r.y - rows[i + 1].y)) && letters(rows[0].lines.map(l => l.text).join('')) < 40) {
    out.push({ type: 'heading', text: rows[0].lines.map(l => l.text).join(' '), top: true })
    rows = rows.slice(1)
  }
  const x0 = Math.min(...lines.map(l => l.box[0])), x1 = Math.max(...lines.map(l => l.box[2]))
  // فهرس الكتاب: عنوان في اليمين ورقم في اليسار
  const entries = rows.filter(r => r.lines.length === 2 && letters(r.lines[0].text) > 1 && NUMBER.test(r.lines[1].text))
  if (entries.length >= 3 && entries.length > 0.4 * rows.length) {
    for (const r of rows) out.push(entries.includes(r) ? { type: 'entry', text: r.lines[0].text.replace(/[.\s…]+$/, ''), page: r.lines[1].text.trim() } : { type: 'text', text: r.lines.map(l => l.text).join(' ') })
    return out
  }
  const x = verses(rows, hm).size ? null : gutter(rows, hm, x0, x1)
  if (x == null) { flow(rows, hm, out); return out }
  // عمودان: ما يعبر الفاصل يقسم الصفحة إلى أجزاء، ويُقرأ في كل جزء العمود الأيمن ثم الأيسر
  let part = []
  const flush = () => {
    const list = part.flatMap(r => r.lines)
    part = []
    for (const side of [l => (l.box[0] + l.box[2]) / 2 >= x, l => (l.box[0] + l.box[2]) / 2 < x]) flow(rowsOf(list.filter(side), hm), hm, out)
  }
  for (const r of rows) {
    if (r.lines.some(l => l.box[0] < x - hm && l.box[2] > x + hm)) { flush(); flow([r], hm, out) } else part.push(r)
  }
  flush()
  return out
}

const pairsOf = s => { const t = (s.replace(MARKS, '').match(/\p{L}/gu) ?? []).join(''); return new Set(Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2))) }
/** يحذف ترويسات الصفحات: السطر الأعلى إذا تكرر ما يشبهه في ثلاث صفحات أو أكثر. العنوان الحقيقي يبقى */
export function dropHeaders(records) {
  const tops = records.map(p => p.edited == null && p.blocks?.[0]?.top ? pairsOf(p.blocks[0].text) : null)
  const like = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return 2 * n >= 0.6 * (a.size + b.size) }
  return records.map((p, i) => tops[i] && tops.filter(t => t && like(t, tops[i])).length >= 3 ? { ...p, blocks: p.blocks.slice(1) } : p)
}

const plainOf = b => b.type === 'verse' ? b.halves.join(' ') : b.type === 'entry' ? `${b.text} ${b.page}` : b.text
/** حالة الصفحة، بقواعد server/review.py نفسها. النص الآلي لا يُسمّى محققاً أبداً */
export function classify(blocks, manuscript, confidence = 1) {
  const text = blocks.map(plainOf).join('\n'), flags = []
  if (confidence < 0.8 && text) flags.push('unreliable')
  if (manuscript) flags.push('manuscript')
  if (blocks.some(b => b.type === 'verse')) flags.push('verse')
  if (/[0-9٠-٩۰-۹]/.test(text.replace(/[(\[⦗﴿]\s*[0-9٠-٩۰-۹]{1,2}\s*[)\]⦘﴾]/g, ''))) flags.push('numbers')
  if (!text.trim()) flags.push('empty')
  return { flags, status: manuscript ? 'unverified_manuscript' : flags.length ? 'to_check' : 'auto' }
}
