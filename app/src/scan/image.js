// معالجة صورة الصفحة قبل القراءة. نقل مختصر لـ server/engines/page_lines.py ولتجهيز الأسطر في waraqa (Apache-2.0)
// الصورة: { data: Uint8Array رمادي, w, h }، والصندوق: [x0, y0, x1, y1]

const clamp = (v, a, b) => v < a ? a : v > b ? b : v
export const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0 }

const histogram = data => { const h = new Uint32Array(256); for (let i = 0; i < data.length; i++) h[data[i]]++; return h }
function percentile(hist, total, p) {
  let left = p / 100 * (total - 1)
  for (let v = 0; v < 256; v++) { left -= hist[v]; if (left < 0) return v }
  return 255
}
function otsu(hist, total) {
  let sum = 0, back = 0, sumBack = 0, best = -1, level = 127
  for (let v = 0; v < 256; v++) sum += v * hist[v]
  for (let v = 0; v < 256; v++) {
    back += hist[v]
    if (!back) continue
    const front = total - back
    if (!front) break
    sumBack += v * hist[v]
    const d = sumBack / back - (sum - sumBack) / front, s = back * front * d * d
    if (s > best) { best = s; level = v }
  }
  return level
}

function inkOf({ data }) {
  const level = Math.min(otsu(histogram(data), data.length), 200), out = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) out[i] = data[i] <= level ? 1 : 0
  return out
}

function groups(n, link) {
  const up = Int32Array.from({ length: n }, (_, i) => i)
  const root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }
  link((a, b) => { up[root(a)] = root(b) })
  const out = new Map()
  for (let i = 0; i < n; i++) { const r = root(i); out.has(r) ? out.get(r).push(i) : out.set(r, [i]) }
  return [...out.values()]
}

/** يحذف خطوط الإطار والأعمدة. يعيد الصورة ومواضع الخطوط الرأسية [س، أعلى، أسفل] */
export function removeRules(img) {
  const { w, h } = img, ink = inkOf(img)
  // قطع مستقيمة أطول من أي حرف: at هو العمود (أو الصف)، ومن a إلى b
  const runs = (outer, inner, step, jump, min) => {
    const list = []
    for (let o = 0; o < outer; o++) for (let i = 0, a = -1, p = o * jump; i <= inner; i++, p += step) {
      if (i < inner && ink[p]) { if (a < 0) a = i } else if (a >= 0) { if (i - a >= min) list.push({ at: o, a, b: i }); a = -1 }
    }
    return list
  }
  const join = (list, side, along) => groups(list.length, link => {
    for (let i = 0; i < list.length; i++) for (let j = i - 1; j >= 0 && list[i].at - list[j].at <= side; j--)
      if (list[i].a - list[j].b <= along && list[j].a - list[i].b <= along) link(i, j)
  }).map(ids => {
    const r = ids.map(i => list[i])
    return { runs: r, at0: r[0].at, at1: r.at(-1).at + 1, a: Math.min(...r.map(x => x.a)), b: Math.max(...r.map(x => x.b)) }
  })
  const tall = runs(w, h, w, 1, Math.max(40, h / 22 | 0)), wide = runs(h, w, 1, w, Math.max(80, w / 9 | 0))
  if (tall.length > 20000 || wide.length > 20000) return { img, rules: [] } // صفحة سوداء أو لوحة
  const v = join(tall, Math.max(5, w / 150 | 0), h / 12).filter(g => g.b - g.a > 0.22 * h && g.at1 - g.at0 < 0.07 * w)
  const z = join(wide, 5, w / 20).filter(g => g.b - g.a > 0.3 * w && g.at1 - g.at0 < 0.035 * h)
  if (!v.length && !z.length) return { img, rules: [] }
  const paper = percentile(histogram(img.data), w * h, 90), data = img.data.slice()
  const wipe = (x0, y0, x1, y1) => { for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) data.fill(paper, y * w + Math.max(0, x0), y * w + Math.min(w, x1)) }
  for (const g of v) for (const r of g.runs) wipe(r.at - 2, r.a - 2, r.at + 3, r.b + 2)
  for (const g of z) for (const r of g.runs) wipe(r.a - 2, r.at - 2, r.b + 2, r.at + 3)
  return { img: { data, w, h }, rules: v.map(g => [(g.at0 + g.at1) / 2 | 0, g.a, g.b]) }
}

