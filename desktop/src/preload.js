/**
 * preload.js —— 桌面壳对外最小 API（contextIsolation 开、nodeIntegration 关）。
 * 面 = splash 启动页 + 将来页内集成；只有显式白名单动作，无任意能力暴露。
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('shihaiDesktop', {
  /** 桌面壳标志（shell 页据此加 body.in-desktop：顶栏变拖拽区 + 预留原生控件位） */
  isDesktop: true,
  /** 启动进度订阅：(msg, kind) —— kind: '' | 'ok' | 'err' */
  onBoot: (cb) => {
    if (typeof cb !== 'function') return
    ipcRenderer.on('boot', (_e, msg, kind) => { try { cb(String(msg), String(kind ?? '')) } catch { /* 回调坏就算了 */ } })
  },
  status: () => ipcRenderer.invoke('get-status'),
  retry: () => ipcRenderer.invoke('boot-retry'),
  openStar: () => ipcRenderer.invoke('open-star'),
  restartFamily: () => ipcRenderer.invoke('restart-family'),
  /** which: 'data' | 'logs' */
  openPath: (which) => ipcRenderer.invoke('open-path', which === 'data' ? 'data' : 'logs'),
  quit: () => ipcRenderer.invoke('quit'),
})
