// Gate admin-only features (the /admin/oauth page). Set ADMIN_EMAILS
// (comma-separated) in the environment; the owner's address is the fallback
// so a missing env var never locks the owner out.
const FALLBACK_ADMINS = ["anthonybechay1@gmail.com"];

function adminEmails(): Set<string> {
  const fromEnv = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set(fromEnv.length ? fromEnv : FALLBACK_ADMINS);
}

export function isAdmin(email: string | null | undefined): boolean {
  return !!email && adminEmails().has(email.toLowerCase());
}
