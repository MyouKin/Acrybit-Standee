const { contextBridge, ipcRenderer } = require('electron')
const command = (name, value) => ipcRenderer.invoke('acrybit:window', name, value)
contextBridge.exposeInMainWorld(
  'stand',
  Object.freeze({
    info: () => command('info'),
    streaming: value => command('streaming', value),
    studio: value => command('studio', value),
    pin: value => command('pin', value),
    frame: value => command('frame', value),
    resize: (width, height) => command('resize', { width, height }),
    minimize: () => command('minimize'),
    onMinimized: callback => {
      const notify = (_, minimized) => callback(minimized === true)
      ipcRenderer.on('acrybit:minimized', notify)
      return () => ipcRenderer.removeListener('acrybit:minimized', notify)
    },
    fullscreen: () => command('fullscreen'),
    close: () => command('close'),
    simulator: (code, lab = false) => command(lab ? 'lab' : 'simulator', code),
  }),
)
