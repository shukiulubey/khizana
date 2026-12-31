// عرض EPUB مباشرة بمحرك foliate-js، بلا أي تحويل إلى PDF
import { makeBook } from 'foliate-js/view.js'
import amiri from '@fontsource/amiri/files/amiri-arabic-400-normal.woff2?url'
import amiriBold from '@fontsource/amiri/files/amiri-arabic-700-normal.woff2?url'
import scheher from '@fontsource/scheherazade-new/files/scheherazade-new-arabic-400-normal.woff2?url'
import scheherBold from '@fontsource/scheherazade-new/files/scheherazade-new-arabic-700-normal.woff2?url'
import naskh from '@fontsource-variable/noto-naskh-arabic/files/noto-naskh-arabic-arabic-wght-normal.woff2?url'
import { excerpt, findAll, isArabic } from './arabic.js'

const FILES = { amiri: [['Amiri Reader', amiri, 400], ['Amiri Reader', amiriBold, 700]], scheherazade: [['Scheherazade Reader', scheher, 400], ['Scheherazade Reader', scheherBold, 700]], naskh: [['Naskh Reader', naskh, '400 700']] }
const loaded = new Map()
/** يحمّل الخط في صفحة التطبيق ثم يمرره للكتاب. إطار الكتاب معزول، فلا يصل إلى الملفات المحفوظة عند انقطاع الشبكة */
export const loadFonts = font => Promise.all([...FILES.amiri, ...FILES[font] ?? []].map(async ([name, url, weight]) => {
  if (loaded.has(url)) return
  try {
    const src = URL.createObjectURL(await (await fetch(url)).blob())
    loaded.set(url, `@font-face{font-family:"${name}";src:url("${src}") format("woff2");font-weight:${weight};font-display:swap}`)
  } catch (e) { console.warn('تعذّر تحميل الخط', e) }
}))
export const FONTS = {
  amiri: { label: 'أميري', css: '"Amiri Reader"' },
  scheherazade: { label: 'شهرزاد', css: '"Scheherazade Reader"' },
  naskh: { label: 'نسخ', css: '"Naskh Reader"' },
  book: { label: 'خط الكتاب', css: null },
}
export const THEMES = {
  day: { label: 'أبيض', bg: '#fcfdfb', fg: '#17201e', link: '#1e4a40', scheme: 'light' },
  paper: { label: 'ورقي', bg: '#f4ecd8', fg: '#2e2518', link: '#8a2a1c', scheme: 'light' },
  night: { label: 'ليلي', bg: '#121715', fg: '#c9cfc8', link: '#d3ad58', scheme: 'dark' },
}

export const readerCSS = ({ theme, font, size, leading }) => {
  const t = THEMES[theme], f = FONTS[font].css
  return `${[...loaded.values()].join('\n')}
html{font-size:${size}px!important;color-scheme:${t.scheme};color:${t.fg}!important;background:none!important}
body{color:${t.fg}!important;background:none!important;${f ? `font-family:${f},"Amiri Reader",serif!important;` : 'font-family:"Amiri Reader",serif;'}}
${f ? `body *:not(pre,code,kbd,math,math *,svg *){font-family:inherit!important}` : ''}
body *:not(img,svg,svg *){color:inherit!important;background-color:transparent!important;border-color:currentColor}
a:any-link,a:any-link *{color:${t.link}!important}
p,li,blockquote,dd,div{line-height:${leading}!important}
p{text-align:justify;font-size:max(1em,.8rem)}
img,svg{max-width:100%;height:auto}
::selection{background:${t.link}44}`
}

/** يفتح الملف ويصحح اتجاهه: كتب عربية كثيرة تأتي بلا dir أو بلغة خاطئة */
export async function openEpub(blob) {
  const book = await makeBook(new File([blob], 'book.epub'))
  let sample = ''
  for (const s of book.sections.slice(0, 12)) {
    sample += (await s?.createDocument?.())?.body?.textContent ?? ''
    if (sample.length > 6000) break
  }
  book.arabic = isArabic(sample)
  if (book.arabic) {
    book.dir = 'rtl'
    book.transformTarget?.addEventListener('data', ({ detail }) => {
      if (!/html/.test(detail.type)) return
      detail.data = Promise.resolve(detail.data).then(s => typeof s !== 'string' ? s
        : s.replace(/<(html|body)\b([^>]*)>/gi, (_, tag, attrs) =>
          `<${tag}${attrs.replace(/\sdir\s*=\s*(["'])[^"']*\1/gi, '')} dir="rtl">`))
    })
  }
  return book
}

const one = v => !v ? '' : typeof v === 'string' ? v : Array.isArray(v) ? v.map(one).filter(Boolean).join('، ') : one(v.name ?? Object.values(v)[0])
export const epubMeta = b => ({ title: one(b.metadata?.title).trim(), author: one(b.metadata?.author).trim() })

const BLOCK = 'p,div,li,h1,h2,h3,h4,h5,h6,td,th,blockquote,section,dd,dt'
/** بحث في الكتاب كاملاً، يعيد نتائج تباعاً حتى لا تتجمد الواجهة */
export async function* searchEpub(view, query) {
  for (const [index, section] of view.book.sections.entries()) {
    const doc = await section?.createDocument?.()
    if (!doc?.body) continue
    const nodes = []
    let text = '', last = null
    const walker = doc.createTreeWalker(doc.body, 4)
    while (walker.nextNode()) {
      const n = walker.currentNode
      const block = n.parentElement?.closest(BLOCK)
      if (block !== last) { text += '\n'; last = block }
      nodes.push([text.length, n])
      text += n.data
    }
    const at = pos => { // العقدة النصية التي تحوي الموضع
      let lo = 0, hi = nodes.length - 1
      while (lo < hi) { const m = (lo + hi + 1) >> 1; nodes[m][0] <= pos ? lo = m : hi = m - 1 }
      return [nodes[lo][1], Math.min(pos - nodes[lo][0], nodes[lo][1].length)]
    }
    for (const hit of findAll(text, query, 200)) {
      const range = doc.createRange()
      range.setStart(...at(hit[0]))
      const [node, offset] = at(hit[1] - 1)
      range.setEnd(node, Math.min(offset + 1, node.length))
      yield { target: view.getCFI(index, range), parts: excerpt(text, hit), label: '' }
    }
    await new Promise(r => setTimeout(r))
  }
}
