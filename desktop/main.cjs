// غلاف سطح المكتب: يعرض التطبيق نفسه من ملفات محلية، بلا صلاحيات Node داخل الصفحة
const { app, BrowserWindow, net, protocol, shell } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const WEB = path.join(__dirname, 'web')
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

const openOutside = url => { if (/^https?:\/\//.test(url)) shell.openExternal(url) }

app.whenReady().then(() => {
  protocol.handle('app', req => {
    const file = path.normalize(path.join(WEB, decodeURIComponent(new URL(req.url).pathname)))
    if (file !== WEB && !file.startsWith(WEB + path.sep)) return new Response(null, { status: 403 })
    return net.fetch(pathToFileURL(file === WEB || file === WEB + path.sep ? path.join(WEB, 'index.html') : file).href)
  })
  const win = new BrowserWindow({
    width: 1200, height: 820, minWidth: 360, minHeight: 500, autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  win.webContents.session.setPermissionRequestHandler((_, permission, done) => done(permission === 'persistent-storage'))
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://khizana/')) { e.preventDefault(); openOutside(url) } })
  win.loadURL('app://khizana/index.html')
})
app.on('window-all-closed', () => app.quit())
