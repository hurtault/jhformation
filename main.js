'use strict';
const { app, BrowserWindow, ipcMain, shell, Menu, dialog, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { fileURLToPath } = require('url');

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

/* ---------- Lecture du format iCal ---------- */
const p2 = n => String(n).padStart(2, '0');
const parisFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const icsText = s => String(s || '').replace(/\\([nN,;\\])/g, (m, c) => (c === 'n' || c === 'N' ? '\n' : c));
// Renvoie l'heure de Paris sous forme "mural" : millisecondes UTC portant la date et l'heure locales.
function icsWhen(v) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/.exec(v || '');
  if (!m) return null;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  if (m[7]) t = Date.parse(parisFmt.format(new Date(t)).replace(' ', 'T') + ':00Z');
  return { t, day: !m[4] };
}
const icsDay = t => new Date(t).toISOString().slice(0, 10);
const icsOut = (t, day) => (day ? { date: icsDay(t) } : { dateTime: new Date(t).toISOString().slice(0, 19) });
function icsStamp(t, day) {
  if (day) return icsDay(t).replace(/-/g, '');
  let u = t; // heure de Paris -> UTC, comme les identifiants d'occurrence de Google
  for (let i = 0; i < 2; i++) u = t - (Date.parse(parisFmt.format(new Date(u)).replace(' ', 'T') + ':00Z') - u);
  return new Date(u).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
}
function icsRepeat(rule, start, last) {
  const r = {}; rule.split(';').forEach(x => { const [k, v] = x.split('='); r[k] = v; });
  if (r.FREQ !== 'DAILY' && r.FREQ !== 'WEEKLY') return [start];
  const step = +r.INTERVAL || 1, codes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const days = r.BYDAY ? r.BYDAY.split(',').map(d => codes.indexOf(d.slice(-2))) : [new Date(start).getUTCDay()];
  const until = r.UNTIL ? icsWhen(r.UNTIL).t + (r.UNTIL.length === 8 ? 86399999 : 0) : Infinity;
  const count = +r.COUNT || Infinity, out = [], D = 86400000;
  const monday = start - ((new Date(start).getUTCDay() + 6) % 7) * D;
  for (let t = start, n = 0, i = 0; i < 4000 && n < count && t <= until && t <= last; i++, t += D) {
    const ok = r.FREQ === 'DAILY'
      ? Math.round((t - start) / D) % step === 0 && (!r.BYDAY || days.includes(new Date(t).getUTCDay()))
      : days.includes(new Date(t).getUTCDay()) && Math.floor((t - monday) / (7 * D)) % step === 0;
    if (ok) { out.push(t); n++; }
  }
  return out;
}
function icsEvents(txt, from, to) {
  const lines = txt.replace(/\r/g, '').replace(/\n[ \t]/g, '').split('\n');
  const evs = []; let cur = null, sub = 0;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') { cur = { ex: [] }; sub = 0; continue; }
    if (!cur) continue;
    if (l === 'END:VEVENT') { evs.push(cur); cur = null; continue; }
    if (l.startsWith('BEGIN:')) { sub++; continue; }
    if (l.startsWith('END:')) { sub--; continue; }
    const i = l.indexOf(':'); if (sub || i < 0) continue;
    const name = l.slice(0, i).split(';')[0], v = l.slice(i + 1);
    if (name === 'EXDATE') v.split(',').forEach(x => { const w = icsWhen(x); if (w) cur.ex.push(w.t); });
    else cur[name] = v;
  }
  const moved = new Set(evs.filter(e => e['RECURRENCE-ID']).map(e => e.UID + '|' + (icsWhen(e['RECURRENCE-ID']) || {}).t));
  const out = [], last = Date.parse(to + 'T23:59:59Z');
  for (const e of evs) {
    const a = icsWhen(e.DTSTART); if (!a || !e.UID) continue;
    const dur = ((icsWhen(e.DTEND) || {}).t || a.t + (a.day ? 86400000 : 0)) - a.t;
    const id = e.UID.replace(/@google\.com$/, '');
    const rid = e['RECURRENCE-ID'] && icsWhen(e['RECURRENCE-ID']);
    const starts = e.RRULE && !rid ? icsRepeat(e.RRULE, a.t, last) : [a.t];
    for (const s of starts) {
      if (e.RRULE && !rid && (e.ex.includes(s) || moved.has(e.UID + '|' + s))) continue;
      const end = s + dur;
      if (icsDay(s) > to || icsDay(Math.max(s, end - 1)) < from) continue;
      out.push({
        id: rid ? id + '_' + icsStamp(rid.t, rid.day) : e.RRULE ? id + '_' + icsStamp(s, a.day) : id,
        summary: icsText(e.SUMMARY), description: icsText(e.DESCRIPTION), status: String(e.STATUS || '').toLowerCase(),
        start: icsOut(s, a.day), end: icsOut(end, a.day)
      });
    }
  }
  return out.sort((x, y) => String(x.start.dateTime || x.start.date).localeCompare(String(y.start.dateTime || y.start.date)));
}

