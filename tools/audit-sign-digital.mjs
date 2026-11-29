import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { chromium } from "./browser.mjs";

const ROOT = path.resolve(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
const PORT = Number(process.env.PORT || 8191);
const PDF = path.join(ROOT, "fixtures", "sample.pdf");
const P12 = path.join(ROOT, "tools", "fixtures", "TEST-ONLY-signing.p12");
const TMP = "/tmp/pemisah-digital-sign-audit";
const mime = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".wasm":"application/wasm", ".gz":"application/gzip", ".p12":"application/x-pkcs12", ".pdf":"application/pdf" };
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`); };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || "/").split("?")[0]);
  let file = path.join(ROOT, url === "/" ? "index.html" : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end("not found");
  if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  res.writeHead(200, { "content-type": mime[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control":"no-store" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
const browser = await chromium();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: "load" });
  await page.waitForFunction(() => !!window.PDFDigitalSign?.signPdf);
  await page.evaluate(() => window.PDFApp.setTab("tools"));
  await page.click('#toolCategories [data-tool="digital-sign"]');
  await page.setInputFiles("#toolInput", PDF);
  await page.setInputFiles("#digitalSignCert", P12);
  await page.fill("#digitalSignPassword", "test-only-password");
  await page.fill("#digitalSignName", "Regression Test Signer");
  await page.waitForFunction(() => document.querySelector("#digitalSignCertStatus")?.textContent.includes("KB"));
  check("Tool sertifikat terbuka dan berkas P12 dibaca lokal", true);
  await page.click("#toolRunBtn");
  await page.waitForSelector("#toolResults a", { timeout: 90000 });
  const href = await page.locator("#toolResults a").first().getAttribute("href");
  const signedBytes = await page.evaluate(async (url) => Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())), href);
  const signed = Buffer.from(signedBytes);
  fs.mkdirSync(TMP, { recursive: true });
  const signedPath = path.join(TMP, "signed.pdf"); fs.writeFileSync(signedPath, signed);
  const parsed = await page.evaluate(async (bytes) => {
    const copy = new Uint8Array(bytes);
    const text = new TextDecoder("latin1").decode(copy);
    const range = text.match(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/);
    const contents = text.match(/\/Contents\s*<([0-9a-f]+)>/i);
    const doc = await pdfjsLib.getDocument({ data: copy.slice() }).promise;
    const pages = doc.numPages;
    await doc.destroy();
    return { pages, range: range && range.slice(1).map(Number), contents: contents && contents[1], size: bytes.length };
  }, signedBytes);
  check("PDF hasil terbuka dan jumlah halaman terjaga", parsed.pages === 3, `halaman=${parsed.pages}`);
  check("PDF berisi ByteRange dan SubFilter PAdES", !!parsed.range && /ETSI\.CAdES\.detached/.test(signed.toString("latin1")), `ByteRange=${parsed.range}`);
  check("Nama keluaran jelas", /-ditandatangani\.pdf$/i.test(await page.locator("#toolResults a").first().getAttribute("download")));

  const [start, len1, start2, len2] = parsed.range;
  const signedContent = Buffer.concat([signed.subarray(start, start + len1), signed.subarray(start2, start2 + len2)]);
  fs.writeFileSync(path.join(TMP, "covered.bin"), signedContent);
  const cmsPadded = Buffer.from(parsed.contents, "hex");
  const lenBytes = cmsPadded[1] & 0x80 ? cmsPadded[1] & 0x7f : 0;
  let cmsLength = 2, bodyLength = cmsPadded[1];
  if (lenBytes) { cmsLength += lenBytes; bodyLength = 0; for (let i = 0; i < lenBytes; i++) bodyLength = bodyLength * 256 + cmsPadded[2 + i]; }
  cmsLength += bodyLength;
  const cmsPath = path.join(TMP, "signature.der"); fs.writeFileSync(cmsPath, cmsPadded.subarray(0, cmsLength));
  execFileSync("openssl", ["cms", "-verify", "-binary", "-inform", "DER", "-in", cmsPath, "-content", path.join(TMP, "covered.bin"), "-noverify", "-out", path.join(TMP, "verified.bin")], { stdio: "pipe" });
  check("CMS PAdES terverifikasi atas byte PDF yang dicakup (OpenSSL)", true, `CMS=${cmsLength} byte`);

  await page.reload({ waitUntil: "load" });
  await page.evaluate(() => window.PDFApp.setTab("tools"));
  await page.click('#toolCategories [data-tool="digital-sign"]');
  await page.setInputFiles("#toolInput", signedPath);
  await page.setInputFiles("#digitalSignCert", P12);
  await page.fill("#digitalSignPassword", "test-only-password");
  await page.click("#toolRunBtn");
  await page.waitForFunction(() => document.querySelector("#toasts")?.textContent.includes("sudah memiliki tanda tangan digital"), { timeout: 15000 });
  check("PDF yang sudah ditandatangani ditolak agar tanda tangan lama tetap utuh", (await page.locator("#toolResults a").count()) === 0);

  await page.reload({ waitUntil: "load" });
  await page.evaluate(() => window.PDFApp.setTab("tools"));
  await page.click('#toolCategories [data-tool="digital-sign"]');
  await page.setInputFiles("#toolInput", PDF);
  await page.click("#toolRunBtn");
  await page.waitForFunction(() => document.querySelector("#toasts")?.textContent.includes("Pilih berkas sertifikat PKCS#12"), { timeout: 10000 });
  check("Tanpa sertifikat, proses berhenti dengan pesan yang jelas", (await page.locator("#toolResults a").count()) === 0);

  await page.reload({ waitUntil: "load" });
  await page.evaluate(() => window.PDFApp.setTab("tools"));
  await page.click('#toolCategories [data-tool="digital-sign"]');
  await page.setInputFiles("#toolInput", PDF);
  await page.setInputFiles("#digitalSignCert", P12);
  await page.fill("#digitalSignPassword", "password-salah");
  await page.click("#toolRunBtn");
  await page.waitForFunction(() => document.querySelector("#toasts")?.textContent.includes("Sertifikat tidak dapat dibuka"), { timeout: 15000 });
  check("Password P12 salah ditolak dengan pesan ramah", (await page.locator("#toolResults a").count()) === 0);
  check("Tidak ada error JavaScript", errors.length === 0, errors.join(" | "));
} catch (err) {
  check("Audit tanda tangan digital selesai tanpa galat", false, err && err.message || String(err));
} finally {
  await browser.close(); server.close();
}
console.log(`\n=== TANDA TANGAN DIGITAL: ${pass} lulus / ${fail} gagal ===`);
if (fail) process.exitCode = 1;
