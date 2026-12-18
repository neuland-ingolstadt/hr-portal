import {
  type AuthentikGroup,
  type AuthentikUser,
  isAuthentikApiConfigured,
} from "#/lib/authentik-api.server";
import { onDirectoryInvalidate } from "#/lib/authentik-members/invalidation.server";
import {
  activeMockMembers,
  MOCK_PROFILES,
  MOCK_RECENT_JOINED,
} from "#/lib/authentik-members/mock.server";
import {
  ATTR,
  buildGroupNameIndex,
  displayName,
  fetchAllPages,
  hasMitgliederGroup,
  hasTechnicalUsersGroup,
  matchesMitgliederGroup,
  toMembersResult,
  usersToMembers,
} from "#/lib/authentik-members/shared.server";
import { serverConfig } from "#/lib/config";
import {
  classifyEasyVereinMemberStatus,
  type EasyVereinMembershipSnapshot,
  getEasyVereinMembershipSnapshot,
  isEasyVereinConfigured,
} from "#/lib/easyverein.server";
import type { Member, MembersResult } from "#/lib/members";
import type { MemberExportRow } from "#/lib/members-csv";
import type {
  OffboardingCandidate,
  OffboardingCandidatesResult,
  OffboardingReason,
} from "#/lib/offboarding";
import type { OnboardingStage } from "#/lib/onboarding";
import { parseOnboardingStage } from "#/lib/onboarding";

const DIRECTORY_CACHE_TTL_MS = 5 * 60_000;

type DirectorySnapshot = {
  members: Member[];
  source: MembersResult["source"];
};

type DirectoryCache = {
  expiresAt: number;
  value: DirectorySnapshot;
  inflight: Promise<DirectorySnapshot> | null;
};

function emptyCache(): DirectoryCache {
  return {
    expiresAt: 0,
    value: { members: [], source: "mock" },
    inflight: null,
  };
}

/** Full active-user dump - used by offboarding (needs non-Mitglieder too). */
const directoryCache: DirectoryCache = emptyCache();

/** Mitglieder-only snapshot - fast group+users path for /members. */
const mitgliederCache: DirectoryCache = emptyCache();

function invalidateCache(cache: DirectoryCache): void {
  cache.expiresAt = 0;
  cache.value = { members: [], source: "mock" };
  cache.inflight = null;
}

async function loadCachedSnapshot(
  cache: DirectoryCache,
  fetchSnapshot: () => Promise<DirectorySnapshot>,
): Promise<DirectorySnapshot> {
  const now = Date.now();
  if (cache.expiresAt > now) {
    return cache.value;
  }
  if (cache.inflight) {
    return cache.inflight;
  }

  cache.inflight = (async () => {
    const result = await fetchSnapshot();
    cache.value = result;
    cache.expiresAt = Date.now() + DIRECTORY_CACHE_TTL_MS;
    return result;
  })().finally(() => {
    cache.inflight = null;
  });

  return cache.inflight;
}

export async function loadActiveDirectoryMembers(): Promise<DirectorySnapshot> {
  return loadCachedSnapshot(directoryCache, fetchActiveDirectoryMembers);
}

export async function loadMitgliederDirectoryMembers(): Promise<DirectorySnapshot> {
  return loadCachedSnapshot(mitgliederCache, fetchMitgliederDirectoryMembers);
}

/**
 * Full active-user dump. Expensive (~seconds) - keep for offboarding only.
 */
async function fetchActiveDirectoryMembers(): Promise<DirectorySnapshot> {
  if (!isAuthentikApiConfigured()) {
    if (serverConfig.authMock) {
      return { members: activeMockMembers(), source: "mock" };
    }
    throw new Error("authentik_api_missing");
  }

  let groups: AuthentikGroup[];
  let users: AuthentikUser[];
  try {
    [groups, users] = await Promise.all([
      fetchAllPages<AuthentikGroup>("/api/v3/core/groups/"),
      fetchAllPages<AuthentikUser>("/api/v3/core/users/"),
    ]);
  } catch (err) {
    console.error("[authentik] failed to list directory users", err);
    throw err;
  }

  return {
    members: usersToMembers(users, buildGroupNameIndex(groups)),
    source: "authentik",
  };
}

/**
 * Mitglieder via groups+users inversion - avoids the slow paginated /users dump.
 * ~1s vs ~8s. Member ids are Authentik user PKs (profile lookup accepts pk or uuid).
 */
