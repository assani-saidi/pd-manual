// Creates and manages employee logins. Runs on Supabase with the service key, so the browser never sees it.
// Only signed-in admins (public.app_users.is_admin) may call it.
//
// POST { action: "create",  employee_id, admin? }  -> { login, password }   new login with a random password
// POST { action: "reset",   employee_id }          -> { login, password }   new random password
// POST { action: "admin",   employee_id, admin }    -> { ok }               admin on/off
// POST { action: "disable" | "enable", employee_id } -> { ok }              block / unblock signing in
// POST { action: "delete",  employee_id }          -> { ok }               remove the login (employee stays)
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const ALLOWED_ORIGINS = ["https://assani-saidi.github.io", "http://localhost:8765", "http://127.0.0.1:8765"];
// Logins for employees without an email use username@STAFF_DOMAIN. ".invalid" can never receive mail.
const STAFF_DOMAIN = "staff.invalid";

function corsHeaders(origin: string) {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

// 8 characters, at least one capital, one small letter and one digit; no look-alikes (0/O, 1/l/I).
function randomPassword(n = 8): string {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789"];
  const all = sets.join("");
  const r = crypto.getRandomValues(new Uint32Array(n * 2));
  const p = sets.map((s, i) => s[r[i] % s.length]);
  for (let i = sets.length; i < n; i++) p.push(all[r[i] % all.length]);
  for (let i = n - 1; i > 0; i--) {
    const j = r[n + i] % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  return p.join("");
}

function usernameFrom(fullName: string): string {
  const parts = fullName.normalize("NFKD").replace(/[^A-Za-z\s-]/g, "").toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (!parts.length) return "staff";
  return parts.length === 1 ? parts[0] : parts[0] + "." + parts[parts.length - 1];
}

Deno.serve(async (req) => {
  const headers = corsHeaders(req.headers.get("origin") ?? "");
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });

  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: caller, error: callerErr } = await admin.auth.getUser(token);
    if (callerErr || !caller?.user) return json({ error: "Please sign in again." }, 401);
    const { data: me } = await admin.from("app_users").select("is_admin").eq("user_id", caller.user.id).maybeSingle();
    if (!me?.is_admin) return json({ error: "Only admins can manage logins." }, 403);

    const body = await req.json();
    const { data: emp, error: empErr } = await admin.from("employees")
      .select("id, full_name, email, user_id, login").eq("id", body.employee_id).maybeSingle();
    if (empErr || !emp) return json({ error: "Employee not found." }, 404);
    const self = emp.user_id && emp.user_id === caller.user.id;

    if (body.action === "create") {
      if (emp.user_id) return json({ error: "This employee already has a login. Use New password instead." }, 400);
      let email = (emp.email ?? "").trim().toLowerCase();
      let login = email;
      if (!email) {
        const base = usernameFrom(emp.full_name);
        const { data: taken } = await admin.from("employees").select("login").ilike("login", base + "%");
        const used = new Set((taken ?? []).map((t: { login: string }) => t.login));
        login = base;
        for (let i = 2; used.has(login); i++) login = base + i;
        email = login + "@" + STAFF_DOMAIN;
      }
      const password = randomPassword();
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { full_name: emp.full_name },
      });
      if (createErr || !created?.user) return json({ error: createErr?.message ?? "Could not create the login." }, 400);
      const uid = created.user.id;
      const { error: accessErr } = await admin.from("app_users")
        .insert({ user_id: uid, email, display_name: emp.full_name, is_admin: !!body.admin });
      const { error: linkErr } = await admin.from("employees").update({ user_id: uid, login }).eq("id", emp.id);
      if (accessErr || linkErr) {
        await admin.auth.admin.deleteUser(uid);
        return json({ error: (accessErr ?? linkErr)!.message }, 500);
      }
      return json({ login, password });
    }

    if (!emp.user_id) return json({ error: "This employee has no login yet." }, 400);

    if (body.action === "reset") {
      const password = randomPassword();
      const { error } = await admin.auth.admin.updateUserById(emp.user_id, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ login: emp.login, password });
    }
    if (body.action === "admin") {
      if (self && !body.admin) return json({ error: "You cannot remove your own admin rights." }, 400);
      const { error } = await admin.from("app_users").update({ is_admin: !!body.admin }).eq("user_id", emp.user_id);
      return error ? json({ error: error.message }, 400) : json({ ok: true });
    }
    if (body.action === "disable" || body.action === "enable") {
      if (self) return json({ error: "You cannot block your own login." }, 400);
      const { error } = await admin.auth.admin.updateUserById(emp.user_id, {
        ban_duration: body.action === "disable" ? "876000h" : "none",
      });
      return error ? json({ error: error.message }, 400) : json({ ok: true });
    }
    if (body.action === "delete") {
      if (self) return json({ error: "You cannot delete your own login." }, 400);
      const { error } = await admin.auth.admin.deleteUser(emp.user_id);
      if (error) return json({ error: error.message }, 400);
      await admin.from("employees").update({ user_id: null, login: null }).eq("id", emp.id);
      return json({ ok: true });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
