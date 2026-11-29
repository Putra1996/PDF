import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "./browser.mjs";

const ROOT = path.resolve(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
const PDF = path.join(ROOT, "docs", "audit-semua-2026-11-25", "keluaran", "jpg2pdf__gambar.pdf");
const PORT = Number(process.env.PORT || 8210);
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".pdf": "application/pdf", ".wasm": "application/wasm" };
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`); };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent((req.url || "/").split("?")[0]);
  let file = path.join(ROOT, rel === "/" ? "index.html" : rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end("not found");
  if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
const browser = await chromium();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("dialog", (dialog) => dialog.accept());
try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: "load" });
  await page.evaluate(() => window.PDFApp.setTab("compress"));
  await page.setInputFiles("#compressInput", PDF);
  await page.waitForSelector("#compressRunBtn:not([disabled])", { timeout: 30000 });
  check("PDF dimuat dan UI kompresi target tersedia", await page.locator("#compressTargetEnabled").count() === 1);
  await page.check("#compressTargetEnabled");
  check("Kontrol MB/KB muncul saat mode target aktif", !(await page.locator("#compressTargetControls").isHidden()));
  await page.setViewportSize({ width: 360, height: 800 });
  const mobileWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  const overflow = await page.evaluate(() => [...document.querySelectorAll("body *")].map((e) => ({ tag:e.tagName, id:e.id, cls:String(e.className).slice(0,60), right:Math.round(e.getBoundingClientRect().right), left:Math.round(e.getBoundingClientRect().left) })).filter((e) => e.right > innerWidth + 1 && e.left < innerWidth).slice(0,8));
  check("Kontrol target tidak membuat overflow horizontal pada layar 360 px", mobileWidth <= 360, `scrollWidth=${mobileWidth}; ${JSON.stringify(overflow)}`);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.fill("#compressTargetValue", "0");
  await page.click("#compressRunBtn");
  await page.waitForFunction(() => document.querySelector("#toasts")?.textContent.includes("Masukkan target antara"), { timeout: 5000 });
  check("Target nol ditolak ramah tanpa memulai pemrosesan", await page.locator("#compressResults .result").count() === 0);
  await page.fill("#compressTargetValue", "9");
  await page.selectOption("#compressTargetUnit", "KB");
  await page.uncheck("#compressAutoDl");
  await page.click("#compressRunBtn");
  await page.waitForFunction(() => document.querySelectorAll("#compressResults .result").length === 1, { timeout: 120000 });
  let detail = await page.locator("#compressResults .result").first().innerText();
  check("Target KB di bawah ukuran sumber tercapai melalui kompresi aktual", /Target 9(?:\.0)? KB tercapai/.test(detail) && !/berkas asli dipertahankan/.test(detail), detail.replace(/\s+/g, " "));
  const href = await page.locator("#compressResults a").first().getAttribute("href");
  const parsed = await page.evaluate(async (url) => {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const doc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
    const pages = doc.numPages; await doc.destroy();
    return { size: bytes.length, pages };
  }, href);
  check("Output target tetap PDF valid, halaman terjaga dan di bawah batas", parsed.pages === 1 && parsed.size <= 9 * 1024, `size=${parsed.size}; pages=${parsed.pages}`);

  await page.click("#compressClearBtn");
  await page.setInputFiles("#compressInput", PDF);
  await page.waitForSelector("#compressRunBtn:not([disabled])", { timeout: 30000 });
  await page.fill("#compressTargetValue", "1");
  await page.selectOption("#compressTargetUnit", "KB");
  await page.click("#compressRunBtn");
  await page.waitForFunction(() => document.querySelectorAll("#compressResults .result").length === 1, { timeout: 180000 });
  detail = await page.locator("#compressResults .result").first().innerText();
  check("Target KB yang mustahil dilaporkan sebagai best-effort, bukan keberhasilan palsu", /Target 1(?:\.0)? KB tidak tercapai; hasil terbaik/.test(detail), detail.replace(/\s+/g, " "));
  check("Tidak ada exception JavaScript", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("Audit selesai tanpa exception harness", false, error.stack || String(error));
} finally {
  await browser.close(); server.close();
  console.log(`\n=== AUDIT TARGET KOMPRESI: ${pass} lulus, ${fail} gagal ===`);
  if (fail) process.exitCode = 1;
}
