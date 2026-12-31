import { openDB } from 'idb'

const db = openDB('khizana', 1, {
  upgrade(d) {
    d.createObjectStore('books', { keyPath: 'id' })
    d.createObjectStore('files')
    d.createObjectStore('ocr', { keyPath: ['book', 'page'] }).createIndex('book', 'book')
  },
})

export const books = async () => (await (await db).getAll('books')).sort((a, b) => (b.openedAt ?? b.addedAt) - (a.openedAt ?? a.addedAt))
export const book = async id => (await db).get('books', id)
export const files = async id => (await db).get('files', id)

export async function addBook(record, blobs) {
  const tx = (await db).transaction(['books', 'files'], 'readwrite')
  tx.objectStore('files').put(blobs, record.id)
  tx.objectStore('books').put(record)
  await tx.done
}

/** يعدّل حقولاً من الكتاب داخل معاملة واحدة، فلا تضيع تعديلات متزامنة */
export async function patchBook(id, patch) {
  const tx = (await db).transaction('books', 'readwrite')
  const b = await tx.store.get(id)
  if (b) await tx.store.put({ ...b, ...patch })
  await tx.done
  return b && { ...b, ...patch }
}

export async function removeBook(id) {
  const tx = (await db).transaction(['books', 'files', 'ocr'], 'readwrite')
  tx.objectStore('books').delete(id)
  tx.objectStore('files').delete(id)
  for (const k of await tx.objectStore('ocr').index('book').getAllKeys(id)) tx.objectStore('ocr').delete(k)
  await tx.done
}

export const page = async (id, n) => (await db).get('ocr', [id, n])
export const pages = async id => (await db).getAllFromIndex('ocr', 'book', id)
export const allPages = async () => (await db).getAll('ocr')
/** عدد الصفحات المستخرجة لكل كتاب، من المفاتيح وحدها دون قراءة النصوص */
export async function pageCounts() {
  const out = new Map()
  for (const [b] of await (await db).getAllKeys('ocr')) out.set(b, (out.get(b) ?? 0) + 1)
  return out
}
export const putPage = async p => (await db).put('ocr', p)

const DEFAULTS = { theme: 'day', font: 'amiri', size: 21, leading: 1.9, flow: 'paginated', server: '', token: '', engine: 'auto' }
/** يغيّر وصف الكتاب، ويعيد وسم صفحاته: نص المخطوط لا يبقى موسوماً كنص مطبوع */
export async function setManuscript(b, manuscript) {
  b.manuscript = manuscript
  await patchBook(b.id, { manuscript })
  for (const p of await pages(b.id)) {
    if (p.status === 'reviewed') continue
    const flags = p.flags.filter(f => f !== 'manuscript')
    await putPage({ ...p, flags: manuscript ? ['manuscript', ...flags] : flags, status: manuscript ? 'unverified_manuscript' : flags.length ? 'to_check' : 'auto' })
  }
}

export const settings = {
  get() { try { return { ...DEFAULTS, ...JSON.parse(localStorage.settings ?? '{}') } } catch { return { ...DEFAULTS } } },
  set(patch) { try { localStorage.settings = JSON.stringify({ ...this.get(), ...patch }) } catch { /* التخزين ممنوع */ } },
}