async function fetchMitgliederDirectoryMembers(): Promise<DirectorySnapshot> {
  if (!isAuthentikApiConfigured()) {
    if (serverConfig.authMock) {
      return {
        members: activeMockMembers().filter((m) =>
          hasMitgliederGroup(m.groups),
        ),
        source: "mock",
      };
    }
    throw new Error("authentik_api_missing");
  }

  const mitgliederName = serverConfig.groups.mitglieder.trim();
  if (!mitgliederName) {
    throw new Error("mitglieder_group_missing");
  }

  let groups: AuthentikGroup[];
  try {
    // Single list call with expanded users (~1s) - cheaper than /users pages.
    groups = await fetchAllPages<AuthentikGroup>(
      "/api/v3/core/groups/?include_users=true",
    );
  } catch (err) {
    console.error("[authentik] failed to list mitglieder", err);
    throw err;
  }

  const groupsByUserPk = new Map<string, Set<string>>();
  const mitgliederByPk = new Map<string, AuthentikUser>();

  for (const group of groups) {
    const name = group.name?.trim();
    if (!name) continue;
    const isMit = matchesMitgliederGroup(name);

    for (const user of group.users_obj ?? []) {
      if (user.pk == null) continue;
      const pk = String(user.pk);
      let set = groupsByUserPk.get(pk);
      if (!set) {
        set = new Set();
        groupsByUserPk.set(pk, set);
      }
      set.add(name);
      if (isMit) mitgliederByPk.set(pk, user);
    }
  }

  if (mitgliederByPk.size === 0) {
    console.warn(`[authentik] mitglieder group not found: ${mitgliederName}`);
    return { members: [], source: "authentik" };
  }

  const members: Member[] = [];
  for (const [pk, user] of mitgliederByPk) {
    if (user.is_active === false) continue;
    if (user.type === "service_account") continue;

    members.push({
      id: pk,
      name: displayName(user),
      groups: [...(groupsByUserPk.get(pk) ?? [])].sort((a, b) =>
        a.localeCompare(b, "de"),
      ),
    });
  }

  members.sort((a, b) => a.name.localeCompare(b.name, "de"));
  return { members, source: "authentik" };
}

/**
 * List Verein-Mitglieder from Authentik (name + groups only).
 * Never returns email/PII. Omits the mitglieder group itself from badges
 * (everyone on this page is already a Mitglied).
 */
export async function listMembersFromAuthentik(): Promise<MembersResult> {
  const { members, source } = await loadMitgliederDirectoryMembers();
  const mitgliederName = serverConfig.groups.mitglieder.trim().toLowerCase();

  const mitglieder = members.map((member) => ({
    ...member,
    groups: member.groups.filter(
      (group) => group.trim().toLowerCase() !== mitgliederName,
    ),
  }));

  return toMembersResult(mitglieder, source);
}

/**
 * Name + email + groups + Authentik creation date + onboarding stage for the given Mitglieder ids, in the requested order.
 * Includes email (PII): callers must be Vorstand/Admin. Uncached on purpose so
 * emails never sit in the shared directory cache.
 */
export async function exportMembersFromAuthentik(
  ids: string[],
): Promise<MemberExportRow[]> {
  const { members } = await loadMitgliederDirectoryMembers();
  const byId = new Map(members.map((member) => [member.id, member]));
  const mitgliederName = serverConfig.groups.mitglieder.trim().toLowerCase();

  const emailsByPk = new Map<string, string>();
  const stagesByPk = new Map<string, OnboardingStage>();
  const createdByPk = new Map<string, string>();
  if (!isAuthentikApiConfigured()) {
    if (!serverConfig.authMock) throw new Error("authentik_api_missing");
    for (const [id, profile] of Object.entries(MOCK_PROFILES)) {
      emailsByPk.set(id, profile.email);
      stagesByPk.set(id, profile.onboardingStage);
      const joined = MOCK_RECENT_JOINED[id];
      if (joined) createdByPk.set(id, joined.slice(0, 10));
    }
  } else {
    // Group `users_obj` omits attributes, so read the Mitglieder users directly.
    const users = await fetchAllPages<AuthentikUser>(
      `/api/v3/core/users/?groups_by_name=${encodeURIComponent(serverConfig.groups.mitglieder.trim())}&page_size=100`,
    );
    for (const user of users) {
      if (user.pk == null) continue;
      const pk = String(user.pk);
      if (user.email) emailsByPk.set(pk, user.email);
      if (user.date_joined) createdByPk.set(pk, user.date_joined.slice(0, 10));
      stagesByPk.set(
        pk,
        parseOnboardingStage(user.attributes?.[ATTR.onboardingStage]),
      );
    }
  }

  const rows: MemberExportRow[] = [];
  for (const id of new Set(ids)) {
    const member = byId.get(id);
    if (!member) continue;
    rows.push({
      name: member.name,
      email: emailsByPk.get(id) ?? "",
      createdAt: createdByPk.get(id) ?? "",
      onboardingStage: stagesByPk.get(id) ?? 0,
      groups: member.groups.filter(
        (group) => group.trim().toLowerCase() !== mitgliederName,
      ),
    });
  }
  return rows;
}

