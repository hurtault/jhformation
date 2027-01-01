'use strict';
// Fabrique app/index.html à partir de l'application partagée : bibliothèques en local, stockage local, pas d'appel externe.
const fs = require('fs'), path = require('path');
const LOCAL = path.join(__dirname, 'index.src.html');
const SRC = process.env.SRC_HTML || (fs.existsSync(LOCAL) ? LOCAL : path.join(__dirname, '..', 'emargement', 'index.html'));
let html = fs.readFileSync(SRC, 'utf8');
const lib = p => fs.readFileSync(path.join(__dirname, 'node_modules', p), 'utf8').replace(/<\/script/gi, '<\\/script');
const tag = /<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/jspdf\/2\.5\.1\/jspdf\.umd\.min\.js"><\/script>/;
if (!tag.test(html)) throw new Error('Balise jsPDF introuvable');
html = html.replace(tag, () => '<script>' + lib('jspdf/dist/jspdf.umd.min.js') + '</script>\n<script>' + lib('qrcode-generator/dist/qrcode.js') + '</script>\n<script>' + fs.readFileSync(path.join(__dirname, 'shim.js'), 'utf8') + '</script>');
// La signature/cachet n'est jamais embarquée dans le logiciel : elle est importée par l'utilisateur et gardée dans ses données.
html = html.replace(/sign:\{d:'[^']*'/, "sign:{d:''");
if (!/sign:\{d:''/.test(html)) throw new Error('Signature embarquée non retirée : vérifier la fabrication');
html = html.replace(/<link[^>]+fonts\.(googleapis|gstatic)\.com[^>]*>\s*/g, '');
const csp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'\">";
html = html.replace(/<head>/i, m => m + '\n' + csp);
fs.mkdirSync(path.join(__dirname, 'app'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'app', 'index.html'), html);
// Quiz : écran à projeter (dans le logiciel) et page téléphone (publiée par GitHub Pages depuis docs/).
const q = f => fs.readFileSync(path.join(__dirname, 'quiz', f), 'utf8');
const js = s => () => '<script>' + s.replace(/<\/script/gi, '<\\/script') + '</script>';
fs.writeFileSync(path.join(__dirname, 'app', 'quiz.html'), q('ecran.src.html').replace('<script>/*QR*/</script>', js(fs.readFileSync(path.join(__dirname, 'node_modules', 'qrcode-generator/dist/qrcode.js'), 'utf8'))).replace('<script>/*LIEN*/</script>', js(q('lien.js'))).replace('<script>/*ECRAN*/</script>', js(q('ecran.js'))));
fs.mkdirSync(path.join(__dirname, 'docs'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'docs', 'index.html'), q('tel.src.html').replace('<script>/*LIEN*/</script>', js(q('lien.js'))));
console.log('app/index.html', (html.length / 1024).toFixed(0), 'Ko');
