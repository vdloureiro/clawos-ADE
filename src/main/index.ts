import { join } from 'node:path'
import { app, BrowserWindow, dialog, powerMonitor, shell } from 'electron'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { closeDb, getDb } from './db'
import { registerIpcHandlers } from './ipc'
import { buildMenu } from './menu'
import { handleMlProtocol, registerMlScheme } from './ml/mlProtocol'
import { initRemote, stopRemote } from './remote/remote'
import { getServices, initServices } from './services'
import { killAllTerminals } from './terminals/terminals'

registerMlScheme()

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Clawos',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#0b0b0c',
    // No Linux o ícone da janela vem daqui (macOS e Windows usam o do pacote).
    ...(process.platform === 'linux' && { icon: join(__dirname, '../../resources/icon.png') }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  window.on('ready-to-show', () => window.show())

  // Links externos abrem no navegador do sistema, nunca dentro do app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void window.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('dev.clawos.app')

  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))

  initServices()
  // Desligar/reiniciar o Mac: grava tudo e sai sem a pergunta de sessões ativas, que
  // bloquearia o desligamento.
  powerMonitor.on('shutdown', () => {
    getServices().sessions.flushAll()
    quitConfirmed = true
  })
  handleMlProtocol(join(__dirname, '../renderer'))
  initRemote(getDb(), join(__dirname, '../renderer'))
  registerIpcHandlers()
  // Rotinas: confere o que venceu ao abrir, a cada meio minuto e ao acordar do repouso.
  getServices().routines.start()
  powerMonitor.on('resume', () => void getServices().routines.tick())
  openAtLoginByDefault()
  buildMenu()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

let quitConfirmed = false

/**
 * Na primeira abertura do app instalado, liga "abrir junto com o computador": as rotinas
 * só rodam com o Clawos aberto. Depois disso vale o que o usuário escolher nas configurações.
 */
function openAtLoginByDefault(): void {
  if (!app.isPackaged) return
  const db = getDb()
  const seen = db.prepare("SELECT 1 FROM app_settings WHERE key = 'loginItemSet'").get()
  if (seen) return
  app.setLoginItemSettings({ openAtLogin: true })
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('loginItemSet', '1')").run()
}

// Pergunta antes de sair se houver agentes rodando.
app.on('before-quit', (event) => {
  if (quitConfirmed) return
  const active = getServices().sessions.activeCount()
  if (active === 0) return
  const choice = dialog.showMessageBoxSync({
    type: 'question',
    buttons: ['Sair', 'Cancelar'],
    defaultId: 1,
    cancelId: 1,
    message: `${active === 1 ? 'Há 1 sessão ativa' : `Há ${active} sessões ativas`}.`,
    detail: 'Os agentes serão encerrados. O histórico das conversas fica salvo.',
  })
  if (choice === 1) event.preventDefault()
  else quitConfirmed = true
})

app.on('will-quit', () => {
  stopRemote()
  getServices().routines.stop()
  getServices().sessions.stopAll()
  killAllTerminals()
  closeDb()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
