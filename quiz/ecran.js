(function () {
  'use strict';
  var api = window.jhIpc.quiz;
  var m = document.getElementById('m');
  var PAGE = window.JHF_PAGE || 'https://hurtault.github.io/jhformation/';
  var data = { quiz: [], resultats: [] }, jeu = null, message = '';
  function h(t, a) {
    var e = document.createElement(t);
    for (var x in a || {}) {
      if (a[x] == null || a[x] === false) continue;
      if (x.slice(0, 2) === 'on') e[x] = a[x]; else if (x === 'value' || x === 'checked') e[x] = a[x]; else e.setAttribute(x, a[x] === true ? '' : a[x]);
    }
    for (var i = 2; i < arguments.length; i++) [arguments[i]].flat(9).forEach(function (c) { if (c != null && c !== false) e.append(c); });
    return e;
  }
  function page() { m.textContent = ''; for (var i = 0; i < arguments.length; i++) [arguments[i]].flat(9).forEach(function (c) { if (c != null && c !== false) m.append(c); }); }
  function sauver() { return api.save(data).catch(function () { message = 'Enregistrement impossible sur ce PC.'; }); }
  var nq = function (n) { return n + (n > 1 ? ' questions' : ' question'); };

  /* ---------- Liste ---------- */
  function accueil() {
    jeu = null; window.scrollTo(0, 0);
    var dossiers = {};
    data.quiz.forEach(function (z) { var d = z.dossier || 'Sans dossier'; (dossiers[d] = dossiers[d] || []).push(z); });
    var chrono = h('input', { type: 'checkbox', id: 'chrono', checked: data.chrono !== false, onchange: function () { data.chrono = chrono.checked; sauver(); } });
    var rang = h('input', { type: 'checkbox', id: 'rang', checked: data.rang !== false, onchange: function () { data.rang = rang.checked; sauver(); } });
    page(
      h('div', { class: 'barre' }, h('h1', {}, 'Mes QCM'),
        h('button', { class: 'fin', onclick: function () { editer(null); } }, 'Nouveau QCM'),
        h('button', { class: 's', onclick: importer }, 'Importer des QCM'),
        h('button', { class: 's', onclick: function () { api.export(data.quiz); } }, 'Exporter'),
        h('button', { class: 's', onclick: resultats }, 'Résultats')),
      message ? h('div', { class: 'msg', role: 'status' }, message) : null,
      data.quiz.length ? h('div', { class: 'barre' }, h('label', {}, chrono, ' Avec chronomètre'), h('label', {}, rang, ' Afficher le classement')) : h('p', {}, 'Aucun QCM pour l’instant. Cliquez sur « Importer des QCM » et choisissez le fichier « Mes QCM JHFormation.json ».'),
      Object.keys(dossiers).sort().map(function (d) {
        return [h('h2', {}, d), h('div', { class: 'liste' }, dossiers[d].map(function (z) {
          return h('div', { class: 'ligne' }, h('div', { class: 't' }, z.titre, h('small', {}, nq(z.questions.length))),
            h('button', { onclick: function () { presenter(z); } }, 'Présenter'),
            h('button', { class: 's', onclick: function () { editer(z); } }, 'Modifier'));
        }))];
      }));
    message = '';
  }
  function importer() {
    api.import().then(function (r) {
      if (!r || r.canceled) return;
      if (r.error) { message = r.error; return accueil(); }
      var n = 0;
      r.quiz.forEach(function (z) {
        var i = data.quiz.findIndex(function (x) { return x.id === z.id; });
        if (i >= 0) data.quiz[i] = z; else data.quiz.push(z);
        n++;
      });
      message = n + ' QCM importés.' + (r.manquantes ? ' ' + r.manquantes + ' image(s) non récupérée(s) : ajoutez-les avec « Modifier ».' : '');
      sauver().then(accueil);
    });
  }

  /* ---------- Éditeur ---------- */
  function editer(original) {
    var z = original ? JSON.parse(JSON.stringify(original)) : { id: 'q' + JHF.alea(6), titre: '', dossier: '', questions: [] };
    if (!z.questions.length) z.questions.push({ q: '', c: ['', '', '', ''], ok: [], t: 30 });
    var err = '';
    function voir() {
      var y = window.scrollY;
      page(
        h('div', { class: 'barre' }, h('h1', {}, original ? 'Modifier le QCM' : 'Nouveau QCM'), h('button', { class: 'fin', onclick: valider }, 'Enregistrer'), h('button', { class: 's', onclick: accueil }, 'Annuler'),
          original ? h('button', { class: 'x', onclick: function (e) { if (e.target.dataset.sur) { data.quiz = data.quiz.filter(function (x) { return x.id !== z.id; }); sauver().then(accueil); } else { e.target.dataset.sur = '1'; e.target.textContent = 'Confirmer la suppression'; } } }, 'Supprimer ce QCM') : null),
        err ? h('div', { class: 'msg', role: 'alert' }, err) : null,
        h('label', {}, 'Titre', h('input', { type: 'text', value: z.titre, oninput: function (e) { z.titre = e.target.value; } })),
        h('label', {}, 'Dossier', h('input', { type: 'text', value: z.dossier || '', oninput: function (e) { z.dossier = e.target.value; } })),
        z.questions.map(function (q, i) {
          while (q.c.length < 4) q.c.push('');
          var fichier = h('input', { type: 'file', accept: 'image/*', onchange: function () {
            var f = fichier.files[0]; if (!f) return;
            var r = new FileReader(); r.onload = function () { q.img = r.result; voir(); }; r.readAsDataURL(f);
          } });
          return h('div', { class: 'q' },
            h('div', { class: 'barre' }, h('b', {}, 'Question ' + (i + 1)), h('label', { class: 'fin' }, 'Secondes ', h('input', { type: 'number', min: '5', max: '240', value: q.t, style: 'width:90px', oninput: function (e) { q.t = +e.target.value || 30; } })),
              h('label', {}, h('input', { type: 'checkbox', checked: !!q.x2, onchange: function (e) { q.x2 = e.target.checked; } }), ' Compte double'),
              h('button', { class: 'x', onclick: function () { z.questions.splice(i, 1); voir(); } }, 'Retirer')),
            h('textarea', { rows: '2', 'aria-label': 'Question', value: null, oninput: function (e) { q.q = e.target.value; } }, q.q),
            q.c.map(function (txt, j) {
              return h('div', { class: 'rep' }, h('input', { type: 'checkbox', checked: q.ok.indexOf(j) >= 0, title: 'Bonne réponse', 'aria-label': 'Bonne réponse ' + 'ABCD'[j], onchange: function (e) { q.ok = q.ok.filter(function (x) { return x !== j; }); if (e.target.checked) q.ok.push(j); } }), h('b', {}, 'ABCD'[j]),
                h('input', { type: 'text', value: txt, 'aria-label': 'Réponse ' + 'ABCD'[j], oninput: function (e) { q.c[j] = e.target.value; } }));
            }),
            q.img ? h('div', { class: 'barre' }, h('img', { src: q.img, alt: 'Illustration', style: 'max-height:140px;background:#fff' }), h('button', { class: 'x', onclick: function () { delete q.img; voir(); } }, 'Retirer l’image')) : h('label', {}, 'Image (facultatif) ', fichier));
        }),
        h('div', { class: 'barre' }, h('button', { class: 's', onclick: function () { z.questions.push({ q: '', c: ['', '', '', ''], ok: [], t: 30 }); voir(); } }, 'Ajouter une question'), h('button', { onclick: valider }, 'Enregistrer')));
      window.scrollTo(0, y);
    }
    function valider() {
      var qs = [], faute = '';
      z.questions.forEach(function (q, i) {
        var c = [], ok = [];
        q.c.forEach(function (t, j) { if (t.trim()) { if (q.ok.indexOf(j) >= 0) ok.push(c.length); c.push(t.trim()); } });
        if (!q.q.trim() && !c.length) return;
        if (!faute && (!q.q.trim() || c.length < 2 || !ok.length)) faute = 'Question ' + (i + 1) + ' : il faut le texte, au moins 2 réponses et 1 bonne réponse cochée.';
        var o = { q: q.q.trim(), c: c, ok: ok, t: Math.min(240, Math.max(5, q.t || 30)) }; if (q.img) o.img = q.img; if (q.x2) o.x2 = true; qs.push(o);
      });
      if (!z.titre.trim()) faute = 'Donnez un titre au QCM.';
      else if (!qs.length) faute = 'Ajoutez au moins une question.';
      if (faute) { err = faute; voir(); window.scrollTo(0, 0); return; }
      z.titre = z.titre.trim(); z.dossier = (z.dossier || '').trim(); z.questions = qs;
      var i = data.quiz.findIndex(function (x) { return x.id === z.id; });
      if (i >= 0) data.quiz[i] = z; else data.quiz.push(z);
      message = 'QCM enregistré.'; sauver().then(accueil);
    }
    window.scrollTo(0, 0); voir();
  }

  /* ---------- Présentation en direct ---------- */
  function presenter(z) {
    var g = jeu = { z: z, salle: JHF.alea(9), k: JHF.alea(16), relais: 0, ph: 'lobby', i: 0, j: {}, out: [], v: 0, lien: false, depuis: Date.now(), chrono: data.chrono !== false, rang: data.rang !== false };
    var cle, c, tic, dernier = 0;
    function url() { return PAGE + '#r=' + g.salle + '&k=' + g.k + '&b=' + g.relais; }
    function connecter() {
      if (c) c.fermer();
      g.depuis = Date.now();
      c = JHF.mqtt({ relais: g.relais, sujets: ['jhf/q/' + g.salle + '/p'],
        etat: function (v) { g.lien = v; if (v) diffuser(); voir(); },
        message: function (_s, o) { JHF.dechiffrer(cle, o).then(recevoir); } });
    }
    var ids = function () { return Object.keys(g.j); };
    var ques = function () { return z.questions[g.i]; };
    var repondu = function () { return ids().filter(function (p) { return g.j[p].rep[g.i] != null; }); };
    function classement() {
      return ids().map(function (p) { return { p: p, nom: g.j[p].nom, s: g.j[p].score, b: g.j[p].bons }; }).sort(function (a, b) { return b.s - a.s || b.b - a.b; });
    }
    function diffuser() {
      if (!c) return;
      g.v = Math.max(g.v + 1, Date.now());
      var s = { v: g.v, ph: g.ph, titre: z.titre, n: g.i + 1, tot: z.questions.length, qid: g.salle + g.i, in: ids(), out: g.out, got: [] };
      if (g.ph === 'q' || g.ph === 'r') { s.x2 = !!ques().x2; s.q = ques().q; s.c = ques().c; s.got = repondu(); }
      if (g.ph === 'r') s.ok = ques().ok;
      if (g.ph === 'r' || g.ph === 'end') {
        s.res = {};
        classement().forEach(function (x, n) { var e = g.j[x.p]; s.res[x.p] = { s: e.score, b: e.bons, g: e.gain, rank: g.rang ? n + 1 : 0 }; });
      }
      JHF.chiffrer(cle, s).then(function (o) { c.publier('jhf/q/' + g.salle + '/h', o, true); });
    }
    function recevoir(o) {
      if (jeu !== g || !o || typeof o.pid !== 'string' || !/^[\w-]{6,20}$/.test(o.pid) || g.out.indexOf(o.pid) >= 0) return;
      if (o.t === 'join' && typeof o.nom === 'string') {
        if (!g.j[o.pid] && ids().length < 60 && g.ph !== 'end') { g.j[o.pid] = { nom: o.nom.trim().slice(0, 40) || 'Sans nom', score: 0, bons: 0, gain: 0, rep: [] }; voir(); }
        diffuser();
      } else if (o.t === 'rep' && g.ph === 'q' && g.j[o.pid] && o.qid === g.salle + g.i && Number.isInteger(o.i) && o.i >= 0 && o.i < ques().c.length) {
        var e = g.j[o.pid];
        if (e.rep[g.i] == null) { e.rep[g.i] = o.i; e.quand = Date.now(); }
        diffuser();
        if (repondu().length === ids().length) corriger(); else voir();
      }
    }
    function lancer() { g.vue = ''; g.ph = 'q'; g.debut = Date.now(); ids().forEach(function (p) { g.j[p].gain = 0; }); diffuser(); voir(); }
    function corriger() {
      if (g.ph !== 'q') return;
      var q = ques();
      g.avant = {}; classement().forEach(function (x, n) { g.avant[x.p] = n; });
      ids().forEach(function (p) {
        var e = g.j[p], juste = e.rep[g.i] != null && q.ok.indexOf(e.rep[g.i]) >= 0;
        e.gain = juste ? (g.chrono ? Math.round(1000 - 500 * Math.min(1, (e.quand - g.debut) / (q.t * 1000))) : 1000) : 0;
        if (q.x2) e.gain *= 2;
        e.score += e.gain; if (juste) e.bons++;
      });
      g.ph = 'r'; diffuser(); voir();
    }
    function suivant() { if (g.i + 1 < z.questions.length) { g.i++; lancer(); } else terminer(); }
    function terminer() {
      g.ph = 'end'; diffuser();
      var posees = z.questions.length;
      if (ids().length) {
        g.fiche = { id: g.salle, date: new Date().toISOString(), titre: z.titre, total: posees,
          questions: z.questions.map(function (q, i) { var n = repondu_(i); return { q: q.q, reussite: n }; }),
          lignes: classement().map(function (x) { var e = g.j[x.p]; return { nom: x.nom, bons: x.b, score: x.s, reponses: z.questions.map(function (q, i) { return e.rep[i] == null ? '' : 'ABCD'[e.rep[i]] + (q.ok.indexOf(e.rep[i]) >= 0 ? ' (juste)' : ' (faux)'); }) }; }) };
        data.resultats.unshift(g.fiche); data.resultats = data.resultats.slice(0, 200); sauver();
      }
      voir();
    }
    function repondu_(i) { var t = ids(); return t.length ? Math.round(100 * t.filter(function (p) { return z.questions[i].ok.indexOf(g.j[p].rep[i]) >= 0; }).length / t.length) : 0; }
    function quitter() {
      clearInterval(tic);
      document.querySelectorAll('.confettis').forEach(function (e) { e.remove(); });
      if (c) { c.publier('jhf/q/' + g.salle + '/h', new Uint8Array(0), true); var x = c; setTimeout(function () { x.fermer(); }, 300); }
      accueil();
    }
    function boutonQuitter() {
      return h('button', { class: 's fin', onclick: function (e) { if (g.ph === 'end' || !ids().length || e.target.dataset.sur) quitter(); else { e.target.dataset.sur = '1'; e.target.textContent = 'Confirmer : arrêter le quiz'; } } }, g.ph === 'end' ? 'Fermer' : 'Arrêter');
    }
    function reste() { return Math.max(0, Math.ceil(ques().t - (Date.now() - g.debut) / 1000)); }
    function voir() {
      if (jeu !== g) return;
      var tete = h('div', { class: 'barre' }, h('p', {}, z.titre + (g.ph === 'q' || g.ph === 'r' ? ' · question ' + (g.i + 1) + ' sur ' + z.questions.length : '')), boutonQuitter());
      var coupure = g.lien ? null : h('div', { class: 'msg', role: 'status' }, 'Connexion au relais en cours… Vérifiez la connexion Internet de ce PC.');
      if (g.ph === 'lobby') {
        var qr = h('div', { class: 'qr' });
        if (g.lien) { var code = qrcode(0, 'M'); code.addData(url()); code.make(); qr.innerHTML = code.createSvgTag({ scalable: true, margin: 0 }); }
        var nb = ids().length;
        page(tete, coupure, h('h1', {}, 'Scannez le QR code avec votre téléphone'),
          h('div', { class: 'salle' }, qr, h('div', { style: 'flex:1;min-width:280px;display:flex;flex-direction:column;gap:14px' },
            h('div', { class: 'barre' }, h('b', {}, nb + (nb > 1 ? ' inscrits' : ' inscrit')), h('button', { class: 'fin', disabled: !nb, onclick: lancer }, 'Démarrer le quiz')),
            h('div', { class: 'noms' }, ids().map(function (p) { return h('button', { title: 'Retirer', onclick: function () { delete g.j[p]; g.out.push(p); diffuser(); voir(); } }, g.j[p].nom); })),
            nb ? h('p', {}, 'Cliquez sur un nom pour le retirer.') : null)));
        return;
      }
      if (g.ph === 'r' && g.vue === 'cl') return voirClassement(tete, coupure);
      if (g.ph === 'q' || g.ph === 'r') {
        var q = ques(), corr = g.ph === 'r', dernier = g.i + 1 >= z.questions.length;
        page(tete, coupure, q.x2 ? h('div', { class: 'double' + (!corr && neuf('x2' + g.i) ? ' anim' : '') }, 'Points doublés ×2') : null,
          h('div', { class: 'question' }, q.q), corr ? barres(q) : q.img ? h('img', { class: 'illu', src: q.img, alt: 'Illustration de la question' }) : null,
          h('div', { class: 'choix' }, q.c.map(function (t, j) {
            return h('div', { class: 'c' + j + (corr ? (q.ok.indexOf(j) >= 0 ? ' juste' : ' faux') : '') }, h('b', {}, 'ABCD'[j]), h('span', {}, t), corr && q.ok.indexOf(j) >= 0 ? h('span', { class: 'n' }, '✓') : null);
          })),
          h('div', { class: 'barre' }, h('div', { class: 'chiffres' }, h('span', {}, repondu().length + ' / ' + ids().length + ' réponses'), !corr && g.chrono ? h('span', { id: 'reste' }, reste() + ' s') : null),
            !corr ? h('button', { class: 'fin', onclick: corriger }, 'Afficher la correction')
              : g.rang && !dernier ? h('button', { class: 'fin', onclick: function () { g.vue = 'cl'; voir(); } }, 'Voir le classement')
              : h('button', { class: 'fin', onclick: suivant }, dernier ? (g.rang ? 'Voir le podium' : 'Voir les résultats') : 'Question suivante')));
        return;
      }
      if (g.rang && g.fiche && g.vue !== 'tab') return voirPodium(tete);
      page(tete, h('h1', {}, 'Quiz terminé'), g.fiche ? tableau(g.fiche, g.rang) : h('p', {}, 'Aucun participant.'),
        g.fiche ? h('div', { class: 'barre' }, h('button', { onclick: function () { csv(g.fiche); } }, 'Enregistrer en fichier Excel (CSV)')) : null);
    }
    /* Une animation ne joue qu'une fois : un nouvel affichage (reconnexion, arrivée tardive) montre l'état final. */
    function neuf(cle_) { g.joue = g.joue || {}; if (g.joue[cle_]) return false; g.joue[cle_] = 1; return true; }
    var calme = function () { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; };
    function barres(q) {
      var n = q.c.map(function (_t, j) { return ids().filter(function (p) { return g.j[p].rep[g.i] === j; }).length; });
      var max = Math.max.apply(null, n.concat(1));
      return h('div', { class: 'barres' + (neuf('b' + g.i) ? ' anim' : '') }, n.map(function (v, j) {
        var juste = q.ok.indexOf(j) >= 0;
        return h('div', { class: juste ? '' : 'faux' }, h('strong', {}, String(v)), h('i', { class: 'c' + j, style: 'height:' + Math.max(6, Math.round(130 * v / max)) + 'px' }), h('span', {}, 'ABCD'[j] + (juste ? ' ✓' : '')));
      }));
    }
    function compter(el, de, a) {
      if (calme() || de === a) { el.textContent = a; return; }
      var t0 = null;
      el.textContent = de;
      requestAnimationFrame(function pas(t) {
        if (t0 === null) t0 = t;
        var x = Math.min(1, Math.max(0, (t - t0 - 500) / 900));
        el.textContent = Math.round(de + (a - de) * x);
        if (x < 1) requestAnimationFrame(pas);
      });
    }
    function voirClassement(tete, coupure) {
      var anime = neuf('cl' + g.i);
      page(tete, coupure, h('h1', { class: 'centre' }, 'Classement'),
        h('ol', { class: 'rangs' + (anime ? ' anim' : '') }, classement().slice(0, 5).map(function (x, n) {
          var e = g.j[x.p], avant = g.avant && g.avant[x.p] != null ? g.avant[x.p] : n, monte = avant - n;
          var points = h('b', {}, String(x.s));
          if (anime) compter(points, x.s - e.gain, x.s);
          return h('li', { style: '--d:' + Math.max(-4, Math.min(4, monte)) }, h('em', {}, String(n + 1)), h('span', {}, x.nom),
            monte > 0 ? h('small', { class: 'monte' }, '▲ ' + monte) : null, e.gain ? h('small', {}, '+' + e.gain) : null, points);
        })),
        h('div', { class: 'barre' }, h('button', { class: 'fin', onclick: suivant }, 'Question suivante')));
    }
    function voirPodium(tete) {
      var anime = neuf('podium'), top = classement().slice(0, 3);
      var marche = function (n) {
        var x = top[n];
        return x ? h('div', { class: 'm' + n }, h('div', { class: 'qui' }, h('strong', {}, x.nom), h('span', {}, x.s + ' points'), h('small', {}, x.b + ' / ' + z.questions.length + ' bonnes réponses')), h('div', { class: 'socle' }, String(n + 1))) : h('div', {});
      };
      page(tete, h('h1', { class: 'centre' }, 'Le podium'), h('div', { class: 'podium' + (anime ? ' anim' : '') }, marche(1), marche(0), marche(2)),
        h('div', { class: 'barre' }, h('button', { class: 'fin', onclick: function () { g.vue = 'tab'; voir(); } }, 'Voir tous les résultats')));
      if (anime && !calme()) confettis();
    }
    function confettis() {
      var couleurs = ['#f4b740', '#ff6b7d', '#5aa2ff', '#5fd08a', '#ffffff'];
      var boite = h('div', { class: 'confettis', 'aria-hidden': 'true' });
      for (var i = 0; i < 120; i++) boite.append(h('i', { style: 'left:' + Math.random() * 100 + '%;background:' + couleurs[i % 5] + ';animation-delay:' + (2.4 + Math.random() * 1.6) + 's;animation-duration:' + (2.5 + Math.random() * 2) + 's' }));
      document.body.append(boite);
      setTimeout(function () { boite.remove(); }, 9000);
    }
    tic = setInterval(function () {
      if (jeu !== g) return clearInterval(tic);
      if (!g.lien && g.ph === 'lobby' && !ids().length && Date.now() - g.depuis > 9000) { g.relais = (g.relais + 1) % JHF.RELAIS.length; connecter(); }
      if (g.ph === 'q' && g.chrono) { var r = reste(), e = document.getElementById('reste'); if (e) e.textContent = r + ' s'; if (!r) corriger(); }
      if (Date.now() - dernier > 4000) { dernier = Date.now(); if (g.lien) diffuser(); }
    }, 250);
    window.scrollTo(0, 0);
    JHF.cle(g.k).then(function (x) { cle = x; connecter(); voir(); });
  }

  /* ---------- Résultats ---------- */
  function tableau(f, rang) {
    return h('table', {}, h('tr', {}, rang ? h('th', {}, 'Rang') : null, h('th', {}, 'Nom'), h('th', {}, 'Bonnes réponses'), h('th', {}, 'Réussite'), rang ? h('th', {}, 'Points') : null),
      (rang ? f.lignes : f.lignes.slice().sort(function (a, b) { return a.nom.localeCompare(b.nom); })).map(function (l, i) {
        return h('tr', {}, rang ? h('td', {}, String(i + 1)) : null, h('td', {}, l.nom), h('td', {}, l.bons + ' / ' + f.total), h('td', {}, Math.round(100 * l.bons / f.total) + ' %'), rang ? h('td', {}, String(l.score)) : null);
      }));
  }
  function csv(f) {
    var cel = function (v) { v = String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var L = [['QCM', f.titre], ['Date', new Date(f.date).toLocaleString('fr-FR')], [], ['Nom', 'Bonnes réponses', 'Total', 'Réussite %'].concat(f.questions.map(function (q, i) { return 'Q' + (i + 1); }))];
    f.lignes.forEach(function (l) { L.push([l.nom, l.bons, f.total, Math.round(100 * l.bons / f.total)].concat(l.reponses)); });
    L.push([], ['Question', 'Énoncé', 'Réussite du groupe %']);
    f.questions.forEach(function (q, i) { L.push(['Q' + (i + 1), q.q, q.reussite]); });
    window.jhIpc.save('Quiz ' + f.titre + ' ' + f.date.slice(0, 10) + '.csv', '\ufeff' + L.map(function (l) { return l.map(cel).join(';'); }).join('\r\n'));
  }
  function resultats() {
    page(h('div', { class: 'barre' }, h('h1', {}, 'Résultats'), h('button', { class: 's fin', onclick: accueil }, 'Retour')),
      data.resultats.length ? data.resultats.map(function (f) {
        return h('details', {}, h('summary', {}, new Date(f.date).toLocaleDateString('fr-FR') + ' — ' + f.titre + ' (' + f.lignes.length + ' participants)'), tableau(f, false),
          h('div', { class: 'barre' }, h('button', { class: 's', onclick: function () { csv(f); } }, 'Enregistrer en CSV'),
            h('button', { class: 'x', onclick: function (e) { if (e.target.dataset.sur) { data.resultats = data.resultats.filter(function (x) { return x !== f; }); sauver().then(resultats); } else { e.target.dataset.sur = '1'; e.target.textContent = 'Confirmer la suppression'; } } }, 'Supprimer')));
      }) : h('p', {}, 'Les résultats s’enregistrent ici à la fin de chaque quiz.'));
  }

  api.load().then(function (d) {
    if (d) { data = d; data.quiz = data.quiz || []; data.resultats = data.resultats || []; }
    accueil();
  }).catch(function () { page(h('div', { class: 'msg', role: 'alert' }, 'Le fichier des QCM est illisible. Il n’a pas été modifié.')); });
})();
