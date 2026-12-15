/*
 * 3D view of the practice as a building: each unit is a room (walls with a doorway onto a shared corridor),
 * each role is a person at a workstation, cross-unit roles stand in the corridor, and the patient journey
 * is drawn as arcs above the walls. Schematic layout, not the real floor plan. Uses three.js r128 globals.
 */
window.Scape3D = (function () {
  'use strict';

  var WALL_H = 3, WALL_T = 0.25, ROOM_D = 13, CORRIDOR = 7, ESCORT = '#7c3aed';

  function mount(container, C, handlers) {
    var T = window.THREE;
    if (!T || !T.OrbitControls || !T.CSS2DRenderer) return null;
    handlers = handlers || {};
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function W() { return container.clientWidth || 800; }
    function H() { return container.clientHeight || 600; }

    var renderer = new T.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W(), H());
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    var labels = new T.CSS2DRenderer();
    labels.setSize(W(), H());
    labels.domElement.className = 'label-layer';
    container.appendChild(labels.domElement);

    var scene = new T.Scene();
    scene.background = new T.Color('#e9eff4');
    var camera = new T.PerspectiveCamera(40, W() / H(), 0.1, 600);
    var controls = new T.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.minDistance = 8;
    controls.maxDistance = 160;

    scene.add(new T.HemisphereLight(0xffffff, 0xa7b4c2, 0.8));
    var sun = new T.DirectionalLight(0xffffff, 0.7);
    sun.position.set(-20, 45, 30);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    scene.add(sun);

    function mat(color, opts) { return new T.MeshStandardMaterial(Object.assign({ color: color, roughness: 0.8 }, opts || {})); }
    function box(w, h, d, m, x, y, z) {
      var b = new T.Mesh(new T.BoxGeometry(w, h, d), m);
      b.position.set(x, y, z); b.castShadow = true; b.receiveShadow = true;
      scene.add(b); return b;
    }
    function label(html, cls, color) {
      var d = document.createElement('div');
      d.className = cls; d.innerHTML = html;
      if (color) d.style.setProperty('--uc', color);
      return new T.CSS2DObject(d);
    }

    /* ---------------------------------------------------------------- layout */
    var units = C.units.slice();
    var rolesOf = function (uid) { return C.roles.filter(function (r) { return (r.unit || '') === uid; }); };
    var widths = units.map(function (u) { return Math.max(11, rolesOf(u.id).length * 6 + 3); });
    var totalW = widths.reduce(function (s, w) { return s + w; }, 0);
    var x0 = -totalW / 2;
    var pickables = [], rolePos = {}, roleObj = {}, unitObj = {};

    // building slab + corridor
    var slab = box(totalW + 4, 0.4, ROOM_D + CORRIDOR + 4, mat('#cfd8e0'), 0, -0.2, CORRIDOR / 2);
    slab.castShadow = false;
    var corridor = new T.Mesh(new T.PlaneGeometry(totalW, CORRIDOR), mat('#f4f1ea'));
    corridor.rotation.x = -Math.PI / 2; corridor.position.set(0, 0.02, ROOM_D / 2 + CORRIDOR / 2); corridor.receiveShadow = true;
    scene.add(corridor);
    var corrLabel = label('Corridor', 'l3-corridor');
    corrLabel.position.set(x0 + 3.5, 0.3, ROOM_D / 2 + CORRIDOR - 1);
    scene.add(corrLabel);
    // outer wall behind corridor (low, so it does not hide anything) and entrance
    var lowWall = mat('#b8c4cf');
    box(totalW / 2 - 3, 1, WALL_T, lowWall, x0 + (totalW / 2 - 3) / 2, 0.5, ROOM_D / 2 + CORRIDOR);
    box(totalW / 2 - 3, 1, WALL_T, lowWall, -x0 - (totalW / 2 - 3) / 2, 0.5, ROOM_D / 2 + CORRIDOR);
    var ent = label('Entrance', 'l3-corridor');
    ent.position.set(0, 0.4, ROOM_D / 2 + CORRIDOR + 0.5);
    scene.add(ent);

    var wallMat = mat('#f8fafc', { roughness: 0.9 });
    var deskMat = mat('#8b6b4a', { roughness: 0.6 });
    var cursor = x0;
    units.forEach(function (u, i) {
      var w = widths[i], cx = cursor + w / 2, color = new T.Color(u.color || '#475569');
      cursor += w;
      // floor
      var floor = new T.Mesh(new T.PlaneGeometry(w - WALL_T, ROOM_D - WALL_T), mat(color.clone().lerp(new T.Color('#ffffff'), 0.78)));
      floor.rotation.x = -Math.PI / 2; floor.position.set(cx, 0.03, 0); floor.receiveShadow = true;
      floor.userData = { type: 'unit', id: u.id };
      scene.add(floor); pickables.push(floor);
      // walls: back, left (shared), right on the last room, front with doorway
      box(w, WALL_H, WALL_T, wallMat, cx, WALL_H / 2, -ROOM_D / 2);
      box(WALL_T, WALL_H, ROOM_D, wallMat, cx - w / 2, WALL_H / 2, 0);
      if (i === units.length - 1) box(WALL_T, WALL_H, ROOM_D, wallMat, cx + w / 2, WALL_H / 2, 0);
      var door = 3.2, side = (w - door) / 2;
      box(side, WALL_H, WALL_T, wallMat, cx - w / 2 + side / 2, WALL_H / 2, ROOM_D / 2);
      box(side, WALL_H, WALL_T, wallMat, cx + w / 2 - side / 2, WALL_H / 2, ROOM_D / 2);
      // coloured strip on top of the walls so rooms read as units from above
      var strip = mat(color);
      box(w, 0.12, WALL_T + 0.05, strip, cx, WALL_H + 0.06, -ROOM_D / 2);
      box(side, 0.12, WALL_T + 0.05, strip, cx - w / 2 + side / 2, WALL_H + 0.06, ROOM_D / 2);
      box(side, 0.12, WALL_T + 0.05, strip, cx + w / 2 - side / 2, WALL_H + 0.06, ROOM_D / 2);
      // room sign above the doorway
      var sign = label('Unit ' + esc(u.no) + ' · ' + esc(u.name), 'l3-unit', u.color);
      sign.position.set(cx, WALL_H + 0.9, ROOM_D / 2);
      sign.element.addEventListener('click', function () { select({ type: 'unit', id: u.id }, true); });
      scene.add(sign);
      unitObj[u.id] = { center: new T.Vector3(cx, 0, 0), w: w };

      // workstations: desks along the back half, people facing the door
      var rs = rolesOf(u.id), n = rs.length;
      rs.forEach(function (r, j) {
        var px = n === 1 ? cx : cx - w / 2 + 3 + j * ((w - 6) / Math.max(1, n - 1));
        var pz = j % 2 ? -1.2 : -3.4;
        addPerson(r, px, pz, color, u.color, true);
      });
    });

    // roles that work across all units stand in the corridor
    var cross = rolesOf('');
    cross.forEach(function (r, j) {
      addPerson(r, (j - (cross.length - 1) / 2) * 6, ROOM_D / 2 + CORRIDOR / 2, new T.Color(ESCORT), ESCORT, false);
    });

    function addPerson(r, px, pz, color, css, desk) {
      var g = new T.Group();
      g.position.set(px, 0, pz);
      if (desk) {
        var top = new T.Mesh(new T.BoxGeometry(2.6, 0.12, 1.1), deskMat); top.position.set(0, 1, 1); top.castShadow = true;
        var legs = new T.Mesh(new T.BoxGeometry(2.4, 0.9, 0.9), mat('#a58463')); legs.position.set(0, 0.5, 1); legs.castShadow = true;
        var screen = new T.Mesh(new T.BoxGeometry(0.9, 0.6, 0.06), mat('#1f2937', { roughness: 0.3 })); screen.position.set(0, 1.45, 1.25);
        top.userData = legs.userData = screen.userData = { type: 'role', id: r.id };
        g.add(top); g.add(legs); g.add(screen);
        pickables.push(top, legs, screen);
      }
      var body = new T.Mesh(new T.CylinderGeometry(0.42, 0.5, 1.5, 20), mat(color, { roughness: 0.5 }));
      body.position.y = 0.75; body.castShadow = true;
      var head = new T.Mesh(new T.SphereGeometry(0.36, 20, 16), mat('#f1d3b3', { roughness: 0.6, emissive: color, emissiveIntensity: 0 }));
      head.position.y = 1.85; head.castShadow = true;
      body.userData = head.userData = { type: 'role', id: r.id };
      g.add(body); g.add(head);
      scene.add(g);
      pickables.push(body, head);
      var rl = label(esc(r.name), 'l3-role', css);
      rl.position.set(0, 2.7, 0);
      rl.element.addEventListener('click', function () { select({ type: 'role', id: r.id }, true); });
      g.add(rl);
      rolePos[r.id] = new T.Vector3(px, 2.3, pz);
      roleObj[r.id] = { group: g, body: body, label: rl.element };
    }

    /* ---------------------------------------------------------------- patient journey arcs (above the walls) */
    var movers = [];
    C.flow.forEach(function (f, i) {
      var a = rolePos[f.from], b = rolePos[f.to];
      if (!a || !b || f.from === f.to) return;
      var dist = a.distanceTo(b);
      var mid = a.clone().add(b).multiplyScalar(0.5);
      mid.y = WALL_H + 3 + dist * 0.18;
      var curve = new T.QuadraticBezierCurve3(a.clone(), mid, b.clone());
      var viaE = f.via === 'escort';
      var col = viaE ? ESCORT : '#334155';
      scene.add(new T.Mesh(new T.TubeGeometry(curve, 64, 0.08, 8, false), mat(col, { transparent: true, opacity: 0.85 })));
      var cone = new T.Mesh(new T.ConeGeometry(0.28, 0.8, 14), mat(col));
      cone.position.copy(curve.getPoint(0.92));
      cone.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), curve.getTangent(0.92).normalize());
      scene.add(cone);
      var num = label(String(i + 1), 'l3-step' + (viaE ? ' escort' : ''));
      num.position.copy(curve.getPoint(0.5));
      num.element.title = (i + 1) + '. ' + plain(f.label);
      scene.add(num);
      var dot = new T.Mesh(new T.SphereGeometry(0.24, 14, 10), mat(viaE ? '#c4b5fd' : '#f8fafc', { emissive: viaE ? ESCORT : '#94a3b8', emissiveIntensity: 0.6 }));
      dot.position.copy(curve.getPoint(0.5));
      scene.add(dot);
      movers.push({ curve: curve, dot: dot, offset: i * 0.37 });
    });

    /* ---------------------------------------------------------------- camera: fit the whole building in the free area */
    var bounds = { minX: x0 - 2, maxX: -x0 + 2, minZ: -ROOM_D / 2 - 1, maxZ: ROOM_D / 2 + CORRIDOR + 1 };
    function panelWidth() {
      var p = handlers.panel;
      if (!p || W() < 760) return 0;
      return p.getBoundingClientRect().width + 24;
    }
    var HOME = null;
    function computeHome() {
      var elev = 0.78; // radians above the horizon
      var vfov = camera.fov * Math.PI / 180;
      var aspect = W() / H();
      var pw = panelWidth(), free = Math.max(0.35, (W() - pw) / W());
      var tanH = Math.tan(vfov / 2) * aspect * free;
      var spanX = bounds.maxX - bounds.minX + 4, spanZ = bounds.maxZ - bounds.minZ + 4;
      var dW = (spanX / 2) / tanH;
      var dH = (spanZ * Math.sin(elev) / 2 + WALL_H) / Math.tan(vfov / 2);
      var d = Math.max(dW, dH) * 1.08;
      var cz = (bounds.minZ + bounds.maxZ) / 2;
      // move the target right so the building sits in the middle of the area left of the panel
      var shift = (pw / 2) / (W() / 2) * Math.tan(vfov / 2) * aspect * d;
      var target = new T.Vector3(shift, 1, cz);
      var pos = new T.Vector3(shift, Math.sin(elev) * d + 1, cz + Math.cos(elev) * d);
      return { t: target, c: pos };
    }
    HOME = computeHome();
    camera.position.copy(HOME.c);
    controls.target.copy(HOME.t);
    sun.shadow.camera.left = -totalW; sun.shadow.camera.right = totalW; sun.shadow.camera.top = 40; sun.shadow.camera.bottom = -40; sun.shadow.camera.far = 160;
    sun.shadow.camera.updateProjectionMatrix();

    /* ---------------------------------------------------------------- selection */
    var selected = null, camGoal = null, targetGoal = null;
    var raycaster = new T.Raycaster(), mouse = new T.Vector2();
    function setHighlight() {
      Object.keys(roleObj).forEach(function (id) {
        var o = roleObj[id], r = C.roles.find(function (x) { return x.id === id; });
        var on = selected && ((selected.type === 'role' && selected.id === id) || (selected.type === 'unit' && r && (r.unit || '') === selected.id));
        o.body.material.emissive = o.body.material.color.clone();
        o.body.material.emissiveIntensity = on ? 0.45 : 0;
        o.group.scale.setScalar(on && selected.type === 'role' ? 1.18 : 1);
        o.label.classList.toggle('sel', !!(selected && selected.type === 'role' && selected.id === id));
      });
    }
    function focusOn(sel) {
      var c, d;
      if (!sel) { HOME = computeHome(); c = HOME.t.clone(); d = HOME.c.clone(); }
      else if (sel.type === 'unit' && unitObj[sel.id]) { c = unitObj[sel.id].center.clone(); c.y = 1; d = c.clone().add(new T.Vector3(0, 14, 17)); }
      else if (sel.type === 'unit' && sel.id === '') { c = new T.Vector3(0, 1, ROOM_D / 2 + CORRIDOR / 2); d = c.clone().add(new T.Vector3(0, 12, 16)); }
      else if (sel.type === 'role' && rolePos[sel.id]) { c = rolePos[sel.id].clone(); c.y = 1.5; d = c.clone().add(new T.Vector3(0, 7, 10)); }
      else return;
      targetGoal = c; camGoal = d;
      if (reduced) { controls.target.copy(c); camera.position.copy(d); camGoal = targetGoal = null; }
    }
    function select(sel, fromScene) {
      selected = sel; setHighlight(); focusOn(sel);
      if (fromScene && handlers.onSelect) handlers.onSelect(sel);
    }
    function pick(ev) {
      var rc = renderer.domElement.getBoundingClientRect();
      mouse.x = ((ev.clientX - rc.left) / rc.width) * 2 - 1;
      mouse.y = -((ev.clientY - rc.top) / rc.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      var hit = raycaster.intersectObjects(pickables, false)[0];
      return hit ? hit.object.userData : null;
    }
    var down = null;
    renderer.domElement.addEventListener('pointerdown', function (ev) { down = { x: ev.clientX, y: ev.clientY }; });
    renderer.domElement.addEventListener('pointerup', function (ev) {
      if (!down) return;
      var moved = Math.abs(ev.clientX - down.x) + Math.abs(ev.clientY - down.y);
      down = null;
      if (moved > 6) return;
      var hit = pick(ev);
      if (hit && hit.type) select({ type: hit.type, id: hit.id }, true);
    });
    renderer.domElement.addEventListener('pointermove', function (ev) {
      if (down) return;
      renderer.domElement.style.cursor = pick(ev) ? 'pointer' : 'grab';
    });
    controls.addEventListener('start', function () { camGoal = targetGoal = null; });

    /* ---------------------------------------------------------------- loop + resize */
    var raf = 0, t0 = performance.now();
    function tick(now) {
      raf = requestAnimationFrame(tick);
      var t = (now - t0) / 1000;
      if (!reduced) movers.forEach(function (m) { m.dot.position.copy(m.curve.getPoint((t * 0.16 + m.offset) % 1)); });
      if (camGoal) {
        camera.position.lerp(camGoal, 0.08);
        controls.target.lerp(targetGoal, 0.08);
        if (camera.position.distanceTo(camGoal) < 0.05) camGoal = targetGoal = null;
      }
      controls.update();
      renderer.render(scene, camera);
      labels.render(scene, camera);
    }
    raf = requestAnimationFrame(tick);

    var ro = new ResizeObserver(function () {
      camera.aspect = W() / H();
      camera.updateProjectionMatrix();
      renderer.setSize(W(), H());
      labels.setSize(W(), H());
      if (!selected) { HOME = computeHome(); camera.position.copy(HOME.c); controls.target.copy(HOME.t); }
    });
    ro.observe(container);

    return {
      select: function (sel) { select(sel, false); },
      dispose: function () {
        cancelAnimationFrame(raf);
        ro.disconnect();
        controls.dispose();
        scene.traverse(function (o) { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
        renderer.dispose();
        container.innerHTML = '';
      }
    };
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function plain(s) { return String(s || '').replace(/\{\?(.+?)\?\}/g, function (_, q) { return '[' + q + ']'; }); }

  return { mount: mount };
})();
