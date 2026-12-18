/** Client-safe audit trail types (ops history - not an identity store). */

export const AUDIT_ACTIONS = [
  "application.accept",
  "application.accept_failed",
  "application.decline",
  "application.decline_failed",
  "member.create",
  "member.groups.update",
  "members.export",
  "member.onboarding_stage.update",
  "member.onboarding_contact.update",
  "offboarding.revoke_mitglieder",
  "offboarding.delete_account",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** JSON-serializable extras only (TanStack Start server-fn constraint). */
export type AuditMetaValue = string | number | boolean | null | string[];
export type AuditMeta = Record<string, AuditMetaValue>;

export type AuditEvent = {
  id: string;
  /** ISO-8601 timestamp. */
  at: string;
  action: AuditAction;
  actorSub: string;
  actorName: string;
  actorEmail: string;
  actorRoles: string[];
  /** Authentik sub / EV id / username - whatever identifies the target. */
  targetId: string | null;
  /** Human-readable target (name, email, …). */
  targetLabel: string | null;
  meta: AuditMeta | null;
};

export type AuditEventsResult = {
  events: AuditEvent[];
  /** Absolute path used on the server (for ops hints). */
  path: string;
};

/** i18n keys for action labels. */
export const AUDIT_ACTION_LABEL_KEYS = {
  "application.accept": "audit.action.application.accept",
  "application.accept_failed": "audit.action.application.accept_failed",
  "application.decline": "audit.action.application.decline",
  "application.decline_failed": "audit.action.application.decline_failed",
  "member.create": "audit.action.member.create",
  "member.groups.update": "audit.action.member.groups.update",
  "members.export": "audit.action.members.export",
  "member.onboarding_stage.update":
    "audit.action.member.onboarding_stage.update",
  "member.onboarding_contact.update":
    "audit.action.member.onboarding_contact.update",
  "offboarding.revoke_mitglieder": "audit.action.offboarding.revoke_mitglieder",
  "offboarding.delete_account": "audit.action.offboarding.delete_account",
} as const;

export function isAuditAction(value: unknown): value is AuditAction {
  return (
    typeof value === "string" &&
    (AUDIT_ACTIONS as readonly string[]).includes(value)
  );
}
