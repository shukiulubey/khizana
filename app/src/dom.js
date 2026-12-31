/** ينشئ عنصراً. النصوص تُضاف كنص لا كـ HTML، لأن أسماء الكتب غير موثوقة */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el && typeof v !== 'string') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  el.append(...children.flat(9).filter(c => c != null && c !== false))
  return el
}

const PATHS = {
  next: 'M15 5l-7 7 7 7', prev: 'M9 5l7 7-7 7', back: 'M9 5l7 7-7 7',
  toc: 'M20 6H8M20 12H8M20 18H8M4 6h.01M4 12h.01M4 18h.01',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM6 16l-3 3.5',
  plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18', more: 'M12 5h.01M12 12h.01M12 19h.01',
  check: 'M5 12l5 5 9-10', shelf: 'M5 4v16M9 4v16M13 5l5 15M3 20h18', flag: 'M6 21V4M6 5h12l-3 4 3 4H6', book: 'M12 6c-2-1.5-5-2-8-1.5v13c3-.5 6 0 8 1.500 2-1.500 5-2 8-1.500v-13c-3-.5-6 0-8 1.500zM12 6v13',
  save: 'M12 4v11M7 11l5 5 5-5M5 20h14', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
}
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg'
  const s = document.createElementNS(NS, 'svg')
  s.setAttribute('viewBox', '0 0 24 24')
  s.setAttribute('aria-hidden', 'true')
  const p = document.createElementNS(NS, 'path')
  if (name === 'more') s.style.strokeWidth = 3.2
  p.setAttribute('d', PATHS[name])
  s.append(p)
  return s
}
export const iconButton = (name, label, onclick, props = {}) =>
  h('button', { class: 'icon', type: 'button', title: label, 'aria-label': label, onclick, ...props }, icon(name))

export function toast(message, isError = false) {
  document.querySelector('.toast')?.remove()
  const t = h('div', { class: 'toast' + (isError ? ' bad' : ''), role: isError ? 'alert' : 'status' }, message)
  document.body.append(t)
  setTimeout(() => t.remove(), isError ? 7000 : 3500)
}

export function dialog(title, body, actions = [], close = actions.length ? 'إلغاء' : 'إغلاق') {
  return new Promise(resolve => {
    const d = h('dialog', { onclose: () => { d.remove(); resolve(d.returnValue || null) } },
      h('h2', {}, title), body,
      h('div', { class: 'actions' },
        actions.map(a => h('button', { type: 'button', class: a.class ?? '', onclick: () => d.close(a.value) }, a.label)),
        h('button', { type: 'button', class: 'quiet', onclick: () => d.close('') }, close)))
    document.body.append(d)
    d.showModal()
  })
}

export const download = (name, data) => saveFile(new File([JSON.stringify(data, null, 2)], name, { type: 'application/json' }))

export async function saveFile(file) {
  if (window.Capacitor?.isNativePlatform?.()) { // متصفح أندرويد المدمج لا يدعم التنزيل، فنستعمل نافذة المشاركة
    const { Filesystem, Directory } = await import('@capacitor/filesystem')
    const { Share } = await import('@capacitor/share')
    const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file) })
    const { uri } = await Filesystem.writeFile({ path: file.name.replace(/[/\\:*?"<>|]/g, '_'), data: url.slice(url.indexOf(',') + 1), directory: Directory.Cache })
    return Share.share({ files: [uri] }).catch(() => {})
  }
  const url = URL.createObjectURL(file)
  h('a', { href: url, download: file.name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function pickFiles(accept, multiple = false) {
  return new Promise(resolve => {
    const i = h('input', { type: 'file', accept, multiple, onchange: () => resolve([...i.files]), oncancel: () => resolve([]) })
    i.click()
  })
}
