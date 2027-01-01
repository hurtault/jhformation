/* Remplace la plateforme claude.ai par un stockage local (Documents\JH Formation). */
(function () {
  var ipc = window.jhIpc;
  if (!ipc) return;
  var cols = {}, subs = {};
  Object.keys(ipc.data || {}).forEach(function (c) { cols[c] = JSON.parse(JSON.stringify(ipc.data[c] || {})); subs[c] = []; });
  function snap(name) {
    var o = cols[name] || {};
    return { docs: Object.keys(o).map(function (id) { return { id: id, data: function () { return JSON.parse(JSON.stringify(o[id])); } }; }) };
  }
  function notify(name) { (subs[name] || []).slice().forEach(function (f) { try { f(snap(name)); } catch (e) { console.error(e); } }); }
  function parse(path) { var i = path.indexOf('/'); return [path.slice(0, i), path.slice(i + 1)]; }
  var db = {
    collection: function (name) {
      return { onSnapshot: function (ok) {
        if (!subs[name]) { subs[name] = []; cols[name] = cols[name] || {}; }
        subs[name].push(ok);
        setTimeout(function () { ok(snap(name)); }, 0);
        return function () { subs[name] = subs[name].filter(function (f) { return f !== ok; }); };
      } };
    },
    doc: function (path) {
      var p = parse(path), col = p[0], id = p[1];
      return {
        set: function (data) {
          var copy = JSON.parse(JSON.stringify(data));
          return ipc.set(col, id, copy).then(function () { (cols[col] = cols[col] || {})[id] = copy; notify(col); });
        },
        delete: function () {
          return ipc.del(col, id).then(function () { if (cols[col]) delete cols[col][id]; notify(col); });
        }
      };
    }
  };
  var dl = {
    save: function (o) {
      return ipc.save(o.filename, o.data);
    }
  };
  window.jhDesk = { relay: ipc.relay, openFolder: ipc.folder, update: ipc.upd, agenda: ipc.agenda, drive: ipc.drive, cockpit: ipc.cockpit, quiz: ipc.quiz };
  var mcp = { callTool: function (server, tool, input) {
    return ipc.agenda.events(input.startTime, input.endTime).then(function (r) {
      if (r.error) throw new Error(r.error);
      return { payload: r };
    });
  } };
  window.claude = { use: function (n) {
    if (n === 'db') return Promise.resolve(db);
    if (n === 'downloads') return Promise.resolve(dl);
    if (n === 'mcp') return Promise.resolve(mcp);
    return Promise.reject(new Error('Capacité indisponible : ' + n));
  } };
})();