/** مدخل كاشف الأسطر: أطول ضلع long، والأبعاد من مضاعفات ٣٢ */
export function detectorInput({ data, w, h }, long = 1600) {
  const s = Math.min(1, long / Math.max(w, h)), rw = Math.max(32, Math.round((w * s | 0) / 32) * 32), rh = Math.max(32, Math.round((h * s | 0) / 32) * 32)
  const out = new Float32Array(3 * rw * rh), n = rw * rh
  for (let y = 0; y < rh; y++) {
    const fy = clamp((y + 0.5) * h / rh - 0.5, 0, h - 1), y0 = fy | 0, y1 = Math.min(h - 1, y0 + 1), ty = fy - y0
    for (let x = 0; x < rw; x++) {
      const fx = clamp((x + 0.5) * w / rw - 0.5, 0, w - 1), x0 = fx | 0, x1 = Math.min(w - 1, x0 + 1), tx = fx - x0
      const g = ((data[y0 * w + x0] * (1 - tx) + data[y0 * w + x1] * tx) * (1 - ty) + (data[y1 * w + x0] * (1 - tx) + data[y1 * w + x1] * tx) * ty) / 255
      const i = y * rw + x
      out[i] = (g - 0.485) / 0.229; out[i + n] = (g - 0.456) / 0.224; out[i + 2 * n] = (g - 0.406) / 0.225
    }
  }
  return { data: out, w: rw, h: rh }
}

/** المناطق المتصلة في قناع ثنائي (بثمانية اتجاهات) */
function components(mask, w, h, visit) {
  const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length)
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue
    let top = 0, n = 0
    stack[top++] = s; seen[s] = 1
    const px = []
    let x0 = w, y0 = h, x1 = 0, y1 = 0
    while (top) {
      const p = stack[--top], x = p % w, y = p / w | 0
      n++
      if (visit.points) px.push(p)
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const q = ny * w + nx
        if (mask[q] && !seen[q]) { seen[q] = 1; stack[top++] = q }
      }
    }
    visit({ box: [x0, y0, x1 + 1, y1 + 1], n, px })
  }
}

/** خريطة الاحتمال من الكاشف ← صناديق الأسطر بإحداثيات الصفحة */
export function boxesFromMap(prob, w, h, pageW, pageH) {
  const mask = new Uint8Array(w * h), out = []
  for (let i = 0; i < mask.length; i++) mask[i] = prob[i] > 0.3 ? 1 : 0
  const visit = ({ n, px }) => {
    if (n < 6) return
    // ميل السطر من توزيع نقاطه، ثم أصغر مستطيل بهذا الميل
    let mx = 0, my = 0, xx = 0, yy = 0, xy = 0
    for (const p of px) { mx += p % w; my += p / w | 0 }
    mx /= n; my /= n
    for (const p of px) { const x = p % w - mx, y = (p / w | 0) - my; xx += x * x; yy += y * y; xy += x * y }
    let t = 0.5 * Math.atan2(2 * xy, xx - yy)
    if (Math.abs(t) > 0.35) t = 0
    const c = Math.cos(t), s = Math.sin(t)
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9
    for (const p of px) {
      const x = p % w - mx, y = (p / w | 0) - my, u = x * c + y * s, v = -x * s + y * c
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v
    }
    const rw = u1 - u0, rh = v1 - v0
    if (Math.min(rw, rh) < 3) return
    let sum = 0, m = 0
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const x = Math.round(mx + u * c - v * s), y = Math.round(my + u * s + v * c)
      if (x >= 0 && y >= 0 && x < w && y < h) { sum += prob[y * w + x]; m++ }
    }
    if (sum / m < 0.6) return
    const d = rw * rh * 1.5 / (2 * (rw + rh))
    if (Math.min(rw, rh) + 2 * d < 5) return
    const xs = [], ys = []
    for (const u of [u0 - d, u1 + d]) for (const v of [v0 - d, v1 + d]) { xs.push(mx + u * c - v * s); ys.push(my + u * s + v * c) }
    const X = x => clamp(Math.round(x * pageW / w), 0, pageW), Y = y => clamp(Math.round(y * pageH / h), 0, pageH)
    out.push([X(Math.min(...xs)), Y(Math.min(...ys)), X(Math.max(...xs)), Y(Math.max(...ys))])
  }
  visit.points = true
  components(mask, w, h, visit)
  return out
}

export function splitAtRules(boxes, rules, gap = 4) {
  return boxes.flatMap(([x0, y0, x1, y1]) => {
    const cy = (y0 + y1) / 2, out = []
    let left = x0
    for (const x of rules.filter(([x, a, b]) => x0 + 12 < x && x < x1 - 12 && a < cy && cy < b).map(r => r[0]).sort((a, b) => a - b)) {
      if (x - gap > left) out.push([left, y0, x - gap, y1])
      left = x + gap
    }
    if (x1 > left) out.push([left, y0, x1, y1])
    return out
  })
}

