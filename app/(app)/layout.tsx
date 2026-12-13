import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { isMaintenanceMode } from "@/lib/services/maintenance";
import { isSuperAdmin } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  // Maintenance mode: halt all active sessions except admins.
  const role = (session.user as { role?: string }).role;
  if (role !== "admin" && (await isMaintenanceMode())) redirect("/maintenance");
  // Cost reporting is gated by SUPER_ADMIN, so the nav entry must be too.
  const superAdmin = isSuperAdmin({ email: session.user.email ?? "", role: (role ?? "contractor") as never });
  return (
    <AppShell
      userName={session.user.name ?? "User"}
      userEmail={session.user.email ?? ""}
      userRole={role}
      isSuperAdmin={superAdmin}
    >
      {children}
    </AppShell>
  );
}
