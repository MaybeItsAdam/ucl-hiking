export const MEMBERSHIP_TIERS = ["taster", "standard", "explorer"] as const;
export const GOVERNANCE_ROLES = ["committee", "principal", "admin"] as const;

export type MembershipTier = (typeof MEMBERSHIP_TIERS)[number];
export type GovernanceRole = (typeof GOVERNANCE_ROLES)[number];

export const MEMBERSHIP_LABELS: Record<MembershipTier, string> = {
  explorer: "Explorer",
  standard: "Standard",
  taster: "Taster",
};

export const GOVERNANCE_LABELS: Record<GovernanceRole, string> = {
  admin: "Admin",
  principal: "Principal",
  committee: "Committee",
};

export type Capability =
  | "lead_walks"
  | "manage_walks"
  | "manage_members"
  | "trigger_sync"
  | "request_equipment"
  | "review_equipment_requests"
  | "handle_kit"
  | "manage_equipment"
  | "review_incidents"
  | "manage_money"
  | "manage_club";

export interface AccessProfile {
  membershipTier: MembershipTier;
  governanceRole: GovernanceRole | null;
  isWalkLeader: boolean;
}

export function isMembershipTier(value: unknown): value is MembershipTier {
  return typeof value === "string" && MEMBERSHIP_TIERS.includes(value as MembershipTier);
}

export function isGovernanceRole(value: unknown): value is GovernanceRole {
  return typeof value === "string" && GOVERNANCE_ROLES.includes(value as GovernanceRole);
}

/** Capabilities are additive; walk leadership never upgrades membership tier. */
export function can(profile: AccessProfile, capability: Capability): boolean {
  const { membershipTier, governanceRole, isWalkLeader } = profile;
  switch (capability) {
    case "lead_walks":
      return isWalkLeader || governanceRole !== null;
    case "manage_walks":
    case "manage_members":
    case "trigger_sync":
      return governanceRole !== null;
    // Principals hold the kit: they lend it and never ask to borrow it.
    // Explorers and committee borrow from a principal.
    case "review_equipment_requests":
    case "manage_equipment":
    // Incident reports can hold health details, so they stay with the principals.
    case "review_incidents":
    // Trip money is the treasurer's and president's, who are principals.
    case "manage_money":
      return governanceRole === "principal" || governanceRole === "admin";
    // Scanning tagged kit: hand it over against an approved loan, take it
    // back, tag it and audit the shelf. Approving loans stays with principals.
    // Members without a role can be granted this one by hand (kit_handlers),
    // which `canHandleKit` in lib/kitHandlers checks on top of this.
    case "handle_kit":
      return governanceRole !== null;
    // The Club tab: broadcasts, stats, money and the handbook.
    case "manage_club":
      return governanceRole !== null;
    // Booked kit (everything but radios and first-aid kits): explorers, walk
    // leaders and the committee ask for it and a committee member picks a time.
    case "request_equipment":
      return membershipTier === "explorer" || isWalkLeader || governanceRole === "committee";
  }
}

export type RoleChange =
  | { field: "is_walk_leader"; value: boolean }
  | { field: "governance_role"; value: "committee" | null };

export interface RoleActor {
  id: string;
  governanceRole: GovernanceRole | null;
  /** Sign-in email, for the committee members named in LEADER_APPROVER_EMAILS. */
  email?: string | null;
}

/**
 * Committee members who may also make and remove walk leaders, by sign-in
 * email. Principals and admins always can; the rest of the committee can't.
 */
export const LEADER_APPROVER_EMAILS: readonly string[] = [
  "niha.gudena.25@ucl.ac.uk",
];

/** Who may make, remove or approve walk leaders. */
export function canApproveLeaders(actor: Pick<RoleActor, "governanceRole" | "email">): boolean {
  if (actor.governanceRole === "principal" || actor.governanceRole === "admin") return true;
  if (actor.governanceRole !== "committee" || !actor.email) return false;
  return LEADER_APPROVER_EMAILS.includes(actor.email.toLowerCase());
}

export interface RoleTarget {
  id: string;
  governanceRole: GovernanceRole | null;
}

/**
 * Who may change whom from the Members page. Walk leadership is for
 * `canApproveLeaders`; committee seats are a principal's. Principal and
 * admin come from the Toolbox and are never granted or removed in the app.
 */
export function canChangeRole(actor: RoleActor, target: RoleTarget, change: RoleChange): boolean {
  if (actor.governanceRole === null || actor.id === target.id) return false;
  if (change.field === "is_walk_leader") return canApproveLeaders(actor);
  if (actor.governanceRole !== "principal" && actor.governanceRole !== "admin") return false;
  // Only ever between "no role" and "committee".
  return target.governanceRole === null || target.governanceRole === "committee";
}

/**
 * Who may grant or take away scanning by hand: principals and admins, and
 * never for themselves.
 */
export function canGrantKitHandler(actor: Pick<RoleActor, "id" | "governanceRole">, targetId: string): boolean {
  if (actor.id === targetId) return false;
  return actor.governanceRole === "principal" || actor.governanceRole === "admin";
}

/**
 * Who may give a former member alumni access (the Navigator and their trips'
 * photo albums) or take it away: principals and admins, never for themselves.
 */
export function canGrantAlumni(actor: Pick<RoleActor, "id" | "governanceRole">, targetId: string): boolean {
  if (actor.id === targetId) return false;
  return actor.governanceRole === "principal" || actor.governanceRole === "admin";
}

/** The kit desk is for borrowers and for the principals who lend to them. */
export function canUseKit(profile: AccessProfile): boolean {
  return can(profile, "request_equipment") || can(profile, "manage_equipment");
}

/** The access profile of a member row, for `can()`. */
export function profileOf(member: {
  membership_tier: MembershipTier;
  governance_role: GovernanceRole | null;
  is_walk_leader: boolean;
}): AccessProfile {
  return {
    membershipTier: member.membership_tier,
    governanceRole: member.governance_role,
    isWalkLeader: member.is_walk_leader,
  };
}

export function accessSummary(profile: AccessProfile): string {
  const labels = [MEMBERSHIP_LABELS[profile.membershipTier]];
  if (profile.isWalkLeader) labels.push("Walk leader");
  if (profile.governanceRole) labels.push(GOVERNANCE_LABELS[profile.governanceRole]);
  return labels.join(" · ");
}

/**
 * Role preview ("see the app as another kind of member") is for the people who
 * run the club: admins, and the principals who look after it day to day.
 */
export function canPreviewRoles(realRole: GovernanceRole | null | undefined): boolean {
  return realRole === "admin" || realRole === "principal";
}

/**
 * The governance roles a member may preview as. A preview never reaches above
 * the member's own role: admins can preview anything, principals everything
 * except admin, and everyone else nothing.
 */
export function previewableGovernanceRoles(
  realRole: GovernanceRole | null | undefined,
): (GovernanceRole | null)[] {
  if (realRole === "admin") return [null, "committee", "principal", "admin"];
  if (realRole === "principal") return [null, "committee", "principal"];
  return [];
}

export function canPreviewAs(
  realRole: GovernanceRole | null | undefined,
  previewRole: GovernanceRole | null,
): boolean {
  return previewableGovernanceRoles(realRole).includes(previewRole);
}
