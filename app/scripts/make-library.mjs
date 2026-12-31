// يصنع ملفات EPUB وفهرس الموقع من مجلدات library/<id>/ التي أنتجها server/library.py
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { makeEpub } from '../src/epub-maker.js'

const lib = resolve(process.argv[2] ?? '../library')
const read = f => JSON.parse(readFileSync(f, 'utf8'))
const font = w => readFileSync(new URL(`../node_modules/@fontsource/amiri/files/amiri-arabic-${w}-normal.woff2`, import.meta.url))
const fontLicense = readFileSync(new URL('../node_modules/@fontsource/amiri/LICENSE', import.meta.url), 'utf8')
const index = []
for (const id of readdirSync(lib).filter(d => ['ocr.json', 'book.json'].every(f => existsSync(join(lib, d, f))))) {
  const dir = join(lib, id), info = read(join(dir, 'book.json'))
  const records = read(join(dir, 'ocr.json')).pages.sort((a, b) => a.page - b.page).map(p => {
    const img = join(dir, 'images', `${p.page}.jpg`)
    return existsSync(img) ? { ...p, image: readFileSync(img) } : p
  })
  if (!records.length) continue
  const cover = join(dir, 'cover.jpg')
  const h = createHash('sha256').update(id).digest('hex')
  const data = makeEpub(info, records, { fonts: { 'amiri.woff2': font(400), 'amiri-bold.woff2': font(700) }, fontLicense, cover: existsSync(cover) ? readFileSync(cover) : null },
    // معرّف ووقت ثابتان، فلا يتغير الملف إلا إذا تغير محتواه
    { id: `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`, now: new Date('2026-01-01T00:00:00Z') })
  writeFileSync(join(dir, 'book.epub'), data)
  index.push({
    id, title: info.title, author: info.author, manuscript: info.manuscript, pages: info.pages, done: records.length, size: statSync(join(dir, 'book.epub')).size,
    version: createHash('sha256').update(data).digest('hex').slice(0, 12), cover: existsSync(cover),
  })
}
index.sort((a, b) => a.title.localeCompare(b.title, 'ar'))
writeFileSync(join(lib, 'index.json'), JSON.stringify(index, null, 1))
console.log(`كتب الموقع: ${index.length}`)
