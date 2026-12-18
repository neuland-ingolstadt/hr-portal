/**
 * Server-only configuration. Do not import from client components.
 * Secrets stay on the server; never expose this module to the browser bundle
 * except through carefully shaped server functions.
 */

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optional(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

const sessionSecret =
  process.env.SESSION_SECRET ?? "dev-only-session-secret-change-me-32chars!!";

export const serverConfig = {
  appUrl: optional("APP_URL", "http://127.0.0.1:43127"),
  sessionSecret,
  authentik: {
    issuer: optional("AUTHENTIK_ISSUER"),
    clientId: optional("AUTHENTIK_CLIENT_ID"),
    clientSecret: optional("AUTHENTIK_CLIENT_SECRET"),
    /** In-cluster or private API base (server-side Authentik REST). */
    apiUrl: optional("AUTHENTIK_API_URL"),
    apiToken: optional("AUTHENTIK_API_TOKEN"),
    /**
     * Browser-facing Authentik origin for admin deep links.
     * Empty → fall back to AUTHENTIK_API_URL (fine when both are public).
     */
    publicUrl: optional("AUTHENTIK_PUBLIC_URL"),
  },
  groups: {
    hr: optional("HR_GROUP_NAME", "HR"),
    vorstand: optional("VORSTAND_GROUP_NAME", "Vorstand"),
    /** Same app permissions as Vorstand; separate Authentik group. */
    admin: optional("ADMIN_GROUP_NAME", "Admin"),
    /** Honorary members - never assignable via profile editor. */
    ehrenmitglied: optional("EHRENMITGLIED_GROUP_NAME", "Ehrenmitglied"),
    /** Authentik group counted as Verein-Mitglieder on the dashboard. */
    mitglieder: optional("MITGLIEDER_GROUP_NAME", "mitglieder"),
    /** Technical/service accounts - excluded from offboarding + onboarding contacts. */
    technicalUsers: optional("TECHNICAL_USERS_GROUP_NAME", "technical-users"),
  },
  /**
   * Default Authentik group for newly onboarded members.
   * Empty → fall back to MITGLIEDER_GROUP_NAME.
   */
  authentikDefaultGroup: optional("AUTHENTIK_DEFAULT_GROUP"),
  /** Authentik user path for created accounts (LDAP sync path). */
  authentikUserPath: optional("AUTHENTIK_USER_PATH", "neuland-ldap"),
  azure: {
    emailConnectionString: optional(
      "AZURE_COMMUNICATION_SERVICE_CONNECTION_STRING",
    ),
    fromEmail: optional("FROM_EMAIL", "welcome@neuland-ingolstadt.de"),
  },
  /** Local mock auth - only when AUTH_MOCK=true (never auto-enable). */
  authMock: optional("AUTH_MOCK", "false") === "true",
  /**
   * Member-ID API origin (no trailing slash) for QR public-key fetch.
   * Example: https://id.neuland-ingolstadt.de
   */
  memberIdApiBase: optional(
    "MEMBER_ID_API_BASE",
    "https://id.neuland-ingolstadt.de",
  ),
  /**
   * EasyVerein API (pending membership applications + accept).
   * Token from EasyVerein → Einstellungen → API.
   */
  easyVerein: {
    apiBase: optional(
      "EASYVEREIN_API_BASE",
      "https://easyverein.com/api/v3.0",
    ).replace(/\/$/, ""),
    apiToken: optional("EASYVEREIN_API_TOKEN"),
  },
  /**
   * Days after `membershipRevokedAt` before auto-delete may run
   * (via Offboarding “Prozess starten”).
   */
  offboardingDeleteGraceDays: Math.max(
    0,
    Number.parseInt(optional("OFFBOARDING_DELETE_GRACE_DAYS", "14"), 10) || 14,
  ),
  /**
   * Append-only JSONL audit log (ops history - not identity).
   * Mount a volume on this path in production.
   */
  auditLogPath: optional("AUDIT_LOG_PATH", "data/audit.jsonl"),
} as const;

export function getCallbackUrl(): string {
  return new URL("/api/auth/callback", serverConfig.appUrl).toString();
}

export function assertSessionSecret(): string {
  return required("SESSION_SECRET", sessionSecret);
}
