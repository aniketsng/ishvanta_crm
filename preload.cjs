const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('crmStorage', {
  load: () => ipcRenderer.invoke('crm:load'),
  save: (records) => ipcRenderer.invoke('crm:save', records),
  exportCustom: (options) => ipcRenderer.invoke('crm:export-custom', options),
  getVersion: () => ipcRenderer.invoke('crm:version')
});