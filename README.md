# Procedural Documents (PDs)

A small web app for role-based work manuals: units, roles, step-by-step procedures, performance
checklists, employees assigned to roles, a weekly management report and a 3D view.

No build step: plain HTML, CSS and JavaScript, hosted on GitHub Pages.
All content and data live in a Supabase (Postgres) database behind a login; this repository holds
only the app code.

## Set up (once)

1. Create a free project at [supabase.com](https://supabase.com).
2. Apply the files in `supabase/migrations/` in order (Supabase CLI: `npx supabase db query --remote -f <file>`, or paste each into the SQL Editor). The second file makes the first existing login an admin.
3. **Authentication → Sign In / Providers**: keep Email on, and turn **off** "Allow new users to sign up"
   (only admins create logins).
4. **Authentication → Users → Add user**: create your own login (you choose the password).
5. If you created your login after step 2, make yourself admin in the SQL Editor (with your email):
   ```sql
   insert into public.app_users (user_id, email, is_admin)
   select id, email, true from auth.users where email = 'you@example.com';
   ```
6. **Project Settings → API**: copy the Project URL and the `anon` public key into `js/config.js`.
   (Never use the `service_role` key here.)
7. Open the site, sign in, and load the content file on the **First start** screen.

## Day to day

- **Staff** sign in to read PDs, print documents and see records.
- **Admins** also edit PDs (blocks for steps, links, rules, KPIs, checklist items), units and the patient
  journey; manage employees and role assignments; save monitoring visits; give people access
  (**Admin → Who can sign in**); and restore earlier versions (**Admin → Change history**).
- Logins: adding an employee on the **Employees** page creates their login (username + random 8-character password, shown once to copy). **New password** makes a fresh one; **Deactivate** blocks the login. Each person can **Change password** after signing in. The `staff-admin` function in `supabase/functions/` does this with the admin key on the server (deploy: `npx supabase functions deploy staff-admin --use-api`).

Access rules are enforced by the database (row level security in `supabase/migrations/`), not just by
hiding buttons.

## Local mode

With `js/config.js` empty, opening the app from this computer (file:// or localhost) runs it in local
mode: data in the browser only, no real login. Local mode never runs on the public site.
