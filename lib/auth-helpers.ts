import { ObjectId } from "mongodb";
import { auth } from "@/auth";
import { getDb, ensureIndexes } from "./db";
import { HttpError } from "./api";
import { isMaintenanceMode } from "./services/maintenance";
import type { ProjectDoc, Role } from "./domain/types";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

/** Require an authenticated session; throws HttpError(401) otherwise.
 *  During maintenance mode, non-admins are blocked with 503 — this halts
 *  existing sessions' API calls, not just new sign-ins. */
export async function requireUser(): Promise<SessionUser> {
  const session = await auth();
  if (!session?.user?.id) throw new HttpError(401, "Authentication required", "UNAUTHENTICATED");
  const role = ((session.user as { role?: Role }).role ?? "contractor") as Role;
  if (role !== "admin" && (await isMaintenanceMode())) {
    throw new HttpError(503, "PERSIS is temporarily down for maintenance. Please try again shortly.", "MAINTENANCE");
  }
  return {
    id: session.user.id,
    email: session.user.email ?? "",
    name: session.user.name ?? "",
    role,
  };
}

export function requireRole(user: SessionUser, ...roles: Role[]) {
  if (!roles.includes(user.role)) throw new HttpError(403, "Insufficient permissions", "FORBIDDEN");
}

/** Emails listed in SUPER_ADMIN, normalised. Empty list when unset. */
export function superAdminEmails(): string[] {
  return (process.env.SUPER_ADMIN ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * True when this user may see cost and margin reporting.
 *
 * Membership is decided by the SUPER_ADMIN env var alone — there is no
 * database flag to flip, so access cannot be widened by an ordinary admin
 * editing a user record. The role check is required too: being on the list is
 * not by itself enough, the account must still be an admin.
 */
export function isSuperAdmin(user: Pick<SessionUser, "email" | "role">): boolean {
  if (user.role !== "admin") return false;
  const email = (user.email ?? "").trim().toLowerCase();
  if (!email) return false;
  return superAdminEmails().includes(email);
}

/** Require SUPER_ADMIN membership; throws HttpError(403) otherwise. */
export function requireSuperAdmin(user: SessionUser): void {
  if (!isSuperAdmin(user)) {
    throw new HttpError(403, "Cost and margin reporting is restricted to the super admin.", "FORBIDDEN");
  }
}

/**
 * True when this user may see cost and margin reporting.
 *
 * As of the partners' decision, that is any admin — the SUPER_ADMIN list is no
 * longer the gate. It is kept because the ability to distinguish a super admin
 * is still useful (billing, destructive operations); it just no longer decides
 * who sees unit economics.
 */
export function canViewCosts(user: Pick<SessionUser, "email" | "role">): boolean {
  return user.role === "admin";
}

/** Require cost-reporting access (any admin); throws HttpError(403) otherwise. */
export function requireCostAccess(user: SessionUser): void {
  if (!canViewCosts(user)) {
    throw new HttpError(403, "Cost and margin reporting is restricted to administrators.", "FORBIDDEN");
  }
}

/** Load a project and enforce ownership (admins bypass). */
export async function requireOwnedProject(projectId: string, user: SessionUser): Promise<ProjectDoc> {
  if (!ObjectId.isValid(projectId)) throw new HttpError(404, "Project not found", "NOT_FOUND");
  await ensureIndexes();
  const db = await getDb();
  const project = await db.collection<ProjectDoc>("projects").findOne({ _id: new ObjectId(projectId) });
  if (!project) throw new HttpError(404, "Project not found", "NOT_FOUND");
  if (user.role !== "admin" && String(project.userId) !== user.id) {
    throw new HttpError(403, "You do not have access to this project", "FORBIDDEN");
  }
  return project;
}
