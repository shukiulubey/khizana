// يكمل بناء الموقع: كتب المكتبة، وملف العمل دون إنترنت. ملفات OCR الوسيطة لا تُنشر
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
const src = '../library', out = 'dist/library'
mkdirSync(out, { recursive: true })
const index = JSON.parse(readFileSync(`${src}/index.json`, 'utf8'))
cpSync(`${src}/index.json`, `${out}/index.json`)
for (const b of index) for (const f of ['book.epub', 'cover.jpg'])
  if (existsSync(`${src}/${b.id}/${f}`)) cpSync(`${src}/${b.id}/${f}`, `${out}/${b.id}/${f}`)

const rare = /^(noto|scheherazade|mobi|fb2|comic|tts|web-|esm-)/ // تُحفظ عند أول استعمال
const files = ['./', './icon.svg', './manifest.webmanifest', ...readdirSync('dist/assets').filter(f => !rare.test(f)).map(f => `./assets/${f}`)]
const version = createHash('sha256').update(files.join() + readFileSync('dist/index.html')).digest('hex').slice(0, 12)
writeFileSync('dist/sw.js', readFileSync('scripts/sw-template.js', 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files)))