/** أسطر فيها حبر كثير ولم يرها الكاشف */
export function missedLines(img, boxes, rules) {
  if (boxes.length < 4) return []
  const { w, h } = img, ink = inkOf(img), line = median(boxes.map(b => b[3] - b[1]))
  const clear = (x0, y0, x1, y1) => { for (let y = Math.max(0, y0 | 0); y < Math.min(h, y1 | 0); y++) ink.fill(0, y * w + clamp(x0 | 0, 0, w), y * w + clamp(x1 | 0, 0, w)) }
  for (const [x0, y0, x1, y1] of boxes) clear(x0 - line * 0.4, y0, x1 + line * 0.4, y1 + 1)
  for (const [x, a, b] of rules) clear(x - 6, a, x + 7, b)
  clear(0, 0, Math.min(...boxes.map(b => b[0])) - line, h)
  clear(Math.max(...boxes.map(b => b[2])) + line, 0, w, h)
  const near = Math.max(3, line * 1.2 | 0), blobs = ink.slice(), parts = [], rows = []
  for (let y = 0; y < h; y++) for (let x = 0, last = -1e9; x < w; x++) if (ink[y * w + x]) { if (x - last < near) blobs.fill(1, y * w + last, y * w + x); last = x }
  components(blobs, w, h, ({ box }) => { if (box[3] - box[1] > 0.15 * line && box[2] - box[0] > 0.15 * line) parts.push(box) })
  for (const p of parts.sort((a, b) => a[1] + a[3] - b[1] - b[3])) {
    const r = rows.find(r => Math.abs(p[1] + p[3] - r[1] - r[3]) / 2 < 0.45 * line && p[0] < r[2] + 1.5 * line && p[2] > r[0] - 1.5 * line)
    if (r) { r[0] = Math.min(r[0], p[0]); r[1] = Math.min(r[1], p[1]); r[2] = Math.max(r[2], p[2]); r[3] = Math.max(r[3], p[3]) } else rows.push([...p])
  }
  return rows.filter(([x0, y0, x1, y1]) => {
    if (x1 - x0 <= 2 * line || y1 - y0 <= 0.45 * line || y1 - y0 >= 2.2 * line) return false
    let n = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += ink[y * w + x]
    return n / ((x1 - x0) * (y1 - y0)) > 0.05
  })
}

/** قص السطر بالهوامش التي تدرّب عليها النموذج */
function cropLine({ data, w, h }, b, boxes) {
  const [x0, y0, x1, y1] = b, lh = Math.max(4, y1 - y0), cy = (y0 + y1) / 2
  let up = 0, down = h
  for (const n of boxes) {
    if (n === b || Math.min(x1, n[2]) <= Math.max(x0, n[0])) continue
    const c = (n[1] + n[3]) / 2
    if (c < cy) up = Math.max(up, Math.min((n[3] + y0) / 2, y0 + 0.12 * lh))
    else if (c > cy) down = Math.min(down, Math.max((y1 + n[1]) / 2, y1 - 0.12 * lh))
  }
  const sx0 = Math.max(0, Math.round(x0 - 0.25 * lh)), sx1 = Math.min(w, Math.round(x1 + 0.25 * lh))
  let sy0 = Math.max(0, Math.round(Math.max(up, y0 - 0.14 * lh))), sy1 = Math.min(h, Math.round(Math.min(down, y1 + 0.14 * lh)))
  if (sy1 <= sy0) { sy0 = Math.max(0, y0 | 0); sy1 = Math.min(h, Math.ceil(y1)) }
  const cw = sx1 - sx0, ch = sy1 - sy0
  if (cw < 1 || ch < 1) return null
  const hist = new Uint32Array(256)
  for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) hist[data[y * w + x]]++
  const t = Math.max(0, sy0 - Math.round(y0 - 0.18 * lh)), d = Math.max(0, Math.round(y1 + 0.18 * lh) - sy1)
  const l = Math.max(0, sx0 - Math.round(x0 - 0.35 * lh)), r = Math.max(0, Math.round(x1 + 0.35 * lh) - sx1)
  const out = { w: cw + l + r, h: ch + t + d }
  out.data = new Uint8Array(out.w * out.h).fill(percentile(hist, cw * ch, 90))
  for (let y = 0; y < ch; y++) out.data.set(data.subarray((sy0 + y) * w + sx0, (sy0 + y) * w + sx1), (y + t) * out.w + l)
  return out
}

