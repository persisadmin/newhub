/**
 * Assertions for the DuitNow QR payload builder.
 *
 * Two things here have silently wrong failure modes, so both are pinned:
 *
 * 1. The CRC. A wrong CRC produces a QR that scans but is REJECTED by the
 *    wallet, with no error on either side — the customer just cannot pay. The
 *    builder's own crc16() is checked against the EMVCo test vector.
 *
 * 2. The merchant account block. Mode 1 derives the dynamic QR from the
 *    merchant's static QR, keeping tag 26 (acquirer id / QR id) verbatim. If
 *    that block is rebuilt or reordered, payments route to the wrong account —
 *    the money still leaves the customer, so it fails silently and expensively.
 *
 * Run: node node_modules/tsx/dist/cli.mjs scripts/check-duitnow-payload.ts
 */

// The builder reads getEnv(), which validates the whole schema at module load,
// so the required vars must exist before the import.
process.env.NEXTAUTH_SECRET ||= "test-secret-for-check-script";
process.env.NEXTAUTH_URL ||= "http://localhost:3000";
process.env.MONGODB_URI ||= "mongodb://localhost:27017";

// A real static merchant QR (a TNG eWallet "Business QR" decode). Kept as the
// fixture because its shape is what production receives, not a synthetic one.
const STATIC_QR =
  "00020201021126520014A000000615000101068900530220MDN168522388748122865204549953034585802MY5915ROHAIZATBINALWI6010JOHORBAHRU6304CA14";

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

(async () => {
  const { buildDuitNowPayload, parseTlv, crc16, isDuitNowConfigured } = await import(
    "@/lib/services/duitnow"
  );

  console.log("duitnow: crc16 conformance");
  check('crc16("123456789") === 29B1 (EMVCo test vector)', crc16("123456789") === "29B1", crc16("123456789"));

  console.log("\nduitnow: static QR fixture is itself valid");
  {
    const body = STATIC_QR.slice(0, -4);
    const given = STATIC_QR.slice(-4);
    check("the fixture's own CRC validates", crc16(body) === given, `${crc16(body)} vs ${given}`);
  }

  // ---- With the static QR configured: the derived dynamic payload -----------
  process.env.DUITNOW_STATIC_QR = STATIC_QR;
  console.log("\nduitnow: derived from a static merchant QR");
  check("isDuitNowConfigured() is true", isDuitNowConfigured());

  const payload = buildDuitNowPayload({ amountMyr: "9.75", reference: "PSABCDEF12345678" });
  check("a payload is returned", typeof payload === "string" && payload.length > 0);
  if (!payload) {
    console.log("\ncannot continue without a payload");
    process.exit(1);
  }

  const fields = parseTlv(payload);
  const get = (id: string) => fields.find(([i]) => i === id)?.[1];

  // CRC — the silent-failure one.
  check("the generated payload's CRC validates", crc16(payload.slice(0, -4)) === payload.slice(-4));

  // Merchant account — the wrong-account one. Byte-for-byte from the source.
  const origMerchant = parseTlv(STATIC_QR).find(([i]) => i === "26")?.[1];
  check("tag 26 (merchant account) is carried verbatim", get("26") === origMerchant,
    `got ${get("26")} want ${origMerchant}`);

  // The acquirer id / qr id inside that block must be unchanged.
  if (origMerchant) {
    const inner = parseTlv(origMerchant);
    const aid = inner.find(([i]) => i === "00")?.[1];
    const acq = inner.find(([i]) => i === "01")?.[1];
    const qrid = inner.find(([i]) => i === "02")?.[1];
    check("acquirer AID preserved (A0000006150001)", aid === "A0000006150001", String(aid));
    check("acquirer id preserved (890053)", acq === "890053", String(acq));
    check("QR id preserved (MDN168…)", qrid === "MDN16852238874812286", String(qrid));
  }

  // Amount and currency.
  check("amount is the discounted payable (tag 54 = 9.75)", get("54") === "9.75", String(get("54")));
  check("currency is 458 / MYR (tag 53)", get("53") === "458", String(get("53")));
  check("country is MY (tag 58)", get("58") === "MY", String(get("58")));

  // Dynamic QR, not static.
  check("point-of-initiation is 12 / dynamic (tag 01)", get("01") === "12", String(get("01")));

  // Reference in tag 62, alphanumeric only.
  const t62 = get("62");
  check("additional data (tag 62) present", Boolean(t62));
  check("reference is embedded and alphanumeric", Boolean(t62 && /^01\d{2}[A-Z0-9]+/.test(t62)), String(t62));

  // A reference with punctuation must be stripped, not corrupt the payload.
  const dirty = buildDuitNowPayload({ amountMyr: "9.75", reference: "PS-AB/CD EF!" });
  check("punctuation is stripped from the reference", Boolean(dirty) && !/[^A-Za-z0-9]/.test(
    parseTlv(dirty!).find(([i]) => i === "62")?.[1]?.replace(/^\d{4}/, "") ?? ""
  ), parseTlv(dirty ?? "").find(([i]) => i === "62")?.[1]);

  // Amount formatting must not carry a currency symbol or thousands separator.
  const big = buildDuitNowPayload({ amountMyr: "100.00", reference: "PS1" });
  check("amount 100.00 is emitted as 100.00 (tag 54)", parseTlv(big ?? "").find(([i]) => i === "54")?.[1] === "100.00",
    String(parseTlv(big ?? "").find(([i]) => i === "54")?.[1]));

  // ---- Unconfigured: the builder must return null, not a broken QR ---------
  // getEnv() memoises, so an in-process "unset and re-read" cannot work — the
  // first read is already cached. Assert the rule at SOURCE level instead,
  // which is where a regression would actually appear.
  console.log("\nduitnow: unconfigured behaviour (source-level)");
  {
    const fs = await import("node:fs/promises");
    const src = await fs.readFile(new URL("../lib/services/duitnow.ts", import.meta.url), "utf8");
    check(
      "isDuitNowConfigured requires a static QR OR both acquirer ids",
      /DUITNOW_STATIC_QR\?\.trim\(\)\s*\|\|/.test(src) &&
        /DUITNOW_ACQUIRER_ID\?\.trim\(\)/.test(src) &&
        /DUITNOW_QR_ID\?\.trim\(\)/.test(src)
    );
    check(
      "the from-scratch mode returns null when the ids are absent",
      /if \(!acquirerId \|\| !qrId\) return null;/.test(src)
    );
    check(
      "the static-QR mode is preferred over the from-scratch fallback",
      src.indexOf("const staticQr") < src.indexOf("const acquirerId")
    );
  }

  console.log("");
  if (failures > 0) {
    console.log(`${failures} assertion(s) FAILED`);
    process.exit(1);
  }
  console.log("all duitnow-payload assertions passed");
})();
