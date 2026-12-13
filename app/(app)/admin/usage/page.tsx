import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { isSuperAdmin } from "@/lib/auth-helpers";
import AdminUsagePage from "./usage-client";

export const dynamic = "force-dynamic";

/**
 * Server guard for the legacy usage page.
 *
 * The page itself is a client component (it fetches its data), and a client
 * component cannot read a server env var — so the SUPER_ADMIN check has to
 * happen here, before the client bundle is ever sent. An ordinary admin is
 * redirected rather than shown a consent-looking "restricted" message: this
 * data is not theirs to know exists.
 */
export default async function Page() {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "contractor";
  const allowed = isSuperAdmin({ email: session?.user?.email ?? "", role: role as never });
  if (!allowed) redirect("/dashboard");
  return <AdminUsagePage />;
}
