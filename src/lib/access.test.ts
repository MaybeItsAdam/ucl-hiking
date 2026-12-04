import { describe, expect, it } from "vitest";
import {
  accessSummary,
  can,
  canApproveLeaders,
  canChangeRole,
  canGrantKitHandler,
  LEADER_APPROVER_EMAILS,
  canPreviewAs,
  canPreviewRoles,
  isGovernanceRole,
  isMembershipTier,
  previewableGovernanceRoles,
} from "./access";

const profile = (
  membershipTier: "taster" | "standard" | "explorer",
  governanceRole: "committee" | "principal" | "admin" | null = null,
  isWalkLeader = false,
) => ({ membershipTier, governanceRole, isWalkLeader });

describe("access model", () => {
  it("keeps walk leadership independent from membership tier", () => {
    const standardLeader = profile("standard", null, true);
    expect(can(standardLeader, "lead_walks")).toBe(true);
    expect(can(standardLeader, "manage_walks")).toBe(false);
    expect(accessSummary(standardLeader)).toBe("Standard · Walk leader");
    expect(can(profile("explorer"), "lead_walks")).toBe(false);
  });

  it("keeps governance separate and validates sync values", () => {
    expect(isMembershipTier("standard")).toBe(true);
    expect(isMembershipTier("walk_leader")).toBe(false);
    expect(isGovernanceRole("committee")).toBe(true);
    expect(isGovernanceRole("standard")).toBe(false);
  });

  it("lets explorers, walk leaders and committee book kit; principals lend it", () => {
    expect(can(profile("taster"), "request_equipment")).toBe(false);
    expect(can(profile("standard"), "request_equipment")).toBe(false);
    expect(can(profile("standard", null, true), "request_equipment")).toBe(true);
    expect(can(profile("explorer"), "request_equipment")).toBe(true);
    expect(can(profile("standard", "committee"), "request_equipment")).toBe(true);
    expect(can(profile("standard", "principal"), "request_equipment")).toBe(false);
  });

  it("restricts kit to principal and admin roles only", () => {
    const committee = profile("standard", "committee");
    const principal = profile("standard", "principal");
    const admin = profile("explorer", "admin");

    expect(can(committee, "trigger_sync")).toBe(true);
    expect(can(committee, "review_equipment_requests")).toBe(false);
    expect(can(committee, "manage_equipment")).toBe(false);
    expect(can(principal, "review_equipment_requests")).toBe(true);
    expect(can(principal, "manage_equipment")).toBe(true);
    expect(can(admin, "manage_equipment")).toBe(true);
  });

  it("lets committee, principals and admins scan kit, but no one without a role", () => {
    expect(can(profile("explorer"), "handle_kit")).toBe(false);
    expect(can(profile("standard", null, true), "handle_kit")).toBe(false);
    expect(can(profile("standard", "committee"), "handle_kit")).toBe(true);
    expect(can(profile("standard", "principal"), "handle_kit")).toBe(true);
    expect(can(profile("explorer", "admin"), "handle_kit")).toBe(true);
  });
});

describe("canGrantKitHandler", () => {
  it("is for principals and admins, and never for themselves", () => {
    expect(canGrantKitHandler({ id: "p", governanceRole: "principal" }, "m")).toBe(true);
    expect(canGrantKitHandler({ id: "a", governanceRole: "admin" }, "m")).toBe(true);
    expect(canGrantKitHandler({ id: "c", governanceRole: "committee" }, "m")).toBe(false);
    expect(canGrantKitHandler({ id: "m", governanceRole: null }, "x")).toBe(false);
    expect(canGrantKitHandler({ id: "p", governanceRole: "principal" }, "p")).toBe(false);
  });
});

describe("canChangeRole", () => {
  const member = { id: "m", governanceRole: null };
  const committee = { id: "c", governanceRole: "committee" as const };
  const principal = { id: "p", governanceRole: "principal" as const };
  const admin = { id: "a", governanceRole: "admin" as const };
  const leaderOn = { field: "is_walk_leader" as const, value: true };
  const makeCommittee = { field: "governance_role" as const, value: "committee" as const };
  const removeRole = { field: "governance_role" as const, value: null };

  it("lets principals, admins and named committee members toggle walk leader", () => {
    expect(canChangeRole(principal, member, leaderOn)).toBe(true);
    expect(canChangeRole(admin, member, leaderOn)).toBe(true);
    expect(canChangeRole(committee, member, leaderOn)).toBe(false);
    expect(canChangeRole({ ...committee, email: "someone@ucl.ac.uk" }, member, leaderOn)).toBe(false);
    expect(canChangeRole(member, { id: "x", governanceRole: null }, leaderOn)).toBe(false);
  });

  it("lets a committee member on the approver list toggle walk leader, by email", () => {
    for (const email of LEADER_APPROVER_EMAILS) {
      expect(canApproveLeaders({ governanceRole: "committee", email: email.toUpperCase() })).toBe(true);
      // The list never lifts an ordinary member: they need a committee seat too.
      expect(canApproveLeaders({ governanceRole: null, email })).toBe(false);
    }
    expect(canApproveLeaders({ governanceRole: "committee", email: null })).toBe(false);
  });

  it("lets only a principal (or admin) grant or remove committee", () => {
    expect(canChangeRole(committee, member, makeCommittee)).toBe(false);
    expect(canChangeRole(principal, member, makeCommittee)).toBe(true);
    expect(canChangeRole(admin, member, makeCommittee)).toBe(true);
    expect(canChangeRole(principal, { id: "c2", governanceRole: "committee" }, removeRole)).toBe(true);
    expect(canChangeRole(committee, { id: "c2", governanceRole: "committee" }, removeRole)).toBe(false);
  });

  it("never touches principals or admins, and nobody edits themselves", () => {
    expect(canChangeRole(principal, { id: "p2", governanceRole: "principal" }, removeRole)).toBe(false);
    expect(canChangeRole(admin, { id: "a2", governanceRole: "admin" }, makeCommittee)).toBe(false);
    expect(canChangeRole(principal, principal, leaderOn)).toBe(false);
  });

  it("keeps incident reports with the principals but opens the Club tab to all committee", () => {
    const committee = { membershipTier: "explorer", governanceRole: "committee", isWalkLeader: false } as const;
    const principal = { membershipTier: "explorer", governanceRole: "principal", isWalkLeader: false } as const;
    const leader = { membershipTier: "standard", governanceRole: null, isWalkLeader: true } as const;
    expect(can(committee, "review_incidents")).toBe(false);
    expect(can(principal, "review_incidents")).toBe(true);
    expect(can(committee, "manage_club")).toBe(true);
    expect(can(leader, "manage_club")).toBe(false);
  });
});

describe("role preview scope", () => {
  it("is for admins and principals only", () => {
    expect(canPreviewRoles("admin")).toBe(true);
    expect(canPreviewRoles("principal")).toBe(true);
    expect(canPreviewRoles("committee")).toBe(false);
    expect(canPreviewRoles(null)).toBe(false);
  });

  it("never reaches above the member's own role", () => {
    expect(canPreviewAs("admin", "admin")).toBe(true);
    expect(canPreviewAs("principal", "admin")).toBe(false);
    expect(canPreviewAs("principal", "principal")).toBe(true);
    expect(canPreviewAs("principal", "committee")).toBe(true);
    expect(canPreviewAs("principal", null)).toBe(true);
    expect(canPreviewAs("committee", null)).toBe(false);
    expect(previewableGovernanceRoles("principal")).not.toContain("admin");
  });
});