/** أقصى قيمة (أو أدناها) في نافذة طولها k على محور واحد */
function slide(src, w, h, k, vertical, sign) {
  const out = new Uint8Array(src.length), r = k >> 1, n = vertical ? h : w, m = vertical ? w : h, step = vertical ? w : 1, jump = vertical ? 1 : w
  const q = new Int32Array(n)
  for (let o = 0; o < m; o++) {
    let a = 0, b = 0
    for (let i = 0; i < n + r; i++) {
      if (i < n) { const v = src[o * jump + i * step] * sign; while (b > a && src[o * jump + q[b - 1] * step] * sign <= v) b--; q[b++] = i }
      if (i >= r) { while (q[a] < i - 2 * r) a++; out[o * jump + (i - r) * step] = src[o * jump + q[a] * step] }
    }
  }
  return out
}
function blur(src, w, h, k) {
  const r = k >> 1, tmp = new Float32Array(src.length), out = new Float32Array(src.length)
  for (const [a, b, n, m, step, jump] of [[src, tmp, w, h, 1, w], [tmp, out, h, w, w, 1]])
    for (let o = 0; o < m; o++) {
      const at = i => a[o * jump + (i < 0 ? Math.min(n - 1, -i) : i >= n ? Math.max(0, 2 * n - 2 - i) : i) * step]
      let s = 0
      for (let i = -r; i <= r; i++) s += at(i)
      for (let i = 0; i < n; i++) { b[o * jump + i * step] = s / (2 * r + 1); s += at(i + r + 1) - at(i - r) }
    }
  return out
}

/** نص داكن على ورق فاتح، مع تسوية الظل وتقوية الطباعة الباهتة عند الحاجة فقط */
function contrast(img) {
  const { w, h } = img, total = w * h
  if (Math.min(w, h) < 8) return img
  let data = img.data, hist = histogram(data), lo = percentile(hist, total, 1), hi = percentile(hist, total, 99)
  if (hi - lo >= 25) {
    let light = 0
    for (let v = 0; v < 256; v++) if (v > (lo + hi) / 2) light += hist[v]
    if (light / total < 0.5) data = data.map(v => 255 - v)
  }
  const k = Math.max(3, Math.floor(Math.min(w, h) / 3) | 1)
  let paper = slide(slide(data, w, h, k, false, 1), w, h, k, true, 1)
  paper = slide(slide(paper, w, h, k, false, -1), w, h, k, true, -1)
  const soft = blur(paper, w, h, k), ph = histogram(Uint8Array.from(soft))
  if (percentile(ph, total, 95) - percentile(ph, total, 5) > 40) data = data.map((v, i) => clamp(v / Math.max(1, soft[i]) * 255, 0, 255))
  hist = histogram(data); lo = percentile(hist, total, 1); hi = percentile(hist, total, 99)
  if (hi - lo < 100 && hi - lo >= 25) data = data.map(v => clamp((v - lo) * 255 / (hi - lo), 0, 255))
  return { data, w, h }
}

/** يغيّر حجم محور واحد: متوسط المساحة عند التصغير، ومكعبي عند التكبير، كما في OpenCV */
function resample(src, w, h, size, vertical) {
  const n = vertical ? h : w, m = vertical ? w : h, step = vertical ? w : 1, jump = vertical ? 1 : w, scale = n / size
  const out = new Float32Array(size * m), W = []
  for (let i = 0; i < size; i++) {
    const list = []
    if (scale > 1) {
      const a = i * scale, b = Math.min(n, a + scale)
      for (let j = a | 0; j < Math.ceil(b); j++) list.push([j, (Math.min(b, j + 1) - Math.max(a, j)) / (b - a)])
    } else {
      const f = (i + 0.5) * scale - 0.5, j = Math.floor(f), t = f - j, A = -0.75
      const c0 = ((A * (t + 1) - 5 * A) * (t + 1) + 8 * A) * (t + 1) - 4 * A, c1 = ((A + 2) * t - (A + 3)) * t * t + 1, u = 1 - t, c2 = ((A + 2) * u - (A + 3)) * u * u + 1
      ;[c0, c1, c2, 1 - c0 - c1 - c2].forEach((c, q) => list.push([clamp(j - 1 + q, 0, n - 1), c]))
    }
    W.push(list)
  }
  for (let o = 0; o < m; o++) for (let i = 0; i < size; i++) {
    let s = 0
    for (const [j, c] of W[i]) s += src[o * jump + j * step] * c
    out[vertical ? i * w + o : o * size + i] = s
  }
  return out
}

/** سطر جاهز لنموذج القراءة: ارتفاعه height، والحبر ١ والورق ٠، وبعده هامش أبيض */
export function lineInput(page, box, boxes, height = 96, maxWidth = 3072) {
  const crop = cropLine(page, box, boxes)
  if (!crop) return null
  const img = contrast(crop), width = clamp(Math.round(img.w * height / img.h), 8, maxWidth)
  // OpenCV يختار الطريقة من الارتفاع للمحورين معاً
  const flat = resample(resample(img.data, img.w, img.h, width, false), width, img.h, height, true)
  const padded = Math.ceil((width + 16) / 4) * 4, data = new Float32Array(padded * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * padded + x] = 1 - Math.round(clamp(flat[y * width + x], 0, 255)) / 255
  return { data, w: padded, width }
}
