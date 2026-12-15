/*
 * Connection to the Supabase database.
 * Both values are in Supabase: Project Settings → API. The anon (public) key is meant to be in the
 * browser; the database rules (supabase/schema.sql) decide what each signed-in user may read or change.
 * Never put the service_role key here.
 *
 * With both values empty the app runs in LOCAL MODE (browser storage, no real login). Local mode only
 * works when the app is opened from this computer (file:// or localhost), never on the public website.
 */
window.APP_CONFIG = {
  supabaseUrl: "",
  supabaseAnonKey: ""
};
