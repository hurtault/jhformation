'use strict';
const { app, BrowserWindow, ipcMain, shell, Menu, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

const REPO_RE = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const RELAY_RE = /^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/;
const COLS = ['sessions', 'stagiaires', 'emargements', 'avis', 'settings', 'catalogue', 'reclamations', 'actions', 'desinfections'];
const ROOT = process.env.JH_DATA_DIR || path.join(app.getPath('documents'), 'JH Formation');
const DIR_DATA = path.join(ROOT, 'donnees');
const DIR_DOCS = path.join(ROOT, 'Documents');
const DIR_BAK = path.join(ROOT, 'sauvegardes');

const store = {}; // col -> Map(id -> data)
const dirty = new Set();
let timer = null;

function ensureDirs() { [ROOT, DIR_DATA, DIR_DOCS, DIR_BAK].forEach(d => fs.mkdirSync(d, { recursive: true })); }
function fileOf(col) { return path.join(DIR_DATA, col + '.json'); }

function loadStore() {
  COLS.forEach(c => {
    store[c] = new Map();
    const f = fileOf(c);
    if (fs.existsSync(f)) {
      try {
        const o = JSON.parse(fs.readFileSync(f, 'utf8'));
        Object.keys(o).forEach(k => store[c].set(k, o[k]));
      } catch (e) {
        // fichier abîmé : on le met de côté, sans rien perdre
        try { fs.renameSync(f, f + '.abime-' + Date.now()); } catch (e2) { /* ignore */ }
        console.error('Lecture impossible', f, e.message);
      }
    }
  });
  // première utilisation : réglages et catalogue de départ
  const first = COLS.every(c => store[c].size === 0);
  if (first) {
    try {
      const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed.json'), 'utf8'));
      Object.keys(seed).forEach(c => { if (store[c]) Object.keys(seed[c]).forEach(id => store[c].set(id, seed[c][id])); });
      Object.keys(seed).forEach(c => dirty.add(c));
      flush();
    } catch (e) { /* pas de données de départ */ }
  }
}

function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}
function flush() {
  clearTimeout(timer); timer = null;
  dirty.forEach(c => {
    const o = {}; store[c].forEach((v, k) => { o[k] = v; });
    try { writeAtomic(fileOf(c), JSON.stringify(o)); dirty.delete(c); }
    catch (e) { console.error('Écriture impossible', c, e.message); }
  });
}
function markDirty(c) { dirty.add(c); if (!timer) timer = setTimeout(flush, 300); }

function dailyBackup() {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const dest = path.join(DIR_BAK, day);
    if (!fs.existsSync(dest)) {
      fs.mkdirSync(dest, { recursive: true });
      fs.readdirSync(DIR_DATA).filter(f => f.endsWith('.json')).forEach(f => fs.copyFileSync(path.join(DIR_DATA, f), path.join(dest, f)));
    }
    const all = fs.readdirSync(DIR_BAK).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    all.slice(0, Math.max(0, all.length - 30)).forEach(d => fs.rmSync(path.join(DIR_BAK, d), { recursive: true, force: true }));
  } catch (e) { console.error('Sauvegarde impossible', e.message); }
}

function safeFileName(n) {
  n = String(n || 'document').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return n || 'document';
}
function uniquePath(dir, name) {
  const ext = path.extname(name), base = path.basename(name, ext);
  let p = path.join(dir, name), i = 2;
  while (fs.existsSync(p)) { p = path.join(dir, base + ' (' + i + ')' + ext); i++; }
  return p;
}


/* ---------- Mises à jour automatiques (GitHub Releases) ---------- */
const upd = { state: 'inactive', msg: '', version: '', checking: false };
let autoUpdater = null, updTimer = null, updAsked = false;

