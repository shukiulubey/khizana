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
  check: 'M5 12l5 5 9-10', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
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

export function dialog(title, body, actions = []) {
  return new Promise(resolve => {
    const d = h('dialog', { onclose: () => { d.remove(); resolve(d.returnValue || null) } },
      h('h2', {}, title), body,
      h('div', { class: 'actions' },
        actions.map(a => h('button', { type: 'button', class: a.class ?? '', onclick: () => d.close(a.value) }, a.label)),
        h('button', { type: 'button', class: 'quiet', onclick: () => d.close('') }, actions.length ? 'إلغاء' : 'إغلاق')))
    document.body.append(d)
    d.showModal()
  })
}

export async function download(name, data) {
  const text = JSON.stringify(data, null, 2)
  if (window.Capacitor?.isNativePlatform?.()) { // متصفح أندرويد المدمج لا يدعم التنزيل، فنستعمل نافذة المشاركة
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
    const { Share } = await import('@capacitor/share')
    const { uri } = await Filesystem.writeFile({ path: name.replace(/[/\\:*?"<>|]/g, '_'), data: text, directory: Directory.Cache, encoding: Encoding.UTF8 })
    return Share.share({ files: [uri] }).catch(() => {})
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  h('a', { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function pickFiles(accept, multiple = false) {
  return new Promise(resolve => {
    const i = h('input', { type: 'file', accept, multiple, onchange: () => resolve([...i.files]), oncancel: () => resolve([]) })
    i.click()
  })
}
