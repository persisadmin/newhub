// Round 2: isolate WHY dynamic mode fails. Each variant changes exactly one
// thing versus variant C (dynamic + amount, which was rejected).
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');

const STATIC =
  '00020201021126520014A000000615000101068900530220MDN168522388748122865204549953034585802MY5915ROHAIZATBINALWI6010JOHORBAHRU6304CA14';

function crc16(p) {
  let c = 0xffff;
  for (let i = 0; i < p.length; i++) {
    c ^= p.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
const tlv = (id, v) => id + String(v.length).padStart(2, '0') + v;
function parseTlv(p) {
  const out = []; let i = 0;
  while (i + 4 <= p.length) {
    const id = p.slice(i, i + 2), len = parseInt(p.slice(i + 2, i + 4), 10);
    if (isNaN(len) || i + 4 + len > p.length) break;
    out.push([id, p.slice(i + 4, i + 4 + len)]); i += 4 + len;
  }
  return out;
}

/**
 * Build from the static QR with full control over every difference.
 * pfi      payload format indicator value (DuitNow uses 02)
 * mode     01 value: "11" static, "12" dynamic
 * amount   string or null
 * tag62    raw tag-62 body or null
 * drop52   omit the MCC field
 */
function build({ pfi = '02', mode, amount = null, tag62 = null, drop52 = false }) {
  const parts = [];
  for (const [id, val] of parseTlv(STATIC)) {
    if (id === '63') break;
    if (id === '54' || id === '62') continue;
    if (id === '00') { parts.push(tlv('00', pfi)); continue; }
    if (id === '01') { parts.push(tlv('01', mode)); continue; }
    if (id === '52' && drop52) continue;
    parts.push(tlv(id, val));
    if (id === '53' && amount) parts.push(tlv('54', amount));
  }
  if (tag62) parts.push(tlv('62', tag62));
  const body = parts.join('') + '6304';
  return body + crc16(body);
}

// Variant C baseline for reference: dynamic + 9.75, no tag 62.
const variants = [
  {
    key: 'E',
    title: 'DYNAMIC + tag 62 channel 520',
    why: 'Merchant channel = screen/website/remote. Some wallets require it for dynamic.',
    payload: build({ mode: '12', amount: '9.75', tag62: tlv('11', '520') }),
  },
  {
    key: 'F',
    title: 'DYNAMIC + payload format 01',
    why: 'EMVCo generic uses 01. Tests whether TNG wants 01 for dynamic only.',
    payload: build({ pfi: '01', mode: '12', amount: '9.75' }),
  },
  {
    key: 'G',
    title: 'DYNAMIC + round RM 10.00',
    why: 'Tests whether a non-round amount is what fails validation.',
    payload: build({ mode: '12', amount: '10.00' }),
  },
  {
    key: 'H',
    title: 'DYNAMIC + no MCC (tag 52 dropped)',
    why: 'Tests whether the 5499 merchant category code is the problem.',
    payload: build({ mode: '12', amount: '9.75', drop52: true }),
  },
  {
    key: 'I',
    title: 'DYNAMIC + bill number + channel',
    why: 'Full reference set, in case dynamic requires both.',
    payload: build({ mode: '12', amount: '9.75', tag62: tlv('01', 'PS123456').concat(tlv('11', '520')) }),
  },
];

const OUT = '/home/izat/projects/persis/qr-test2';
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const cards = [];
  for (const v of variants) {
    await QRCode.toFile(path.join(OUT, `variant-${v.key}.png`), v.payload, {
      errorCorrectionLevel: 'M', margin: 2, width: 640,
    });
    const shown = parseTlv(v.payload)
      .map(([i, x]) => (['26', '62'].includes(i) ? `${i}=<nested>` : `${i}=${x}`))
      .join(' ');
    console.log(`[${v.key}] ${v.title}`);
    console.log(`   ${v.payload}`);
    console.log(`   ${shown}\n`);
    cards.push(`<section><h2>${v.key} — ${v.title}</h2>
      <img src="variant-${v.key}.png" alt="${v.key}">
      <p>${v.why}</p>
      <pre>${v.payload}</pre></section>`);
  }

  fs.writeFileSync(
    path.join(OUT, 'index.html'),
    `<!doctype html><meta charset="utf-8">
<title>DuitNow dynamic QR — round 2</title>
<style>
 body{font-family:system-ui,sans-serif;background:#111;color:#eee;margin:0;padding:24px;max-width:760px}
 h1{font-size:19px} h2{font-size:15px;margin:0 0 8px}
 section{background:#1d1d1d;border:1px solid #333;border-radius:10px;padding:16px;margin-bottom:18px}
 img{width:230px;height:230px;background:#fff;border-radius:6px;display:block;margin:0 auto 10px}
 p{font-size:13px;color:#bbb;margin:6px 0}
 pre{font-size:10px;color:#888;overflow-wrap:anywhere;white-space:pre-wrap;margin:8px 0 0}
 .note{background:#1a2233;border:1px solid #2f456f;border-radius:8px;padding:14px;font-size:13px}
</style>
<h1>DuitNow dynamic QR — round 2 (why does mode 12 fail?)</h1>
<div class="note">All five are dynamic (mode 12) and should auto-fill an amount.
Round 1 established that mode 12 is rejected while mode 11 resolves, so each
variant here changes ONE other thing to find whether something besides the mode
flag is at fault. Scan each with TNG and note
<strong>resolves</strong> or <strong>unable to verify</strong>.</div>
${cards.join('\n')}`,
  );
  console.log(`wrote ${OUT}/index.html`);
})();
