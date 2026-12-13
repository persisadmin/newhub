import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { canViewCosts } from "@/lib/auth-helpers";
import AdminCostsPage from "./costs-client";

export const dynamic = "force-dynamic";

/**
 * Server guard for the cost & margin page.
 *
 * The page is a client component and cannot read a server env var, so the
 * access check happens here — before the bundle is sent. Any admin may see
 * cost data (partners' decision); everyone else is redirected.
 */
export default async function Page() {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "contractor";
  const allowed = canViewCosts({ email: session?.user?.email ?? "", role: role as never });
  if (!allowed) redirect("/dashboard");
  return <AdminCostsPage />;
}
