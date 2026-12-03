const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('crmStorage', {
  load: () => ipcRenderer.invoke('crm:load'),
  save: (records) => ipcRenderer.invoke('crm:save', records),
  importExcel: () => ipcRenderer.invoke('crm:import-excel'),
  exportCustom: (options) => ipcRenderer.invoke('crm:export-custom', options),
  getVersion: () => ipcRenderer.invoke('crm:version'),
  getDriveStatus: () => ipcRenderer.invoke('crm:drive-status'),
  connectDrive: (clientId) => ipcRenderer.invoke('crm:drive-connect', clientId),
  backupDrive: () => ipcRenderer.invoke('crm:drive-backup'),
  disconnectDrive: () => ipcRenderer.invoke('crm:drive-disconnect')
});