function updRepo() {
  const st = store.settings && store.settings.get('main');
  const r = String((st && st.updateRepo) || '').trim();
  return REPO_RE.test(r) ? r : '';
}
function updEmbedded() { try { return fs.existsSync(path.join(process.resourcesPath, 'app-update.yml')); } catch (e) { return false; } }
function updEnabled() { return !!(updRepo() || updEmbedded()); }
function setUpd(state, msg, extra) { Object.assign(upd, { state, msg: msg || '' }, extra || {}); }

function updInit() {
  if (!app.isPackaged || process.env.JH_TEST) { setUpd('inactive', 'Mises à jour disponibles uniquement dans la version installée.'); return; }
  try { autoUpdater = require('electron-updater').autoUpdater; }
  catch (e) { setUpd('error', 'Module de mise à jour introuvable.'); return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = null;
  autoUpdater.on('checking-for-update', () => setUpd('checking', 'Recherche en cours…'));
  autoUpdater.on('update-not-available', () => { upd.checking = false; setUpd('none', 'Vous avez la dernière version (' + app.getVersion() + ').'); });
  autoUpdater.on('update-available', i => setUpd('downloading', 'Version ' + i.version + ' trouvée, téléchargement…', { version: i.version }));
  autoUpdater.on('download-progress', p => setUpd('downloading', 'Téléchargement : ' + Math.round(p.percent) + ' %'));
  autoUpdater.on('error', e => { upd.checking = false; setUpd('error', 'Mise à jour impossible : ' + (e && e.message ? String(e.message).split('\n')[0].slice(0, 200) : 'erreur')); });
  autoUpdater.on('update-downloaded', async i => {
    upd.checking = false; setUpd('ready', 'Version ' + i.version + ' prête. Elle s\'installera à la fermeture du logiciel.', { version: i.version });
    if (updAsked) return; updAsked = true;
    const w = BrowserWindow.getAllWindows()[0];
    const r = await dialog.showMessageBox(w || undefined, { type: 'info', buttons: ['Redémarrer maintenant', 'Plus tard'], defaultId: 0, cancelId: 1,
      title: 'JH Formation', message: 'Une nouvelle version (' + i.version + ') est prête.', detail: 'Vos données ne sont pas touchées. Vous pouvez aussi la laisser s\'installer à la prochaine fermeture.' });
    if (r.response === 0) { flush(); autoUpdater.quitAndInstall(false, true); }
  });
  updConfigure(true);
}

function updConfigure(startup) {
  if (!autoUpdater) return;
  const repo = updRepo();
  if (updTimer) { clearInterval(updTimer); updTimer = null; }
  if (!repo && !updEmbedded()) { setUpd('inactive', 'Aucun dépôt GitHub renseigné : mises à jour automatiques désactivées.'); return; }
  if (repo) autoUpdater.setFeedURL({ provider: 'generic', url: 'https://github.com/' + repo + '/releases/latest/download/' });
  setUpd('idle', 'Prêt à vérifier.');
  setTimeout(updCheck, startup ? 15000 : 500);
  updTimer = setInterval(updCheck, 6 * 3600 * 1000);
}

async function updCheck() {
  if (!autoUpdater || !updEnabled() || upd.checking || upd.state === 'downloading' || upd.state === 'ready') return;
  upd.checking = true;
  try { await autoUpdater.checkForUpdates(); } catch (e) { upd.checking = false; setUpd('error', 'Mise à jour impossible : ' + String(e && e.message || e).split('\n')[0].slice(0, 200)); }
  upd.checking = false;
}

function setupIpc() {
  ipcMain.on('db:load', e => {
    const out = {};
    COLS.forEach(c => { out[c] = {}; store[c].forEach((v, k) => { out[c][k] = v; }); });
    e.returnValue = out;
  });
  ipcMain.handle('db:set', (_e, col, id, data) => {
    if (!COLS.includes(col) || typeof id !== 'string' || !id || id.length > 200) throw new Error('Collection ou identifiant invalide.');
    store[col].set(id, JSON.parse(JSON.stringify(data)));
    markDirty(col);
    return true;
  });
  ipcMain.handle('db:del', (_e, col, id) => {
    if (!COLS.includes(col) || typeof id !== 'string') throw new Error('Collection ou identifiant invalide.');
    store[col].delete(id); markDirty(col); return true;
  });
  ipcMain.handle('file:save', async (_e, filename, data) => {
    const name = safeFileName(filename);
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    const p = uniquePath(DIR_DOCS, name);
    fs.writeFileSync(p, buf);
    shell.openPath(p).catch(() => {});
    return { path: p };
  });
  ipcMain.handle('update:status', () => Object.assign({ current: app.getVersion(), repo: updRepo() }, upd));
  ipcMain.handle('update:configure', () => { updConfigure(false); return true; });
  ipcMain.handle('update:check', async () => { await updCheck(); return Object.assign({ current: app.getVersion(), repo: updRepo() }, upd); });
  ipcMain.handle('update:install', () => { if (autoUpdater && upd.state === 'ready') { flush(); autoUpdater.quitAndInstall(false, true); return true; } return false; });
  ipcMain.handle('app:folder', () => { shell.openPath(ROOT); return ROOT; });
  ipcMain.handle('relay', async (_e, o) => {
    if (!o || !RELAY_RE.test(String(o.url || ''))) return { error: "Adresse du relais invalide." };
    if (!['ping', 'publish', 'pull'].includes(o.action)) return { error: 'Action inconnue.' };
    try {
      const res = await fetch(o.url, {
        method: 'POST', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ key: String(o.key || ''), action: o.action, payload: o.payload || {} }),
        signal: AbortSignal.timeout(45000)
      });
      const txt = await res.text();
      try { return JSON.parse(txt); }
      catch (e) { return { error: 'Réponse inattendue du relais (HTTP ' + res.status + '). Vérifiez que le déploiement est ouvert à « Tout le monde ».' }; }
    } catch (e) {
      return { error: 'Connexion au relais impossible : ' + (e && e.message ? e.message : 'erreur réseau') };
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 900, minHeight: 600, title: 'JH Formation',
    icon: path.join(__dirname, 'icon.png'), backgroundColor: '#f5f7fb',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  if (process.env.JH_TEST) {
    win.webContents.on('did-finish-load', () => setTimeout(async () => {
      try {
        const txt = await win.webContents.executeJavaScript("document.getElementById('app').innerText.slice(0,200)");
        console.log('PAGE>', JSON.stringify(txt));
        fs.writeFileSync('/tmp/shot.png', (await win.webContents.capturePage()).toPNG());
      } catch (e) { console.log('TESTERR', e.message); }
      app.quit();
    }, 2500));
  }
}

const lock = app.requestSingleInstanceLock();
if (!lock) { app.quit(); } else {
  app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  app.whenReady().then(() => {
    try { ensureDirs(); loadStore(); dailyBackup(); }
    catch (e) { dialog.showErrorBox('JH Formation', 'Impossible de préparer le dossier de données :\n' + e.message); app.quit(); return; }
    setupIpc();
    updInit();
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Fichier', submenu: [
        { label: 'Ouvrir le dossier JH Formation', click: () => shell.openPath(ROOT) },
        { label: 'Rechercher une mise à jour', click: async () => { await updCheck(); const w = BrowserWindow.getAllWindows()[0]; dialog.showMessageBox(w || undefined, { type: 'info', title: 'JH Formation', message: 'Version ' + app.getVersion(), detail: upd.msg || 'Aucune information.' }); } },
        { type: 'separator' }, { role: 'quit', label: 'Quitter' }] },
      { label: 'Affichage', submenu: [{ role: 'reload', label: 'Actualiser' }, { role: 'zoomIn', label: 'Agrandir' }, { role: 'zoomOut', label: 'Réduire' }, { role: 'resetZoom', label: 'Taille normale' }, { role: 'togglefullscreen', label: 'Plein écran' }] }
    ]));
    createWindow();
  });
  app.on('before-quit', flush);
  app.on('window-all-closed', () => { flush(); app.quit(); });
}
