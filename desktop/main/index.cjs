'use strict'
const { app, BrowserWindow, ipcMain, session, screen, shell } = require('electron')
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const fs = require('node:fs')
const base = process.env.ACRYBIT_ORIGIN
const token = process.env.ACRYBIT_SESSION
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || !token) throw Error('使用 ./start.sh 启动 Acrybit')
delete process.env.ACRYBIT_SESSION
const user = process.env.ACRYBIT_HOME || join(__dirname, '../../.local/user')
app.setPath('userData', join(user, 'electron'))
app.setName('Acrybit')
const stateFile = join(user, 'window.json')
const isLinux = process.platform === 'linux'
const wayland = isLinux && process.env.XDG_SESSION_TYPE === 'wayland'
function hasCompositor() {
  if (!isLinux || wayland) return true
  try {
    // The owner of the compositing-manager selection is authoritative on X11.
    return (
      execFileSync(process.env.ACRYBIT_PYTHON || 'python3', [join(__dirname, 'x11.py')], { timeout: 1600 })
        .toString()
        .trim() === '1'
    )
  } catch {
    return false
  }
}
const { display } = require('../../tools/device_simulator/waveshare.json')
let prefs = { width: display.width, height: display.height, pin: false, framed: false }
let openP4 = process.env.ACRYBIT_OPEN_P4 === '1'
try {
  Object.assign(prefs, JSON.parse(fs.readFileSync(stateFile, 'utf8')))
} catch {}
let main,
  device,
  composited = false,
  studio = false
