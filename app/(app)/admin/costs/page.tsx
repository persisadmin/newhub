import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { isSuperAdmin } from "@/lib/auth-helpers";
import AdminCostsPage from "./costs-client";

export const dynamic = "force-dynamic";

/**
 * Server guard for the cost & margin page.
 *
 * The page is a client component and cannot read a server env var, so the
 * SUPER_ADMIN check happens here — before the bundle is sent. An ordinary
 * admin is redirected to the dashboard rather than told the page exists.
 */
export default async function Page() {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "contractor";
  const allowed = isSuperAdmin({ email: session?.user?.email ?? "", role: role as never });
  if (!allowed) redirect("/dashboard");
  return <AdminCostsPage />;
}
