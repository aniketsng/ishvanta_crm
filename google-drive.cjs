const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const WORKBOOK_NAME = 'Goodwork CRM.xlsx';

class GoogleDriveBackup {
  constructor(dataDirectory, { safeStorage, shell, fetchImpl = global.fetch }) {
    this.dataDirectory = dataDirectory;
    this.settingsFile = path.join(dataDirectory, 'google-drive-backup.json');
    this.workbookFile = path.join(dataDirectory, WORKBOOK_NAME);
    this.safeStorage = safeStorage;
    this.shell = shell;
    this.fetch = fetchImpl;
    this.settings = null;
    this.uploadQueue = Promise.resolve();
  }

  async readSettings() {
    if (this.settings) return this.settings;
    try {
      const saved = JSON.parse(await fs.readFile(this.settingsFile, 'utf8'));
      this.settings = {
        clientId: String(saved.clientId || ''),
        fileId: String(saved.fileId || ''),
        lastBackupAt: String(saved.lastBackupAt || ''),
        encryptedRefreshToken: String(saved.encryptedRefreshToken || '')
      };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.settings = { clientId: '', fileId: '', lastBackupAt: '', encryptedRefreshToken: '' };
    }
    return this.settings;
  }

  async writeSettings() {
    await fs.mkdir(this.dataDirectory, { recursive: true });
    const temporaryFile = `${this.settingsFile}.tmp`;
    await fs.writeFile(temporaryFile, JSON.stringify(this.settings, null, 2), { mode: 0o600 });
    await fs.rename(temporaryFile, this.settingsFile);
  }

  async getStatus() {
    const settings = await this.readSettings();
    return {
      configured: Boolean(settings.clientId),
      connected: Boolean(settings.encryptedRefreshToken),
      clientId: settings.clientId,
      lastBackupAt: settings.lastBackupAt || null,
      fileName: WORKBOOK_NAME
    };
  }