const trusted = url => {
  try {
    const u = new URL(url)
    return u.origin === base && u.pathname === '/'
  } catch {
    return false
  }
}
const terms = new Set([
  'https://www.live2d.com/en/sdk/download/web/',
  'https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html',
  'https://www.live2d.com/en/learn/sample/model-terms/',
])
function secure(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (win === main && trusted(win.webContents.getURL()) && terms.has(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.on('will-attach-webview', e => e.preventDefault())
}
function state() {
  return {
    ...prefs,
    openP4,
    composited: composited && !prefs.framed,
    wayland,
    studio,
    fullscreen: !!main?.isFullScreen(),
  }
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, Math.round(v)))
function dimensions() {
  const area =
    main && !main.isDestroyed()
      ? screen.getDisplayMatching(main.getBounds()).workArea
      : screen.getPrimaryDisplay().workArea
  const w = clamp(prefs.width, 240, area.width)
  const h = clamp(prefs.height, 320, area.height)
  const height = studio ? Math.min(area.height, Math.max(h, 690)) : h
  // Keep the prototype's 2:3 stage when the studio needs a taller tool area.
  const preview = w === display.width && h === display.height ? Math.round((height * w) / h) : w
  return {
    width: studio ? Math.min(area.width, Math.max(910, preview + 538)) : w,
    height,
  }
}
function save() {
  if (!main || main.isDestroyed() || main.isFullScreen() || main.isMaximized()) return
  const b = main.getBounds()
  if (!studio) Object.assign(prefs, b)
  fs.writeFileSync(stateFile, JSON.stringify(prefs), { mode: 0o600 })
}
function sizeWindow() {
  if (main.isFullScreen()) return
  const d = dimensions(),
    b = main.getBounds(),
    a = screen.getDisplayMatching(b).workArea
  const x = clamp(prefs.x ?? b.x, a.x, a.x + a.width - d.width)
  const y = clamp(prefs.y ?? b.y, a.y, a.y + a.height - d.height)
  main.setBounds({ ...d, x, y })
}
function openDevice(code, lab) {
  const path = lab ? '/terminal/lab.html' : '/terminal/'
  const url = base + path + '#' + code
  const area = screen.getDisplayMatching(main.getBounds()).workArea
  const studioBounds = main.getBounds()
  // Work in logical pixels. A 4K desktop at 250% has room for a single-column lab.
  // Keep the saved stand size and position intact when arranging the two startup windows.
  const arrange = openP4 && lab && studio && area.width >= 1280 && !main.isFullScreen()
  if (arrange) {
    studioBounds.width = clamp(studioBounds.width, 910, Math.max(910, area.width - 510))
    const group = Math.min(area.width - 24, studioBounds.width + 18 + 1160)
    studioBounds.x = area.x + Math.floor((area.width - group) / 2)
    studioBounds.y = area.y + Math.max(0, Math.floor((area.height - studioBounds.height) / 2))
    main.setBounds(studioBounds)
  }
  const right = studioBounds.x + studioBounds.width + 18
  const roomRight = area.x + area.width - right - (arrange ? 12 : 0)
  const roomLeft = studioBounds.x - area.x - 18
  const room = Math.max(roomRight, roomLeft)
  const beside = lab && (arrange || room >= 820)
  const width = Math.min(beside ? room : area.width, lab ? 1160 : 474)
  const height = Math.min(Math.max(510, area.height - 44), lab ? 850 : 820)
  if (device && !device.isDestroyed()) {
    device.focus()
    if (new URL(device.webContents.getURL(), base).pathname !== path) {
      device.setSize(width, height)
      device.center()
    }
    device.loadURL(url)
    return
  }
  device = new BrowserWindow({
    width,
    height,
    ...(beside
      ? {
          x: roomRight >= width ? right : studioBounds.x - width - 18,
          y: clamp(studioBounds.y, area.y, area.y + area.height - height - 32),
        }
      : {}),
    minWidth: 300,
    minHeight: 510,
    title: 'Acrybit · 模拟终端',
    autoHideMenuBar: true,
    webPreferences: { partition: 'simulator', nodeIntegration: false, contextIsolation: true, sandbox: true },
  })
  secure(device)
  device.webContents.session.setPermissionRequestHandler((_, __, cb) => cb(false))
  device.webContents.session.setPermissionCheckHandler(() => false)
  device.on('closed', () => {
    device = null
  })
  device.loadURL(url)
}
async function openMain() {
  const alpha = composited && !prefs.framed
  const w = new BrowserWindow({
    ...dimensions(),
    minWidth: 240,
    minHeight: 320,
    title: 'Acrybit',
    frame: prefs.framed,
    transparent: alpha,
    backgroundColor: alpha ? '#00000000' : '#e9ebff',
    hasShadow: !alpha,
    show: false,
    autoHideMenuBar: true,
    alwaysOnTop: prefs.pin,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: process.env.ACRYBIT_REVIEW !== 'yes',
      spellcheck: false,
    },
  })
  main = w
  secure(w)
  sizeWindow()
  w.on('close', () => {
    if (main === w) save()
  })
  w.on('closed', () => {
    if (main === w) {
      main = null
      app.quit()
    }
  })
  if (process.env.ACRYBIT_REVIEW !== 'yes') w.once('ready-to-show', () => w.show())
  w.webContents.on('render-process-gone', (_, details) => {
    if (details.reason !== 'clean-exit' && main === w) {
      w.reload()
    }
  })
  await w.loadURL(base + '/')
}
ipcMain.handle('acrybit:window', async (event, cmd, value) => {
  if (
    !main ||
    event.sender !== main.webContents ||
    event.senderFrame !== main.webContents.mainFrame ||
    !trusted(event.senderFrame.url)
  ) {
    throw Error('不受信任的窗口')
  }
  switch (cmd) {
    case 'info':
      break
    case 'pin':
      prefs.pin = value === true
      main.setAlwaysOnTop(prefs.pin)
      save()
      break
    case 'minimize':
      main.minimize()
      break
    case 'fullscreen':
      main.setFullScreen(!main.isFullScreen())
      break
    case 'streaming':
      main.webContents.setBackgroundThrottling(value !== true && process.env.ACRYBIT_REVIEW !== 'yes')
      break
    case 'studio':
      if (!studio) save()
      studio = value === true
      sizeWindow()
      break
    case 'frame': {
      const old = main
      prefs.framed = value === true
      save()
      await openMain()
      old.destroy()
      break
    }
    case 'resize':
      if (Number.isFinite(value?.width) && Number.isFinite(value?.height)) {
        prefs.width = clamp(value.width, 240, 2400)
        prefs.height = clamp(value.height, 320, 2400)
        sizeWindow()
        save()
      }
      break
    case 'lab':
    case 'simulator':
      if (typeof value === 'string' && /^[0-9A-F]{12}$/.test(value)) openDevice(value, cmd === 'lab')
      if (cmd === 'lab') openP4 = false
      break
    case 'close':
      main.close()
      return
    default:
      throw Error('未知窗口操作')
  }
  return state()
})
app.on('second-instance', () => {
  if (main && !main.isDestroyed()) {
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
  }
})
if (!app.requestSingleInstanceLock()) app.quit()
else
  app
    .whenReady()
    .then(async () => {
      composited = hasCompositor()
      const ses = session.defaultSession
      const allow = (wc, p, url) =>
        wc === main?.webContents && trusted(wc.getURL()) && p === 'media' && (url === base || trusted(url))
      ses.setPermissionCheckHandler((wc, p, origin) => allow(wc, p, origin))
      ses.setPermissionRequestHandler((wc, p, cb, d) =>
        cb(
          allow(wc, p, d.requestingUrl) && d.mediaTypes?.every(t => t === 'audio' || t === 'video') === true,
        ),
      )
      await ses.cookies.set({
        url: base + '/api',
        name: 'acrybit_session',
        value: token,
        path: '/api',
        httpOnly: true,
        sameSite: 'strict',
      })
      await openMain()
    })
    .catch(e => {
      console.error(e)
      app.exit(1)
    })
app.on('window-all-closed', () => app.quit())