function toOffboardingCandidatesResult(
  members: OffboardingCandidate[],
  source: OffboardingCandidatesResult["source"],
  easyVereinReconciled = false,
): OffboardingCandidatesResult {
  const groupSet = new Set<string>();
  for (const member of members) {
    for (const group of member.groups) groupSet.add(group);
  }
  return {
    members,
    availableGroups: [...groupSet].sort((a, b) => a.localeCompare(b, "de")),
    source,
    easyVereinReconciled,
    deleteGraceDays: serverConfig.offboardingDeleteGraceDays,
  };
}

/**
 * Collect base Authentik-only offboarding reasons (no EV API).
 * - membership_revoked: Authentik `membershipRevokedAt` set (stage 1 done)
 * - not_in_easyverein: Mitglieder without Authentik `easyVereinMemberId`
 */
function collectAuthentikOffboardingReasons(
  member: Member,
): OffboardingReason[] {
  const reasons: OffboardingReason[] = [];
  if (member.membershipRevokedAt) {
    reasons.push("membership_revoked");
    return reasons;
  }
  if (hasMitgliederGroup(member.groups) && member.easyVereinMemberId == null) {
    reasons.push("not_in_easyverein");
  }
  return reasons;
}

function applyEasyVereinReconciliation(
  member: Member,
  snapshot: EasyVereinMembershipSnapshot,
): OffboardingCandidate | null {
  if (member.membershipRevokedAt) {
    return {
      ...member,
      reasons: ["membership_revoked"],
    };
  }

  if (!hasMitgliederGroup(member.groups)) {
    return null;
  }

  if (member.easyVereinMemberId == null) {
    return {
      ...member,
      reasons: ["not_in_easyverein"],
    };
  }

  const status = classifyEasyVereinMemberStatus(
    member.easyVereinMemberId,
    snapshot,
  );

  if (status.state === "active") {
    return null;
  }

  if (status.state === "leaving") {
    return {
      ...member,
      reasons: ["left_easyverein"],
      easyVereinResignationDate: status.resignationDate,
    };
  }

  if (status.state === "left") {
    return {
      ...member,
      reasons: ["left_easyverein"],
      easyVereinResignationDate: status.resignationDate,
    };
  }

  // missing (purged / unknown)
  return {
    ...member,
    reasons: ["left_easyverein"],
    easyVereinResignationDate: null,
  };
}

/** Warm the active-user directory cache used by offboarding (expensive). */
export async function warmActiveDirectoryForOffboarding(): Promise<void> {
  await loadActiveDirectoryMembers();
}

/**
 * Active Authentik accounts that fail membership / EV linkage checks,
 * excluding technical accounts (technical-users group).
 *
 * When EasyVerein is configured, linked Mitglieder are reconciled against EV
 * (resignation / wastebasket / missing id) so leavers surface in stage 1.
 */
export async function listNonMitgliederAccountsFromAuthentik(): Promise<OffboardingCandidatesResult> {
  const { members, source } = await loadActiveDirectoryMembers();

  let snapshot: EasyVereinMembershipSnapshot | null = null;
  let easyVereinReconciled = false;
  if (isEasyVereinConfigured()) {
    try {
      snapshot = await getEasyVereinMembershipSnapshot();
      easyVereinReconciled = true;
    } catch (err) {
      console.error("[offboarding] EasyVerein reconciliation failed", err);
    }
  }

  const candidates: OffboardingCandidate[] = [];

  for (const member of members) {
    if (hasTechnicalUsersGroup(member.groups)) continue;

    if (snapshot) {
      const candidate = applyEasyVereinReconciliation(member, snapshot);
      if (candidate) candidates.push(candidate);
      continue;
    }

    const reasons = collectAuthentikOffboardingReasons(member);
    if (reasons.length === 0) continue;
    candidates.push({ ...member, reasons });
  }

  return toOffboardingCandidatesResult(
    candidates,
    source,
    easyVereinReconciled,
  );
}

onDirectoryInvalidate(() => {
  invalidateCache(directoryCache);
  invalidateCache(mitgliederCache);
});
