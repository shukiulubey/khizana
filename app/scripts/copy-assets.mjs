// ملفات يحتاجها PDF.js وقت التشغيل (فك ضغط صور المسح JBIG2/JPX والخطوط)
import { cpSync, rmSync } from 'node:fs'
rmSync('public/pdfjs', { recursive: true, force: true })
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
  cpSync(`node_modules/pdfjs-dist/${d}`, `public/pdfjs/${d}`, { recursive: true })