/* ---------- Agenda Google (adresse secrète iCal) et copie vers Google Drive ---------- */
const ICAL_RE = /^https:\/\/calendar\.google\.com\/calendar\/ical\/[^/?#\s]+\/private-[0-9a-f]+\/basic\.ics$/;
const secretFile = () => path.join(app.getPath('userData'), 'agenda.bin');
function icalUrl() {
  try {
    const b = fs.readFileSync(secretFile());
    return b[0] === 1 ? safeStorage.decryptString(b.subarray(1)) : b.subarray(1).toString('utf8');
  } catch (e) { return ''; }
}
function icalSave(url) {
  const enc = safeStorage.isEncryptionAvailable();
  fs.writeFileSync(secretFile(), Buffer.concat([Buffer.from([enc ? 1 : 0]), enc ? safeStorage.encryptString(url) : Buffer.from(url, 'utf8')]));
}
// Fichier exporté depuis Google Agenda (.ics, ou .zip qui en contient) : gardé en mémoire le temps de l'import.
let fileText = '';
function readExport(file) {
  const b = fs.readFileSync(file);
  if (b.length > 50e6) throw new Error('trop gros');
  if (b.readUInt32LE(0) !== 0x04034b50) return b.toString('utf8');
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  let p = b.readUInt32LE(end + 16), out = '';
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nameLen = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
    if (!/\.ics$/i.test(name)) continue;
    const start = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
    const raw = b.subarray(start, start + size);
    out += (method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: 50e6 }) : raw).toString('utf8') + '\n';
  }
  return out;
}
function setupExtraIpc() {
  ipcMain.handle('cockpit:open', (_e, change) => openCockpit(!!change));
  ipcMain.handle('agenda:status', () => { fileText = ''; return { set: !!icalUrl() }; });
  ipcMain.handle('agenda:file', async () => {
    const r = await dialog.showOpenDialog(BrowserWindow.getAllWindows()[0], { title: 'Fichier exporté depuis Google Agenda', properties: ['openFile'], filters: [{ name: 'Agenda (.zip, .ics)', extensions: ['zip', 'ics'] }] });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    try {
      const t = readExport(r.filePaths[0]);
      if (!t.includes('BEGIN:VCALENDAR')) return { error: "Ce fichier ne contient pas d'agenda." };
      fileText = t; return { ok: true, name: path.basename(r.filePaths[0]) };
    } catch (e) { return { error: 'Fichier illisible.' }; }
  });
  ipcMain.handle('agenda:set', (_e, url) => {
    url = String(url || '').trim();
    fileText = '';
    if (!ICAL_RE.test(url)) return { error: "Ce n'est pas une adresse secrète au format iCal de Google Agenda." };
    icalSave(url); return { ok: true };
  });
  ipcMain.handle('agenda:events', async (_e, from, to) => {
    const range = [String(from).slice(0, 10), String(to).slice(0, 10)];
    if (fileText) return { events: icsEvents(fileText, ...range) };
    const url = icalUrl();
    if (!url) return { error: "Choisissez d'abord le fichier exporté depuis Google Agenda" };
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) return { error: 'Google a répondu ' + res.status + ' : vérifiez l\'adresse' };
      const txt = await res.text();
      if (!txt.includes('BEGIN:VCALENDAR')) return { error: 'Réponse inattendue de Google' };
      return { events: icsEvents(txt, ...range) };
    } catch (e) { return { error: 'Connexion à Google impossible' }; }
  });
  ipcMain.handle('backup:drive', async (_e, filename, text) => {
    const memo = path.join(app.getPath('userData'), 'dossier-drive.txt');
    let dir = ''; try { dir = fs.readFileSync(memo, 'utf8'); } catch (e) { /* première fois */ }
    if (!dir || !fs.existsSync(dir)) {
      const r = await dialog.showOpenDialog(BrowserWindow.getAllWindows()[0], { title: 'Choisissez un dossier de votre Google Drive', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths[0]) return { canceled: true };
      dir = r.filePaths[0];
    }
    try {
      const p = uniquePath(dir, safeFileName(filename));
      fs.writeFileSync(p, String(text), 'utf8'); fs.writeFileSync(memo, dir, 'utf8');
      return { path: p };
    } catch (e) { return { error: 'Écriture impossible dans ce dossier' }; }
  });
}

