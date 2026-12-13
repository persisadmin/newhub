/**
 * Offline check for the SUPER_ADMIN gate.
 *
 * The whole point of the feature is that an ordinary admin must NOT be able to
 * see cost data. That is decided by the SUPER_ADMIN env var, so it is testable
 * without a browser session.
 *
 * The module under test is imported dynamically: auth-helpers pulls in auth.ts,
 * which validates the environment at import time, so the env must be loaded
 * first.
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

  const { isSuperAdmin, requireSuperAdmin } = await import("../lib/auth-helpers");

  console.log("\nwith SUPER_ADMIN unset — nobody is super:");
  withEnv(undefined, () => {
    check("admin is not super", !isSuperAdmin(admin("boss@persis.my")));
    check("contractor is not super", !isSuperAdmin(contractor("boss@persis.my")));
  });

  console.log("\nwith SUPER_ADMIN set to one email:");
  withEnv("boss@persis.my", () => {
    check("listed admin IS super", isSuperAdmin(admin("boss@persis.my")));
    check("UNLISTED admin is NOT super", !isSuperAdmin(admin("other@persis.my")));
    check("listed email as contractor is NOT super (role still required)",
      !isSuperAdmin(contractor("boss@persis.my")));
    check("case and whitespace do not matter", isSuperAdmin(admin("  BOSS@PERSIS.MY  ")));
    check("empty email is not super", !isSuperAdmin(admin("")));
  });

  console.log("\nwith a list of emails:");
  withEnv(" a@x.my , b@x.my ,, ", () => {
    check("first listed is super", isSuperAdmin(admin("a@x.my")));
    check("second listed is super", isSuperAdmin(admin("b@x.my")));
    check("blank entries are ignored", !isSuperAdmin(admin("")));
    check("outsider is not super", !isSuperAdmin(admin("c@x.my")));
  });

  console.log("\nrequireSuperAdmin throws for outsiders:");
  withEnv("boss@persis.my", () => {
    let threw = false;
    try { requireSuperAdmin({ ...admin("other@persis.my"), id: "1", name: "x" }); } catch { threw = true; }
    check("throws 403 for an unlisted admin", threw);

    let ok = true;
    try { requireSuperAdmin({ ...admin("boss@persis.my"), id: "1", name: "x" }); } catch { ok = false; }
    check("does not throw for the super admin", ok);
  });

  console.log(failures === 0 ? "" : `\n${failures} check(s) FAILED.`);

  // Source-level guard: no route or page may expose cost/margin behind only
  // requireRole(user, "admin"). This is the exact regression that shipped —
  // the new page was gated but the legacy one was left open.
  const fs = await import("fs");
  const guarded = ["app/api/admin/costs/route.ts", "app/api/admin/usage/route.ts"];
  for (const file of guarded) {
    const src = fs.readFileSync(`./${file}`, "utf8");
    check(`${file} requires super admin`, src.includes("requireSuperAdmin("));
    check(`${file} does not settle for the admin role alone`,
      !/requireRole\(user,\s*"admin"\)/.test(src));
  }
  // Pages must be server-guarded before the client bundle is rendered.
  for (const file of ["app/(app)/admin/costs/page.tsx", "app/(app)/admin/usage/page.tsx"]) {
    const src = fs.readFileSync(file, "utf8");
    check(`${file} is server-guarded`, src.includes("isSuperAdmin(") && src.includes("redirect("));
  }

  console.log(failures === 0 ? "\nAll super-admin gate checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
