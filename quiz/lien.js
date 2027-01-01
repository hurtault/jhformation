'use strict';
/* Liaison écran ↔ téléphones : petit client MQTT (relais public gratuit) et messages chiffrés (AES-GCM).
   La clé reste dans le QR code (après le #) : le relais ne voit que des données illisibles. */
var JHF = (function () {
  var RELAIS = (window.JHF_RELAIS) || ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  var te = new TextEncoder(), td = new TextDecoder();
  function str(s) { var b = te.encode(s); return [b.length >> 8, b.length & 255].concat(Array.from(b)); }
  function paquet(type, corps) {
    var n = corps.length, l = [];
    do { var d = n % 128; n = Math.floor(n / 128); l.push(n ? d | 128 : d); } while (n);
    var out = new Uint8Array(1 + l.length + corps.length);
    out[0] = type; out.set(l, 1); out.set(corps, 1 + l.length); return out;
  }
  /* o : {relais, sujets:[], message(sujet, octets), etat(connecte)} */
  function mqtt(o) {
    var ws, tampon = new Uint8Array(0), ping, attente, ferme = false, ok = false;
    function ouvrir() {
      tampon = new Uint8Array(0);
      try { ws = new WebSocket(RELAIS[o.relais], 'mqtt'); } catch (e) { return relancer(); }
      ws.binaryType = 'arraybuffer';
      var delai = setTimeout(function () { if (!ok) ws.close(); }, 8000);
      ws.onopen = function () {
        var id = 'jhf' + Math.random().toString(36).slice(2, 12);
        ws.send(paquet(0x10, str('MQTT').concat([4, 2, 0, 45], str(id))));
      };
      ws.onmessage = function (ev) {
        var a = new Uint8Array(ev.data), t = new Uint8Array(tampon.length + a.length);
        t.set(tampon); t.set(a, tampon.length); tampon = t;
        for (;;) {
          var i = 1, n = 0, m = 1, o2;
          if (tampon.length < 2) return;
          do { if (i >= tampon.length) return; o2 = tampon[i++]; n += (o2 & 127) * m; m *= 128; } while (o2 & 128);
          if (tampon.length < i + n) return;
          var type = tampon[0] >> 4, corps = tampon.slice(i, i + n), qos = (tampon[0] >> 1) & 3;
          tampon = tampon.slice(i + n);
          if (type === 2 && corps[1] === 0) {
            clearTimeout(delai); ok = true;
            var s = [0, 1]; o.sujets.forEach(function (x) { s = s.concat(str(x), [0]); });
            ws.send(paquet(0x82, s));
            clearInterval(ping); ping = setInterval(function () { if (ws.readyState === 1) ws.send(new Uint8Array([0xC0, 0])); }, 20000);
          } else if (type === 9) { o.etat(true); }
          else if (type === 3) {
            var lt = (corps[0] << 8) | corps[1];
            o.message(td.decode(corps.slice(2, 2 + lt)), corps.slice(2 + lt + (qos ? 2 : 0)));
          }
        }
      };
      ws.onclose = function () { clearTimeout(delai); clearInterval(ping); ok = false; if (!ferme) { o.etat(false); relancer(); } };
    }
    function relancer() { clearTimeout(attente); if (!ferme) attente = setTimeout(ouvrir, 1500); }
    ouvrir();
    return {
      publier: function (sujet, octets, garder) {
        if (!ok || ws.readyState !== 1) return false;
        var t = str(sujet), c = new Uint8Array(t.length + octets.length); c.set(t); c.set(octets, t.length);
        ws.send(paquet(garder ? 0x31 : 0x30, c)); return true;
      },
      fermer: function () { ferme = true; clearTimeout(attente); clearInterval(ping); if (ws) ws.close(); }
    };
  }
  var b64 = function (a) { return btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  var deb64 = function (s) { return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), function (c) { return c.charCodeAt(0); }); };
  function alea(n) { return b64(crypto.getRandomValues(new Uint8Array(n))); }
  function cle(k) { return crypto.subtle.importKey('raw', deb64(k), 'AES-GCM', false, ['encrypt', 'decrypt']); }
  function chiffrer(c, obj) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, c, te.encode(JSON.stringify(obj))).then(function (x) {
      var out = new Uint8Array(12 + x.byteLength); out.set(iv); out.set(new Uint8Array(x), 12); return out;
    });
  }
  function dechiffrer(c, a) {
    if (a.length < 29) return Promise.resolve(null);
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: a.slice(0, 12) }, c, a.slice(12)).then(function (x) { return JSON.parse(td.decode(x)); }).catch(function () { return null; });
  }
  return { RELAIS: RELAIS, mqtt: mqtt, alea: alea, cle: cle, chiffrer: chiffrer, dechiffrer: dechiffrer };
})();
