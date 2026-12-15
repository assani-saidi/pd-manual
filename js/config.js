/*
 * Connection to the Supabase database.
 * Both values are in Supabase: Project Settings → API. The anon (public) key is meant to be in the
 * browser; the database rules (supabase/migrations) decide what each signed-in user may read or change.
 * Never put the service_role key here.
 *
 * With both values empty the app runs in LOCAL MODE (browser storage, no real login). Local mode only
 * works when the app is opened from this computer (file:// or localhost), never on the public website.
 */
window.APP_CONFIG = {
  // Employees without an email sign in with a username; it is stored as username@staffDomain.
  // Must match STAFF_DOMAIN in supabase/functions/staff-admin/index.ts.
  staffDomain: "staff.invalid",
  supabaseUrl: "https://gsfghfgwffkgnhwtmezi.supabase.co",
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdzZmdoZmd3ZmZrZ25od3RtZXppIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczMzYzNzMsImV4cCI6MjExMjkxMjM3M30.7fX9DNQDIZ-0WTHseNqTvrAKrUdYiXoihwv5njSk17A"
};
