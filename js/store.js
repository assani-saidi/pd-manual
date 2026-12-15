/*
 * Data layer. Same promise-based API for two back ends:
 *   - Supabase (SQL database + login) when js/config.js has a URL and key
 *   - local mode (browser storage, no real login) when opened from this computer without config
 */
window.Store = (function () {
  'use strict';

  var cfg = window.APP_CONFIG || {};
  var isLocalHost = location.protocol === 'file:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  var hasRemote = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
  var mode = hasRemote ? 'supabase' : (isLocalHost ? 'local' : 'unconfigured');
  var sb = null;
  if (mode === 'supabase') {
    if (window.supabase && window.supabase.createClient) sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
    else mode = 'offline';
  }

  function uid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function check(res) { if (res.error) throw new Error(res.error.message); return res.data; }

  /* ------------------------------------------------------------ local mode */
  var L = {
    get: function (k, d) { try { var v = localStorage.getItem('pdapp-' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('pdapp-' + k, JSON.stringify(v)); } catch (e) { throw new Error('Browser storage is blocked.'); } },
    del: function (k) { try { localStorage.removeItem('pdapp-' + k); } catch (e) { /* ignore */ } }
  };
  function upsertLocal(key, row) {
    var list = L.get(key, []);
    if (!row.id) row.id = uid(key[0]);
    var i = list.findIndex(function (x) { return x.id === row.id; });
    if (i >= 0) list[i] = row; else list.push(row);
    L.set(key, list);
    return row;
  }
  function deleteLocal(key, id) { L.set(key, L.get(key, []).filter(function (x) { return x.id !== id; })); }

  /* ------------------------------------------------------------ mapping visits <-> table */
  function visitToRow(v) {
    return {
      role_id: v.roleId, role_name: v.roleName, unit_id: v.unitId, unit_name: v.unitName,
      employee_id: v.employeeId || null, staff_name: v.staff, monitor: v.monitor, visit_date: v.date,
      items: v.items, kpis: v.kpis, notes: v.notes
    };
  }
  function rowToVisit(r) {
    return {
      id: r.id, roleId: r.role_id, roleName: r.role_name, unitId: r.unit_id, unitName: r.unit_name,
      employeeId: r.employee_id, staff: r.staff_name, monitor: r.monitor, date: r.visit_date,
      items: r.items || [], kpis: r.kpis || [], notes: r.notes || '', saved: r.created_at
    };
  }

  var api = {
    mode: function () { return mode; },

    /* ---------- session */
    session: function () {
      if (mode === 'local') {
        return Promise.resolve({ email: 'local', isAdmin: L.get('local-admin', false), local: true });
      }
      if (!sb) return Promise.resolve(null);
      return sb.auth.getSession().then(function (r) {
        var s = r.data && r.data.session;
        if (!s) return null;
        return sb.from('app_users').select('is_admin, display_name, email').eq('user_id', s.user.id).maybeSingle().then(function (q) {
          if (q.error || !q.data) return { email: s.user.email, noAccess: true };
          return { email: s.user.email, name: q.data.display_name, isAdmin: !!q.data.is_admin };
        });
      });
    },
    signIn: function (login, password) {
      login = String(login || '').trim().toLowerCase();
      var email = login.indexOf('@') >= 0 ? login : login + '@' + (cfg.staffDomain || 'staff.invalid');
      return sb.auth.signInWithPassword({ email: email, password: password }).then(function (r) {
        if (r.error && /invalid login credentials/i.test(r.error.message)) throw new Error('Wrong username or password.');
        return check(r);
      });
    },
    changePassword: function (password) {
      return sb.auth.updateUser({ password: password }).then(check);
    },
    // Create / reset / block / delete an employee's login (server function with the admin key).
    staffAdmin: function (action, employeeId, extra) {
      if (mode !== 'supabase') return Promise.reject(new Error('Logins need the online database (not available in local mode).'));
      var body = Object.assign({ action: action, employee_id: employeeId }, extra || {});
      return sb.functions.invoke('staff-admin', { body: body }).then(function (r) {
        if (!r.error) {
          if (r.data && r.data.error) throw new Error(r.data.error);
          return r.data;
        }
        var ctx = r.error.context;
        if (ctx && typeof ctx.json === 'function') {
          return ctx.json().then(function (j) { throw new Error((j && j.error) || r.error.message); }, function () { throw new Error(r.error.message); });
        }
        throw new Error(r.error.message);
      });
    },
    signOut: function () {
      if (mode === 'local') return Promise.resolve();
      return sb.auth.signOut();
    },
    setLocalAdmin: function (on) { L.set('local-admin', !!on); },

    /* ---------- PD content */
    loadContent: function () {
      if (mode === 'local') return Promise.resolve(L.get('content', null));
      return sb.from('content').select('data').eq('id', 1).maybeSingle().then(function (r) { return check(r) ? r.data.data : null; });
    },
    saveContent: function (data) {
      if (mode === 'local') { L.set('content', data); return Promise.resolve(); }
      return sb.from('content').upsert({ id: 1, data: data }).then(check);
    },
    clearLocalContent: function () { L.del('content'); },
    listHistory: function () {
      if (mode === 'local') return Promise.resolve([]);
      return sb.from('content_history').select('id, saved_at, saved_by_email').order('id', { ascending: false }).limit(60).then(check);
    },
    getHistory: function (id) {
      return sb.from('content_history').select('data').eq('id', id).single().then(function (r) { return check(r).data; });
    },

    /* ---------- employees */
    listEmployees: function () {
      if (mode === 'local') return Promise.resolve(L.get('employees', []).slice().sort(function (a, b) { return a.full_name.localeCompare(b.full_name); }));
      return sb.from('employees').select('*').order('full_name').then(check);
    },
    saveEmployee: function (e) {
      if (mode === 'local') return Promise.resolve(upsertLocal('employees', e));
      var row = { full_name: e.full_name, phone: e.phone || null, email: e.email || null, notes: e.notes || null, active: e.active !== false };
      var q = e.id ? sb.from('employees').update(row).eq('id', e.id) : sb.from('employees').insert(row);
      return q.select().single().then(check);
    },
    deleteEmployee: function (id) {
      if (mode === 'local') {
        deleteLocal('employees', id);
        L.set('assignments', L.get('assignments', []).filter(function (a) { return a.employee_id !== id; }));
        return Promise.resolve();
      }
      return sb.from('employees').delete().eq('id', id).then(check);
    },

    /* ---------- role assignments */
    listAssignments: function () {
      if (mode === 'local') return Promise.resolve(L.get('assignments', []));
      return sb.from('role_assignments').select('*').order('start_date', { ascending: false }).then(check);
    },
    saveAssignment: function (a) {
      if (mode === 'local') return Promise.resolve(upsertLocal('assignments', a));
      var row = { employee_id: a.employee_id, role_id: a.role_id, start_date: a.start_date, end_date: a.end_date || null, notes: a.notes || null };
      var q = a.id ? sb.from('role_assignments').update(row).eq('id', a.id) : sb.from('role_assignments').insert(row);
      return q.select().single().then(check);
    },
    deleteAssignment: function (id) {
      if (mode === 'local') { deleteLocal('assignments', id); return Promise.resolve(); }
      return sb.from('role_assignments').delete().eq('id', id).then(check);
    },

    /* ---------- monitoring visits */
    listVisits: function () {
      if (mode === 'local') return Promise.resolve(L.get('visits', []));
      return sb.from('visits').select('*').order('visit_date', { ascending: false }).then(function (r) { return check(r).map(rowToVisit); });
    },
    saveVisit: function (v) {
      if (mode === 'local') { v.id = v.id || uid('v'); v.saved = new Date().toISOString(); return Promise.resolve(upsertLocal('visits', v)); }
      return sb.from('visits').insert(visitToRow(v)).select().single().then(function (r) { return rowToVisit(check(r)); });
    },
    deleteVisit: function (id) {
      if (mode === 'local') { deleteLocal('visits', id); return Promise.resolve(); }
      return sb.from('visits').delete().eq('id', id).then(check);
    },
    importVisits: function (list) {
      if (mode === 'local') {
        var have = L.get('visits', []), ids = {};
        have.forEach(function (x) { ids[x.id] = 1; });
        var add = list.filter(function (x) { return x && x.id && !ids[x.id]; });
        L.set('visits', have.concat(add));
        return Promise.resolve(add.length);
      }
      var rows = list.filter(function (x) { return x && x.roleId; }).map(visitToRow);
      if (!rows.length) return Promise.resolve(0);
      return sb.from('visits').insert(rows).then(function (r) { check(r); return rows.length; });
    },

    /* ---------- app users (who may log in) */
    listUsers: function () {
      if (mode === 'local') return Promise.resolve([]);
      return sb.from('app_users').select('*').order('email').then(check);
    },
    grantAccess: function (email, admin) {
      return sb.rpc('grant_access', { p_email: email, p_admin: !!admin }).then(check);
    },
    setUserAdmin: function (userId, admin) {
      return sb.from('app_users').update({ is_admin: !!admin }).eq('user_id', userId).then(check);
    },
    removeUser: function (userId) {
      return sb.from('app_users').delete().eq('user_id', userId).then(check);
    }
  };
  return api;
})();