/* ---------- Cockpit formateur : un fichier .html gardé sur le PC, jamais inclus dans le logiciel ---------- */
const OPENABLE = /\.(pptx?|ppsx?|docx?|xlsx?|pdf|odt|odp|ods|mp4|mp3|png|jpe?g|txt)$/i;
let cockpitWin = null;
function openLink(url) {
  if (/^https:\/\//i.test(url)) { shell.openExternal(url); return; }
  if (!url.startsWith('file:')) return;
  try {
    const p = fileURLToPath(url.split('#')[0].split('?')[0]);
    if (!OPENABLE.test(p)) return;
    if (!fs.existsSync(p)) { dialog.showErrorBox('JH Formation', 'Fichier introuvable :\n' + p); return; }
    shell.openPath(p);
  } catch (e) { /* lien illisible : on ne fait rien */ }
}
async function openCockpit(change) {
  const memo = path.join(app.getPath('userData'), 'cockpit.txt');
  let file = ''; try { file = fs.readFileSync(memo, 'utf8'); } catch (e) { /* première fois */ }
  if (change || !file || !fs.existsSync(file)) {
    const r = await dialog.showOpenDialog(BrowserWindow.getAllWindows()[0], { title: 'Choisissez « Cockpit formateur CSE.html »', properties: ['openFile'], filters: [{ name: 'Page web', extensions: ['html', 'htm'] }] });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    file = r.filePaths[0]; fs.writeFileSync(memo, file, 'utf8');
    if (cockpitWin) cockpitWin.destroy();
    cockpitWin = null;
  }
  if (cockpitWin) { cockpitWin.focus(); return { ok: true }; }
  const win = new BrowserWindow({ width: 1200, height: 820, title: 'Cockpit formateur', icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => { openLink(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { e.preventDefault(); openLink(url); });
  win.on('closed', () => { if (cockpitWin === win) cockpitWin = null; });
  cockpitWin = win;
  win.loadFile(file);
  return { ok: true };
}

/* ---------- Quiz (QCM projetés, réponses sur téléphone) ---------- */
let quizWin = null;
const quizFile = () => path.join(app.getPath('userData'), 'quiz.json');
function openQuiz() {
  if (quizWin) { quizWin.focus(); return true; }
  const win = new BrowserWindow({ width: 1280, height: 860, title: 'Quiz JHFormation', icon: path.join(__dirname, 'icon.png'), backgroundColor: '#25112f', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, backgroundThrottling: false } });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('closed', () => { if (quizWin === win) quizWin = null; });
  quizWin = win;
  win.loadFile(path.join(__dirname, 'app', 'quiz.html'));
  return true;
}
function quizValid(z) {
  return z && typeof z.id === 'string' && typeof z.titre === 'string' && Array.isArray(z.questions) && z.questions.every(q =>
    q && typeof q.q === 'string' && Array.isArray(q.c) && q.c.length >= 2 && q.c.length <= 4 && q.c.every(c => typeof c === 'string') && Array.isArray(q.ok) && typeof q.t === 'number');
}
async function quizImport() {
  const r = await dialog.showOpenDialog(quizWin || undefined, { title: 'Choisissez « Mes QCM JHFormation.json »', properties: ['openFile'], filters: [{ name: 'QCM', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  let list;
  try { const d = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); list = d.type === 'jhf-quiz' && d.quiz; } catch (e) { list = null; }
  if (!Array.isArray(list) || !list.every(quizValid)) return { error: "Ce fichier n'est pas un fichier de QCM JHFormation." };
  let manquantes = 0;
  for (const z of list) for (const q of z.questions) {
    if (!q.img || /^data:image\//.test(q.img)) continue;
    // Les images reprises de Kahoot sont copiées sur le PC, pour rester disponibles après résiliation.
    try {
      if (!/^https:\/\/media\.kahoot\.it\/[\w-]+$/.test(q.img)) throw new Error('adresse');
      const res = await fetch(q.img, { signal: AbortSignal.timeout(20000) });
      const type = String(res.headers.get('content-type') || '').split(';')[0];
      if (!res.ok || !/^image\/(png|jpeg|gif|webp)$/.test(type)) throw new Error('image');
      q.img = 'data:' + type + ';base64,' + Buffer.from(await res.arrayBuffer()).toString('base64');
    } catch (e) { delete q.img; manquantes++; }
  }
  return { quiz: list, manquantes };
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
      title: 'JHFormation', message: 'Une nouvelle version (' + i.version + ') est prête.', detail: 'Vos données ne sont pas touchées. Vous pouvez aussi la laisser s\'installer à la prochaine fermeture.' });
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
  ipcMain.handle('quiz:open', () => openQuiz());
  ipcMain.handle('quiz:load', () => { if (!fs.existsSync(quizFile())) return null; return JSON.parse(fs.readFileSync(quizFile(), 'utf8')); });
  ipcMain.handle('quiz:save', (_e, d) => {
    if (!d || !Array.isArray(d.quiz) || !Array.isArray(d.resultats)) throw new Error('Données de quiz invalides.');
    const tmp = quizFile() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(d), 'utf8'); fs.renameSync(tmp, quizFile());
    return true;
  });
  ipcMain.handle('quiz:import', () => quizImport());
  ipcMain.handle('quiz:export', (_e, q) => {
    const p = uniquePath(DIR_DOCS, 'Mes QCM JHFormation.json');
    fs.writeFileSync(p, JSON.stringify({ type: 'jhf-quiz', version: 1, quiz: q }), 'utf8');
    shell.showItemInFolder(p);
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
    width: 1280, height: 860, minWidth: 900, minHeight: 600, title: 'JHFormation',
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
    catch (e) { dialog.showErrorBox('JHFormation', 'Impossible de préparer le dossier de données :\n' + e.message); app.quit(); return; }
    setupIpc();
    setupExtraIpc();
    updInit();
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Fichier', submenu: [
        { label: 'Ouvrir le dossier de données', click: () => shell.openPath(ROOT) },
        { label: 'Rechercher une mise à jour', click: async () => { await updCheck(); const w = BrowserWindow.getAllWindows()[0]; dialog.showMessageBox(w || undefined, { type: 'info', title: 'JHFormation', message: 'Version ' + app.getVersion(), detail: upd.msg || 'Aucune information.' }); } },
        { type: 'separator' }, { role: 'quit', label: 'Quitter' }] },
      { label: 'Affichage', submenu: [{ role: 'reload', label: 'Actualiser' }, { role: 'zoomIn', label: 'Agrandir' }, { role: 'zoomOut', label: 'Réduire' }, { role: 'resetZoom', label: 'Taille normale' }, { role: 'togglefullscreen', label: 'Plein écran' }] }
    ]));
    createWindow();
    // fermer la fenêtre principale ferme aussi le cockpit
    BrowserWindow.getAllWindows()[0].on('closed', () => { if (cockpitWin) cockpitWin.destroy(); });
  });
  app.on('before-quit', flush);
  app.on('window-all-closed', () => { flush(); app.quit(); });
}
