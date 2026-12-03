// Preload for the Settings window. Deliberately narrow: only these functions reach the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mark', {
  showOverlay: () => ipcRenderer.invoke('mark:showOverlay'),
  hideOverlay: () => ipcRenderer.invoke('mark:hideOverlay'),
  quit: () => ipcRenderer.invoke('mark:quit'),
  getVersion: () => ipcRenderer.invoke('mark:getVersion'),
  minimize: () => ipcRenderer.invoke('mark:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('mark:toggleMaximize'),
  toggleFullscreen: () => ipcRenderer.invoke('mark:toggleFullscreen'),
  close: () => ipcRenderer.invoke('mark:close'),
  // The main process asks the page to save before the window hides or the app quits.
  onFlush: (fn) => ipcRenderer.on('mark:flush', () => fn()),
  flushed: () => ipcRenderer.send('mark:flushed'),
  // Notification click → scroll Settings to a section (e.g. "alerts").
  onFocusSection: (fn) => ipcRenderer.on('mark:focusSection', (_e, section) => fn(String(section))),
});
