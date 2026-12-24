/* ============================================================
   Alat konversi: gambar <-> PDF, Office <-> PDF, HTML -> PDF.
   ============================================================ */
(function () {
  "use strict";

  const C = window.PDFToolsCore;
  const {
    PDFDocument, register, tick, MM, loadDoc, saveDoc, openPdfjs, renderPage,
    canvasToBytes, decodeImage, makeZip, fontFor, drawTextSafe, sanitizePdfText,
  } = C;

  /* ============================================================
     Gambar -> PDF (JPG to PDF & Scan to PDF)
     ============================================================ */
  async function imagesToPdf(files, opts, onStep) {
    const doc = await PDFDocument.create();
    const margin = (Number(opts.margin) || 0) * MM;
    const sizeMode = opts.size || "fit";
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (onStep) onStep(`Menyisipkan ${f.name} (${i + 1}/${files.length})…`);
      const bmp = await decodeImage(f.bytes, f.type);
      const iw = bmp.width || bmp.naturalWidth;
      const ih = bmp.height || bmp.naturalHeight;
      const isPng = (f.type || "").indexOf("png") >= 0 || /\.png$/i.test(f.name || "");

      let pw, ph;
      if (sizeMode === "a4") { pw = C.A4.w; ph = C.A4.h; }
      else if (sizeMode === "letter") { pw = C.LETTER.w; ph = C.LETTER.h; }
      else { pw = iw; ph = ih; }

      let rot = 0;
      if (opts.orientation === "landscape" && ph > pw) { rot = 90; }
      else if (opts.orientation === "portrait" && pw > ph) { rot = 90; }
      else if (opts.orientation === "auto" && iw > ih && sizeMode !== "fit") { rot = 90; }

      const page = doc.addPage([pw, ph]);
      let dw = pw - margin * 2;
      let dh = ph - margin * 2;
      if (rot) { const t = dw; dw = dh; dh = t; }
      const k = Math.min(dw / iw, dh / ih);
      const w = iw * k, h = ih * k;
      const x = (pw - (rot ? h : w)) / 2;
      const y = (ph - (rot ? w : h)) / 2;

      let img;
      if (isPng) {
        try { img = await doc.embedPng(f.bytes); }
        catch (_) { img = await embedJpegFallback(doc, f); }
      } else {
        img = await embedJpegFallback(doc, f);
      }
      page.drawImage(img, { x, y, width: rot ? h : w, height: rot ? w : h, rotate: degreesOf(rot) });
      if (bmp.close) bmp.close();
      await tick();
    }
    return saveDoc(doc);
  }

  async function embedJpegFallback(doc, f) {
    /* PNG tidak bisa di-embed sebagai JPEG — ubah lewat canvas. */
    const bmp = await decodeImage(f.bytes, f.type);
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width || bmp.naturalWidth;
    canvas.height = bmp.height || bmp.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
    const jpg = await canvasToBytes(canvas, "image/jpeg", 0.92);
    canvas.width = canvas.height = 0;
    if (bmp.close) bmp.close();
    return doc.embedJpg(jpg);
  }

  function degreesOf(d) { return C.degrees(d || 0); }

  const IMG_FIELDS = [
    { type: "select", id: "size", label: "Ukuran halaman", value: "fit", options: [["fit", "Ikuti ukuran gambar"], ["a4", "A4"], ["letter", "Letter"]] },
    { type: "select", id: "orientation", label: "Orientasi", value: "auto", options: [["auto", "Otomatis"], ["portrait", "Tegak"], ["landscape", "Mendatar"]] },
    { type: "number", id: "margin", label: "Margin (mm)", value: 0, min: 0, max: 60 },
    { type: "number", id: "quality", label: "Kualitas JPEG (%)", value: 90, min: 40, max: 100, visibleIf: { mode: "text" } },
  ];

  register({
    id: "jpg2pdf",
    cat: "convert-to",
    name: "Gambar ke PDF",
    desc: "Ubah JPG/PNG/WebP jadi satu PDF — ukuran halaman, orientasi, dan margin bisa diatur.",
    icon: "image",
    accept: "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp",
    multiple: true,
    fields: IMG_FIELDS,
    async run(ctx) {
      const bytes = await imagesToPdf(ctx.files, ctx.opts, (t) => ctx.progress(null, t));
      return [{ name: "gambar.pdf", bytes }];
    },
  });

  register({
    id: "scan",
    cat: "organize",
    name: "Pindai ke PDF",
    desc: "Ubah foto hasil pindai (atau jepret kamera) menjadi satu PDF.",
    icon: "scan",
    accept: "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp",
    multiple: true,
    custom: "scan",
    fields: [
      { type: "number", id: "margin", label: "Margin (mm)", value: 8, min: 0, max: 60 },
      { type: "select", id: "size", label: "Ukuran halaman", value: "a4", options: [["a4", "A4"], ["letter", "Letter"], ["fit", "Ikuti ukuran gambar"]] },
      { type: "check", id: "deskew", label: "Perbaiki kemiringan otomatis", value: false },
    ],
    async run(ctx) {
      const bytes = await imagesToPdf(ctx.files, ctx.opts, (t) => ctx.progress(null, t));
      return [{ name: "pindai.pdf", bytes }];
    },
  });

  /* ============================================================
     PDF -> gambar
     ============================================================ */
  register({
    id: "pdf2jpg",
    cat: "convert-from",
    name: "PDF ke JPG",
    desc: "Simpan tiap halaman PDF sebagai gambar JPG atau PNG (ZIP bila banyak halaman).",
    icon: "pdfToImage",
    accept: ".pdf,application/pdf",
    multiple: true,
    fields: [
      { type: "select", id: "dpi", label: "Resolusi", value: "150", options: [["72", "72 DPI (web)"], ["150", "150 DPI (seimbang)"], ["300", "300 DPI (cetak)"]] },
      { type: "select", id: "format", label: "Format", value: "jpeg", options: [["jpeg", "JPG"], ["png", "PNG"]] },
      { type: "range", id: "quality", label: "Kualitas", value: 90, min: 40, max: 100, step: 5, unit: "%" },
      { type: "check", id: "zip", label: "Kumpulkan jadi satu ZIP", value: true },
      { type: "pagerange", id: "halaman", label: "Halaman yang dikonversi", value: { mode: "all", dari: 1, sampai: 0 } },
    ],
    async run(ctx) {
      const { files, opts } = ctx;
      const out = [];
      const scale = (Number(opts.dpi) || 150) / 72;
      const masalah = [];
      for (const f of files) {
        const pdfjs = await openPdfjs(f.bytes);
        const totalHal = pdfjs.numPages;
        const items = [];
        const spec = C.normSpesifikasiHalaman(opts.halaman, totalHal);
        const halaman = C.halamanTerpilih(spec, totalHal);
        if (!halaman.length) {
          /* Rentang di luar jangkauan berkas ini -> catat pesannya,
             jangan dipaksa jadi rentang lain. */
          masalah.push(C.pesanRentangKosong(spec, totalHal, f.name));
          try { await pdfjs.destroy(); } catch (_) {}
          continue;
        }
        for (const i of halaman) {
          ctx.progress(null, `${f.name}: merender halaman ${i}/${pdfjs.numPages}…`);
          const { canvas } = await renderPage(pdfjs, i, scale);
          const type = opts.format === "png" ? "image/png" : "image/jpeg";
          const bytes = await canvasToBytes(canvas, type, (Number(opts.quality) || 90) / 100);
          canvas.width = canvas.height = 0;
          const ext = opts.format === "png" ? "png" : "jpg";
          items.push({ name: `${C.safeName(C.baseName(f.name))}-${String(i).padStart(3, "0")}.${ext}`, bytes });
          await tick();
        }
        try { await pdfjs.destroy(); } catch (_) {}
        if (!items.length) continue;
        const catatan = C.catatanCakupan(halaman.length, totalHal, "halaman dikonversi");
        if (items.length === 1 && !opts.zip) {
          out.push({ name: items[0].name, bytes: items[0].bytes, note: catatan });
        } else {
          const blob = await makeZip(items.map((it) => ({ name: it.name, bytes: it.bytes })));
          out.push({ name: C.safeName(C.baseName(f.name)) + "-gambar.zip", blob, note: catatan });
        }
      }
      /* Kalau tidak ada satu pun berkas yang berhasil karena rentang
         di luar jangkauan, laporkan pesan yang jelas. */
      if (!out.length && masalah.length) throw new Error(masalah.join(" "));
      return out;
    },
  });

  /* ============================================================
     HTML -> PDF
     ============================================================ */
  register({
    id: "html2pdf",
    cat: "convert-to",
    name: "HTML ke PDF",
    desc: "Buka berkas HTML lalu simpan sebagai PDF lewat dialog cetak browser.",
    icon: "html",
    accept: ".html,.htm,text/html",
    multiple: false,
    custom: "html",
    fields: [],
    async run(ctx) {
      const f = ctx.files[0];
      const html = new TextDecoder("utf-8").decode(f.bytes);
      const iframe = document.createElement("iframe");
      iframe.style.cssText = "position:fixed;left:0;top:0;width:800px;height:600px;border:0;z-index:-1;opacity:0";
      document.body.appendChild(iframe);
      await new Promise((resolve, reject) => {
        iframe.onload = () => resolve();
        iframe.onerror = () => reject(new Error("HTML gagal dimuat."));
        iframe.srcdoc = html;
        setTimeout(() => reject(new Error("HTML gagal dimuat (timeout).")), 15000);
      });
      await new Promise((r) => setTimeout(r, 500));
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch (err) {
        throw new Error("Dialog cetak tidak bisa dibuka: " + (err.message || err));
      }
      setTimeout(() => iframe.remove(), 60000);
      return [];
    },
  });

  /* ============================================================
     Office -> PDF (teks & tabel)
     ============================================================ */
  function xmlOf(zip, name) {
    const entry = zip.file(name);
    if (!entry) return null;
    return entry.async("string");
  }

  function parseXml(text) {
    return new DOMParser().parseFromString(text, "application/xml");
  }

  /* --- DOCX -> PDF --- */
  async function docxBlocks(bytes) {
    const zip = await JSZip.loadAsync(bytes);
    const xml = await xmlOf(zip, "word/document.xml");
    if (!xml) throw new Error("Berkas ini bukan DOCX yang valid (word/document.xml tidak ada).");
    const doc = parseXml(xml);
    const body = doc.getElementsByTagNameNS("*", "body")[0] || doc.documentElement;
    const blocks = [];
    const lname = (n) => (n.localName || n.nodeName || "").toLowerCase();
    const childEl = (node, name) => {
      if (!node) return null;
      for (const c of node.childNodes) {
        if (c.nodeType === 1 && lname(c) === name) return c;
      }
      return null;
    };
    const WNS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const attrW = (el, name) =>
      el ? ((el.getAttributeNS ? el.getAttributeNS(WNS, name) : null)
        || el.getAttribute("w:" + name) || el.getAttribute(name) || "") : "";

    /* ---------- tema font (minor/major) ---------- */
    const themeFonts = { minor: null, major: null };
    const themeXml = await xmlOf(zip, "word/theme/theme1.xml");
    if (themeXml) {
      try {
        const td = parseXml(themeXml);
        for (const part of ["minorFont", "majorFont"]) {
          const fe = td.getElementsByTagNameNS("*", part)[0];
          const latin = fe ? fe.getElementsByTagNameNS("*", "latin")[0] : null;
          const tf = latin ? (latin.getAttribute("typeface") || "") : "";
          if (tf) themeFonts[part === "minorFont" ? "minor" : "major"] = tf;
        }
      } catch (_) { /* tema tidak wajib */ }
    }

    /* ---------- gaya & bawaan dokumen ---------- */
    const fontNameOf = (fontsEl) => {
      if (!fontsEl) return null;
      const g = (n) => attrW(fontsEl, n);
      const themeName = (v) =>
        v === "minorHAnsi" ? themeFonts.minor : v === "majorHAnsi" ? themeFonts.major : "";
      return g("ascii") || g("hAnsi") || themeName(g("asciiTheme")) ||
        themeName(g("hAnsiTheme")) || g("eastAsia") || g("cs") || null;
    };
    const parseRPr = (rpr) => {
      const o = {};
      if (!rpr) return o;
      const sz = childEl(rpr, "sz");
      if (sz) {
        const v = parseFloat(attrW(sz, "val"));
        if (v > 0) o.size = v / 2;
      }
      for (const [elName, key] of [["b", "bold"], ["i", "italic"]]) {
        const e = childEl(rpr, elName);
        if (e) {
          const v = attrW(e, "val");
          o[key] = !(v === "0" || v === "false" || v === "off");
        }
      }
      const fonts = childEl(rpr, "rfonts");
      if (fonts) {
        const f = fontNameOf(fonts);
        if (f) o.font = f;
      }
      const col = childEl(rpr, "color");
      if (col) {
        const v = attrW(col, "val");
        if (/^[0-9A-Fa-f]{6}$/.test(v || "")) o.color = v;
      }
      return o;
    };
    const parsePPr = (ppr) => {
      const o = {};
      if (!ppr) return o;
      const jc = childEl(ppr, "jc");
      if (jc) o.jc = attrW(jc, "val") || "";
      const sp = childEl(ppr, "spacing");
      if (sp) {
        const before = parseFloat(attrW(sp, "before"));
        const after = parseFloat(attrW(sp, "after"));
        if (Number.isFinite(before)) o.before = before / 20;
        if (Number.isFinite(after)) o.after = after / 20;
        const line = parseFloat(attrW(sp, "line"));
        const rule = attrW(sp, "lineRule") || "auto";
        if (Number.isFinite(line) && line > 0) {
          o.line = rule === "auto" ? { mult: line / 240 } : { pt: line / 20, rule };
        }
      }
      const ol = childEl(ppr, "outlineLvl");
      if (ol) {
        const v = parseInt(attrW(ol, "val"), 10);
        if (Number.isFinite(v)) o.outlineLvl = v;
      }
      if (childEl(ppr, "pagebreakbefore")) o.pageBreakBefore = true;
      return o;
    };

    /* Satu elemen sectPr -> properti seksi (ukuran halaman,
       margin dalam pt, dan jenis jeda seksi). Dipakai untuk
       sectPr terakhir dokumen maupun sectPr di dalam pPr
       paragraf (penanda akhir sebuah seksi di Word). */
    const parseSectPr = (sectEl) => {
      const pgSz = childEl(sectEl, "pgsz");
      const pgMar = childEl(sectEl, "pgmar");
      const tp = childEl(sectEl, "type");
      let pageW = pgSz ? parseFloat(attrW(pgSz, "w")) / 20 : 0;
      let pageH = pgSz ? parseFloat(attrW(pgSz, "h")) / 20 : 0;
      if ((attrW(pgSz, "orient") || "") === "landscape" && pageW > 0 && pageW < pageH) {
        const t = pageW; pageW = pageH; pageH = t;
      }
      const marVal = (name) => {
        const v = pgMar ? parseFloat(attrW(pgMar, name)) : NaN;
        return Number.isFinite(v) ? v / 20 : null;
      };
      return {
        pageW: pageW > 0 ? pageW : 0,
        pageH: pageH > 0 ? pageH : 0,
        marginTop: marVal("top"),
        marginBottom: marVal("bottom"),
        marginLeft: marVal("left"),
        marginRight: marVal("right"),
        sectType: tp ? (attrW(tp, "val") || "nextPage") : "nextPage",
      };
    };

    const styles = new Map();
    let defR = {}, defP = {}, defaultParaStyleId = "";
    const stylesXml = await xmlOf(zip, "word/styles.xml");
    if (stylesXml) {
      try {
        const sd = parseXml(stylesXml);
        const dd = sd.getElementsByTagNameNS("*", "docdefaults")[0];
        if (dd) {
          const rDef = childEl(dd, "rprdefault");
          const pDef = childEl(dd, "pprdefault");
          defR = parseRPr(rDef ? childEl(rDef, "rpr") : null);
          defP = parsePPr(pDef ? childEl(pDef, "ppr") : null);
        }
        for (const st of sd.getElementsByTagNameNS("*", "style")) {
          const id = attrW(st, "styleId");
          if (!id) continue;
          const basedEl = childEl(st, "basedon");
          styles.set(id, {
            basedOn: basedEl ? attrW(basedEl, "val") : "",
            rPr: parseRPr(childEl(st, "rpr")),
            pPr: parsePPr(childEl(st, "ppr")),
          });
          if (attrW(st, "default") === "1" && attrW(st, "type") === "paragraph") {
            defaultParaStyleId = id;
          }
        }
      } catch (_) { /* gaya tidak wajib */ }
    }
    const styleCache = new Map();
    const resolveStyle = (id, seen) => {
      if (!id) return { r: {}, p: {} };
      if (styleCache.has(id)) return styleCache.get(id);
      seen = seen || new Set();
      if (seen.has(id)) return { r: {}, p: {} };
      seen.add(id);
      const st = styles.get(id);
      if (!st) return { r: {}, p: {} };
      const base = resolveStyle(st.basedOn, seen);
      const out = {
        r: Object.assign({}, base.r, st.rPr),
        p: Object.assign({}, base.p, st.pPr),
      };
      styleCache.set(id, out);
      return out;
    };

    /* Teks polos sebuah node (untuk cadangan dan perataan sel). */
    const nodeText = (node) => {
      let out = "";
      const jalan = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType !== 1) continue;
          const tg = lname(c);
          if (tg === "t") out += c.textContent || "";
          else if (tg === "tab" || tg === "br" || tg === "cr") out += " ";
          else if (tg === "instrtext" || tg === "deltext" || tg === "del") { /* lewati */ }
          else {
            if (tg === "p" || tg === "tr" || tg === "tc") out += " ";
            jalan(c);
            if (tg === "p" || tg === "tr" || tg === "tc") out += " ";
          }
        }
      };
      jalan(node);
      return out.replace(/\s+/g, " ").trim();
    };

    /* Peta rId -> berkas media untuk gambar tertanam (a:blip). */
    const rels = new Map();
    const relsXml = await xmlOf(zip, "word/_rels/document.xml.rels");
    if (relsXml) {
      const rd = parseXml(relsXml);
      for (const rel of rd.getElementsByTagNameNS("*", "Relationship")) {
        const id = rel.getAttribute("Id");
        let target = (rel.getAttribute("Target") || "").replace(/^\.\//, "");
        if (!id || !target) continue;
        if (target.startsWith("/")) target = target.slice(1);
        else if (!target.startsWith("word/")) target = "word/" + target;
        rels.set(id, target);
      }
    }
    const RNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const blipEmbeds = (node) => {
      const out = [];
      for (const b of node.getElementsByTagNameNS("*", "blip")) {
        const rid = b.getAttributeNS(RNS, "embed") || b.getAttribute("r:embed");
        if (rid) out.push(rid);
      }
      return out;
    };

    /* Teks + penanda page-break dari satu run. */
    const runText = (run) => {
      let out = "", pageBreak = false;
      const jalan = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType !== 1) continue;
          const tg = lname(c);
          if (tg === "instrtext" || tg === "deltext" || tg === "del") continue;
          if (tg === "t") out += c.textContent || "";
          else if (tg === "tab") out += " ";
          else if (tg === "br") {
            if ((attrW(c, "type") || c.getAttribute("type") || "") === "page") pageBreak = true;
            else out += " ";
          } else if (tg === "cr") out += " ";
          else jalan(c);
        }
      };
      jalan(run);
      return { text: out, pageBreak };
    };

    /* Informasi lengkap satu paragraf: segmen berformat, perataan,
       spasi sebelum/sesudah, jarak baris, dan jeda halaman. */
    const paraInfo = (p) => {
      const ppr = childEl(p, "ppr");
      const pStyleEl = ppr ? childEl(ppr, "pstyle") : null;
      const pStyleVal = pStyleEl ? attrW(pStyleEl, "val") : "";
      const st = resolveStyle(pStyleVal || defaultParaStyleId);
      const pDirect = parsePPr(ppr);
      const para = Object.assign({}, defP, st.p, pDirect);
      const markR = ppr ? parseRPr(childEl(ppr, "r")) : {};
      const baseR = Object.assign({}, defR, st.r, markR);

      const runs = [];
      const collectRuns = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType !== 1) continue;
          const tg = lname(c);
          if (tg === "r") { runs.push(c); continue; }
          if (tg === "ppr" || tg === "instrtext" || tg === "deltext" || tg === "del") continue;
          collectRuns(c);
        }
      };
      collectRuns(p);

      const segs = [];
      let breakBefore = !!pDirect.pageBreakBefore, breakAfter = false;
      for (const run of runs) {
        const { text, pageBreak } = runText(run);
        if (pageBreak) {
          if (segs.some((s) => s.t.trim())) breakAfter = true;
          else breakBefore = true;
        }
        if (!text) continue;
        const rPrEl = childEl(run, "rpr");
        const r = parseRPr(rPrEl);
        if (rPrEl) {
          /* Atribut DrawingML (a:rPr): sz dalam 1/100 pt, b/i = 1/0. */
          const szA = parseFloat(rPrEl.getAttribute("sz") || "");
          if (r.size == null && szA > 0) r.size = szA / 100;
          if (r.bold == null && rPrEl.hasAttribute("b")) r.bold = rPrEl.getAttribute("b") === "1";
          if (r.italic == null && rPrEl.hasAttribute("i")) r.italic = rPrEl.getAttribute("i") === "1";
          const latin = childEl(rPrEl, "latin");
          if (!r.font && latin) {
            const tf = latin.getAttribute("typeface") || "";
            if (tf) r.font = tf;
          }
        }
        const m = Object.assign({}, baseR, r);
        segs.push({
          t: text,
          size: m.size || 11,
          bold: !!m.bold,
          italic: !!m.italic,
          font: m.font || null,
          color: m.color || null,
        });
      }
      if (!segs.length) {
        const t = nodeText(p);
        if (t) {
          segs.push({
            t, size: baseR.size || 11, bold: !!baseR.bold,
            italic: !!baseR.italic, font: baseR.font || null, color: baseR.color || null,
          });
        }
      }

      let heading = 0;
      const hm = /Heading\s*(\d)/i.exec(pStyleVal) || /Judul\s*(\d)/i.exec(pStyleVal);
      if (hm) heading = parseInt(hm[1], 10);
      else if (Number.isFinite(para.outlineLvl)) heading = para.outlineLvl + 1;

      const sectEl = ppr ? childEl(ppr, "sectpr") : null;
      return {
        type: "p",
        sectEnd: sectEl ? parseSectPr(sectEl) : null,
        text: segs.map((s) => s.t).join(""),
        segments: segs,
        jc: para.jc || "",
        before: para.before || 0,
        after: para.after || 0,
        line: para.line || null,
        size: baseR.size || 11,
        heading: Math.min(6, heading || 0),
        breakBefore, breakAfter,
      };
    };

    /* Tabel: lebar kolom dari tblGrid, arsiran & margin sel dari
       tcPr, dan paragraf-paragraf tiap sel dengan formatnya. */
    const tableInfo = (tbl) => {
      const widths = [];
      const grid = childEl(tbl, "tblgrid");
      if (grid) {
        for (const g of grid.childNodes) {
          if (g.nodeType === 1 && lname(g) === "gridcol") {
            const v = parseFloat(attrW(g, "w"));
            widths.push(v > 0 ? v / 20 : 0);
          }
        }
      }
      const synthPara = (text) => ({
        type: "p", text,
        segments: text ? [{
          t: text, size: defR.size || 11, bold: !!defR.bold,
          italic: !!defR.italic, font: defR.font || null, color: defR.color || null,
        }] : [],
        jc: "", before: 0, after: 0, line: null, size: defR.size || 11,
        heading: 0, breakBefore: false, breakAfter: false,
      });
      const cellParas = (tc) => {
        const out = [];
        const jalan = (n) => {
          for (const c of n.childNodes) {
            if (c.nodeType !== 1) continue;
            const tg = lname(c);
            if (tg === "p") { out.push(paraInfo(c)); continue; }
            if (tg === "tbl") {
              const texts = [];
              for (const pp of c.getElementsByTagNameNS("*", "p")) texts.push(nodeText(pp));
              const flat = texts.join(" ").replace(/\s+/g, " ").trim();
              if (flat) out.push(synthPara(flat));
              continue;
            }
            jalan(c);
          }
        };
        jalan(tc);
        if (!out.length) out.push(synthPara(""));
        return out;
      };

      const rowEls = [];
      const cariTr = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType !== 1) continue;
          const tg = lname(c);
          if (tg === "tr") { rowEls.push(c); continue; }
          if (tg === "tbl") continue;
          cariTr(c);
        }
      };
      cariTr(tbl);

      const rows = [];
      const rowFlags = [];
      for (const tr of rowEls) {
        const trPr = childEl(tr, "trpr");
        rowFlags.push({
          cantSplit: !!childEl(trPr, "cantsplit"),
          tblHeader: !!childEl(trPr, "tblheader"),
        });
        const cells = [];
        for (const c of tr.childNodes) {
          if (c.nodeType !== 1 || lname(c) !== "tc") continue;
          const tcPr = childEl(c, "tcpr");
          let fill = null;
          const shd = tcPr ? childEl(tcPr, "shd") : null;
          if (shd) {
            const v = attrW(shd, "fill");
            if (/^[0-9A-Fa-f]{6}$/.test(v || "")) fill = v;
          }
          const mar = {};
          const tcMar = tcPr ? childEl(tcPr, "tcmar") : null;
          if (tcMar) {
            for (const side of ["top", "left", "bottom", "right"]) {
              const e = childEl(tcMar, side);
              if (e) {
                const v = parseFloat(attrW(e, "w"));
                if (Number.isFinite(v)) mar[side] = v / 20;
              }
            }
          }
          cells.push({ paras: cellParas(c), fill, mar });
        }
        if (cells.length) rows.push(cells);
      }
      return { type: "table", rows, colWidths: widths, rowFlags };
    };

    /* Berjalan rekursif menuruni seluruh isi body dalam urutan
       dokumen. Kontainer apa pun (content control w:sdt, hyperlink,
       kotak teks w:txbxContent, AlternateContent/Choice, ins,
       smartTag, customXml, dst.) diturunkan isinya; hanya w:tbl dan
       w:p yang menjadi blok. Cabang Fallback pada AlternateContent
       dipakai hanya bila Choice-nya tidak berisi teks. */
    const jalanBlok = (node, out) => {
      for (const c of node.childNodes) {
        if (c.nodeType !== 1) continue;
        const tg = lname(c);
        if (tg === "fallback") continue;
        if (tg === "alternatecontent") {
          const choice = [...c.childNodes].find(
            (n) => n.nodeType === 1 && lname(n) === "choice");
          const fallback = [...c.childNodes].find(
            (n) => n.nodeType === 1 && lname(n) === "fallback");
          const tmp = [];
          if (choice) jalanBlok(choice, tmp);
          const adaIsi = tmp.some((b) => b.type === "image"
            ? true
            : b.type === "table" ? b.rows.length : (b.text || "").trim());
          if (adaIsi) out.push(...tmp);
          else if (fallback) jalanBlok(fallback, out);
          continue;
        }
        if (tg === "tbl") {
          const t = tableInfo(c);
          if (t.rows.length) out.push(t);
          continue;
        }
        if (tg === "p") {
          const info = paraInfo(c);
          out.push(info);
          /* Gambar yang tertanam pada paragraf (logo, tangkapan
             halaman jurnal, foto, dsb.) ikut disalin sebagai blok
             gambar dengan ukuran & perataan aslinya. */
          const embeds = blipEmbeds(c);
          if (embeds.length) {
            const extents = [...c.getElementsByTagNameNS("*", "extent")];
            embeds.forEach((rid, i) => {
              const path = rels.get(rid);
              const entry = path ? zip.file(path) : null;
              if (!entry) return;
              const ext = extents[i] || null;
              const wPt = ext ? parseFloat(attrW(ext, "cx")) / 12700 : 0;
              const hPt = ext ? parseFloat(attrW(ext, "cy")) / 12700 : 0;
              out.push({
                type: "image", entry,
                wPt: wPt > 0 ? wPt : 0,
                hPt: hPt > 0 ? hPt : 0,
                jc: info.jc || "",
              });
            });
          }
          continue;
        }
        jalanBlok(c, out);
      }
    };
    jalanBlok(body, blocks);

    /* Ukuran halaman & margin dari sectPr terakhir (pgSz/pgMar
       dalam dxa; 20 dxa = 1 pt). Blok ini dibaca writeFlowDoc
       untuk meniru Save As PDF Word; blok lain tidak terpengaruh. */
    try {
      let sectEl = null;
      for (const el of doc.getElementsByTagNameNS("*", "*")) {
        if (lname(el) === "sectpr") sectEl = el;
      }
      if (sectEl) {
        blocks.push(Object.assign({ type: "sectPr" }, parseSectPr(sectEl)));
      }
    } catch (_) { /* sectPr tidak wajib */ }
    return blocks;
  }





  /* --- PPTX -> PDF --- */
  async function pptxSlides(bytes) {
    const zip = await JSZip.loadAsync(bytes);
    const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    if (!names.length) throw new Error("Berkas ini bukan PPTX yang valid (tidak ada slide).");
    names.sort((a, b) => {
      const na = Number(/slide(\d+)\.xml/.exec(a)[1]);
      const nb = Number(/slide(\d+)\.xml/.exec(b)[1]);
      return na - nb;
    });
    const slides = [];
    for (const n of names) {
      const doc = parseXml(await zip.file(n).async("string"));
      const texts = [];
      for (const t of doc.getElementsByTagNameNS("*", "t")) {
        const s = (t.textContent || "").trim();
        if (s) texts.push(s);
      }
      slides.push({ title: texts[0] || "", bullets: texts.slice(1) });
    }
    return slides;
  }

  /* --- XLSX -> PDF --- */
  async function xlsxSheets(bytes) {
    const zip = await JSZip.loadAsync(bytes);
    const wbXml = await xmlOf(zip, "xl/workbook.xml");
    if (!wbXml) throw new Error("Berkas ini bukan XLSX yang valid (xl/workbook.xml tidak ada).");
    const wb = parseXml(wbXml);
    const relsXml = await xmlOf(zip, "xl/_rels/workbook.xml.rels");
    const rels = new Map();
    if (relsXml) {
      const rd = parseXml(relsXml);
      for (const r of rd.getElementsByTagNameNS("*", "Relationship")) {
        rels.set(r.getAttribute("Id"), r.getAttribute("Target"));
      }
    }
    const shared = [];
    const ssXml = await xmlOf(zip, "xl/sharedStrings.xml");
    if (ssXml) {
      const sd = parseXml(ssXml);
      for (const si of sd.getElementsByTagNameNS("*", "si")) {
        let s = "";
        for (const t of si.getElementsByTagNameNS("*", "t")) s += t.textContent;
        shared.push(s);
      }
    }
    const sheets = [];
    for (const sh of wb.getElementsByTagNameNS("*", "sheet")) {
      const name = sh.getAttribute("name") || "Sheet";
      const rid = sh.getAttribute("r:id") || sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
      let target = rid ? rels.get(rid) : null;
      if (!target) target = `worksheets/sheet${sheets.length + 1}.xml`;
      const path = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
      const entry = zip.file(path);
      if (!entry) continue;
      const sd = parseXml(await entry.async("string"));
      const rows = [];
      for (const row of sd.getElementsByTagNameNS("*", "row")) {
        const cells = [];
        for (const c of row.getElementsByTagNameNS("*", "c")) {
          const t = c.getAttribute("t");
          let val = "";
          if (t === "s") {
            const v = c.getElementsByTagNameNS("*", "v")[0];
            val = v ? (shared[Number(v.textContent)] || "") : "";
          } else if (t === "inlineStr") {
            let s = "";
            for (const tt of c.getElementsByTagNameNS("*", "t")) s += tt.textContent;
            val = s;
          } else {
            const v = c.getElementsByTagNameNS("*", "v")[0];
            val = v ? v.textContent : "";
          }
          cells.push(val);
        }
        if (cells.length) rows.push(cells);
      }
      sheets.push({ name, rows });
    }
    if (!sheets.length) throw new Error("XLSX tidak punya sheet yang bisa dibaca.");
    return sheets;
  }

  /* --- PDF berisi teks bergaya --- */
  async function writeFlowDoc(doc, blocks, opts) {
    opts = opts || {};
    /* Dokumen Word dapat terdiri atas beberapa seksi (sectPr),
       masing-masing dengan ukuran halaman & margin sendiri —
       misalnya cover A4 potret, tabel A4 lanskap, lalu gambar
       A4 potret. Urutan seksi diambil dari sectEnd tiap paragraf
       (sectPr di dalam pPr menutup seksi yang berakhir di
       paragraf itu) dan sectPr terakhir dokumen (seksi
       penutup). Field margin dari alat hanya dipakai bila
       seksi tidak menyertakan pgMar. */
    const uiMargin = (Number(opts.margin) || 18) * MM;
    const sectList = [];
    for (const b of blocks || []) {
      if (b && b.type === "p" && b.sectEnd) sectList.push(b.sectEnd);
    }
    const finalSect = [...(blocks || [])].filter((b) => b && b.type === "sectPr").pop() || null;
    if (finalSect) sectList.push(finalSect);
    if (!sectList.length) sectList.push(null);
    let secIdx = 0;
    let pageW = C.A4.w, pageH = C.A4.h;
    let marginL = uiMargin, marginR = uiMargin, marginT = uiMargin, marginB = uiMargin;
    let maxW = pageW - marginL - marginR;
    let usableH = pageH - marginT - marginB;
    const applySection = (s) => {
      pageW = (s && s.pageW) || opts.pageW || C.A4.w;
      pageH = (s && s.pageH) || opts.pageH || C.A4.h;
      marginL = (s && s.marginLeft != null) ? s.marginLeft : uiMargin;
      marginR = (s && s.marginRight != null) ? s.marginRight : uiMargin;
      marginT = (s && s.marginTop != null) ? s.marginTop : uiMargin;
      marginB = (s && s.marginBottom != null) ? s.marginBottom : uiMargin;
      if (opts.marginPt) marginL = marginR = marginT = marginB = opts.marginPt;
      maxW = pageW - marginL - marginR;
      usableH = pageH - marginT - marginB;
    };
    applySection(sectList[0]);
    const hitam = C.rgb(0, 0, 0);
    let page = doc.addPage([pageW, pageH]);
    let y = pageH - marginT;

    const newPage = () => { page = doc.addPage([pageW, pageH]); y = pageH - marginT; };
    const diPuncak = () => (pageH - marginT - y) < 0.5;

    /* ---- font standar menurut keluarga/bentuk segmen ---- */
    const STD = {
      Times: ["TimesRoman", "TimesRomanBold", "TimesRomanItalic", "TimesRomanBoldItalic"],
      Helvetica: ["Helvetica", "HelveticaBold", "HelveticaOblique", "HelveticaBoldOblique"],
      Courier: ["Courier", "CourierBold", "CourierOblique", "CourierBoldOblique"],
    };
    const fontCache = new Map();
    const stdName = (seg) => {
      const f = String((seg && seg.font) || "").toLowerCase();
      const base = /courier|mono|consolas/.test(f) ? "Courier"
        : /times|roman|serif|georgia|garamond|book|century|cambria/.test(f) ? "Times"
        : "Helvetica";
      const idx = seg && seg.bold && seg.italic ? 3 : seg && seg.bold ? 1 : seg && seg.italic ? 2 : 0;
      return (STD[base] || STD.Helvetica)[idx];
    };
    const loadFont = async (seg) => {
      const name = stdName(seg);
      if (!fontCache.has(name)) fontCache.set(name, await fontFor(doc, name));
      return fontCache.get(name);
    };
    const segFont = (seg) => fontCache.get(stdName(seg)) || null;
    const segColor = (seg) =>
      seg && seg.color ? C.parseColor("#" + seg.color, hitam) : hitam;

    const widthOf = (t, seg) => {
      const size = (seg && seg.size) || 11;
      const f = segFont(seg);
      try { return f ? f.widthOfTextAtSize(t, size) : t.length * size * 0.5; }
      catch (_) { return t.length * size * 0.5; }
    };
    const segSize = (seg) => (seg && seg.size) || 11;
    const spaceOf = (seg) => widthOf(" ", seg);

    const lineHeightOf = (maxSize, line) => {
      const single = maxSize * 1.15;
      if (!line) return single;
      if (line.pt) return line.rule === "exact" ? Math.max(line.pt, 1) : Math.max(single, line.pt);
      if (line.mult) return single * line.mult;
      return single;
    };

    /* Pecah segmen berformat menjadi kata-kata bertoken, lalu
       bungkus greedy selebar `width`. Kata yang lebih panjang
       dari satu baris dipotong per karakter. */
    const wrapTokens = (segs, width, lineSpec) => {
      const toks = [];
      for (const s of segs || []) {
        for (const w of sanitizePdfText(s.t || "").split(/\s+/)) {
          if (w) toks.push({ t: w, seg: s });
        }
      }
      const lines = [];
      let cur = { parts: [], width: 0, size: 0 };
      const flush = () => {
        if (cur.parts.length) {
          cur.h = lineHeightOf(cur.size || 11, lineSpec);
          lines.push(cur);
        }
        cur = { parts: [], width: 0, size: 0 };
      };
      const chunkWord = (tok) => {
        let rest = tok.t;
        while (rest) {
          let take = rest.length;
          while (take > 1 && widthOf(rest.slice(0, take), tok.seg) > width) take--;
          const part = { t: rest.slice(0, take), seg: tok.seg };
          lines.push({
            parts: [part], width: widthOf(part.t, tok.seg),
            size: segSize(tok.seg), h: lineHeightOf(segSize(tok.seg), lineSpec),
          });
          rest = rest.slice(take);
        }
      };
      for (const tok of toks) {
        const ww = widthOf(tok.t, tok.seg);
        if (cur.parts.length && cur.width + spaceOf(tok.seg) + ww > width) flush();
        if (!cur.parts.length && ww > width) { chunkWord(tok); continue; }
        if (cur.parts.length) cur.width += spaceOf(tok.seg);
        cur.parts.push(tok);
        cur.width += ww;
        cur.size = Math.max(cur.size, segSize(tok.seg));
      }
      flush();
      return lines;
    };

    /* Gambar satu baris pada puncak `y` (global) sesuai perataan.
       Bila justify dan bukan baris terakhir, ruang sisa dibagi
       rata antar-kata seperti Word. */
    const drawLine = (line, x0, width, jc, isLast) => {
      if (!line.parts.length) return;
      let x = x0;
      const align = String(jc || "left").toLowerCase();
      if (align === "center") x = x0 + Math.max(0, (width - line.width) / 2);
      else if (align === "right") x = x0 + Math.max(0, width - line.width);
      const justify = (align === "both" || align === "distributed") && !isLast && line.parts.length > 1;
      const gap = justify ? Math.max(0, (width - line.width) / (line.parts.length - 1)) : 0;
      const baseline = y - line.size;
      for (const part of line.parts) {
        const f = segFont(part.seg);
        if (f) {
          page.drawText(part.t, {
            x, y: baseline, size: segSize(part.seg), font: f, color: segColor(part.seg),
          });
        }
        x += widthOf(part.t, part.seg) + (justify ? gap : spaceOf(part.seg));
      }
    };

    const writePara = async (b) => {
      const segs = (b.segments && b.segments.length) ? b.segments
        : (b.text ? [{
            t: b.text,
            size: b.heading ? Math.max(12, 20 - (b.heading - 1) * 3) : 10.5,
            bold: !!b.heading, italic: false, font: null, color: null,
          }] : []);
      for (const s of segs) await loadFont(s);
      if (b.breakBefore && !diPuncak()) newPage();
      const before = b.before || 0, after = b.after || 0;
      const baseSize = segs.length ? Math.max(...segs.map(segSize)) : (b.size || 11);
      if (before) {
        if (y - before < marginB + baseSize && !diPuncak()) newPage();
        y -= before;
      }
      const lines = wrapTokens(segs, maxW, b.line || null);
      if (!lines.length) {
        const h = lineHeightOf(baseSize, b.line || null);
        if (y - h < marginB) newPage();
        y -= h;
      } else {
        lines.forEach((ln, idx) => {
          if (y - ln.h < marginB) newPage();
          drawLine(ln, marginL, maxW, b.jc || "left", idx === lines.length - 1);
          y -= ln.h;
        });
      }
      if (after) y -= after;
      if (b.breakAfter) newPage();
    };

    /* Tabel: lebar kolom mengikuti tblGrid (diskalakan ke lebar
       teks), sel dibungkus per paragraf dengan margin selnya.
       Baris cantSplit tidak terbelah antarhalaman (pindah utuh
       ke halaman berikutnya bila muat satu halaman), dan baris
       tblHeader diulang di puncak setiap halaman lanjutan —
       sama seperti di Word. Baris yang lebih tinggi dari satu
       halaman penuh tetap digambar terbelah supaya isinya
       tidak hilang. */
    const writeTable = async (tb) => {
      const rows = tb.rows || [];
      if (!rows.length) return;
      const ncols = Math.max(1, ...rows.map((r) => r.length));
      let colW = (tb.colWidths && tb.colWidths.length === ncols && tb.colWidths.every((w) => w > 0))
        ? tb.colWidths.slice() : null;
      if (!colW) {
        colW = Array(ncols).fill(maxW / ncols);
      } else {
        const total = colW.reduce((a, c) => a + c, 0);
        const scale = maxW / total;
        colW = colW.map((w) => w * scale);
      }

      /* Semua baris dibungkus dan diukur lebih dulu. */
      const prepared = [];
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const row = rows[rIdx];
        const cells = [];
        for (let i = 0; i < ncols; i++) {
          const cell = row[i];
          const mar = (cell && cell.mar) || {};
          const padL = mar.left != null ? mar.left : 6;
          const padR = mar.right != null ? mar.right : 6;
          const padT = mar.top != null ? mar.top : 2;
          const padB = mar.bottom != null ? mar.bottom : 2;
          const paras = (cell && cell.paras) ? cell.paras
            : [{
                segments: [{
                  t: String(cell == null ? "" : (cell.t !== undefined ? cell.t : cell)),
                  size: 9, bold: false, italic: false, font: null, color: null,
                }],
                jc: "", before: 0, after: 0, line: null, size: 9,
              }];
          for (const pa of paras) for (const s of (pa.segments || [])) await loadFont(s);
          const availW = Math.max(10, colW[i] - padL - padR);
          const lines = [];
          for (const pa of paras) {
            const segs = (pa.segments && pa.segments.length) ? pa.segments
              : [{ t: pa.text || "", size: pa.size || 9, bold: false, italic: false, font: null, color: null }];
            if (pa.before) {
              lines.push({ parts: [], width: 0, size: segSize(segs[0]), h: pa.before });
            }
            const lns = wrapTokens(segs, availW, pa.line || null);
            if (!lns.length) {
              lines.push({
                parts: [], width: 0, size: pa.size || 10,
                h: lineHeightOf(pa.size || 10, pa.line || null),
              });
            } else {
              lines.push(...lns);
            }
            if (pa.after) {
              lines.push({ parts: [], width: 0, size: pa.size || 10, h: pa.after });
            }
          }
          if (!lines.length) {
            lines.push({ parts: [], width: 0, size: 10, h: lineHeightOf(10, null) });
          }
          cells.push({
            lines, padL, padR, padT, padB,
            fill: (cell && cell.fill) || null,
            jc: (paras[0] && paras[0].jc) || "",
          });
        }
        const padT = Math.max(...cells.map((c) => c.padT));
        const padB = Math.max(...cells.map((c) => c.padB));
        const maxLines = Math.max(1, ...cells.map((c) => c.lines.length));
        const lineHAt = (k) => Math.max(0, ...cells.map((c) => (c.lines[k] ? c.lines[k].h : 0)));
        let contentH = 0;
        for (let k = 0; k < maxLines; k++) contentH += lineHAt(k);
        prepared.push({
          cells, padT, padB, maxLines, lineHAt,
          fullH: padT + padB + contentH,
          flags: (tb.rowFlags && tb.rowFlags[rIdx]) || {},
        });
      }
      const headerPreps = [];
      for (const pr of prepared) {
        if (!pr.flags.tblHeader) break;
        headerPreps.push(pr);
      }

      const drawChunk = (pr, start, take) => {
        let contentH = 0;
        for (let k = 0; k < take; k++) contentH += pr.lineHAt(start + k);
        const totalH = pr.padT + pr.padB + contentH;
        let x0 = marginL;
        for (let i = 0; i < ncols; i++) {
          const c = pr.cells[i];
          const wdt = colW[i];
          if (c.fill) {
            try {
              page.drawRectangle({
                x: x0, y: y - totalH, width: wdt, height: totalH,
                color: C.parseColor("#" + c.fill, hitam),
              });
            } catch (_) { /* abaikan */ }
          }
          page.drawRectangle({
            x: x0, y: y - totalH, width: wdt, height: totalH,
            borderColor: C.rgb(0.75, 0.75, 0.75), borderWidth: 0.5,
          });
          let ly = y - c.padT;
          for (let k = 0; k < take; k++) {
            const ln = c.lines[start + k];
            if (ln && ln.parts.length) {
              const savedY = y;
              y = ly;
              drawLine(ln, x0 + c.padL, wdt - c.padL - c.padR, c.jc || "left", true);
              y = savedY;
            }
            ly -= pr.lineHAt(start + k);
          }
          x0 += wdt;
        }
        y -= totalH;
      };
      const drawHeaders = () => {
        for (const hp of headerPreps) {
          if (hp.fullH > y - marginB && !diPuncak()) newPage();
          drawChunk(hp, 0, hp.maxLines);
        }
      };

      let drawnAny = false;
      for (const pr of prepared) {
        /* Baris yang tidak boleh terbelah dan tidak muat di sisa
           halaman ini pindah utuh ke halaman berikutnya. */
        if (pr.flags.cantSplit && pr.fullH <= usableH
          && pr.fullH > y - marginB && !diPuncak()) {
          newPage();
          if (!pr.flags.tblHeader && headerPreps.length && drawnAny) drawHeaders();
        }
        let start = 0;
        while (start < pr.maxLines) {
          const avail = y - marginB;
          let chunkContentH = 0, take = 0, pindah = false;
          while (start + take < pr.maxLines) {
            const lh = pr.lineHAt(start + take);
            if (take === 0 && pr.padT + pr.padB + lh > avail && !diPuncak()) { pindah = true; break; }
            if (take > 0 && pr.padT + pr.padB + chunkContentH + lh > avail) break;
            chunkContentH += lh;
            take++;
          }
          if (pindah || take <= 0) {
            newPage();
            if (!pr.flags.tblHeader && headerPreps.length && drawnAny) drawHeaders();
            continue;
          }
          drawChunk(pr, start, take);
          drawnAny = true;
          start += take;
        }
      }
      y -= 6;
    };

    /* Gambar: ukuran aslinya (extent) dipakai; hanya diperkecil
       bila lebih lebar/tinggi dari area teks. Perataan mengikuti
       paragraf aslinya (logo cover rata tengah, dsb.). */
    const writeImage = async (b) => {
      let bytes;
      try { bytes = await b.entry.async("uint8array"); } catch (_) { return; }
      if (!bytes || !bytes.length) return;
      const isJpg = bytes[0] === 0xFF && bytes[1] === 0xD8;
      let img;
      try {
        img = isJpg ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
      } catch (_) { return; }
      let dw = b.wPt > 0 ? b.wPt : maxW;
      let dh = b.hPt > 0 ? b.hPt
        : dw * ((img.height || 1) / (img.width || 1));
      const scale = Math.min(1, maxW / dw, usableH / dh);
      dw *= scale;
      dh *= scale;
      if (y - dh < marginB) newPage();
      const align = String(b.jc || "left").toLowerCase();
      let x = marginL;
      if (align === "center") x = marginL + (maxW - dw) / 2;
      else if (align === "right") x = marginL + maxW - dw;
      page.drawImage(img, { x, y: y - dh, width: dw, height: dh });
      y -= dh + 6;
    };

    let lastContentIdx = -1;
    (blocks || []).forEach((b, i) => {
      if (b && (b.type === "p" || b.type === "image" || b.type === "table")) lastContentIdx = i;
    });
    for (let bi = 0; bi < (blocks || []).length; bi++) {
      const b = blocks[bi];
      if (!b || b.type === "sectPr") continue;
      if (b.type === "image") await writeImage(b);
      else if (b.type === "table") await writeTable(b);
      else await writePara(b);
      /* Akhir seksi: pindah ke properti halaman seksi berikutnya
         (halaman baru untuk nextPage/evenPage/oddPage, lanjut di
         halaman sama untuk continuous selama ukurannya sama). */
      if (b.type === "p" && b.sectEnd && bi < lastContentIdx) {
        const st = String(b.sectEnd.sectType || "nextPage").toLowerCase();
        const next = sectList[secIdx + 1] || null;
        const sizeChanged = !!next && ((next.pageW || pageW) !== pageW || (next.pageH || pageH) !== pageH);
        if (secIdx + 1 < sectList.length) { secIdx++; applySection(sectList[secIdx]); }
        if (st === "continuous" && !sizeChanged) {
          if (y > pageH - marginT) y = pageH - marginT;
        } else {
          newPage();
          if (st === "evenpage" && doc.getPageCount() % 2 === 1) newPage();
          else if (st === "oddpage" && doc.getPageCount() % 2 === 0) newPage();
        }
      }
    }
    return doc;
  }





  register({
    id: "word2pdf",
    cat: "convert-to",
    name: "WORD ke PDF",
    desc: "Ubah berkas .docx menjadi PDF (teks, tabel, dan gambar terbaca; ukuran halaman, margin, font, ukuran huruf, perataan, spasi paragraf, jeda halaman, dan ukuran gambar mengikuti aslinya — semirip Save As PDF di Word. Karakter Yunani/simbol khusus ditulis sebagai padanan latin, mis. α → alpha).",
    icon: "word",
    accept: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    multiple: true,
    fields: [
      { type: "number", id: "margin", label: "Margin (mm)", value: 18, min: 5, max: 40 },
    ],
    async run(ctx) {
      const out = [];
      for (const f of ctx.files) {
        const blocks = await docxBlocks(f.bytes);
        const doc = await PDFDocument.create();
        await writeFlowDoc(doc, blocks, ctx.opts);
        const bytes = await saveDoc(doc);
        out.push({ name: C.safeName(C.baseName(f.name)) + ".pdf", bytes });
        await tick();
      }
      return out;
    },
  });

  register({
    id: "ppt2pdf",
    cat: "convert-to",
    name: "POWERPOINT ke PDF",
    desc: "Ubah berkas .pptx menjadi PDF: satu halaman per slide (judul + poin isi).",
    icon: "ppt",
    accept: ".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation",
    multiple: true,
    fields: [
      { type: "number", id: "margin", label: "Margin (mm)", value: 18, min: 5, max: 40 },
    ],
    async run(ctx) {
      const out = [];
      for (const f of ctx.files) {
        const slides = await pptxSlides(f.bytes);
        const doc = await PDFDocument.create();
        const font = await fontFor(doc, "Helvetica");
        const bold = await fontFor(doc, "HelveticaBold");
        const pageW = C.A4.w, pageH = C.A4.h;
        const margin = (Number(ctx.opts.margin) || 18) * MM;
        for (const s of slides) {
          const page = doc.addPage([pageW, pageH]);
          let y = pageH - margin;
          if (s.title) {
            page.drawText(sanitizePdfText(s.title), { x: margin, y: y - 20, size: 20, font: bold, color: C.rgb(0, 0, 0) });
            y -= 40;
          }
          for (const b of s.bullets) {
            const words = sanitizePdfText(b).split(/\s+/).filter(Boolean);
            let line = "";
            const flush = () => {
              if (!line) return;
              if (y < margin + 14) return;
              page.drawText("• " + line, { x: margin, y: y - 11, size: 11, font, color: C.rgb(0.15, 0.15, 0.15) });
              y -= 17;
              line = "";
            };
            for (const w of words) {
              const test = line ? line + " " + w : w;
              let wd = 0;
              try { wd = font.widthOfTextAtSize(test, 11); } catch (_) { wd = test.length * 5.5; }
              if (wd > pageW - margin * 2 - 10) flush();
              line = line ? line + " " + w : w;
            }
            flush();
          }
        }
        const bytes = await saveDoc(doc);
        out.push({ name: C.safeName(C.baseName(f.name)) + ".pdf", bytes });
        await tick();
      }
      return out;
    },
  });

  register({
    id: "xls2pdf",
    cat: "convert-to",
    name: "EXCEL ke PDF",
    desc: "Ubah berkas .xlsx menjadi PDF: tiap sheet jadi tabel di halamannya sendiri.",
    icon: "xls",
    accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    multiple: true,
    fields: [
      { type: "number", id: "margin", label: "Margin (mm)", value: 12, min: 5, max: 30 },
    ],
    async run(ctx) {
      const out = [];
      for (const f of ctx.files) {
        const sheets = await xlsxSheets(f.bytes);
        const blocks = [];
        for (const sh of sheets) {
          blocks.push({ type: "p", text: sh.name, heading: 1 });
          if (sh.rows.length) blocks.push({ type: "table", rows: sh.rows });
        }
        const doc = await PDFDocument.create();
        await writeFlowDoc(doc, blocks, ctx.opts);
        const bytes = await saveDoc(doc);
        out.push({ name: C.safeName(C.baseName(f.name)) + ".pdf", bytes });
        await tick();
      }
      return out;
    },
  });

  /* ============================================================
     PDF -> Office
     ============================================================ */
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }

  async function docxBlob(title, paragraphs) {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", XML_HEAD + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`);
    zip.file("_rels/.rels", XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`);
    const body = paragraphs.map((p) => {
      if (p.style) return `<w:p><w:pPr><w:pStyle w:val="${p.style}"/></w:pPr><w:r><w:t xml:space="preserve">${esc(p.text)}</w:t></w:r></w:p>`;
      return `<w:p><w:r><w:t xml:space="preserve">${esc(p.text)}</w:t></w:r></w:p>`;
    }).join("");
    zip.file("word/document.xml", XML_HEAD + `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`);
    zip.file("word/styles.xml", XML_HEAD + `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
</w:styles>`);
    const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    zip.file("docProps/core.xml", XML_HEAD + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>Pemisah PDF</dc:creator><cp:lastModifiedBy>Pemisah PDF</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`);
    zip.file("docProps/app.xml", XML_HEAD + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Pemisah PDF</Application></Properties>`);
    return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  }

  function colName(n) {
    let s = "";
    n += 1;
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  async function xlsxBlob(sheetName, rows) {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", XML_HEAD + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`);
    zip.file("_rels/.rels", XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
    zip.file("xl/workbook.xml", XML_HEAD + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
    zip.file("xl/_rels/workbook.xml.rels", XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);
    const xmlRows = rows.map((r, ri) => {
      const cells = r.map((v, ci) => `<c r="${colName(ci)}${ri + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`).join("");
      return `<row r="${ri + 1}">${cells}</row>`;
    }).join("");
    zip.file("xl/worksheets/sheet1.xml", XML_HEAD + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData></worksheet>`);
    return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  }

  const PPTX_THEME = XML_HEAD + `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Sederhana"><a:themeElements><a:clrScheme name="Sederhana"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="059669"/></a:accent2><a:accent3><a:srgbClr val="D97706"/></a:accent3><a:accent4><a:srgbClr val="DC2626"/></a:accent4><a:accent5><a:srgbClr val="7C3AED"/></a:accent5><a:accent6><a:srgbClr val="0891B2"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Sederhana"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Sederhana"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

  async function pptxBlob(title, slides) {
    const zip = new JSZip();
    const n = Math.max(1, slides.length);
    zip.file("[Content_Types].xml", XML_HEAD + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
${Array.from({ length: n }, (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("\n")}
</Types>`);
    zip.file("_rels/.rels", XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`);
    zip.file("ppt/presentation.xml", XML_HEAD + `<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${Array.from({ length: n }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
    zip.file("ppt/_rels/presentation.xml.rels", XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>${Array.from({ length: n }, (_, i) => `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join("")}</Relationships>`);
    const emptySp = `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree>`;
    zip.file("ppt/slideMasters/slideMaster1.xml", XML_HEAD + `<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`);
    zip.file("ppt/slideMasters/_rels/slideMaster1.xml.rels", XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`);
    zip.file("ppt/slideLayouts/slideLayout1.xml", XML_HEAD + `<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Kosong">${emptySp}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
    zip.file("ppt/slideLayouts/_rels/slideLayout1.xml.rels", XML_HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`);
    zip.file("ppt/theme/theme1.xml", PPTX_THEME);

    slides.forEach((s, i) => {
      const paras = s.lines.map((ln, k) => {
        const bold = k === 0 && s.title === ln ? ' b="1"' : "";
        const sz = k === 0 && s.title === ln ? 2400 : 1400;
        return `<a:p><a:r><a:rPr lang="id-ID" sz="${sz}"${bold} dirty="0"/><a:t>${esc(ln)}</a:t></a:r></a:p>`;
      }).join("");
      zip.file(`ppt/slides/slide${i + 1}.xml`, XML_HEAD + `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld>${emptySp}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
      /* Isi slide butuh bentuk teks di dalam spTree — bangun ulang. */
      const textBox = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Teks ${i + 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8229600" cy="5943600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${paras}</p:txBody></p:sp>`;
      zip.file(`ppt/slides/slide${i + 1}.xml`, XML_HEAD + `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${textBox}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    });
    return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  }

  register({
    id: "pdf2word",
    cat: "convert-from",
    name: "PDF ke WORD",
    desc: "Ubah isi teks PDF menjadi berkas .docx yang bisa dibuka di Word.",
    icon: "pdfToWord",
    accept: ".pdf,application/pdf",
    multiple: true,
    fields: [
      { type: "check", id: "pageBreak", label: "Pisah antar halaman dengan page break", value: true },
    ],
    async run(ctx) {
      const out = [];
      for (const f of ctx.files) {
        const pdfjs = await openPdfjs(f.bytes);
        const paragraphs = [];
        for (let i = 1; i <= pdfjs.numPages; i++) {
          const text = await C.pageText(pdfjs, i);
          const lines = text ? text.split(/(?<=[.!?])\s+/) : [];
          if (i > 1 && ctx.opts.pageBreak) paragraphs.push({ text: "", style: null, breakBefore: true });
          for (const ln of lines) {
            const t = ln.trim();
            if (!t) continue;
            const isHeading = t.length < 80 && !/[.!?]$/.test(t) && /^[A-Z0-9]/.test(t);
            paragraphs.push({ text: t, style: isHeading ? "Heading1" : null });
          }
        }
        try { await pdfjs.destroy(); } catch (_) {}
        const blob = await docxBlob(C.baseName(f.name), paragraphs.map((p) => (p.breakBefore ? { text: "", pageBreak: true } : p)));
        out.push({ name: C.safeName(C.baseName(f.name)) + ".docx", blob });
        await tick();
      }
      return out;
    },
  });

  register({
    id: "pdf2xls",
    cat: "convert-from",
    name: "PDF ke EXCEL",
    desc: "Ubah baris teks PDF menjadi lembar kerja .xlsx (satu baris per baris teks).",
    icon: "pdfToXls",
    accept: ".pdf,application/pdf",
    multiple: true,
    fields: [],
    async run(ctx) {
      const out = [];
      for (const f of ctx.files) {
        const pdfjs = await openPdfjs(f.bytes);
        const rows = [];
        for (let i = 1; i <= pdfjs.numPages; i++) {
          const text = await C.pageText(pdfjs, i);
          for (const ln of text.split(/\s{2,}|\n/)) {
            const t = ln.trim();
            if (t) rows.push([t]);
          }
        }
        try { await pdfjs.destroy(); } catch (_) {}
        const blob = await xlsxBlob(C.baseName(f.name).slice(0, 28), rows);
        out.push({ name: C.safeName(C.baseName(f.name)) + ".xlsx", blob });
        await tick();
      }
      return out;
    },
  });

  register({
    id: "pdf2ppt",
    cat: "convert-from",
    name: "PDF ke POWERPOINT",
    desc: "Ubah PDF menjadi .pptx: satu slide per halaman, teks halaman jadi isi slide.",
    icon: "pdfToPpt",
    accept: ".pdf,application/pdf",
    multiple: true,
    fields: [],
    async run(ctx) {
      const out = [];
      for (const f of ctx.files) {
        const pdfjs = await openPdfjs(f.bytes);
        const slides = [];
        for (let i = 1; i <= pdfjs.numPages; i++) {
          const text = await C.pageText(pdfjs, i);
          const lines = text ? text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean) : [];
          slides.push({ title: `Halaman ${i}`, lines: lines.slice(0, 12) });
        }
        try { await pdfjs.destroy(); } catch (_) {}
        const blob = await pptxBlob(C.baseName(f.name), slides);
        out.push({ name: C.safeName(C.baseName(f.name)) + ".pptx", blob });
        await tick();
      }
      return out;
    },
  });

  window.PDFToolsConvert = {
    imagesToPdf, docxBlocks, pptxSlides, xlsxSheets, docxBlob, xlsxBlob, pptxBlob, writeFlowDoc,
  };
})();
