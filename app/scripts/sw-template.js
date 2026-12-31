// يجعل الموقع يفتح دون إنترنت، ويضيف الترويسات التي تسمح بالقراءة على أكثر من نواة
const VERSION = '__VERSION__', FILES = __FILES__
const CACHE = `khizana-${VERSION}`
const isolate = r => {
  if (!r || r.type === 'opaque' || r.status === 0) return r
  const headers = new Headers(r.headers)
  headers.set('Cross-Origin-Opener-Policy', 'same-origin')
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp')
  headers.set('Cross-Origin-Resource-Policy', 'same-origin')
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers })
}
addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => skipWaiting())))
addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('khizana-') && k !== CACHE && k !== 'khizana-ocr') await caches.delete(k)
  await clients.claim()
})()))
addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  const name = url.pathname.slice(new URL(registration.scope).pathname.length)
  if (/^ocr\/.*\.bin$/.test(name) || /^library\/.+\.epub$/.test(name)) return // لها مخزنها الخاص
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), page = e.request.mode === 'navigate'
    const key = page ? './' : e.request
    const fromNet = async () => {
      const r = await fetch(e.request)
      if (r.ok && r.status === 200) cache.put(key, r.clone()).catch(() => {})
      return r
    }
    // أسماء ملفات assets تتغير مع كل نسخة، فما في المخزن صحيح دائماً. غيرها: الشبكة أولاً
    if (/^(assets|pdfjs|ocr\/ort|library\/.+\/)/.test(name)) return isolate(await cache.match(key) ?? await fromNet())
    try { return isolate(await fromNet()) } catch (err) { const hit = await cache.match(key, { ignoreSearch: true }); if (hit) return isolate(hit); throw err }
  })())
})
