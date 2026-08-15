// 预加载：向页面暴露窗口控制与外观设置能力（contextIsolation 安全边界）
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('agnesWindow', {
  // 窗口控制
  minimize: () => ipcRenderer.send('win:minimize'),
  toggleMaximize: () => ipcRenderer.send('win:toggle-maximize'),
  close: () => ipcRenderer.send('win:close'),
  onMaximize: (cb) => ipcRenderer.on('agnes:maximized', (_e, max) => cb(max)),
  // 外观设置
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  onSettings: (cb) => ipcRenderer.on('agnes:settings', (_e, s) => cb(s)),
  // 背景图片选择（走主进程文件对话框，返回 dataURL）
  pickImage: () => ipcRenderer.invoke('bg:pick'),
  // 删除已选背景图片（清除应用内副本并回到默认）
  deleteImage: () => ipcRenderer.invoke('bg:delete'),
  // 桌面快照（毛玻璃底片，主进程定时推送）
  onDesktop: (cb) => ipcRenderer.on('agnes:desktop', (_e, p) => cb(p)),
  // 材质切换（重建窗口：清晰透明 / 亚克力毛玻璃）
  setMaterial: (material) => ipcRenderer.invoke('win:set-material', material)
});
