/* Procedural Documents app (no build step). Data comes from js/store.js (Supabase or local mode). */
(function () {
  'use strict';

  var PRINT_KEY = 'pdapp-print-draft';
  var ESCORT_COLOR = '#7c3aed';
  var NO_UNIT = { id: '', no: '', name: 'Across all units', color: ESCORT_COLOR };

  var app = document.getElementById('app');
  var C = null;          // PD content
  var S = null;          // session {email, isAdmin, local}
  var EMP = [];          // employees
  var ASG = [];          // role assignments
  var disposeView = null;
  var saveTimer = null;
  var savedEl = null;

  /* ------------------------------------------------------------------ helpers */
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var TBC = /\{\?(.+?)\?\}/g;
  function fmt(s, print) {
    return esc(s).replace(TBC, function (_, q) {
      return print
        ? '<span class="tbc-line">________<small> (to confirm: ' + q + ')</small></span>'
        : '<mark class="tbc" title="To confirm with the client">' + q + '</mark>';
    });
  }
  function plain(s) { return String(s || '').replace(TBC, function (_, q) { return '[' + q + ']'; }); }
  function safeUrl(u) { u = String(u || '').trim(); return /^(https?:|mailto:)/i.test(u) ? u : ''; }
  function safeImg(u) { u = String(u || ''); return /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(u) ? u : ''; }
  function uid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  function unit(id) { return id ? C.units.find(function (u) { return u.id === id; }) : NO_UNIT; }
  function role(id) { return C.roles.find(function (r) { return r.id === id; }); }
  function rolesOf(uId) { return C.roles.filter(function (r) { return (r.unit || '') === uId; }); }
  function crossRoles() { return rolesOf(''); }
  function unitStyle(u) { return u ? '--uc:' + esc(u.color) : ''; }
  function roleStyle(r) { return unitStyle(r && unit(r.unit)); }
  function unitLabel(u) { return !u ? 'No unit' : u.id ? 'Unit ' + u.no + ' · ' + u.name : u.name; }
  function unitShort(u) { return !u ? '' : u.id ? 'Unit ' + u.no : 'All units'; }
  function pct(n, d) { n = +n; d = +d; return d > 0 && isFinite(n) ? Math.round((n / d) * 1000) / 10 : null; }
  function fmtPct(v) { return v == null ? '–' : v + '%'; }
  function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  var SRC = { c: 'Confirmed', poc: 'From POC', p: 'Proposed' };
  function badge(src) { return src ? '<span class="badge ' + esc(src) + '" title="' + esc(srcTitle(src)) + '">' + esc(SRC[src] || src) + '</span>' : ''; }
  function srcTitle(s) {
    return s === 'c' ? 'Confirmed by the client / consultant' : s === 'poc' ? 'Taken from the GoodX POC documents' : 'Proposed — awaiting management approval';
  }
  function inFlows(rid) { return C.flow.filter(function (f) { return f.to === rid; }); }
  function outFlows(rid) { return C.flow.filter(function (f) { return f.from === rid; }); }
  function isAdmin() { return !!(S && S.isAdmin); }
  function trunc(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  function emp(id) { return EMP.find(function (e) { return e.id === id; }); }
  function activeOn(a, day) { return a.start_date <= day && (!a.end_date || a.end_date >= day); }
  function peopleInRole(rid, day) {
    day = day || today();
    return ASG.filter(function (a) { return a.role_id === rid && activeOn(a, day); })
      .map(function (a) { return emp(a.employee_id); }).filter(Boolean);
  }
  function rolesOfEmployee(eid, day) {
    day = day || today();
    return ASG.filter(function (a) { return a.employee_id === eid && activeOn(a, day); }).map(function (a) { return role(a.role_id); }).filter(Boolean);
  }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3000);
  }
  function fail(e) { console.error(e); toast('Error: ' + (e && e.message ? e.message : e)); }
  function flashSaved(text) { if (savedEl) savedEl.textContent = text || ('Saved ' + new Date().toLocaleTimeString()); }

  function download(name, text, type) {
    var blob = new Blob([text], { type: type || 'application/octet-stream' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ------------------------------------------------------------------ saving content */
  function saveContentNow() {
    clearTimeout(saveTimer);
    flashSaved('Saving…');
    return Store.saveContent(C).then(function () { flashSaved(); updateQCount(); }).catch(function (e) { flashSaved('NOT saved'); fail(e); });
  }
  function saveContent() { clearTimeout(saveTimer); flashSaved('Unsaved changes…'); saveTimer = setTimeout(saveContentNow, 800); }
  function refreshPeople() {
    return Promise.all([Store.listEmployees(), Store.listAssignments()]).then(function (r) { EMP = r[0] || []; ASG = r[1] || []; });
  }

  /* collect every {?blank?} in the content, with where it sits */
  function collectBlanks() {
    var out = [];
    function scan(str, where, href) {
      String(str || '').replace(TBC, function (_, q) { out.push({ q: q, where: where, href: href }); return _; });
    }
    C.flow.forEach(function (f) {
      var a = role(f.from), b = role(f.to);
      scan(f.label, 'Patient journey — ' + (a ? a.name : '?') + ' → ' + (b ? b.name : '?'), '#/');
    });
    C.roles.forEach(function (r) {
      var base = '#/role/' + r.id + '/pd';
      scan(r.oneLine, r.name + ' — job', base);
      var n = 0;
      r.sections.forEach(function (s) {
        s.steps.forEach(function (st) {
          n++;
          ['text', 'goodx', 'done', 'note'].forEach(function (k) { scan(st[k], r.name + ' — step ' + n, base); });
        });
      });
      (r.rules || []).forEach(function (x) { scan(x.text, r.name + ' — rule', base); });
      (r.kpis || []).forEach(function (k) {
        ['name', 'num', 'den', 'source', 'freq', 'target'].forEach(function (f) { scan(k[f], r.name + ' — measure: ' + plain(k.name), '#/role/' + r.id + '/kpis'); });
      });
      (r.checks || []).forEach(function (c) { scan(c.text, r.name + ' — checklist', '#/role/' + r.id + '/check'); });
    });
    return out;
  }
  function updateQCount() {
    var el = document.getElementById('q-count');
    if (el && C) el.textContent = collectBlanks().length + (C.questions || []).length;
  }

  /* ------------------------------------------------------------------ shell (top bar) */
  function renderShell() {
    var bar = document.getElementById('topbar');
    if (!S || !C) { bar.innerHTML = ''; bar.hidden = true; return; }
    bar.hidden = false;
    var logo = safeImg(C.meta.logo);
    bar.innerHTML =
      '<a class="brand" href="#/">' + (logo ? '<img class="brand-logo" src="' + logo + '" alt="">' : '<span class="brand-mark" aria-hidden="true"></span>') +
      '<span><strong>' + esc(C.meta.client) + '</strong><small>GoodX Procedural Documents</small></span></a>' +
      '<nav id="nav" aria-label="Main">' +
      '<a href="#/" data-nav="home">Units &amp; roles</a>' +
      '<a href="#/3d" data-nav="3d">3D view</a>' +
      '<a href="#/employees" data-nav="employees">Employees</a>' +
      '<a href="#/records" data-nav="records">Monitoring</a>' +
      '<a href="#/print" data-nav="print">Print</a>' +
      '<a href="#/goodx" data-nav="goodx">GoodX reference</a>' +
      '<a href="#/questions" data-nav="questions">To confirm <span id="q-count" class="pill"></span></a>' +
      (isAdmin() ? '<a href="#/admin" data-nav="admin" class="admin-link">Admin</a>' : '') +
      '<span class="user-box">' +
      (S.local ? '<label class="admin-toggle" title="Local mode only — not protected"><input type="checkbox" id="local-admin"' + (S.isAdmin ? ' checked' : '') + '> Admin (local)</label>'
        : '<span class="who" title="' + esc(S.email) + '">' + esc(S.name || S.email) + (S.isAdmin ? ' · admin' : '') + '</span><button type="button" class="btn-sm" id="chpw">Change password</button><button type="button" class="btn-sm" id="signout">Sign out</button>') +
      '</span></nav>';
    var la = document.getElementById('local-admin');
    if (la) la.addEventListener('change', function () { Store.setLocalAdmin(la.checked); S.isAdmin = la.checked; renderShell(); route(); });
    var cp = document.getElementById('chpw');
    if (cp) cp.addEventListener('click', function () {
      var m = showModal('<h2>Change your password</h2><form id="pwf" class="stack"><label>New password (at least 8 characters)<input type="password" name="a" minlength="8" required autocomplete="new-password"></label>' +
        '<label>Type it again<input type="password" name="b" minlength="8" required autocomplete="new-password"></label><button class="btn-primary" type="submit">Save new password</button><div class="muted" id="pwmsg"></div></form>');
      m.querySelector('#pwf').addEventListener('submit', function (e) {
        e.preventDefault();
        var f = e.target, msg = m.querySelector('#pwmsg');
        if (f.a.value !== f.b.value) { msg.textContent = 'The two passwords are not the same.'; return; }
        Store.changePassword(f.a.value).then(function () { msg.textContent = 'Password changed.'; f.reset(); }).catch(function (err) { msg.textContent = err.message; });
      });
    });
    var so = document.getElementById('signout');
    if (so) so.addEventListener('click', function () { Store.signOut().then(function () { location.hash = '#/'; location.reload(); }); });
    document.body.classList.toggle('is-admin', isAdmin());
    updateQCount();
  }

  /* ------------------------------------------------------------------ router */
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var q = {};
    var qi = h.indexOf('?');
    if (qi >= 0) {
      h.slice(qi + 1).split('&').forEach(function (kv) { var p = kv.split('='); if (p[0]) q[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); });
      h = h.slice(0, qi);
    }
    return { parts: h.split('/').filter(Boolean), q: q };
  }

  function needAdmin() {
    app.innerHTML = '<div class="card locked"><h1>Admin only</h1><p>This page is only for admins. Sign in with an admin account to use it.</p><a class="btn" href="#/">Back to Units &amp; roles</a></div>';
  }

  function route() {
    if (disposeView) { try { disposeView(); } catch (e) { /* ignore */ } disposeView = null; }
    if (!S || !C) return;
    var r = parseHash(), p = r.parts;
    app.className = '';
    var nav = 'home';
    if (!p.length) viewHome();
    else if (p[0] === 'unit') viewUnit(p[1]);
    else if (p[0] === 'role') {
      if (p[2] === 'edit' && !isAdmin()) needAdmin();
      else viewRole(p[1], p[2] || 'pd');
    }
    else if (p[0] === '3d') { nav = '3d'; view3D(r.q.focus); }
    else if (p[0] === 'employees') { nav = 'employees'; viewEmployees(); }
    else if (p[0] === 'questions') { nav = 'questions'; viewQuestions(); }
    else if (p[0] === 'records') { nav = 'records'; viewRecords(r.q); }
    else if (p[0] === 'goodx') { nav = 'goodx'; viewGoodX(); }
    else if (p[0] === 'admin') { nav = 'admin'; if (isAdmin()) viewAdmin(); else needAdmin(); }
    else if (p[0] === 'print') { nav = 'print'; if (p[1]) viewPrint(p[1], p[2], r.q); else viewPrintPicker(); }
    else viewHome();
    document.querySelectorAll('#nav a').forEach(function (a) { a.classList.toggle('active', a.getAttribute('data-nav') === nav); });
    if (!(p[0] === 'role' && (p[2] === 'edit' || p[2] === 'kpis'))) window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------------------ relationship map (SVG) */
  function relationshipMap() {
    var COLW = 200, NW = 172, NH = 58, PAD = 14, GAP = 18, ROW = [104, 206], TOP = 10, LANEH = 268;
    var x = 10, lanes = [], pos = {};
    C.units.forEach(function (u) {
      var rs = rolesOf(u.id), cols = Math.max(1, Math.ceil(rs.length / 2));
      var w = cols * COLW + PAD * 2;
      lanes.push({ u: u, x: x, w: w });
      rs.forEach(function (r, i) {
        var col = Math.floor(i / 2), inCol = Math.min(2, rs.length - col * 2);
        var row = i % 2; if (col % 2 === 1) row = inCol === 2 ? 1 - row : 0;
        var cy = inCol === 1 ? (ROW[0] + ROW[1]) / 2 : ROW[row];
        pos[r.id] = { x: x + PAD + col * COLW + COLW / 2, y: cy, r: r, u: u };
      });
      x += w + GAP;
    });
    var W = Math.max(x - GAP + 10, 400);
    var cross = crossRoles();
    var bandY = LANEH + 70, H = LANEH + 64 + (cross.length ? 96 : 0);

    function edgePt(c, toward) {
      var dx = toward.x - c.x, dy = toward.y - c.y;
      if (!dx && !dy) return { x: c.x, y: c.y };
      var t = Math.min(dx ? (NW / 2 + 4) / Math.abs(dx) : Infinity, dy ? (NH / 2 + 4) / Math.abs(dy) : Infinity);
      return { x: c.x + dx * t, y: c.y + dy * t };
    }
    var edges = '', marks = '', backN = 0;
    C.flow.forEach(function (f, i) {
      var a = pos[f.from], b = pos[f.to];
      if (!a || !b) return;
      var ctrl, back = b.x < a.x - 5;
      if (back) { backN++; ctrl = { x: (a.x + b.x) / 2, y: LANEH + 30 + backN * 16 }; }
      else if (Math.abs(b.x - a.x) > COLW * 1.2) { ctrl = { x: (a.x + b.x) / 2, y: Math.max(a.y, b.y) + 70 }; }
      else ctrl = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      var s = edgePt(a, ctrl), e = edgePt(b, ctrl);
      var viaE = f.via === 'escort';
      edges += '<path class="map-edge' + (viaE ? ' escort' : '') + '" d="M' + s.x + ',' + s.y + ' Q' + ctrl.x + ',' + ctrl.y + ' ' + e.x + ',' + e.y + '" marker-end="url(#arr' + (viaE ? 'E' : '') + ')"><title>' + esc(plain(f.label)) + '</title></path>';
      var mx = 0.25 * s.x + 0.5 * ctrl.x + 0.25 * e.x, my = 0.25 * s.y + 0.5 * ctrl.y + 0.25 * e.y;
      marks += '<g><title>' + (i + 1) + '. ' + esc(plain(f.label)) + '</title><circle cx="' + mx + '" cy="' + my + '" r="11" fill="' + (viaE ? ESCORT_COLOR : '#13212e') + '"/><text class="map-step" x="' + mx + '" y="' + (my + 4) + '" text-anchor="middle">' + (i + 1) + '</text></g>';
    });
    var lanesSvg = lanes.map(function (l) {
      return '<a href="#/unit/' + esc(l.u.id) + '" class="map-lane-title-link"><rect x="' + l.x + '" y="' + TOP + '" width="' + l.w + '" height="' + LANEH + '" rx="14" fill="' + esc(l.u.color) + '" fill-opacity=".07" stroke="' + esc(l.u.color) + '" stroke-opacity=".35"/>' +
        '<text class="map-lane-title" x="' + (l.x + 16) + '" y="' + (TOP + 26) + '" fill="' + esc(l.u.color) + '">Unit ' + esc(l.u.no) + ' · ' + esc(l.u.name) + '</text></a>';
    }).join('');
    function node(p) {
      return '<a class="map-node" href="#/role/' + esc(p.r.id) + '/pd"><title>Open the ' + esc(p.r.name) + ' PD</title>' +
        '<rect x="' + (p.x - NW / 2) + '" y="' + (p.y - NH / 2) + '" width="' + NW + '" height="' + NH + '" rx="10" fill="#fff" stroke="' + esc(p.u.color) + '"/>' +
        '<rect x="' + (p.x - NW / 2) + '" y="' + (p.y - NH / 2) + '" width="6" height="' + NH + '" rx="3" fill="' + esc(p.u.color) + '"/>' +
        '<text x="' + p.x + '" y="' + (p.y - 2) + '" text-anchor="middle">' + esc(trunc(p.r.name, 22)) + '</text>' +
        '<text class="sub" x="' + p.x + '" y="' + (p.y + 16) + '" text-anchor="middle">' + esc(peopleLine(p.r.id) || p.r.code || '') + '</text></a>';
    }
    var nodes = Object.keys(pos).map(function (id) { return node(pos[id]); }).join('');
    var band = '';
    if (cross.length) {
      band = '<rect x="10" y="' + bandY + '" width="' + (W - 20) + '" height="84" rx="14" fill="' + ESCORT_COLOR + '" fill-opacity=".06" stroke="' + ESCORT_COLOR + '" stroke-opacity=".35" stroke-dasharray="6 5"/>' +
        '<text class="map-lane-title" x="26" y="' + (bandY + 24) + '" fill="' + ESCORT_COLOR + '">Across all units</text>';
      cross.forEach(function (r, i) {
        band += node({ x: W / 2 + (i - (cross.length - 1) / 2) * (NW + 30), y: bandY + 50, r: r, u: NO_UNIT });
      });
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Units, roles and the patient journey">' +
      '<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#8a9bb0"/></marker>' +
      '<marker id="arrE" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="' + ESCORT_COLOR + '"/></marker></defs>' +
      lanesSvg + edges + nodes + marks + band + '</svg>';
  }
  function peopleLine(rid) {
    var ps = peopleInRole(rid);
    if (!ps.length) return '';
    return trunc(ps.map(function (e) { return e.full_name.split(' ')[0]; }).join(', '), 26);
  }

  function journeyList() {
    return '<ol class="journey">' + C.flow.map(function (f) {
      var a = role(f.from), b = role(f.to);
      return '<li><a href="#/role/' + esc(f.from) + '/pd">' + esc(a ? a.name : '?') + '</a> → <a href="#/role/' + esc(f.to) + '/pd">' + esc(b ? b.name : '?') + '</a>' +
        (f.via === 'escort' ? ' <span class="badge" style="background:#efe7fd;color:' + ESCORT_COLOR + '">via patient escort</span>' : '') +
        ' <span class="muted">— ' + fmt(f.label) + '</span> ' + badge(f.src) + '</li>';
    }).join('') + '</ol>';
  }

  /* ------------------------------------------------------------------ views */
  function viewHome() {
    var blanks = collectBlanks().length;
    var cross = crossRoles();
    app.innerHTML =
      '<section class="intro">' +
        '<div><h1>GoodX Procedural Documents</h1>' +
        '<p>Each <b>unit</b> has <b>roles</b>. Each role has a <b>Procedural Document (PD)</b>: a step-by-step GoodX work manual, printed and laminated at the workstation. Each role also has <b>performance measures</b> and a <b>checklist</b> used on monitoring visits for the weekly management report. <b>Employees</b> are assigned to roles and can move between roles.</p>' +
        '<p>Click a unit or a role below, or open the <a href="#/3d">3D view</a>.</p></div>' +
        '<div class="card legend"><div>' + badge('c') + ' Confirmed by the client / consultant</div><div>' + badge('poc') + ' Taken from the GoodX POC documents</div><div>' + badge('p') + ' Proposed — needs management approval</div>' +
        '<div><mark class="tbc">blank</mark> Still to confirm (' + blanks + ' blanks, <a href="#/questions">see list</a>)</div></div>' +
      '</section>' +
      '<div class="card map-card"><div class="row" style="padding:.25rem .5rem .5rem"><h2 style="margin:0">How the units and roles connect</h2><span class="spacer"></span><span class="muted" style="font-size:.85rem">Numbers = patient journey order · <span style="color:' + ESCORT_COLOR + ';font-weight:700">purple dashed</span> = via the patient escort</span></div>' +
      '<div class="map-scroll">' + relationshipMap() + '</div><div style="padding:0 .75rem">' + journeyList() + '</div></div>' +
      '<h2 style="margin-top:1.5rem">Units</h2>' +
      '<div class="units">' + C.units.map(unitCard).join('') + '</div>' +
      (cross.length ? '<h2 style="margin-top:1.5rem">Across all units</h2><div class="units">' + unitCard(NO_UNIT) + '</div>' : '');
  }

  function unitCard(u) {
    var rs = rolesOf(u.id);
    return '<article class="card unit-card" style="' + unitStyle(u) + '">' +
      '<div class="eyebrow">' + esc(u.id ? 'Unit ' + u.no : 'Works across all units') + '</div><h2>' + (u.id ? '<a href="#/unit/' + esc(u.id) + '">' + esc(u.name) + '</a>' : esc(u.name)) + '</h2>' +
      (u.purpose ? '<p>' + fmt(u.purpose) + '</p>' : '') +
      '<div class="role-list">' + rs.map(function (r, i) {
        var ppl = peopleInRole(r.id).map(function (e) { return e.full_name; }).join(', ');
        return '<a class="role-link" href="#/role/' + esc(r.id) + '/pd"><span class="dot">' + esc(r.code || (i + 1)) + '</span><span><strong>' + esc(r.name) + '</strong><small class="muted">' +
          (ppl ? '👤 ' + esc(ppl) + '<br>' : '') + fmt(r.oneLine) + '</small></span></a>';
      }).join('') + (rs.length ? '' : '<div class="empty">No roles yet.</div>') + '</div></article>';
  }

  function viewUnit(id) {
    var u = id ? unit(id) : null;
    if (!u) return notFound();
    var rs = rolesOf(u.id);
    var ids = rs.map(function (r) { return r.id; });
    var touching = C.flow.filter(function (f) { return ids.indexOf(f.from) >= 0 || ids.indexOf(f.to) >= 0; });
    app.innerHTML =
      '<div class="crumbs"><a href="#/">Units &amp; roles</a> / Unit ' + esc(u.no) + '</div>' +
      '<div class="card role-head" style="' + unitStyle(u) + '"><span class="unit-chip" style="' + unitStyle(u) + '">Unit ' + esc(u.no) + '</span><h1>' + esc(u.name) + '</h1><p class="one-line">' + fmt(u.purpose) + '</p>' +
      '<div class="row" style="margin-top:.75rem"><a class="btn" href="#/3d?focus=' + esc(u.id) + '">See in 3D</a>' + (isAdmin() ? '<a class="btn" href="#/admin">Edit unit (admin)</a>' : '') + '</div></div>' +
      '<h2 style="margin-top:1.25rem">Roles in this unit</h2>' +
      '<div class="grid2">' + rs.map(roleCard).join('') + '</div>' +
      '<h2 style="margin-top:1.25rem">Hand-overs involving this unit</h2><div class="card">' +
      (touching.length ? '<ol class="journey">' + touching.map(function (f) {
        var a = role(f.from), b = role(f.to);
        return '<li><b>' + esc(a ? a.name : '?') + '</b> <span class="muted">(' + esc(a ? unitLabel(unit(a.unit)) : '') + ')</span> → <b>' + esc(b ? b.name : '?') + '</b> <span class="muted">(' + esc(b ? unitLabel(unit(b.unit)) : '') + ')</span> — ' + fmt(f.label) + (f.via === 'escort' ? ' <i>(via patient escort)</i>' : '') + '</li>';
      }).join('') + '</ol>' : '<div class="muted">No hand-overs defined.</div>') + '</div>';
  }
  function roleCard(r) {
    var ppl = peopleInRole(r.id);
    return '<article class="card" style="' + roleStyle(r) + ';border-top:4px solid var(--uc)">' +
      '<div class="row"><span class="unit-chip" style="' + roleStyle(r) + '">' + esc(r.code || '') + '</span><h3 style="margin:0">' + esc(r.name) + '</h3></div>' +
      '<p style="margin:.5rem 0">' + fmt(r.oneLine) + '</p>' +
      '<div class="muted" style="font-size:.85rem;margin-bottom:.35rem">👤 ' + (ppl.length ? esc(ppl.map(function (e) { return e.full_name; }).join(', ')) : 'Nobody assigned') + '</div>' +
      relLine(r) +
      '<div class="row" style="margin-top:.75rem"><a class="btn btn-primary" href="#/role/' + esc(r.id) + '/pd">Open PD</a><a class="btn" href="#/role/' + esc(r.id) + '/check">Checklist</a><a class="btn" href="#/print/role/' + esc(r.id) + '">Print PD</a></div></article>';
  }

  function relLine(r) {
    var ins = inFlows(r.id).map(function (f) { var a = role(f.from); return a ? '<a href="#/role/' + esc(a.id) + '/pd">' + esc(a.name) + '</a>' : ''; }).join(', ');
    var outs = outFlows(r.id).map(function (f) { var b = role(f.to); return b ? '<a href="#/role/' + esc(b.id) + '/pd">' + esc(b.name) + '</a>' : ''; }).join(', ');
    if (!r.unit && !ins && !outs) return '<div class="muted" style="font-size:.85rem">Works alongside the patient through every unit.</div>';
    return '<div class="muted" style="font-size:.85rem">Gets the patient from: ' + (ins || '<i>start of journey</i>') + '<br>Passes the patient to: ' + (outs || '<i>end of journey</i>') + '</div>';
  }

  function relBox(r) {
    var ins = inFlows(r.id), outs = outFlows(r.id);
    if (!r.unit && !ins.length && !outs.length) {
      return '<div class="relbox"><div class="rel" style="grid-column:1/-1"><h4>Where you work</h4>With the patient, through every unit — from Reception to Dispensing.</div></div>';
    }
    function list(arr, key) {
      if (!arr.length) return '<span class="muted">' + (key === 'from' ? 'Start of the patient journey (phone call, WhatsApp, walk-in)' : 'End of the patient journey') + '</span>';
      return arr.map(function (f) {
        var o = role(f[key]); if (!o) return '';
        return '<div style="margin:.15rem 0"><a href="#/role/' + esc(o.id) + '/pd">' + esc(o.name) + '</a> <span class="unit-chip" style="' + roleStyle(o) + '">' + esc(unitShort(unit(o.unit))) + '</span><div class="muted" style="font-size:.82rem">' + fmt(f.label) + (f.via === 'escort' ? ' · via patient escort' : '') + '</div></div>';
      }).join('');
    }
    return '<div class="relbox"><div class="rel"><h4>You get the patient from</h4>' + list(ins, 'from') + '</div><div class="arrow">→</div><div class="rel"><h4>You pass the patient to</h4>' + list(outs, 'to') + '</div></div>';
  }

  function viewRole(id, tab) {
    var r = role(id);
    if (!r) return notFound();
    var u = unit(r.unit);
    var tabs = [['pd', 'Procedural Document'], ['kpis', 'Measures (KPIs)'], ['check', 'Performance checklist'], ['history', 'Monitoring history']];
    if (isAdmin()) tabs.push(['edit', '✎ Edit PD']);
    var ppl = peopleInRole(r.id);
    app.innerHTML =
      '<div class="crumbs"><a href="#/">Units &amp; roles</a> / ' + (r.unit ? '<a href="#/unit/' + esc(r.unit) + '">' + esc(unitLabel(u)) + '</a>' : esc(unitLabel(u))) + ' / ' + esc(r.name) + '</div>' +
      '<div class="card role-head" style="' + roleStyle(r) + '"><div class="row"><span class="unit-chip" style="' + roleStyle(r) + '">' + esc(unitLabel(u)) + '</span><span class="muted">' + esc(r.code || '') + '</span><span class="spacer"></span>' +
      '<a class="btn" href="#/print/role/' + esc(r.id) + '">🖨 Print PD</a><a class="btn" href="#/print/check/' + esc(r.id) + '">🖨 Print checklist</a><a class="btn" href="#/3d?focus=' + esc(r.id) + '">See in 3D</a></div>' +
      '<h1>' + esc(r.name) + '</h1><p class="one-line">' + fmt(r.oneLine) + '</p>' +
      '<div class="people-line">👤 <b>In this role now:</b> ' + (ppl.length ? ppl.map(function (e) { return '<a href="#/employees">' + esc(e.full_name) + '</a>'; }).join(', ') : '<span class="muted">nobody assigned</span>') +
      (isAdmin() ? ' · <a href="#/employees">assign</a>' : '') + '</div>' +
      relBox(r) + '</div>' +
      '<nav class="tabs" style="' + roleStyle(r) + '">' + tabs.map(function (t) { return '<a href="#/role/' + esc(r.id) + '/' + t[0] + '" class="' + (t[0] === tab ? 'active' : '') + '">' + t[1] + '</a>'; }).join('') + '</nav>' +
      '<div id="tab"></div>';
    var el = document.getElementById('tab');
    if (tab === 'check') renderChecklist(el, r);
    else if (tab === 'history') renderHistory(el, r);
    else if (tab === 'kpis') renderKpis(el, r);
    else if (tab === 'edit') renderEditor(el, r, 'all');
    else renderPD(el, r);
  }

  function stepLinks(st) {
    var ls = (st.links || []).map(function (l) {
      if (l.type === 'role') { var o = role(l.target); return o ? '<a href="#/role/' + esc(o.id) + '/pd">→ ' + esc(l.label || o.name) + '</a>' : ''; }
      var u = safeUrl(l.target);
      return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">↗ ' + esc(l.label || u) + '</a>' : '';
    }).join('');
    return ls ? '<div class="links">' + ls + '</div>' : '';
  }

  function renderPD(el, r) {
    var n = 0;
    var html = r.sections.map(function (s) {
      return '<section class="pd-section"><h3><span class="sec-tag">' + esc(kindLabel(s.kind)) + '</span>' + esc(s.title) + '</h3><div class="steps">' +
        s.steps.map(function (st) {
          n++;
          return '<div class="step" style="' + roleStyle(r) + '"><div class="num">' + n + '</div><div><div class="head"><div class="txt">' + fmt(st.text) + '</div>' + badge(st.src) + '</div>' +
            '<div class="meta">' +
            (st.goodx ? '<div><b>In GoodX:</b> ' + fmt(st.goodx) + '</div>' : '') +
            (st.done ? '<div><b>Done when:</b> ' + fmt(st.done) + '</div>' : '') +
            (st.note ? '<div><b>Note:</b> ' + fmt(st.note) + '</div>' : '') +
            '</div>' + stepLinks(st) + '</div></div>';
        }).join('') + (s.steps.length ? '' : '<div class="empty">No steps yet.</div>') + '</div></section>';
    }).join('');
    html += '<section class="pd-section"><h3><span class="sec-tag">Rules</span>Never break these</h3><ul class="rules">' +
      (r.rules || []).map(function (x) { return '<li>' + fmt(x.text) + ' ' + badge(x.src) + '</li>'; }).join('') + '</ul></section>';
    html += '<section class="pd-section"><h3><span class="sec-tag">Measured</span>How your work is measured</h3>' + kpiTable(r, false) + '</section>';
    el.innerHTML = html;
  }
  function kindLabel(k) { return k === 'start' ? 'Start of day' : k === 'end' ? 'End of day' : 'Every patient'; }

  function kpiTable(r, print) {
    if (!(r.kpis || []).length) return '<div class="muted">No measures defined yet.</div>';
    return '<table class="' + (print ? 'ptbl' : 'kpi-table') + '"><thead><tr><th>Measure</th><th>How it is calculated</th><th>Source</th><th>How often</th><th>Target</th></tr></thead><tbody>' +
      r.kpis.map(function (k) {
        return '<tr><td><b>' + fmt(k.name, print) + '</b></td><td>' + fmt(k.num, print) + ' ÷ ' + fmt(k.den, print) + '</td><td>' + fmt(k.source, print) + '</td><td>' + fmt(k.freq, print) + '</td><td>' + fmt(k.target, print) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function renderKpis(el, r) {
    if (isAdmin()) {
      el.innerHTML = '<p class="muted">Add, change or remove this role\'s measures. Each measure is a count ÷ a total, entered on every monitoring visit and summed in the weekly management report.</p><div id="kpi-ed"></div>';
      renderEditor(document.getElementById('kpi-ed'), r, 'kpis');
    } else {
      el.innerHTML = kpiTable(r, false);
    }
  }

  /* ---------- performance checklist (monitoring visit form) */
  function renderChecklist(el, r) {
    var checks = r.checks || [], kpis = r.kpis || [];
    var ppl = peopleInRole(r.id);
    var others = EMP.filter(function (e) { return e.active !== false && ppl.indexOf(e) < 0; });
    el.innerHTML =
      '<form id="ck" class="card stack" autocomplete="off">' +
      '<div class="info-box">Use this on a monitoring visit. Observe the person in this role and check GoodX. ' + (isAdmin() ? 'Saved visits feed the <a href="#/records">weekly management report</a>.' : 'Only admins can save visits; you can print a blank checklist instead.') + '</div>' +
      '<div class="grid3"><label>Visit date<input type="date" name="date" value="' + today() + '" required></label>' +
      '<label>Monitored by<input name="monitor" required placeholder="Your name" value="' + esc(S && !S.local ? (S.name || S.email) : '') + '"></label>' +
      '<label>Person in this role<select name="emp" required><option value="">Choose…</option>' +
        (ppl.length ? '<optgroup label="Assigned to this role">' + ppl.map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(e.full_name) + '</option>'; }).join('') + '</optgroup>' : '') +
        (others.length ? '<optgroup label="Other employees">' + others.map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(e.full_name) + '</option>'; }).join('') + '</optgroup>' : '') +
        '<option value="__other">Someone not on the list…</option></select>' +
        '<input name="staff" placeholder="Type the name" hidden></label></div>' +
      '<h3>Part A — Checklist</h3>' +
      '<div class="table-scroll"><table class="tbl ck-table"><thead><tr><th>#</th><th>Check</th><th>How to check</th><th>Result</th><th>Comment</th></tr></thead><tbody>' +
      checks.map(function (c, i) {
        return '<tr><td>' + (i + 1) + '</td><td>' + fmt(c.text) + '</td><td class="muted">' + esc(c.how || '') + '</td><td class="opt"><span class="seg">' +
          ['y', 'n', 'na'].map(function (v) { return '<label><input type="radio" name="c' + i + '" value="' + v + '"><span class="' + v + '">' + (v === 'y' ? 'Yes' : v === 'n' ? 'No' : 'N/A') + '</span></label>'; }).join('') +
          '</span></td><td><input type="text" name="cc' + i + '" placeholder="Optional"></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<h3>Part B — Performance measures</h3>' +
      (kpis.length ? '<div class="table-scroll"><table class="tbl"><thead><tr><th>Measure</th><th>Count (top)</th><th>Out of (bottom)</th><th>Result</th><th>Target</th></tr></thead><tbody>' +
        kpis.map(function (k, i) {
          return '<tr><td><b>' + fmt(k.name) + '</b><div class="muted" style="font-size:.8rem">Source: ' + fmt(k.source) + '</div></td>' +
            '<td><label style="font-weight:400">' + fmt(k.num) + '<input class="kpi-input" type="number" min="0" step="1" name="kn' + i + '"></label></td>' +
            '<td><label style="font-weight:400">' + fmt(k.den) + '<input class="kpi-input" type="number" min="0" step="1" name="kd' + i + '"></label></td>' +
            '<td class="score" id="kr' + i + '">–</td><td>' + fmt(k.target) + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="muted">No measures defined. ' + (isAdmin() ? '<a href="#/role/' + esc(r.id) + '/kpis">Add measures</a>.' : '') + '</div>') +
      '<label>Findings and corrective actions<textarea name="notes" placeholder="What was found, what must be fixed, by whom and by when"></textarea></label>' +
      '<div class="row"><span>Checklist score: <span class="score" id="ckscore">–</span> <span class="muted" id="ckcount"></span></span><span class="spacer"></span><button type="reset">Clear</button>' +
      (isAdmin() ? '<button class="btn-primary" type="submit">Save visit</button>' : '<a class="btn" href="#/print/check/' + esc(r.id) + '">🖨 Print blank checklist</a>') + '</div>' +
      '</form>';
    var form = document.getElementById('ck');
    form.emp.addEventListener('change', function () { form.staff.hidden = form.emp.value !== '__other'; form.staff.required = form.emp.value === '__other'; });
    function recalc() {
      var y = 0, n = 0, answered = 0;
      checks.forEach(function (c, i) { var v = form['c' + i] && form['c' + i].value; if (v) answered++; if (v === 'y') y++; if (v === 'n') n++; });
      document.getElementById('ckscore').textContent = fmtPct(pct(y, y + n));
      document.getElementById('ckcount').textContent = '(' + answered + ' of ' + checks.length + ' answered)';
      kpis.forEach(function (k, i) { document.getElementById('kr' + i).textContent = fmtPct(pct(form['kn' + i].value, form['kd' + i].value)); });
    }
    form.addEventListener('input', recalc);
    form.addEventListener('change', recalc);
    form.addEventListener('reset', function () { setTimeout(function () { form.staff.hidden = true; recalc(); }, 0); });
    recalc();
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!isAdmin()) return;
      var unanswered = checks.filter(function (c, i) { return !(form['c' + i] && form['c' + i].value); }).length;
      if (unanswered && !confirm(unanswered + ' check(s) have no answer. They will be saved as "not assessed". Save anyway?')) return;
      var chosen = form.emp.value !== '__other' ? emp(form.emp.value) : null;
      var rec = {
        roleId: r.id, roleName: r.name, unitId: r.unit || '', unitName: unitLabel(unit(r.unit)),
        employeeId: chosen ? chosen.id : null, staff: chosen ? chosen.full_name : form.staff.value.trim(),
        date: form.date.value, monitor: form.monitor.value.trim(),
        items: checks.map(function (c, i) { return { text: plain(c.text), how: c.how || '', v: (form['c' + i] && form['c' + i].value) || '', c: form['cc' + i].value.trim() }; }),
        kpis: kpis.map(function (k, i) { var nv = form['kn' + i].value, dv = form['kd' + i].value; return { name: plain(k.name), num: nv === '' ? null : +nv, den: dv === '' ? null : +dv }; }),
        notes: form.notes.value.trim()
      };
      var btn = form.querySelector('[type=submit]'); btn.disabled = true;
      Store.saveVisit(rec).then(function () { toast('Visit saved.'); location.hash = '#/role/' + r.id + '/history'; })
        .catch(function (err) { btn.disabled = false; fail(err); });
    });
  }
  function recScore(rec) {
    var y = 0, n = 0; rec.items.forEach(function (i) { if (i.v === 'y') y++; if (i.v === 'n') n++; });
    return pct(y, y + n);
  }

  function renderHistory(el, r) {
    el.innerHTML = '<div class="muted">Loading…</div>';
    Store.listVisits().then(function (all) {
      var list = all.filter(function (x) { return x.roleId === r.id; }).sort(byDateDesc);
      if (!list.length) { el.innerHTML = '<div class="empty">No monitoring visits saved for this role yet. <a href="#/role/' + esc(r.id) + '/check">Start one</a>.</div>'; return; }
      el.innerHTML = recordsTable(list, false);
      wireRecordDeletes(el, function () { renderHistory(el, r); });
    }).catch(fail);
  }
  function byDateDesc(a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }
  function recordsTable(list, showRole) {
    return '<div class="table-scroll"><table class="tbl"><thead><tr><th>Date</th>' + (showRole ? '<th>Role</th>' : '') + '<th>Person</th><th>Monitored by</th><th>Checklist</th><th>Measures</th><th>Failed checks</th><th>Findings / actions</th>' + (isAdmin() ? '<th></th>' : '') + '</tr></thead><tbody>' +
      list.map(function (x) {
        var failed = x.items.filter(function (i) { return i.v === 'n'; }).map(function (i) { return esc(i.text) + (i.c ? ' <i class="muted">(' + esc(i.c) + ')</i>' : ''); }).join('<br>');
        return '<tr><td>' + esc(x.date) + '</td>' + (showRole ? '<td>' + esc(x.roleName) + '<div class="muted" style="font-size:.78rem">' + esc(x.unitName) + '</div></td>' : '') +
          '<td>' + esc(x.staff) + '</td><td>' + esc(x.monitor) + '</td><td class="score">' + fmtPct(recScore(x)) + '</td>' +
          '<td>' + x.kpis.map(function (k) { return esc(k.name) + ': <b>' + fmtPct(pct(k.num, k.den)) + '</b>' + (k.den ? ' <span class="muted">(' + k.num + '/' + k.den + ')</span>' : ''); }).join('<br>') + '</td>' +
          '<td>' + (failed || '<span class="muted">None</span>') + '</td><td>' + esc(x.notes) + '</td>' +
          (isAdmin() ? '<td><button class="btn-sm btn-danger" data-del="' + esc(x.id) + '" type="button">Delete</button></td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }
  function wireRecordDeletes(el, after) {
    el.querySelectorAll('[data-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('Delete this monitoring visit? This cannot be undone.')) return;
        Store.deleteVisit(b.getAttribute('data-del')).then(function () { toast('Visit deleted.'); after(); }).catch(fail);
      });
    });
  }

  /* ---------- records & management report */
  function filterRecords(all, q) {
    return all.filter(function (x) {
      return (!q.from || x.date >= q.from) && (!q.to || x.date <= q.to) && (!q.unit || x.unitId === q.unit) && (!q.role || x.roleId === q.role);
    }).sort(byDateDesc);
  }
  function summarise(list) {
    var by = {};
    list.forEach(function (x) {
      var s = by[x.roleId] || (by[x.roleId] = { roleId: x.roleId, roleName: x.roleName, unitName: x.unitName, unitId: x.unitId, visits: 0, y: 0, n: 0, kpi: {}, fails: {}, people: {} });
      s.visits++; s.people[x.staff] = 1;
      x.items.forEach(function (i) { if (i.v === 'y') s.y++; if (i.v === 'n') { s.n++; s.fails[i.text] = (s.fails[i.text] || 0) + 1; } });
      x.kpis.forEach(function (k) { if (k.den) { var a = s.kpi[k.name] || (s.kpi[k.name] = { num: 0, den: 0 }); a.num += k.num || 0; a.den += k.den; } });
    });
    return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return (a.unitName + a.roleName) < (b.unitName + b.roleName) ? -1 : 1; });
  }
  function weekRange() {
    var d = new Date(), day = (d.getDay() + 6) % 7;
    var mon = new Date(d); mon.setDate(d.getDate() - day);
    var sun = new Date(mon); sun.setDate(mon.getDate() + 6);
    function iso(x) { return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
    return { from: iso(mon), to: iso(sun) };
  }

  function viewRecords(q) {
    app.innerHTML = '<h1>Monitoring records</h1><div class="muted">Loading…</div>';
    Store.listVisits().then(function (all) {
      var list = filterRecords(all, q), sum = summarise(list), wk = weekRange();
      app.innerHTML =
        '<h1>Monitoring records</h1><p class="muted">Every saved performance-checklist visit. The management report is weekly.</p>' +
        '<form id="flt" class="card row" style="align-items:end">' +
        '<label>From<input type="date" name="from" value="' + esc(q.from || '') + '"></label><label>To<input type="date" name="to" value="' + esc(q.to || '') + '"></label>' +
        '<label>Unit<select name="unit"><option value="">All units</option>' + C.units.map(function (u) { return '<option value="' + esc(u.id) + '"' + (q.unit === u.id ? ' selected' : '') + '>' + esc(unitLabel(u)) + '</option>'; }).join('') + '</select></label>' +
        '<button type="submit">Filter</button><a class="btn" href="#/records?from=' + wk.from + '&to=' + wk.to + '">This week</a><span class="spacer"></span>' +
        '<a class="btn btn-primary" href="#/print/report?from=' + esc(q.from || '') + '&to=' + esc(q.to || '') + '&unit=' + esc(q.unit || '') + '">🖨 Management report</a>' +
        '<button type="button" id="csv">Export CSV</button>' +
        (isAdmin() ? '<button type="button" id="bak">Backup</button><label class="btn" style="font-weight:500">Restore<input type="file" id="res" accept=".json" hidden></label>' : '') + '</form>' +
        '<h2 style="margin-top:1.25rem">Summary by role</h2>' +
        (sum.length ? '<div class="table-scroll"><table class="tbl"><thead><tr><th>Role</th><th>Visits</th><th>People</th><th>Checklist score</th><th>Measures (combined)</th><th>Most failed checks</th></tr></thead><tbody>' + sum.map(sumRow).join('') + '</tbody></table></div>' : '<div class="empty">No visits in this period.</div>') +
        '<h2 style="margin-top:1.25rem">All visits</h2><div id="all">' + (list.length ? recordsTable(list, true) : '<div class="empty">No visits saved yet. Open a role and use its Performance checklist tab.</div>') + '</div>';
      document.getElementById('flt').addEventListener('submit', function (e) {
        e.preventDefault(); var f = e.target;
        location.hash = '#/records?from=' + f.from.value + '&to=' + f.to.value + '&unit=' + f.unit.value;
      });
      document.getElementById('csv').addEventListener('click', function () { download('monitoring-visits-' + today() + '.csv', toCSV(list), 'text/csv'); });
      var bak = document.getElementById('bak');
      if (bak) bak.addEventListener('click', function () { download('monitoring-visits-backup-' + today() + '.json', JSON.stringify(all, null, 2), 'application/json'); });
      var res = document.getElementById('res');
      if (res) res.addEventListener('change', function (e) {
        var file = e.target.files[0]; if (!file) return;
        file.text().then(function (t) {
          var incoming = JSON.parse(t);
          if (!Array.isArray(incoming)) throw new Error('That file is not a monitoring backup.');
          return Store.importVisits(incoming);
        }).then(function (n) { toast(n + ' visit(s) restored.'); route(); }).catch(fail);
      });
      wireRecordDeletes(document.getElementById('all'), route);
    }).catch(fail);
  }
  function sumRow(s) {
    var fails = Object.keys(s.fails).sort(function (a, b) { return s.fails[b] - s.fails[a]; }).slice(0, 3);
    return '<tr><td><b>' + esc(s.roleName) + '</b><div class="muted" style="font-size:.78rem">' + esc(s.unitName) + '</div></td><td>' + s.visits + '</td><td>' + esc(Object.keys(s.people).join(', ')) + '</td>' +
      '<td class="score">' + fmtPct(pct(s.y, s.y + s.n)) + '</td><td>' + (Object.keys(s.kpi).map(function (k) { var a = s.kpi[k]; return esc(k) + ': <b>' + fmtPct(pct(a.num, a.den)) + '</b> <span class="muted">(' + a.num + '/' + a.den + ')</span>'; }).join('<br>') || '<span class="muted">–</span>') + '</td>' +
      '<td>' + (fails.map(function (f) { return esc(f) + ' <span class="muted">×' + s.fails[f] + '</span>'; }).join('<br>') || '<span class="muted">None</span>') + '</td></tr>';
  }
  function toCSV(list) {
    function c(v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
    var rows = [['Date', 'Unit', 'Role', 'Person', 'Monitored by', 'Checklist score %', 'Check', 'Result', 'Comment', 'Measures', 'Findings / actions']];
    list.forEach(function (x) {
      var kp = x.kpis.map(function (k) { return k.name + ': ' + fmtPct(pct(k.num, k.den)) + (k.den ? ' (' + k.num + '/' + k.den + ')' : ''); }).join('; ');
      x.items.forEach(function (i) {
        rows.push([x.date, x.unitName, x.roleName, x.staff, x.monitor, recScore(x), i.text, i.v === 'y' ? 'Yes' : i.v === 'n' ? 'No' : i.v === 'na' ? 'N/A' : 'Not assessed', i.c, kp, x.notes]);
      });
    });
    return rows.map(function (r) { return r.map(c).join(','); }).join('\r\n');
  }

  /* ---------- employees, their logins and role assignments */
  var LOGIN_USERS = {};   // user_id -> app_users row (admins only)

  function showModal(html, onClose) {
    var wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = '<div class="modal card" role="dialog" aria-modal="true">' + html + '<div class="row" style="margin-top:1rem"><span class="spacer"></span><button type="button" class="btn-primary" data-close>Done</button></div></div>';
    document.body.appendChild(wrap);
    function close() { wrap.remove(); if (onClose) onClose(); }
    wrap.querySelector('[data-close]').addEventListener('click', close);
    return wrap;
  }
  function showCredentials(name, login, password) {
    var site = location.origin + location.pathname;
    var text = 'GoodX Procedural Documents\nSite: ' + site + '\nUsername: ' + login + '\nPassword: ' + password;
    var m = showModal('<h2>Login for ' + esc(name) + '</h2>' +
      '<p class="muted">Share these with ' + esc(name) + '. The password is shown <b>only now</b>; if it is lost, use <b>New password</b>.</p>' +
      '<table class="tbl cred"><tr><th>Site</th><td>' + esc(site) + '</td></tr><tr><th>Username</th><td><code>' + esc(login) + '</code></td></tr><tr><th>Password</th><td><code class="pw">' + esc(password) + '</code></td></tr></table>' +
      '<div class="row" style="margin-top:.75rem"><button type="button" id="copycred">📋 Copy login details</button><span class="muted" id="copied"></span></div>');
    m.querySelector('#copycred').addEventListener('click', function () {
      var done = function () { m.querySelector('#copied').textContent = 'Copied.'; };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () { prompt('Copy these details:', text); });
      else prompt('Copy these details:', text);
    });
  }

  function viewEmployees() {
    var day = today();
    var remote = Store.mode() === 'supabase';
    var roleOpts = C.roles.map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.name) + ' (' + esc(unitShort(unit(r.unit))) + ')</option>'; }).join('');
    function loginCell(e) {
      if (!e.user_id) return '<span class="muted">No login</span>' + (isAdmin() && remote ? '<div><button type="button" class="btn-sm" data-mklogin="' + esc(e.id) + '">Create login</button></div>' : '');
      var u = LOGIN_USERS[e.user_id];
      var adm = u && u.is_admin;
      var isMe = S && S.email && u && u.email === S.email;
      return '<code>' + esc(e.login || '') + '</code> ' + (adm ? '<span class="badge c">admin</span>' : '<span class="badge poc">staff</span>') +
        (e.active === false ? ' <span class="badge p">blocked</span>' : '') +
        (isAdmin() && remote ? '<div class="row" style="gap:.3rem;margin-top:.3rem"><button type="button" class="btn-sm" data-reset="' + esc(e.id) + '">New password</button>' +
          (isMe ? '' : '<button type="button" class="btn-sm" data-mkadmin="' + esc(e.id) + '" data-to="' + (adm ? '0' : '1') + '">' + (adm ? 'Make staff' : 'Make admin') + '</button>') + '</div>' : '');
    }
    app.innerHTML =
      '<h1>Employees</h1><p class="muted">Add a person once; they get a login (username + random password) to sign in to this app. Roles stay the same; people move between them — assign from a start date and end it when they move.</p>' +
      (isAdmin() ? '<form id="newemp" class="card stack"><div class="grid3"><label>Full name<input name="full_name" required autocomplete="off"></label><label>Phone<input name="phone" autocomplete="off"></label><label>Email (optional)<input name="email" type="email" autocomplete="off" placeholder="Leave empty to use a username"></label></div>' +
        '<div class="row" style="align-items:end"><label>First role<select name="role"><option value="">None yet</option>' + roleOpts + '</select></label>' +
        (remote ? '<label class="inline"><input type="checkbox" name="mklogin" checked> Create a login</label><label>Access<select name="admin"><option value="0">Staff (view)</option><option value="1">Admin (edit)</option></select></label>' : '<span class="muted">Logins are created only on the online site.</span>') +
        '<span class="spacer"></span><button class="btn-primary" type="submit">+ Add employee</button></div></form>' : '') +
      '<div class="table-scroll" style="margin-top:1rem"><table class="tbl"><thead><tr><th>Employee</th><th>Login</th><th>Role(s) now</th><th>Role history</th>' + (isAdmin() ? '<th>Assign to a role</th><th></th>' : '') + '</tr></thead><tbody>' +
      (EMP.length ? EMP.map(function (e) {
        var hist = ASG.filter(function (a) { return a.employee_id === e.id; }).sort(function (a, b) { return a.start_date < b.start_date ? 1 : -1; });
        var now = hist.filter(function (a) { return activeOn(a, day); });
        return '<tr class="' + (e.active === false ? 'inactive' : '') + '"><td><b>' + esc(e.full_name) + '</b>' + (e.active === false ? ' <span class="badge p">inactive</span>' : '') +
          '<div class="muted" style="font-size:.8rem">' + esc([e.phone, e.email].filter(Boolean).join(' · ')) + '</div></td>' +
          '<td>' + loginCell(e) + '</td>' +
          '<td>' + (now.length ? now.map(function (a) { var r = role(a.role_id); return '<div><a href="#/role/' + esc(a.role_id) + '/pd">' + esc(r ? r.name : a.role_id) + '</a>' +
            (isAdmin() ? ' <button type="button" class="btn-sm" data-end="' + esc(a.id) + '" title="End this assignment">End</button>' : '') + '</div>'; }).join('') : '<span class="muted">No role</span>') + '</td>' +
          '<td style="font-size:.82rem">' + (hist.length ? hist.map(function (a) { var r = role(a.role_id);
            return '<div>' + esc(r ? r.name : a.role_id) + ': ' + esc(a.start_date) + ' → ' + esc(a.end_date || 'now') + (isAdmin() ? ' <a href="#" class="muted" data-delasg="' + esc(a.id) + '" title="Remove this line (mistake)">✕</a>' : '') + '</div>'; }).join('') : '<span class="muted">–</span>') + '</td>' +
          (isAdmin() ? '<td><form class="assign row" data-emp="' + esc(e.id) + '" style="flex-wrap:nowrap;gap:.3rem"><select name="role" required><option value="">Role…</option>' + roleOpts + '</select><input type="date" name="start" value="' + day + '" required style="width:150px"><button type="submit" class="btn-sm btn-primary">Assign</button></form></td>' +
            '<td style="white-space:nowrap"><button type="button" class="btn-sm" data-toggle="' + esc(e.id) + '">' + (e.active === false ? 'Reactivate' : 'Deactivate') + '</button> <button type="button" class="btn-sm btn-danger" data-delemp="' + esc(e.id) + '">Delete</button></td>' : '') + '</tr>';
      }).join('') : '<tr><td colspan="6"><div class="empty">No employees yet.' + (isAdmin() ? ' Add the first one above.' : '') + '</div></td></tr>') +
      '</tbody></table></div>';
    if (!isAdmin()) return;

    // Fetch fresh employees, assignments and login access, then draw the page again (fresh = no refetch).
    function reload() {
      return refreshPeople().then(function () { return remote ? Store.listUsers() : []; }).then(function (us) {
        LOGIN_USERS = {}; (us || []).forEach(function (u) { LOGIN_USERS[u.user_id] = u; });
        viewEmployees.fresh = true;
        if (parseHash().parts[0] === 'employees') viewEmployees();
      }).catch(fail);
    }
    if (remote && !viewEmployees.fresh) { reload(); return; }
    viewEmployees.fresh = false;

    function busy(btn, on) { if (btn) { btn.disabled = on; } }
    document.getElementById('newemp').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = ev.target, btn = f.querySelector('[type=submit]');
      var name = f.full_name.value.trim();
      busy(btn, true);
      Store.saveEmployee({ full_name: name, phone: f.phone.value.trim(), email: f.email.value.trim(), active: true }).then(function (e) {
        var steps = [];
        if (f.role.value) steps.push(Store.saveAssignment({ employee_id: e.id, role_id: f.role.value, start_date: day }));
        return Promise.all(steps).then(function () {
          if (!(f.mklogin && f.mklogin.checked)) return null;
          return Store.staffAdmin('create', e.id, { admin: f.admin.value === '1' });
        }).then(function (cred) {
          toast('Employee added.');
          if (cred) showCredentials(name, cred.login, cred.password);
          return reload();
        });
      }).catch(function (err) { busy(btn, false); fail(err); reload(); });
    });
    app.querySelectorAll('[data-mklogin]').forEach(function (b) {
      b.addEventListener('click', function () {
        var e = emp(b.getAttribute('data-mklogin'));
        busy(b, true);
        Store.staffAdmin('create', e.id, { admin: false }).then(function (cred) { showCredentials(e.full_name, cred.login, cred.password); return reload(); })
          .catch(function (err) { busy(b, false); fail(err); });
      });
    });
    app.querySelectorAll('[data-reset]').forEach(function (b) {
      b.addEventListener('click', function () {
        var e = emp(b.getAttribute('data-reset'));
        if (!confirm('Give ' + e.full_name + ' a new random password? The old one stops working immediately.')) return;
        busy(b, true);
        Store.staffAdmin('reset', e.id).then(function (cred) { busy(b, false); showCredentials(e.full_name, cred.login, cred.password); })
          .catch(function (err) { busy(b, false); fail(err); });
      });
    });
    app.querySelectorAll('[data-mkadmin]').forEach(function (b) {
      b.addEventListener('click', function () {
        var e = emp(b.getAttribute('data-mkadmin')), to = b.getAttribute('data-to') === '1';
        if (!confirm((to ? 'Make ' + e.full_name + ' an admin (can edit everything)?' : 'Make ' + e.full_name + ' staff (view only)?'))) return;
        Store.staffAdmin('admin', e.id, { admin: to }).then(function () { toast('Access changed.'); return reload(); }).catch(fail);
      });
    });
    app.querySelectorAll('form.assign').forEach(function (f) {
      f.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var eid = f.getAttribute('data-emp'), rid = f.role.value, start = f.start.value;
        var dup = ASG.some(function (a) { return a.employee_id === eid && a.role_id === rid && activeOn(a, start); });
        if (dup) { toast('Already in that role on that date.'); return; }
        Store.saveAssignment({ employee_id: eid, role_id: rid, start_date: start }).then(function () { toast('Assigned.'); return reload(); }).catch(fail);
      });
    });
    app.querySelectorAll('[data-end]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = ASG.find(function (x) { return x.id === b.getAttribute('data-end'); });
        var end = prompt('Last day in this role (YYYY-MM-DD):', today());
        if (!end) return;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || end < a.start_date) { toast('Use a date on or after ' + a.start_date + '.'); return; }
        Store.saveAssignment(Object.assign({}, a, { end_date: end })).then(function () { toast('Assignment ended.'); return reload(); }).catch(fail);
      });
    });
    app.querySelectorAll('[data-delasg]').forEach(function (b) {
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        if (!confirm('Remove this assignment line completely? Use "End" instead if the person simply moved roles.')) return;
        Store.deleteAssignment(b.getAttribute('data-delasg')).then(reload).catch(fail);
      });
    });
    app.querySelectorAll('[data-toggle]').forEach(function (b) {
      b.addEventListener('click', function () {
        var e = emp(b.getAttribute('data-toggle')), deactivate = e.active !== false;
        if (deactivate && !confirm('Deactivate ' + e.full_name + '?' + (e.user_id ? ' Their login is blocked until you reactivate them.' : ''))) return;
        var step = e.user_id && remote ? Store.staffAdmin(deactivate ? 'disable' : 'enable', e.id) : Promise.resolve();
        step.then(function () { return Store.saveEmployee(Object.assign({}, e, { active: !deactivate })); })
          .then(function () { toast(deactivate ? 'Deactivated.' : 'Reactivated.'); return reload(); }).catch(fail);
      });
    });
    app.querySelectorAll('[data-delemp]').forEach(function (b) {
      b.addEventListener('click', function () {
        var e = emp(b.getAttribute('data-delemp'));
        if (!confirm('Delete ' + e.full_name + ', their login and their role history? Saved monitoring visits keep the name. Prefer "Deactivate" for people who left.')) return;
        var step = e.user_id && remote ? Store.staffAdmin('delete', e.id) : Promise.resolve();
        step.then(function () { return Store.deleteEmployee(e.id); }).then(function () { toast('Employee deleted.'); return reload(); }).catch(fail);
      });
    });
  }

  /* ---------- to-confirm page */
  function viewQuestions() {
    var blanks = collectBlanks(), groups = {};
    blanks.forEach(function (b) { var g = b.where.split(' — ')[0]; (groups[g] = groups[g] || []).push(b); });
    app.innerHTML = '<h1>Still to confirm</h1>' +
      '<p class="muted">Every blank in the PDs. Nothing has been guessed: each blank prints as "________ (to confirm: …)" until an admin fills it in. Total: ' + (blanks.length + (C.questions || []).length) + '.</p>' +
      '<div class="card q-group"><h3>General questions</h3><ol class="q-list">' + (C.questions || []).map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ol></div>' +
      Object.keys(groups).map(function (g) {
        return '<div class="card q-group" style="margin-top:1rem"><h3>' + esc(g) + '</h3><ol class="q-list">' + groups[g].map(function (b) {
          return '<li>' + esc(b.q) + ' <a class="where" href="' + esc(b.href) + '">' + esc(b.where.split(' — ')[1] || 'open') + '</a></li>';
        }).join('') + '</ol></div>';
      }).join('');
  }

  /* ---------- GoodX reference */
  function viewGoodX() {
    var g = C.goodx || {};
    function list(arr) { return (arr || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join(''); }
    function card(title, body) { return '<div class="card"><h3>' + esc(title) + '</h3>' + body + '</div>'; }
    app.innerHTML = '<h1>GoodX reference</h1><p class="muted">Screens, buttons and lists as they appear in GoodX. Checked in: ' + esc(g.checked || '–') +
      '. These are facts about the system; which ones the clinic uses is decided in the PDs.' + (C.meta.goodxUrl ? ' <a href="' + esc(safeUrl(C.meta.goodxUrl)) + '" target="_blank" rel="noopener">Open GoodX ↗</a>' : '') + '</p>' +
      (g.autoSave ? '<div class="note-box" style="margin-bottom:1rem">⚠ ' + esc(g.autoSave) + '</div>' : '') +
      '<div class="grid2">' +
      card('Entities (top right)', '<ul>' + list(g.entities) + '</ul>') +
      card('Diaries / sites', '<ul>' + list(g.diaries) + '</ul>') +
      card('Booking Type', '<ul>' + list(g.bookingTypes) + '</ul>') +
      card('Booking Status', '<ol>' + list(g.bookingStatuses) + '</ol><p class="muted">Required to save a booking: ' + esc((g.bookingRequired || []).join(', ')) + '</p>') +
      card('Patient actions (Debtors → patient)', '<ul>' + list(g.debtorActions) + '</ul>') +
      card('Clinical file', '<p><b>Tabs:</b> ' + esc((g.clinicalTabs || []).join(' · ')) + '</p><p><b>Medical History sections:</b> ' + esc((g.medicalHistory || []).join(' · ')) + '</p><p><b>Forms Library:</b> ' + esc((g.forms || []).join(' · ')) + '</p>') +
      card('EYE EVAL 2 form', '<ul>' + list(g.eyeEval2) + '</ul>' + (g.scriptForm ? '<p class="muted">' + esc(g.scriptForm) + '</p>' : '')) +
      card('Billing codes seen (Invoice → Add procedure)', '<table class="tbl"><thead><tr><th>Code</th><th>Description</th></tr></thead><tbody>' + (g.codes || []).map(function (c) { return '<tr><td>' + esc(c[0]) + '</td><td>' + esc(c[1]) + '</td></tr>'; }).join('') + '</tbody></table><p class="muted">Invoice will not save without: ' + esc((g.invoiceRequired || []).join(', ')) + '.</p>') +
      card('Receipt', '<p><b>Payment Type:</b> ' + esc((g.paymentTypes || []).join(' · ')) + '</p><p><b>Cash Ledger:</b> ' + esc((g.receiptLedgers || []).join(' · ')) + '</p><p><b>Schemes seen in test data:</b> ' + esc((g.schemesSeen || []).join(' · ')) + '</p>') +
      '</div>';
  }

  /* ---------- 3D */
  function view3D(focus) {
    app.className = 'wide';
    app.innerHTML = '<div class="scape-wrap"><div class="scape-canvas" id="scape"></div>' +
      '<aside class="scape-panel" id="sp"></aside><div class="scape-help">Drag to rotate · right-drag to move · scroll to zoom · click a room or a person</div></div>';
    var panel = document.getElementById('sp');
    function show(sel) {
      if (sel && sel.type === 'role') {
        var r = role(sel.id), u = r && unit(r.unit);
        if (!r) return;
        var ppl = peopleInRole(r.id);
        panel.innerHTML = '<a href="#" id="spback" class="muted" style="font-size:.82rem">← Whole building</a><div style="margin-top:.4rem"><span class="unit-chip" style="' + roleStyle(r) + '">' + esc(unitLabel(u)) + '</span></div><h2>' + esc(r.name) + '</h2><p>' + fmt(r.oneLine) + '</p>' +
          '<p style="font-size:.85rem">👤 ' + (ppl.length ? esc(ppl.map(function (e) { return e.full_name; }).join(', ')) : '<span class="muted">nobody assigned</span>') + '</p>' + relLine(r) +
          '<div class="row" style="margin-top:.75rem"><a class="btn btn-primary" href="#/role/' + esc(r.id) + '/pd">Open PD</a><a class="btn" href="#/role/' + esc(r.id) + '/check">Checklist</a></div>';
      } else if (sel && sel.type === 'unit') {
        var un = unit(sel.id); if (!un) return;
        panel.innerHTML = '<a href="#" id="spback" class="muted" style="font-size:.82rem">← Whole building</a><div style="margin-top:.4rem"><span class="unit-chip" style="' + unitStyle(un) + '">' + esc(unitShort(un)) + '</span></div><h2>' + esc(un.name) + '</h2>' + (un.purpose ? '<p>' + fmt(un.purpose) + '</p>' : '') + '<div class="role-list" style="' + unitStyle(un) + '">' +
          rolesOf(un.id).map(function (r) { return '<a class="role-link" href="#" data-pick="' + esc(r.id) + '"><span class="dot">' + esc(r.code || '') + '</span><span><strong>' + esc(r.name) + '</strong></span></a>'; }).join('') + '</div>';
      } else {
        panel.innerHTML = '<h2>' + esc(C.meta.client) + ' in 3D</h2><p class="muted">Each room is a unit, each person is a role at their workstation. The arcs show the patient journey; purple arcs go with the patient escort.</p>' +
          '<p class="note-box" style="font-size:.8rem">Schematic layout, not the real floor plan.</p>' +
          '<h3 style="font-size:.9rem;margin-top:.75rem">Units</h3><div class="role-list">' + C.units.concat(crossRoles().length ? [NO_UNIT] : []).map(function (u) { return '<a class="role-link" style="' + unitStyle(u) + '" href="#" data-pickunit="' + esc(u.id) + '"><span class="dot">' + esc(u.no || '★') + '</span><span><strong>' + esc(u.name) + '</strong><small class="muted">' + rolesOf(u.id).length + ' role(s)</small></span></a>'; }).join('') + '</div>' +
          '<h3 style="font-size:.9rem;margin-top:.75rem">Patient journey</h3><ol>' + C.flow.map(function (f) { var a = role(f.from), b = role(f.to); return '<li><a href="#" data-pick="' + esc(f.to) + '">' + esc(a ? a.name : '?') + ' → ' + esc(b ? b.name : '?') + '</a></li>'; }).join('') + '</ol>';
      }
      var back = document.getElementById('spback');
      if (back) back.addEventListener('click', function (e) { e.preventDefault(); if (scape) scape.select(null); show(null); });
      panel.querySelectorAll('[data-pick]').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); var s = { type: 'role', id: a.getAttribute('data-pick') }; if (scape) scape.select(s); show(s); }); });
      panel.querySelectorAll('[data-pickunit]').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); var s = { type: 'unit', id: a.getAttribute('data-pickunit') }; if (scape) scape.select(s); show(s); }); });
    }
    var scape = window.Scape3D ? window.Scape3D.mount(document.getElementById('scape'), C, { onSelect: show, panel: panel }) : null;
    if (!scape) document.getElementById('scape').innerHTML = '<div class="empty" style="margin:2rem">The 3D view could not load. It needs an internet connection (to load three.js).</div>';
    var initial = focus ? (role(focus) ? { type: 'role', id: focus } : unit(focus) && focus ? { type: 'unit', id: focus } : null) : null;
    if (scape && initial) scape.select(initial);
    show(initial);
    disposeView = function () { if (scape) scape.dispose(); };
  }

  /* ------------------------------------------------------------------ admin: PD editor */
  function getPath(o, path) { return path.split('.').reduce(function (a, k) { return a == null ? a : a[k]; }, o); }
  function setPath(o, path, v) { var ks = path.split('.'), last = ks.pop(); var t = ks.length ? getPath(o, ks.join('.')) : o; t[last] = v; }

  function srcSelect(path, val) {
    return '<select data-bind="' + path + '">' + [['c', 'Confirmed'], ['poc', 'From POC'], ['p', 'Proposed']].map(function (o) { return '<option value="' + o[0] + '"' + (val === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
  }
  function roleOptions(sel) { return C.roles.map(function (r) { return '<option value="' + esc(r.id) + '"' + (sel === r.id ? ' selected' : '') + '>' + esc(r.name) + ' (' + esc(unitShort(unit(r.unit))) + ')</option>'; }).join(''); }
  function blockHead(label, path, idx, len, extra) {
    return '<header><span class="grip">' + label + '</span>' + (extra || '') + '<span class="spacer"></span>' +
      '<button type="button" class="btn-sm" data-act="up" data-path="' + path + '" data-i="' + idx + '"' + (idx === 0 ? ' disabled' : '') + ' title="Move up">↑</button>' +
      '<button type="button" class="btn-sm" data-act="down" data-path="' + path + '" data-i="' + idx + '"' + (idx === len - 1 ? ' disabled' : '') + ' title="Move down">↓</button>' +
      '<button type="button" class="btn-sm" data-act="dup" data-path="' + path + '" data-i="' + idx + '" title="Duplicate">⧉</button>' +
      '<button type="button" class="btn-sm btn-danger" data-act="del" data-path="' + path + '" data-i="' + idx + '" title="Delete">✕</button></header>';
  }
  function inp(path, val, ph, tag, list) {
    if (tag === 'textarea') return '<textarea data-bind="' + path + '" placeholder="' + esc(ph || '') + '">' + esc(val) + '</textarea>';
    return '<input data-bind="' + path + '" value="' + esc(val) + '" placeholder="' + esc(ph || '') + '"' + (list ? ' list="' + list + '"' : '') + '>';
  }
  var HOW = ['Observe', 'GoodX', 'GoodX diary', 'GoodX invoices', 'GoodX receipts', 'GoodX clinical records', 'GoodX patient files', 'Health 263', 'Paper vs GoodX', 'Observe + GoodX', 'Observe + GoodX diary', 'GoodX / Health 263', 'GoodX booking / invoice', 'GoodX clinical records vs invoices', 'Escort record'];

  function kpiBlocks(r) {
    return (r.kpis || []).map(function (k, i) {
      var p = 'kpis.' + i;
      return '<div class="ed-block">' + blockHead('Measure ' + (i + 1), 'kpis', i, r.kpis.length) + '<div class="body"><div class="grid3">' +
        '<label>Name' + inp(p + '.name', k.name, 'e.g. Booking capture rate') + '</label><label>Count (top)' + inp(p + '.num', k.num, 'What is counted') + '</label><label>Out of (bottom)' + inp(p + '.den', k.den, 'Out of what total') + '</label>' +
        '<label>Source' + inp(p + '.source', k.source, 'e.g. GoodX diary') + '</label><label>How often<select data-bind="' + p + '.freq">' + ['Daily', 'Weekly', 'Monthly'].concat(['Daily', 'Weekly', 'Monthly'].indexOf(k.freq) < 0 && k.freq ? [k.freq] : [])
          .map(function (o) { return '<option' + (o === k.freq ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></label><label>Target' + inp(p + '.target', k.target, 'e.g. 95%') + '</label></div></div></div>';
    }).join('') + '<button type="button" class="btn ed-add" data-act="addkpi">+ Add measure</button>';
  }

  function renderEditor(el, r, part) {
    var y = window.scrollY;
    var n = 0;
    var head = '<div class="admin-bar">✎ Admin editing · changes save automatically · <span id="saved">Up to date</span><span class="spacer"></span>' +
      '<a class="btn btn-sm" href="#/role/' + esc(r.id) + '/pd">View PD</a></div>';
    if (part === 'kpis') {
      el.innerHTML = head + kpiBlocks(r);
    } else {
      el.innerHTML = head +
      '<p class="ed-help">Type <code>{?question?}</code> anywhere to leave a blank that still needs confirming. Blanks print as "________ (to confirm: question)". The "In GoodX" box suggests real GoodX screens (see <a href="#/goodx">GoodX reference</a>).</p>' +
      '<datalist id="gx-paths">' + ((C.goodx && C.goodx.paths) || []).map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
      '<div class="card stack"><h3>Role details</h3><div class="grid3">' +
        '<label>Role name' + inp('name', r.name) + '</label>' +
        '<label>Unit<select data-bind="unit"><option value="">Across all units</option>' + C.units.map(function (u) { return '<option value="' + esc(u.id) + '"' + (u.id === r.unit ? ' selected' : '') + '>' + esc(unitLabel(u)) + '</option>'; }).join('') + '</select></label>' +
        '<label>Code' + inp('code', r.code, 'e.g. R1') + '</label></div>' +
        '<label>Your job in one line' + inp('oneLine', r.oneLine) + '</label>' +
        '<p class="ed-help">Who holds this role is set on the <a href="#/employees">Employees</a> page. Who this role gets the patient from and passes to is set under <a href="#/admin">Admin → Patient journey</a>.</p></div>' +
      '<h3 style="margin-top:1.25rem">Sections and steps</h3>' +
      r.sections.map(function (s, si) {
        var sp = 'sections.' + si;
        return '<div class="ed-section">' +
          '<div class="sec-head"><label>Section title' + inp(sp + '.title', s.title) + '</label>' +
          '<label>Section type<select data-bind="' + sp + '.kind"><option value="start"' + (s.kind === 'start' ? ' selected' : '') + '>Start of day</option><option value="patient"' + (s.kind === 'patient' ? ' selected' : '') + '>Every patient</option><option value="end"' + (s.kind === 'end' ? ' selected' : '') + '>End of day</option></select></label>' +
          '<span class="row" style="gap:.3rem">' +
            '<button type="button" class="btn-sm" data-act="up" data-path="sections" data-i="' + si + '"' + (si === 0 ? ' disabled' : '') + '>↑</button>' +
            '<button type="button" class="btn-sm" data-act="down" data-path="sections" data-i="' + si + '"' + (si === r.sections.length - 1 ? ' disabled' : '') + '>↓</button>' +
            '<button type="button" class="btn-sm btn-danger" data-act="del" data-path="sections" data-i="' + si + '">Delete section</button></span></div>' +
          s.steps.map(function (st, i) {
            n++;
            var p = sp + '.steps.' + i;
            return '<div class="ed-block">' + blockHead('Step ' + n, sp + '.steps', i, s.steps.length, srcSelect(p + '.src', st.src)) +
              '<div class="body"><label>What to do' + inp(p + '.text', st.text, 'Plain instruction, e.g. "Capture the patient\'s name and phone number in GoodX."', 'textarea') + '</label>' +
              '<div class="grid3"><label>In GoodX (screen / button)' + inp(p + '.goodx', st.goodx || '', 'Pick a suggestion or type', null, 'gx-paths') + '</label>' +
              '<label>Done when' + inp(p + '.done', st.done || '', 'How the person knows it is done') + '</label>' +
              '<label>Note' + inp(p + '.note', st.note || '', 'Extra detail or warning') + '</label></div>' +
              '<div><label>Links</label><div class="ed-links">' + (st.links || []).map(function (l, li) {
                var lp = p + '.links.' + li;
                return '<div class="ed-link"><select data-bind="' + lp + '.type" data-rerender="1"><option value="role"' + (l.type === 'role' ? ' selected' : '') + '>Another role\'s PD</option><option value="url"' + (l.type !== 'role' ? ' selected' : '') + '>Web link / GoodX page</option></select>' +
                  inp(lp + '.label', l.label || '', 'Link text') +
                  (l.type === 'role' ? '<select data-bind="' + lp + '.target"><option value="">Choose role…</option>' + roleOptions(l.target) + '</select>' : inp(lp + '.target', l.target || '', 'https://…')) +
                  '<button type="button" class="btn-sm btn-danger" data-act="del" data-path="' + p + '.links" data-i="' + li + '">✕</button></div>';
              }).join('') +
              '<div class="row"><select data-addlink="' + p + '"><option value="">+ Add a link…</option><option value="role">Link to another role\'s PD</option><option value="url">Web link / GoodX page</option></select></div></div></div></div></div>';
          }).join('') +
          '<div class="row"><select data-addstep="' + sp + '" style="max-width:340px"><option value="">+ Add a block to this section…</option><option value="step">Step</option><option value="handover">Hand-over step (send the patient to a role)</option><option value="goodx">GoodX step (with screen / button)</option></select></div>' +
          '</div>';
      }).join('') +
      '<button type="button" class="btn ed-add" data-act="addsection">+ Add section</button>' +

      '<h3 style="margin-top:1.5rem">Rules (never break these)</h3>' +
      (r.rules || []).map(function (x, i) {
        return '<div class="ed-block">' + blockHead('Rule ' + (i + 1), 'rules', i, r.rules.length, srcSelect('rules.' + i + '.src', x.src)) + '<div class="body">' + inp('rules.' + i + '.text', x.text) + '</div></div>';
      }).join('') + '<button type="button" class="btn ed-add" data-act="addrule">+ Add rule</button>' +

      '<h3 style="margin-top:1.5rem">Performance measures (KPIs)</h3>' + kpiBlocks(r) +

      '<h3 style="margin-top:1.5rem">Performance checklist items</h3>' +
      (r.checks || []).map(function (c, i) {
        var p = 'checks.' + i;
        return '<div class="ed-block">' + blockHead('Check ' + (i + 1), 'checks', i, r.checks.length) + '<div class="body"><div class="grid2"><label>Check' + inp(p + '.text', c.text) + '</label>' +
          '<label>How to check<select data-bind="' + p + '.how">' + HOW.concat(c.how && HOW.indexOf(c.how) < 0 ? [c.how] : [])
            .map(function (o) { return '<option' + (o === c.how ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></label></div></div></div>';
      }).join('') + '<button type="button" class="btn ed-add" data-act="addcheck">+ Add checklist item</button>' +
      '<div class="row" style="margin-top:1.5rem"><span class="spacer"></span><button type="button" class="btn-danger" data-act="delrole">Delete this role</button></div>';
    }

    savedEl = document.getElementById('saved');
    window.scrollTo(0, y);

    function rerender() { saveContentNow(); renderEditor(el, r, part); }
    el.querySelectorAll('[data-bind]').forEach(function (f) {
      var ev = f.tagName === 'SELECT' ? 'change' : 'input';
      f.addEventListener(ev, function () {
        setPath(r, f.getAttribute('data-bind'), f.value);
        if (f.getAttribute('data-rerender')) { var lk = getPath(r, f.getAttribute('data-bind').replace(/\.type$/, '')); lk.target = ''; rerender(); return; }
        if (f.getAttribute('data-bind') === 'unit') { saveContentNow(); return; }
        saveContent();
      });
    });
    el.querySelectorAll('[data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var act = b.getAttribute('data-act'), path = b.getAttribute('data-path'), i = +b.getAttribute('data-i');
        var arr = path ? getPath(r, path) : null;
        if (act === 'up' && i > 0) arr.splice(i - 1, 0, arr.splice(i, 1)[0]);
        else if (act === 'down' && i < arr.length - 1) arr.splice(i + 1, 0, arr.splice(i, 1)[0]);
        else if (act === 'dup') { var cp = clone(arr[i]); cp.id = uid('x'); arr.splice(i + 1, 0, cp); }
        else if (act === 'del') { if (!confirm('Delete this ' + (path === 'sections' ? 'section and all its steps' : 'block') + '?')) return; arr.splice(i, 1); }
        else if (act === 'addsection') r.sections.push({ id: uid('s'), kind: 'patient', title: 'New section', steps: [] });
        else if (act === 'addrule') (r.rules = r.rules || []).push({ text: '', src: 'p' });
        else if (act === 'addkpi') (r.kpis = r.kpis || []).push({ id: uid('k'), name: '', num: '', den: '', source: '', freq: 'Weekly', target: '{?target %?}' });
        else if (act === 'addcheck') (r.checks = r.checks || []).push({ id: uid('c'), text: '', how: 'Observe' });
        else if (act === 'delrole') {
          if (!confirm('Delete the whole "' + r.name + '" role, its PD, checklist and its links in the patient journey? Saved monitoring visits and employee history are kept.')) return;
          C.roles = C.roles.filter(function (x) { return x.id !== r.id; });
          C.flow = C.flow.filter(function (f) { return f.from !== r.id && f.to !== r.id; });
          saveContentNow().then(function () { toast('Role deleted.'); location.hash = r.unit ? '#/unit/' + r.unit : '#/'; });
          return;
        }
        rerender();
      });
    });
    el.querySelectorAll('[data-addstep]').forEach(function (s) {
      s.addEventListener('change', function () {
        var sec = getPath(r, s.getAttribute('data-addstep')), kind = s.value;
        if (!kind) return;
        var st = { id: uid('x'), text: '', src: 'p' };
        if (kind === 'handover') { st.text = 'Send the patient to '; st.links = [{ type: 'role', label: '', target: '' }]; }
        if (kind === 'goodx') { st.goodx = ''; st.done = ''; }
        sec.steps.push(st); rerender();
      });
    });
    el.querySelectorAll('[data-addlink]').forEach(function (s) {
      s.addEventListener('change', function () {
        if (!s.value) return;
        var st = getPath(r, s.getAttribute('data-addlink'));
        (st.links = st.links || []).push({ type: s.value, label: '', target: '' }); rerender();
      });
    });
  }

  /* ------------------------------------------------------------------ admin page */
  function viewAdmin() {
    var remote = Store.mode() === 'supabase';
    app.innerHTML =
      '<h1>Admin</h1><div class="admin-bar">Changes save automatically to the ' + (remote ? 'database' : 'browser (local mode)') + '. <span id="saved">Up to date</span></div>' +
      '<div class="card stack" style="margin-top:1rem"><h2>Document details</h2><div class="grid3">' +
        '<label>Client name on documents<input data-m="client" value="' + esc(C.meta.client) + '"></label>' +
        '<label>Version<input data-m="version" value="' + esc(C.meta.version) + '"></label>' +
        '<label>Date<input type="date" data-m="date" value="' + esc(C.meta.date) + '"></label></div>' +
        '<div class="row"><span>Logo:</span>' + (safeImg(C.meta.logo) ? '<img src="' + safeImg(C.meta.logo) + '" alt="" style="height:48px;border:1px solid var(--line);border-radius:6px">' : '<span class="muted">none</span>') +
        '<label class="btn" style="font-weight:500">Change logo<input type="file" id="logo" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden></label><span class="muted" style="font-size:.8rem">PNG/JPG/SVG up to 300 KB. A larger, sharper logo prints better.</span></div></div>' +
      '<div class="card stack" style="margin-top:1rem"><h2>Units</h2>' +
        C.units.map(function (u, i) {
          return '<div class="ed-block"><header><span class="grip">Unit ' + esc(u.no) + '</span><span class="spacer"></span><button type="button" class="btn-sm btn-danger" data-delunit="' + i + '">✕</button></header><div class="body"><div class="grid3">' +
            '<label>Name<input data-u="' + i + '.name" value="' + esc(u.name) + '"></label><label>Number<input type="number" data-u="' + i + '.no" value="' + esc(u.no) + '"></label><label>Colour<input type="color" data-u="' + i + '.color" value="' + esc(u.color) + '"></label></div>' +
            '<label>Purpose<textarea data-u="' + i + '.purpose">' + esc(u.purpose) + '</textarea></label>' +
            '<div class="row">' + rolesOf(u.id).map(function (r) { return '<a class="btn btn-sm" href="#/role/' + esc(r.id) + '/edit">✎ ' + esc(r.name) + '</a>'; }).join('') + '<button type="button" class="btn-sm btn-primary" data-addrole="' + esc(u.id) + '">+ Add role to this unit</button></div></div></div>';
        }).join('') +
        '<div class="ed-block"><header><span class="grip">Across all units</span></header><div class="body"><div class="row">' + crossRoles().map(function (r) { return '<a class="btn btn-sm" href="#/role/' + esc(r.id) + '/edit">✎ ' + esc(r.name) + '</a>'; }).join('') + '<button type="button" class="btn-sm btn-primary" data-addrole="">+ Add role across all units</button></div></div></div>' +
        '<button type="button" class="btn ed-add" id="addunit">+ Add unit</button></div>' +
      '<div class="card stack" style="margin-top:1rem"><h2>Patient journey (how roles connect)</h2><p class="muted" style="margin:0">Each line is one hand-over. The order here is the journey order on the map and in 3D.</p>' +
        C.flow.map(function (f, i) {
          return '<div class="ed-block"><header><span class="grip">' + (i + 1) + '</span><span class="spacer"></span>' +
            '<button type="button" class="btn-sm" data-fmove="up" data-i="' + i + '"' + (i === 0 ? ' disabled' : '') + '>↑</button><button type="button" class="btn-sm" data-fmove="down" data-i="' + i + '"' + (i === C.flow.length - 1 ? ' disabled' : '') + '>↓</button>' +
            '<button type="button" class="btn-sm btn-danger" data-fdel="' + i + '">✕</button></header><div class="body"><div class="grid3">' +
            '<label>From role<select data-f="' + i + '.from">' + roleOptions(f.from) + '</select></label>' +
            '<label>To role<select data-f="' + i + '.to">' + roleOptions(f.to) + '</select></label>' +
            '<label>How<select data-f="' + i + '.via"><option value="">Patient walks over</option><option value="escort"' + (f.via === 'escort' ? ' selected' : '') + '>With the patient escort</option></select></label></div>' +
            '<div class="grid2"><label>What is handed over<input data-f="' + i + '.label" value="' + esc(f.label) + '"></label><label>Status<select data-f="' + i + '.src">' + [['c', 'Confirmed'], ['poc', 'From POC'], ['p', 'Proposed']].map(function (o) { return '<option value="' + o[0] + '"' + (f.src === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label></div></div></div>';
        }).join('') + '<button type="button" class="btn ed-add" id="addflow">+ Add hand-over</button></div>' +
      '<div class="card stack" style="margin-top:1rem"><h2>General questions</h2>' +
        (C.questions || []).map(function (q, i) { return '<div class="row" style="flex-wrap:nowrap"><input data-q="' + i + '" value="' + esc(q) + '"><button type="button" class="btn-sm btn-danger" data-qdel="' + i + '">✕</button></div>'; }).join('') +
        '<button type="button" class="btn ed-add" id="addq">+ Add question</button></div>' +
      (remote ? '<div class="card stack" style="margin-top:1rem" id="users-card"><h2>Who can sign in</h2><div class="muted">Loading…</div></div>' +
        '<div class="card stack" style="margin-top:1rem" id="hist-card"><h2>Change history</h2><div class="muted">Loading…</div></div>' : '') +
      '<div class="card stack" style="margin-top:1rem"><h2>Content file</h2><p class="muted" style="margin:0">Download a copy of all PD content, or load one (for example the first set-up file). Loading replaces everything.</p>' +
      '<div class="row"><button type="button" id="exp" class="btn-primary">Download content (.json)</button><label class="btn" style="font-weight:500">Load content file<input type="file" id="imp" accept=".json" hidden></label></div></div>';
    savedEl = document.getElementById('saved');

    function after() { saveContentNow(); viewAdmin(); }
    app.querySelectorAll('[data-m]').forEach(function (f) { f.addEventListener('input', function () { C.meta[f.getAttribute('data-m')] = f.value; saveContent(); renderShellSoon(); }); });
    app.querySelectorAll('[data-u]').forEach(function (f) { f.addEventListener('input', function () { var p = f.getAttribute('data-u').split('.'); C.units[+p[0]][p[1]] = p[1] === 'no' ? +f.value : f.value; saveContent(); }); });
    app.querySelectorAll('[data-f]').forEach(function (f) { f.addEventListener(f.tagName === 'SELECT' ? 'change' : 'input', function () { var p = f.getAttribute('data-f').split('.'); C.flow[+p[0]][p[1]] = f.value; saveContent(); }); });
    app.querySelectorAll('[data-q]').forEach(function (f) { f.addEventListener('input', function () { C.questions[+f.getAttribute('data-q')] = f.value; saveContent(); }); });
    app.querySelectorAll('[data-qdel]').forEach(function (b) { b.addEventListener('click', function () { C.questions.splice(+b.getAttribute('data-qdel'), 1); after(); }); });
    app.querySelectorAll('[data-fmove]').forEach(function (b) { b.addEventListener('click', function () { var i = +b.getAttribute('data-i'), j = b.getAttribute('data-fmove') === 'up' ? i - 1 : i + 1; C.flow.splice(j, 0, C.flow.splice(i, 1)[0]); after(); }); });
    app.querySelectorAll('[data-fdel]').forEach(function (b) { b.addEventListener('click', function () { if (confirm('Delete this hand-over?')) { C.flow.splice(+b.getAttribute('data-fdel'), 1); after(); } }); });
    app.querySelectorAll('[data-delunit]').forEach(function (b) {
      b.addEventListener('click', function () {
        var u = C.units[+b.getAttribute('data-delunit')];
        if (rolesOf(u.id).length) { alert('Move or delete the roles in this unit first.'); return; }
        if (confirm('Delete unit "' + u.name + '"?')) { C.units.splice(+b.getAttribute('data-delunit'), 1); after(); }
      });
    });
    app.querySelectorAll('[data-addrole]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = uid('r');
        C.roles.push({ id: id, unit: b.getAttribute('data-addrole'), name: 'New role', code: '', oneLine: '{?What is this role\'s job in one line??}',
          sections: [{ id: uid('s'), kind: 'start', title: 'When you start work', steps: [] }, { id: uid('s'), kind: 'patient', title: 'For every patient', steps: [] }, { id: uid('s'), kind: 'end', title: 'Before you leave', steps: [] }],
          rules: [], kpis: [], checks: [] });
        saveContentNow().then(function () { location.hash = '#/role/' + id + '/edit'; });
      });
    });
    document.getElementById('addunit').addEventListener('click', function () {
      var no = C.units.reduce(function (m, u) { return Math.max(m, +u.no || 0); }, 0) + 1;
      C.units.push({ id: uid('u'), no: no, name: 'New unit', color: '#475569', purpose: '{?Purpose of this unit?}' }); after();
    });
    document.getElementById('addflow').addEventListener('click', function () {
      if (!C.roles.length) return;
      C.flow.push({ id: uid('f'), from: C.roles[0].id, to: C.roles[0].id, label: '', via: '', src: 'p' }); after();
    });
    document.getElementById('addq').addEventListener('click', function () { (C.questions = C.questions || []).push(''); after(); });
    document.getElementById('logo').addEventListener('change', function (e) {
      var file = e.target.files[0]; if (!file) return;
      if (file.size > 300 * 1024) { toast('That logo is larger than 300 KB.'); return; }
      var rd = new FileReader();
      rd.onload = function () { C.meta.logo = rd.result; saveContentNow(); renderShell(); viewAdmin(); };
      rd.readAsDataURL(file);
    });
    document.getElementById('exp').addEventListener('click', function () { download('pd-content-' + today() + '.json', JSON.stringify(C, null, 2), 'application/json'); });
    document.getElementById('imp').addEventListener('change', function (e) {
      var file = e.target.files[0]; if (!file) return;
      file.text().then(function (t) {
        var x = JSON.parse(t);
        if (!x || !Array.isArray(x.units) || !Array.isArray(x.roles) || !Array.isArray(x.flow)) throw new Error('That file is not a PD content file.');
        if (!confirm('Replace ALL PD content with "' + file.name + '"? The current version stays in the change history.')) return;
        C = x; return saveContentNow().then(function () { renderShell(); toast('Content loaded.'); viewAdmin(); });
      }).catch(fail);
    });
    if (remote) { loadUsersCard(); loadHistoryCard(); }
  }
  var shellTimer = null;
  function renderShellSoon() { clearTimeout(shellTimer); shellTimer = setTimeout(renderShell, 400); }

  function loadUsersCard() {
    var card = document.getElementById('users-card');
    Store.listUsers().then(function (users) {
      card.innerHTML = '<h2>Who can sign in</h2><p class="muted" style="margin:0">1) Create the login in Supabase (Authentication → Users → Add user; the person sets or receives their own password). 2) Give access here with the same email.</p>' +
        '<table class="tbl"><thead><tr><th>Email</th><th>Access</th><th></th></tr></thead><tbody>' + users.map(function (u) {
          return '<tr><td>' + esc(u.email) + '</td><td>' + (u.is_admin ? '<b>Admin</b> (can edit)' : 'Staff (can view)') + '</td><td style="white-space:nowrap">' +
            (u.email === S.email ? '<span class="muted">you</span>' : '<button type="button" class="btn-sm" data-ua="' + esc(u.user_id) + '" data-to="' + (u.is_admin ? '0' : '1') + '">' + (u.is_admin ? 'Make staff' : 'Make admin') + '</button> <button type="button" class="btn-sm btn-danger" data-ur="' + esc(u.user_id) + '">Remove access</button>') + '</td></tr>';
        }).join('') + '</tbody></table>' +
        '<form id="grant" class="row" style="align-items:end"><label style="flex:2">Email<input name="email" type="email" required></label><label>Access<select name="admin"><option value="0">Staff (view)</option><option value="1">Admin (edit)</option></select></label><button class="btn-primary" type="submit">Give access</button></form>';
      document.getElementById('grant').addEventListener('submit', function (e) {
        e.preventDefault();
        Store.grantAccess(e.target.email.value, e.target.admin.value === '1').then(function (msg) { toast(msg === 'ok' ? 'Access given.' : msg); loadUsersCard(); }).catch(fail);
      });
      card.querySelectorAll('[data-ua]').forEach(function (b) { b.addEventListener('click', function () { Store.setUserAdmin(b.getAttribute('data-ua'), b.getAttribute('data-to') === '1').then(loadUsersCard).catch(fail); }); });
      card.querySelectorAll('[data-ur]').forEach(function (b) { b.addEventListener('click', function () { if (confirm('Remove this person\'s access? Their Supabase login stays but they can no longer see anything.')) Store.removeUser(b.getAttribute('data-ur')).then(loadUsersCard).catch(fail); }); });
    }).catch(fail);
  }
  function loadHistoryCard() {
    var card = document.getElementById('hist-card');
    Store.listHistory().then(function (rows) {
      card.innerHTML = '<h2>Change history</h2><p class="muted" style="margin:0">A snapshot of the PD content is kept for every editing session (latest 60). Restoring replaces the current content; the current version is kept in history too.</p>' +
        (rows.length ? '<table class="tbl"><thead><tr><th>Saved</th><th>By</th><th></th></tr></thead><tbody>' + rows.map(function (h) {
          return '<tr><td>' + esc(new Date(h.saved_at).toLocaleString()) + '</td><td>' + esc(h.saved_by_email || '–') + '</td><td><button type="button" class="btn-sm" data-restore="' + esc(h.id) + '">Restore</button></td></tr>';
        }).join('') + '</tbody></table>' : '<div class="muted">No history yet.</div>');
      card.querySelectorAll('[data-restore]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('Restore this version of the PD content? It replaces what is there now.')) return;
          Store.getHistory(b.getAttribute('data-restore')).then(function (data) { C = data; return saveContentNow(); }).then(function () { renderShell(); toast('Version restored.'); viewAdmin(); }).catch(fail);
        });
      });
    }).catch(fail);
  }

  /* ------------------------------------------------------------------ print */
  function printDraft() { try { return localStorage.getItem(PRINT_KEY) !== '0'; } catch (e) { return true; } }

  function viewPrintPicker() {
    var wk = weekRange();
    function rows(list) {
      return list.map(function (r) {
        return '<tr><td><b>' + esc(r.name) + '</b> <span class="muted">' + esc(r.code || '') + '</span></td>' +
          '<td><a class="btn btn-sm btn-primary" href="#/print/role/' + esc(r.id) + '">🖨 PD (work manual)</a></td>' +
          '<td><a class="btn btn-sm" href="#/print/check/' + esc(r.id) + '">🖨 Blank checklist</a></td></tr>';
      }).join('');
    }
    app.innerHTML = '<h1>Print</h1><p class="muted">Pick one document. Each opens on its own page, ready to print on A4 and laminate.</p>' +
      C.units.concat(crossRoles().length ? [NO_UNIT] : []).map(function (u) {
        return '<div class="card" style="margin-bottom:1rem;border-top:4px solid ' + esc(u.color) + '"><h2 style="margin-top:0">' + esc(unitLabel(u)) + '</h2><div class="table-scroll"><table class="tbl print-pick"><tbody>' + rows(rolesOf(u.id)) + '</tbody></table></div></div>';
      }).join('') +
      '<div class="card"><h2 style="margin-top:0">Other documents</h2><div class="row">' +
      '<a class="btn" href="#/print/journey">🖨 Patient journey overview</a>' +
      '<a class="btn" href="#/print/report?from=' + wk.from + '&to=' + wk.to + '">🖨 This week\'s management report</a>' +
      '<a class="btn" href="#/print/manual">🖨 Complete manual (every role, many pages)</a></div></div>';
  }

  function viewPrint(kind, id, q) {
    var draft = printDraft();
    var bar = '<div class="print-toolbar no-print"><button class="btn-primary" type="button" id="doprint">🖨 Print</button>' +
      '<a class="btn" href="#/print">← All documents</a>' +
      (kind === 'role' || kind === 'manual' ? '<label><input type="checkbox" id="draftmk"' + (draft ? ' checked' : '') + '> Mark proposed steps with † (draft)</label>' : '') +
      '<span class="muted" style="font-size:.85rem">In the print dialog choose A4 and turn on "Background graphics".</span></div>';
    if (kind === 'report') {
      app.innerHTML = bar + '<div class="muted">Loading…</div>';
      Store.listVisits().then(function (all) { app.innerHTML = bar + reportSheet(filterRecords(all, q), q); wirePrintBar(); }).catch(fail);
      return;
    }
    var body = '';
    if (kind === 'role') { var r = role(id); if (!r) return notFound(); body = pdSheet(r, draft); }
    else if (kind === 'check') { var rc = role(id); if (!rc) return notFound(); body = checkSheet(rc); }
    else if (kind === 'journey') body = journeySheet();
    else if (kind === 'manual') body = manualSheets(draft);
    else return notFound();
    app.innerHTML = bar + body;
    wirePrintBar();
  }
  function wirePrintBar() {
    document.getElementById('doprint').addEventListener('click', function () { window.print(); });
    var dm = document.getElementById('draftmk');
    if (dm) dm.addEventListener('change', function () { try { localStorage.setItem(PRINT_KEY, dm.checked ? '1' : '0'); } catch (e) { /* ignore */ } route(); });
  }

  function brandRight() {
    var logo = safeImg(C.meta.logo);
    return '<div class="right">' + (logo ? '<img class="plogo" src="' + logo + '" alt="">' : '') + '<div>' + esc(C.meta.client) + '<br>' + esc(C.meta.title) + '<br>' + esc(C.meta.version) + ' · ' + esc(C.meta.date) + '</div></div>';
  }
  function sheetHead(r, title, eyebrow) {
    return '<div class="ph"><div><div class="eyebrow">' + esc(eyebrow || unitLabel(unit(r.unit))) + '</div><h1>' + esc(title) + '</h1></div>' + brandRight() + '</div>';
  }
  function pdSheet(r, draft) {
    var n = 0, hasProp = false;
    var ins = inFlows(r.id).map(function (f) { var a = role(f.from); return a ? esc(a.name) + (f.via === 'escort' ? ' (with the patient escort)' : '') : ''; }).join(', ');
    var outs = outFlows(r.id).map(function (f) { var b = role(f.to); return b ? esc(b.name) + (f.via === 'escort' ? ' (with the patient escort)' : '') : ''; }).join(', ');
    var cross = !r.unit && !ins && !outs;
    var secs = r.sections.map(function (s) {
      return '<div class="psec"><h2>' + esc(kindLabel(s.kind)) + ' — ' + esc(s.title) + '</h2>' + s.steps.map(function (st) {
        n++;
        var dg = draft && st.src === 'p' ? ' <span class="dagger">†</span>' : '';
        if (dg) hasProp = true;
        var links = (st.links || []).filter(function (l) { return l.type === 'role' ? role(l.target) : safeUrl(l.target); })
          .map(function (l) { return l.type === 'role' ? 'see the ' + esc(role(l.target).name) + ' PD' : esc(l.label || '') + ' ' + esc(l.target); }).join('; ');
        return '<div class="pstep"><div class="n">' + n + '</div><div><div class="t">' + fmt(st.text, true) + dg + '</div>' +
          (st.goodx ? '<div class="m"><b>In GoodX:</b> ' + fmt(st.goodx, true) + '</div>' : '') +
          (st.done ? '<div class="m"><b>Done when:</b> ' + fmt(st.done, true) + '</div>' : '') +
          (st.note ? '<div class="m"><b>Note:</b> ' + fmt(st.note, true) + '</div>' : '') +
          (links ? '<div class="m"><b>Link:</b> ' + links + '</div>' : '') + '</div></div>';
      }).join('') + '</div>';
    }).join('');
    return '<div class="sheet" style="' + roleStyle(r) + '">' + sheetHead(r, r.name) +
      '<div class="pjob">Your job: ' + fmt(r.oneLine, true) + '</div>' +
      (cross ? '<div class="prel"><div style="grid-column:1/-1"><b>Where you work</b>With the patient, through every unit — from Reception to Dispensing.</div></div>'
        : '<div class="prel"><div><b>You get the patient from</b>' + (ins || 'Start of the journey: phone call, WhatsApp or walk-in') + '</div><div><b>You pass the patient to</b>' + (outs || 'End of the journey') + '</div></div>') +
      secs +
      ((r.rules || []).length ? '<div class="psec"><h2>Never break these rules</h2><ul class="prules">' + r.rules.map(function (x) { return '<li>' + fmt(x.text, true) + '</li>'; }).join('') + '</ul></div>' : '') +
      '<div class="psec"><h2>How your work is measured</h2>' + kpiTable(r, true) + '</div>' +
      '<div class="pfoot"><span>' + esc(r.code || '') + ' · ' + esc(r.name) + ' · ' + esc(unitLabel(unit(r.unit))) + '</span><span>' + (hasProp ? '† Proposed step, awaiting management approval. ' : '') + '"________" = still to be confirmed.</span></div></div>';
  }
  function checkSheet(r) {
    var ppl = peopleInRole(r.id).map(function (e) { return e.full_name; }).join(', ');
    return '<div class="sheet" style="' + roleStyle(r) + '">' + sheetHead(r, 'Performance checklist — ' + r.name) +
      '<table class="ptbl" style="margin-top:4mm"><tr><td style="width:33%"><b>Visit date:</b></td><td style="width:33%"><b>Monitored by:</b></td><td><b>Person in this role:</b> ' + esc(ppl) + '</td></tr></table>' +
      '<div class="psec"><h2>Part A — Checklist</h2><table class="ptbl"><thead><tr><th>#</th><th>Check</th><th>How to check</th><th>Yes</th><th>No</th><th>N/A</th><th style="width:28%">Comment</th></tr></thead><tbody>' +
      (r.checks || []).map(function (c, i) { return '<tr><td>' + (i + 1) + '</td><td>' + fmt(c.text, true) + '</td><td>' + esc(c.how || '') + '</td><td><span class="box"></span></td><td><span class="box"></span></td><td><span class="box"></span></td><td></td></tr>'; }).join('') +
      '</tbody></table></div>' +
      '<div class="psec"><h2>Part B — Performance measures</h2><table class="ptbl"><thead><tr><th>Measure</th><th>Count (top)</th><th>Out of (bottom)</th><th>Result %</th><th>Target</th></tr></thead><tbody>' +
      (r.kpis || []).map(function (k) { return '<tr><td><b>' + fmt(k.name, true) + '</b><br><small>' + fmt(k.num, true) + ' ÷ ' + fmt(k.den, true) + '<br>Source: ' + fmt(k.source, true) + '</small></td><td></td><td></td><td></td><td>' + fmt(k.target, true) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      '<div class="psec"><h2>Findings and corrective actions</h2><div style="height:38mm;border:1px solid #777;border-radius:2mm"></div></div>' +
      '<div class="sig"><div>Monitor signature</div><div>Staff member signature</div><div>Supervisor signature</div></div></div>';
  }
  function journeySheet() {
    return '<div class="sheet"><div class="ph"><div><div class="eyebrow">Overview</div><h1>Patient journey</h1></div>' + brandRight() + '</div>' +
      '<div class="psec"><h2>Units and roles</h2><table class="ptbl"><thead><tr><th>Unit</th><th>Role</th><th>Job</th><th>People now</th></tr></thead><tbody>' +
      C.units.concat(crossRoles().length ? [NO_UNIT] : []).map(function (u) {
        return rolesOf(u.id).map(function (r, i) {
          return '<tr>' + (i === 0 ? '<td rowspan="' + rolesOf(u.id).length + '"><b>' + esc(unitLabel(u)) + '</b></td>' : '') + '<td>' + esc(r.name) + '</td><td>' + fmt(r.oneLine, true) + '</td><td>' + esc(peopleInRole(r.id).map(function (e) { return e.full_name; }).join(', ')) + '</td></tr>';
        }).join('');
      }).join('') + '</tbody></table></div>' +
      '<div class="psec"><h2>Hand-overs, in order</h2><ol>' + C.flow.map(function (f) { var a = role(f.from), b = role(f.to); return '<li><b>' + esc(a ? a.name : '?') + '</b> → <b>' + esc(b ? b.name : '?') + '</b>: ' + fmt(f.label, true) + (f.via === 'escort' ? ' (with the patient escort)' : '') + '</li>'; }).join('') + '</ol></div></div>';
  }
  function manualSheets(draft) {
    var cover = '<div class="sheet"><div class="cover">' + (safeImg(C.meta.logo) ? '<img src="' + safeImg(C.meta.logo) + '" alt="" style="width:40mm">' : '') +
      '<div class="muted" style="font-weight:800;letter-spacing:.1em;text-transform:uppercase">' + esc(C.meta.client) + '</div><h1>GoodX Work Manual</h1>' +
      '<p style="font-size:13pt">Procedural Documents (PDs) for every role: what to do in GoodX, step by step, from the start of the day to the end of the day.</p>' +
      '<p>' + esc(C.meta.version) + ' · ' + esc(C.meta.date) + '</p>' +
      '<table class="toc">' + C.units.concat(crossRoles().length ? [NO_UNIT] : []).map(function (u) {
        return '<tr><td colspan="2" style="padding-top:3mm"><b>' + esc(unitLabel(u)) + '</b></td></tr>' + rolesOf(u.id).map(function (r) { return '<tr><td style="padding-left:5mm">' + esc(r.code || '') + '</td><td>' + esc(r.name) + '</td></tr>'; }).join('');
      }).join('') + '</table></div></div>';
    var sheets = [];
    C.units.concat([NO_UNIT]).forEach(function (u) { rolesOf(u.id).forEach(function (r) { sheets.push(pdSheet(r, draft)); }); });
    return cover + journeySheet() + sheets.join('');
  }
  function reportSheet(list, q) {
    var sum = summarise(list);
    var period = (q.from || 'first visit') + ' to ' + (q.to || 'latest visit');
    var head = '<div class="ph"><div><div class="eyebrow">Weekly management report</div><h1>GoodX performance monitoring</h1><div style="font-size:9pt">Period: ' + esc(period) + (q.unit && unit(q.unit) ? ' · ' + esc(unitLabel(unit(q.unit))) : '') + ' · printed ' + today() + '</div></div>' + brandRight() + '</div>';
    if (!list.length) return '<div class="sheet">' + head + '<p style="margin-top:6mm">No monitoring visits were saved in this period.</p></div>';
    var byUnit = {};
    sum.forEach(function (s) { (byUnit[s.unitName] = byUnit[s.unitName] || []).push(s); });
    return '<div class="sheet">' + head +
      '<div class="psec"><h2>Summary</h2><p>' + list.length + ' monitoring visit(s) across ' + sum.length + ' role(s).</p>' +
      '<table class="ptbl"><thead><tr><th>Unit / role</th><th>Visits</th><th>People monitored</th><th>Checklist score</th><th>Measures (combined)</th><th>Most failed checks</th></tr></thead><tbody>' +
      Object.keys(byUnit).map(function (un) {
        return '<tr><td colspan="6" style="background:#f3f3f3"><b>' + esc(un) + '</b></td></tr>' + byUnit[un].map(function (s) {
          var fails = Object.keys(s.fails).sort(function (a, b) { return s.fails[b] - s.fails[a]; }).slice(0, 3);
          return '<tr><td>' + esc(s.roleName) + '</td><td>' + s.visits + '</td><td>' + esc(Object.keys(s.people).join(', ')) + '</td><td><b>' + fmtPct(pct(s.y, s.y + s.n)) + '</b></td>' +
            '<td>' + (Object.keys(s.kpi).map(function (k) { var a = s.kpi[k]; return esc(k) + ': <b>' + fmtPct(pct(a.num, a.den)) + '</b> (' + a.num + '/' + a.den + ')'; }).join('<br>') || '–') + '</td>' +
            '<td>' + (fails.map(function (f) { return esc(f) + ' ×' + s.fails[f]; }).join('<br>') || 'None') + '</td></tr>';
        }).join('');
      }).join('') + '</tbody></table></div>' +
      '<div class="psec"><h2>Findings and corrective actions</h2><table class="ptbl"><thead><tr><th>Date</th><th>Role</th><th>Person</th><th>Score</th><th>Failed checks</th><th>Findings / actions</th></tr></thead><tbody>' +
      list.map(function (x) {
        return '<tr><td>' + esc(x.date) + '</td><td>' + esc(x.roleName) + '</td><td>' + esc(x.staff) + '</td><td>' + fmtPct(recScore(x)) + '</td><td>' +
          (x.items.filter(function (i) { return i.v === 'n'; }).map(function (i) { return esc(i.text) + (i.c ? ' (' + esc(i.c) + ')' : ''); }).join('<br>') || 'None') + '</td><td>' + esc(x.notes) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="sig"><div>Prepared by</div><div>Reviewed by (management)</div><div>Date</div></div></div>';
  }

  function notFound() { app.innerHTML = '<div class="empty">That page does not exist. <a href="#/">Go to Units &amp; roles</a>.</div>'; }

  /* ------------------------------------------------------------------ sign-in and first start */
  function screen(html) { document.getElementById('topbar').hidden = true; app.className = 'gate'; app.innerHTML = '<div class="gate-card card">' + html + '</div>'; }

  function viewLogin(msg) {
    document.title = 'Sign in — Procedural Documents';
    screen('<h1>Procedural Documents</h1><p class="muted">Sign in with the username (or email) and password you were given.</p>' +
      (msg ? '<div class="note-box">' + esc(msg) + '</div>' : '') +
      '<form id="login" class="stack"><label>Username or email<input name="email" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>' +
      '<label>Password<input name="password" type="password" autocomplete="current-password" required></label>' +
      '<button class="btn-primary" type="submit" style="width:100%;justify-content:center">Sign in</button></form>');
    document.getElementById('login').addEventListener('submit', function (e) {
      e.preventDefault();
      var f = e.target, b = f.querySelector('button'); b.disabled = true; b.textContent = 'Signing in…';
      Store.signIn(f.email.value.trim(), f.password.value).then(start).catch(function (err) { viewLogin(err.message || 'Could not sign in.'); });
    });
  }

  function viewNoContent() {
    if (!isAdmin() && !(S && S.local)) {
      screen('<h1>Not set up yet</h1><p>The Procedural Documents have not been loaded yet. Please ask an admin.</p><button type="button" id="so">Sign out</button>');
      document.getElementById('so').addEventListener('click', function () { Store.signOut().then(function () { location.reload(); }); });
      return;
    }
    screen('<h1>First start</h1><p>The database is empty. Load the PD content file you were given (for example <code>seed-content.json</code>). After that, all changes are saved in the database.</p>' +
      '<label class="btn btn-primary" style="font-weight:500">Load content file<input type="file" id="seed" accept=".json" hidden></label>');
    document.getElementById('seed').addEventListener('change', function (e) {
      var file = e.target.files[0]; if (!file) return;
      file.text().then(function (t) {
        var x = JSON.parse(t);
        if (!x || !Array.isArray(x.units) || !Array.isArray(x.roles)) throw new Error('That file is not a PD content file.');
        return Store.saveContent(x).then(function () { C = x; start(); });
      }).catch(fail);
    });
  }

  function start() {
    var mode = Store.mode();
    if (mode === 'unconfigured') {
      screen('<h1>Not connected</h1><p>This site is not connected to its database yet. Add the Supabase URL and key to <code>js/config.js</code>.</p>');
      return;
    }
    if (mode === 'offline') {
      screen('<h1>Cannot load</h1><p>The login library could not be loaded. Check the internet connection and reload the page.</p>');
      return;
    }
    Store.session().then(function (s) {
      if (!s) return viewLogin();
      if (s.noAccess) {
        screen('<h1>No access</h1><p>You are signed in as ' + esc(s.email) + ', but this account has not been given access yet. Ask an admin.</p><button type="button" id="so">Sign out</button>');
        document.getElementById('so').addEventListener('click', function () { Store.signOut().then(function () { location.reload(); }); });
        return;
      }
      S = s;
      return Promise.all([Store.loadContent(), refreshPeople()]).then(function (r) {
        C = r[0];
        if (!C) return viewNoContent();
        C.goodx = C.goodx || {};
        C.questions = C.questions || [];
        document.title = C.meta.client + ' — GoodX PDs';
        renderShell();
        route();
      });
    }).catch(function (e) { screen('<h1>Something went wrong</h1><p>' + esc(e.message || e) + '</p><button type="button" onclick="location.reload()">Try again</button>'); });
  }

  window.addEventListener('hashchange', route);
  start();
})();
