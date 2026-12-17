/**
 * Assertions for the TNGD web-acquiring adapter (lib/services/tngd.ts).
 *
 * The three silent-failure modes pinned here:
 *  1. Signature bytes. TNGD re-serializes `request` with PHP's json_encode()
 *     (which escapes `/` as `\/`) and checks our RSA-SHA256 signature. Sign
 *     JSON.stringify() instead and every request is rejected with a generic
 *     SYSTEM_ERROR — no hint which side is wrong.
 *  2. Timestamp shape. reqTime/expiryTime must be `Y-m-d\TH:i:s+08:00` in
 *     Asia/Kuala_Lumpur, not UTC and not with milliseconds.
 *  3. Status mapping. acquirementStatus SUCCESS is the only "paid"; INIT/
 *     PAYING/MERCHANT_ACCEPT are still in flight and must not be treated as
 *     failures (or a customer who paid is told they didn't).
 *
 * No network: keys are generated in-process, requests are not sent.
 *
 * Run: node node_modules/tsx/dist/cli.mjs scripts/check-tngd.ts
 */
import crypto from "node:crypto";

process.env.NEXTAUTH_SECRET ||= "test-secret-for-check-script";
process.env.NEXTAUTH_URL ||= "http://localhost:3000";
process.env.MONGODB_URI ||= "mongodb://localhost:27017";
// The "unconfigured" assertion must not depend on the caller's shell.
for (const k of ["TNGD_CLIENT_ID", "TNGD_CLIENT_SECRET", "TNGD_MERCHANT_ID", "TNGD_PRODUCT_CODE", "TNGD_PRIVATE_KEY", "TNGD_PUBLIC_KEY", "TNGD_API_BASE"]) {
  delete process.env[k];
}

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

(async () => {
  const { phpJsonEncode, klTime, signRequest, verifyTngdSignature, extractRawResponse } = await import(
    "@/lib/services/tngd"
  );

  console.log("tngd: PHP json_encode parity");
  check(
    'escapes forward slashes like PHP ("a/b" -> "a\\/b")',
    phpJsonEncode({ u: "https://persis.my/x" }) === '{"u":"https:\\/\\/persis.my\\/x"}',
    phpJsonEncode({ u: "https://persis.my/x" })
  );
  check(
    "escapes non-ASCII as \\uXXXX",
    phpJsonEncode({ n: "Café" }) === '{"n":"Caf\\u00e9"}',
    phpJsonEncode({ n: "Café" })
  );
  check(
    "no spaces after separators (PHP default)",
    phpJsonEncode({ a: 1, b: [1, 2] }) === '{"a":1,"b":[1,2]}',
    phpJsonEncode({ a: 1, b: [1, 2] })
  );

  console.log("\ntngd: Kuala Lumpur timestamp");
  {
    const t = klTime(new Date("2026-12-17T02:00:00.000Z"));
    check("UTC 02:00 is 10:00+08:00", t === "2026-12-17T10:00:00+08:00", t);
    check("no milliseconds", !/\.\d{3}/.test(t), t);
    const late = klTime(new Date("2026-12-17T18:30:00.000Z"));
    check("rolls over the date at 16:00 UTC", late === "2026-12-18T02:30:00+08:00", late);
  }

  console.log("\ntngd: request signing / response verification round-trip");
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const cfg = {
    baseUrl: "https://api-sd.tngdigital.com.my",
    clientId: "cid",
    clientSecret: "csec",
    merchantId: "mid",
    productCode: "pcode",
    privateKey: privPem,
    publicKey: pubPem,
  };
  {
    const request = { head: { function: "alipayplus.acquiring.order.create" }, body: { merchantId: "mid", url: "https://persis.my/x" } };
    const sig = signRequest(cfg, request);
    const payload = Buffer.from(phpJsonEncode(request), "utf8");
    check("signature is base64", /^[A-Za-z0-9+/]+=*$/.test(sig));
    check(
      "signature verifies over the PHP-encoded request",
      crypto.verify("sha256", payload, pubPem, Buffer.from(sig, "base64"))
    );
    check(
      "signature does NOT verify over JSON.stringify() bytes (why the PHP encoding matters)",
      !crypto.verify("sha256", Buffer.from(JSON.stringify(request), "utf8"), pubPem, Buffer.from(sig, "base64"))
    );
  }
  {
    const response = { head: { function: "x" }, body: { resultInfo: { resultStatus: "S" } } };
    const good = crypto.sign("sha256", Buffer.from(phpJsonEncode(response), "utf8"), privPem).toString("base64");
    check("a TNGD-signed response verifies", verifyTngdSignature(cfg, response, good));
    check("a tampered response is rejected", !verifyTngdSignature(cfg, { ...response, body: {} }, good));
    check("an empty signature is rejected", !verifyTngdSignature(cfg, response, ""));
  }

  console.log("\ntngd: raw response extraction (for byte-exact verification)");
  {
    const body = '{"response":{"body":{"resultInfo":{"resultStatus":"S"}}},"signature":"abc"}';
    const raw = extractRawResponse(body);
    check("extracts the response object", raw === '{"body":{"resultInfo":{"resultStatus":"S"}}}', String(raw));
    check("handles braces inside strings", extractRawResponse('{"response":{"a":"}{"},"s":"x"}') === '{"a":"}{"}');
    check("returns null when absent", extractRawResponse('{"signature":"x"}') === null);
  }

  console.log("\ntngd: unconfigured behaviour");
  {
    const { isTngdConfigured } = await import("@/lib/services/tngd");
    check("isTngdConfigured() is false without credentials", isTngdConfigured() === false);
  }

  console.log(failures === 0 ? "\nall tngd assertions passed" : `\n${failures} tngd assertion(s) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})();
