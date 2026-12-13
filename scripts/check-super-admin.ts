/**
 * Offline checks for cost-reporting access.
 *
 * The rule as of the partners' decision: cost and margin are visible to ANY
 * admin. The SUPER_ADMIN list is no longer the gate — it still distinguishes a
 * super admin for other purposes, so those helpers are still tested, but they
 * must not be what protects the cost pages.
 *
 * The module under test is imported dynamically: auth-helpers pulls in auth.ts,
 * which validates the environment at import time.
 */
import { readFileSync } from "fs";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) { failures++; console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
  else console.log(`  ok ${name}`);
}

const admin = (email: string) => ({ email, role: "admin" as const });
const contractor = (email: string) => ({ email, role: "contractor" as const });

function withEnv(value: string | undefined, fn: () => void) {
  const prev = process.env.SUPER_ADMIN;
  if (value === undefined) delete process.env.SUPER_ADMIN;
  else process.env.SUPER_ADMIN = value;
  try { fn(); } finally {
    if (prev === undefined) delete process.env.SUPER_ADMIN;
    else process.env.SUPER_ADMIN = prev;
  }
}

async function main() {
  const vars = JSON.parse(readFileSync("../var.json", "utf8"));
  for (const [k, v] of Object.entries(vars)) if (v != null && !process.env[k]) process.env[k] = String(v);

  const { isSuperAdmin, requireSuperAdmin, canViewCosts, requireCostAccess } =
    await import("../lib/auth-helpers");

  console.log("\ncanViewCosts — any admin may see cost data:");
  check("admin can view costs", canViewCosts(admin("any@persis.my")));
  check("an admin NOT on SUPER_ADMIN still can", canViewCosts(admin("nobody@persis.my")));
  check("contractor cannot", !canViewCosts(contractor("any@persis.my")));
  check("reviewer cannot", !canViewCosts({ email: "x@y.my", role: "reviewer" as never }));

  console.log("\nrequireCostAccess:");
  let threw = false;
  try { requireCostAccess({ ...contractor("c@x.my"), id: "1", name: "x" }); } catch { threw = true; }
  check("throws for a contractor", threw);
  let ok = true;
  try { requireCostAccess({ ...admin("a@x.my"), id: "1", name: "x" }); } catch { ok = false; }
  check("does not throw for an admin", ok);

  console.log("\nthe cost gate must not depend on SUPER_ADMIN:");
  withEnv(undefined, () => {
    check("admin can view costs with SUPER_ADMIN unset", canViewCosts(admin("a@x.my")));
  });
  withEnv("someoneelse@x.my", () => {
    check("admin not on the list can still view costs", canViewCosts(admin("a@x.my")));
  });

  console.log("\nisSuperAdmin still works (kept for other uses):");
  withEnv(undefined, () => {
    check("admin is not super when unset", !isSuperAdmin(admin("boss@persis.my")));
  });
  withEnv("boss@persis.my", () => {
    check("listed admin IS super", isSuperAdmin(admin("boss@persis.my")));
    check("unlisted admin is NOT super", !isSuperAdmin(admin("other@persis.my")));
    check("listed contractor is NOT super", !isSuperAdmin(contractor("boss@persis.my")));
    check("case and whitespace do not matter", isSuperAdmin(admin("  BOSS@PERSIS.MY  ")));
    check("empty email is not super", !isSuperAdmin(admin("")));
  });
  withEnv(" a@x.my , b@x.my ,, ", () => {
    check("first listed is super", isSuperAdmin(admin("a@x.my")));
    check("second listed is super", isSuperAdmin(admin("b@x.my")));
    check("blank entries are ignored", !isSuperAdmin(admin("")));
  });
  withEnv("boss@persis.my", () => {
    let t = false;
    try { requireSuperAdmin({ ...admin("other@persis.my"), id: "1", name: "x" }); } catch { t = true; }
    check("requireSuperAdmin still throws for an unlisted admin", t);
  });

  console.log("\nsource guards — the cost surfaces must use the admin gate:");
  const fs = await import("fs");
  for (const file of ["app/api/admin/costs/route.ts", "app/api/admin/usage/route.ts"]) {
    const src = fs.readFileSync(`./${file}`, "utf8");
    check(`${file} uses requireCostAccess`, src.includes("requireCostAccess("));
    check(`${file} does not gate on SUPER_ADMIN`, !src.includes("requireSuperAdmin("));
  }
  // Pages must be server-guarded before the client bundle is rendered.
  for (const file of ["app/(app)/admin/costs/page.tsx", "app/(app)/admin/usage/page.tsx"]) {
    const src = fs.readFileSync(file, "utf8");
    check(`${file} is server-guarded by canViewCosts`,
      src.includes("canViewCosts(") && src.includes("redirect("));
  }
  // The nav entry must sit in the shared admin list, not a super-admin-only one.
  const shell = fs.readFileSync("components/app-shell.tsx", "utf8");
  check("Costs & Margin is in the admin nav", /ADMIN_NAV[\s\S]*?admin\/costs/.test(shell));
  check("no super-admin-only nav remains", !shell.includes("SUPER_ADMIN_NAV"));

  console.log(failures === 0 ? "\nAll cost-access checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
