const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require('electron');
const path = require('node:path');
const { RecordsStore } = require('./records-store.cjs');
const { GoogleDriveBackup } = require('./google-drive.cjs');

const portableDirectory = process.env.PORTABLE_EXECUTABLE_DIR;
const dataDirectory = portableDirectory
  ? path.join(portableDirectory, 'CRM Data')
  : app.isPackaged && process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'Goodwork CRM', 'CRM Data')
    : path.join(app.getPath('appData'), 'goodwork-crm', 'CRM Data');
const recordsStore = new RecordsStore(dataDirectory);
const driveBackup = new GoogleDriveBackup(dataDirectory, { safeStorage, shell });

app.setPath('userData', dataDirectory);

ipcMain.handle('crm:load', () => recordsStore.load());
ipcMain.handle('crm:save', async (_event, records) => {
  await recordsStore.save(records);
  try {
    const status = await driveBackup.getStatus();
    if (!status.connected) return { driveBackup: 'not-connected' };
    await driveBackup.backupWorkbook();
    return { driveBackup: 'saved' };
  } catch (error) {
    return { driveBackup: 'failed', driveError: error.message };
  }
});
ipcMain.handle('crm:import-excel', async (event) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const dialogOptions = {
    title: 'Choose an Excel or CSV file to import',
    properties: ['openFile'],
    filters: [
      { name: 'Excel and CSV', extensions: ['xlsx', 'csv'] },
      { name: 'Excel workbook', extensions: ['xlsx'] },
      { name: 'CSV file', extensions: ['csv'] }
    ]
  };
  const result = parent
    ? await dialog.showOpenDialog(parent, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  if (result.canceled || result.filePaths.length === 0) return { canceled: true, importedContacts: 0, importedActivities: 0 };
  return { canceled: false, ...await recordsStore.importExcel(result.filePaths[0]) };
});
ipcMain.handle('crm:export-custom', async (event, options) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const dialogOptions = {
    title: 'Choose a folder for the Excel and CSV exports',
    properties: ['openDirectory', 'createDirectory']
  };
  const result = parent
    ? await dialog.showOpenDialog(parent, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  if (result.canceled || result.filePaths.length === 0) return { canceled: true, count: 0, files: [] };
  return { canceled: false, ...await recordsStore.exportCustom(result.filePaths[0], options) };
});
ipcMain.handle('crm:version', () => app.getVersion());
ipcMain.handle('crm:drive-status', () => driveBackup.getStatus());
ipcMain.handle('crm:drive-connect', (_event, clientId) => driveBackup.connect(clientId));
ipcMain.handle('crm:drive-backup', () => driveBackup.backupWorkbook());
ipcMain.handle('crm:drive-disconnect', () => driveBackup.disconnect());

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 900,
    minHeight: 650,
    backgroundColor: '#f7f7f2',
    autoHideMenuBar: true,
    title: 'AnGH',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  window.setMenuBarVisibility(false);
  window.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});