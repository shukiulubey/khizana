// يضيف كتب المكتبة إلى الموقع المبني. ملفات OCR الوسيطة لا تُنشر
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { readFileSync } from 'node:fs'
const src = '../library', out = 'dist/library'
mkdirSync(out, { recursive: true })
const index = JSON.parse(readFileSync(`${src}/index.json`, 'utf8'))
cpSync(`${src}/index.json`, `${out}/index.json`)
for (const b of index) for (const f of ['book.epub', 'cover.jpg'])
  if (existsSync(`${src}/${b.id}/${f}`)) cpSync(`${src}/${b.id}/${f}`, `${out}/${b.id}/${f}`)
