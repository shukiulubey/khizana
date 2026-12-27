// ينشئ مشروع أندرويد ويسمح بالاتصال بخدمة OCR عبر http على الشبكة المنزلية (أندرويد يمنعه افتراضياً)
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const run = c => execSync(c, { stdio: 'inherit' })
if (!existsSync('android')) run('npx cap add android')
run('npx cap sync android')
const file = 'android/app/src/main/AndroidManifest.xml'
const xml = readFileSync(file, 'utf8')
if (!xml.includes('usesCleartextTraffic')) writeFileSync(file, xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"'))