  async setClientId(clientId) {
    const normalized = String(clientId || '').trim();
    if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(normalized)) {
      throw new Error('Enter a valid Google OAuth client ID for a Desktop app.');
    }
    const settings = await this.readSettings();
    if (settings.clientId !== normalized) {
      settings.fileId = '';
      settings.encryptedRefreshToken = '';
      settings.lastBackupAt = '';
    }
    settings.clientId = normalized;
    await this.writeSettings();
  }

  assertSecureTokenStorage() {
    if (!this.safeStorage?.isEncryptionAvailable()) {
      throw new Error('Secure credential storage is unavailable on this computer.');
    }
    if (this.safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
      throw new Error('Secure credential storage is unavailable. Set up a system keyring and try again.');
    }
  }

  async connect(clientId) {
    await this.setClientId(clientId);
    this.assertSecureTokenStorage();
    const settings = await this.readSettings();
    const authorization = await this.waitForAuthorization(settings.clientId);
    const tokens = await this.exchangeAuthorizationCode(settings.clientId, authorization);
    const refreshToken = tokens.refresh_token || this.decryptRefreshToken(settings);
    if (!refreshToken) throw new Error('Google did not return a refresh token. Try connecting again.');

    settings.encryptedRefreshToken = this.safeStorage.encryptString(refreshToken).toString('base64');
    await this.writeSettings();
    await this.backupWorkbook();
    return this.getStatus();
  }

  async waitForAuthorization(clientId) {
    const state = crypto.randomBytes(24).toString('base64url');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const server = http.createServer();
    let callbackResolve;
    let callbackReject;
    const callback = new Promise((resolve, reject) => {
      callbackResolve = resolve;
      callbackReject = reject;
    });

    server.on('request', (request, response) => {
      const callbackUrl = new URL(request.url, 'http://127.0.0.1');
      if (request.method !== 'GET' || callbackUrl.pathname !== '/oauth2callback') {
        response.writeHead(404).end('Not found');
        return;
      }
      if (callbackUrl.searchParams.get('state') !== state) {
        response.writeHead(400).end('Authorization state mismatch. You can close this tab.');
        callbackReject(new Error('Google sign-in state did not match. Please try again.'));
        return;
      }
      const error = callbackUrl.searchParams.get('error');
      const code = callbackUrl.searchParams.get('code');
      if (error || !code) {
        response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
          .end('Google sign-in was not completed. You can close this tab.');
        callbackReject(new Error(error ? `Google sign-in failed: ${error}` : 'Google did not return an authorization code.'));
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        .end('<!doctype html><title>AnGH</title><p>Google Drive connected. You can return to AnGH.</p>');
      callbackResolve({ code, verifier, redirectUri });
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;
    const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorizationUrl.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: DRIVE_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256'
    }).toString();

    let timeout;
    try {
      const timedOut = new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Google sign-in timed out. Please try again.')), 5 * 60 * 1000);
      });
      const authorizationResult = Promise.race([callback, timedOut]);
      await this.shell.openExternal(authorizationUrl.toString());
      return await authorizationResult;
    } finally {
      clearTimeout(timeout);
      server.close();
    }
  }

  async exchangeAuthorizationCode(clientId, { code, verifier, redirectUri }) {
    const response = await this.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        code,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri
      }),
      signal: AbortSignal.timeout(30_000)
    });
    const tokens = await response.json();
    if (!response.ok) throw new Error(`Google sign-in failed (HTTP ${response.status}): ${tokens.error_description || tokens.error || 'token exchange rejected'}`);
    if (!tokens.access_token) throw new Error('Google did not return an access token.');
    return tokens;
  }

  decryptRefreshToken(settings) {
    if (!settings.encryptedRefreshToken) return '';
    this.assertSecureTokenStorage();
    return this.safeStorage.decryptString(Buffer.from(settings.encryptedRefreshToken, 'base64'));
  }

  async getAccessToken() {
    const settings = await this.readSettings();
    const refreshToken = this.decryptRefreshToken(settings);
    if (!settings.clientId || !refreshToken) throw new Error('Connect Google Drive before backing up.');
    const response = await this.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: settings.clientId,
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      }),
      signal: AbortSignal.timeout(30_000)
    });
    const tokens = await response.json();
    if (!response.ok) throw new Error(`Google sign-in expired or failed (HTTP ${response.status}): ${tokens.error_description || tokens.error || 'token refresh rejected'}`);
    if (!tokens.access_token) throw new Error('Google did not return an access token.');
    return tokens.access_token;
  }

  backupWorkbook() {
    const operation = this.uploadQueue.catch(() => {}).then(() => this.uploadWorkbook());
    this.uploadQueue = operation;
    return operation;
  }

  async uploadWorkbook() {
    const settings = await this.readSettings();
    if (!settings.encryptedRefreshToken) throw new Error('Connect Google Drive before backing up.');
    const accessToken = await this.getAccessToken();
    const fileContent = await fs.readFile(this.workbookFile);
    const boundary = `angh-${crypto.randomBytes(18).toString('hex')}`;
    const metadata = JSON.stringify({
      name: WORKBOOK_NAME,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`),
      fileContent,
      Buffer.from(`\r\n--${boundary}--`)
    ]);
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    };

    let response;
    if (settings.fileId) {
      response = await this.fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(settings.fileId)}?uploadType=multipart`, {
        method: 'PATCH',
        headers,
        body,
        signal: AbortSignal.timeout(30_000)
      });
      if (response.status === 404) {
        await response.arrayBuffer();
        settings.fileId = '';
      }
    }
    if (!settings.fileId) {
      response = await this.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(30_000)
      });
    }
    const result = await response.json();
    if (!response.ok) throw new Error(`Google Drive backup failed (HTTP ${response.status}): ${result.error?.message || 'upload rejected'}`);
    if (!result.id && !settings.fileId) throw new Error('Google Drive did not return a file ID.');
    settings.fileId = result.id || settings.fileId;
    settings.lastBackupAt = new Date().toISOString();
    await this.writeSettings();
    return this.getStatus();
  }

  async disconnect() {
    const settings = await this.readSettings();
    settings.encryptedRefreshToken = '';
    await this.writeSettings();
    return this.getStatus();
  }
}

module.exports = { GoogleDriveBackup };
