import Link from "next/link";
import { Sparkles } from "lucide-react";
import { COMP_CREDIT_SEN, FREE_PROJECT_MAX_PAGES, formatPackagePrice } from "@/lib/packages";

/**
 * Landing-page offer banner.
 *
 * There is exactly one signup offer and it is unconditional: every new account
 * gets one complimentary tender credit worth RM 10 (a true PDF of up to 20
 * pages), with the balance starting at 0. Because the offer is not a
 * time-limited promotion, this is a server component with no fetch and no
 * admin toggle — the numbers come from lib/packages.ts, so the banner can never
 * drift from what the pipeline actually charges.
 */
export function PromoBanner({ locale = "en" }: { locale?: "en" | "ms" }) {
  const ms = locale === "ms";
  const value = formatPackagePrice(COMP_CREDIT_SEN);

  return (
    <div className="bg-primary px-4 py-2.5 text-center text-sm text-primary-foreground">
      <Sparkles size={14} className="mr-1.5 inline-block -mt-0.5" />
      {ms ? (
        <>
          <strong>Akaun baharu:</strong> satu tender <strong>PERCUMA</strong> bernilai {value} — PDF sebenar sehingga{" "}
          {FREE_PROJECT_MAX_PAGES} muka surat. Tiada langganan, tiada tempoh tamat.
          <Link href="/register" className="ml-2 font-semibold underline underline-offset-2">Daftar</Link>
        </>
      ) : (
        <>
          <strong>New accounts:</strong> one <strong>free</strong> tender worth {value} — a true PDF of up to{" "}
          {FREE_PROJECT_MAX_PAGES} pages. No subscription, nothing expires.
          <Link href="/register" className="ml-2 font-semibold underline underline-offset-2">Sign up</Link>
        </>
      )}
    </div>
  );
}
