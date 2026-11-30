/* Comportamento comum às páginas do site: versão atual, botão de download do sistema de quem visita,
   copiar, compartilhar, prompts para IA, doações e a entrada suave ao rolar. Cada parte só age se a
   página tiver o elemento dela. */
(function () {
  const root = document.documentElement;
  const REPO = "joseRibamar21/mirante_md_mmd";
  const PT = root.dataset.lang === "pt";
  const t = (pt, en) => (PT ? pt : en);
  const here = document.currentScript ? document.currentScript.src : document.baseURI;

  /* ---------- endereços antigos da página única (#baixar, #novidades…) levam à página nova ---------- */
  const OLD = PT
    ? { baixar: "baixar.html", recursos: "recursos.html", novidades: "novidades.html", ia: "recursos.html#ia", latex: "recursos.html#latex" }
    : { baixar: "download.html", recursos: "features.html", novidades: "whats-new.html", ia: "features.html#ia", latex: "features.html#latex" };
  const h = decodeURIComponent(location.hash.slice(1));
  if (h && OLD[h] && !document.getElementById(h)) { location.replace(OLD[h]); return; }

  /* ---------- versão atual ----------
     b.ver: a versão que o download entrega. span.ver: a do selo de novidades, que nunca volta para trás
     (o site pode subir um pouco antes da release) */
  const older = (a, b) => {
    const x = a.split(".").map(Number), y = b.split(".").map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
    return false;
  };
  fetch(`https://api.github.com/repos/${REPO}/releases/latest`).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!j || !j.tag_name) return;
    const v = j.tag_name.replace(/^v/, "");
    document.querySelectorAll("b.ver").forEach((e) => (e.textContent = v));
    const mm = v.split(".").slice(0, 2).join(".");
    document.querySelectorAll("span.ver").forEach((e) => { if (!older(mm, e.textContent.trim())) e.textContent = mm; });
  }).catch(() => {});

  /* ---------- download do sistema de quem visita ---------- */
  const ua = navigator.userAgent;
  const os = /Windows/i.test(ua) ? "win" : /Macintosh|Mac OS X/i.test(ua) && !/iPhone|iPad/i.test(ua) ? "mac"
    : /Linux/i.test(ua) && !/Android/i.test(ua) ? "linux" : null;
  const DL = {
    win: ["Mirante-windows-x64-setup.exe", t("Baixar para Windows", "Download for Windows")],
    linux: ["Mirante-linux-amd64.deb", t("Baixar para Linux", "Download for Linux")],
    mac: ["Mirante-macos-universal.dmg", t("Baixar para Mac", "Download for Mac")],
  };
  if (os) {
    document.querySelectorAll("[data-dl-auto]").forEach((a) => {
      a.href = `https://github.com/${REPO}/releases/latest/download/${DL[os][0]}`;
      const l = a.querySelector("[data-dl-label]");
      if (l) l.textContent = DL[os][1];
    });
    const card = document.getElementById("card-" + os);
    if (card) { card.classList.add("mine"); card.parentElement.prepend(card); }
  }

  /* ---------- copiar e compartilhar ---------- */
  async function copy(text, el) {
    try { await navigator.clipboard.writeText(text); } catch (_) {
      const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch (_) {} ta.remove();
    }
    if (el) {
      el.classList.add("copied");
      if (el.classList.contains("ai-copy")) { const was = el.textContent; el.textContent = t("Copiado!", "Copied!"); setTimeout(() => (el.textContent = was), 1400); }
      setTimeout(() => el.classList.remove("copied"), 1400);
    }
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-copy]");
    if (b) copy(b.dataset.copy, b);
  });
  const share = document.getElementById("share-btn");
  if (share) share.addEventListener("click", (e) => {
    const data = { title: "Mirante", text: t("Visualizador e editor de Markdown e diagramas, grátis.", "Free Markdown and diagram viewer and editor."), url: location.href.split("#")[0] };
    if (navigator.share) navigator.share(data).catch(() => {});
    else copy(data.url, e.currentTarget);
  });

  /* ---------- prompts para IA (docs/ia/prompts.json, os mesmos do app) ---------- */
  const aiBox = document.getElementById("ai-cards");
  if (aiBox) {
    const AI_ICON = {
      doc: '<path d="M14 3.5H7.5A1.5 1.5 0 006 5v14a1.5 1.5 0 001.5 1.5h9A1.5 1.5 0 0018 19V7.5z"/><path d="M14 3.5v4h4M9 12.5h6M9 16h4"/>',
      question: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.3a2.5 2.5 0 014.8.9c0 1.7-2.4 2.3-2.4 3.6M12 16.8h.01"/>',
      both: '<rect x="8.5" y="10" width="7" height="4" rx="2"/><path d="M8.5 12c-2 0-2-5-4.5-5M8.5 12c-2 0-2 5-4.5 5M15.5 12c2 0 2-5 4.5-5M15.5 12c2 0 2 5 4.5 5"/>',
    };
    const L = PT ? "pt" : "en";
    fetch(new URL("../ia/prompts.json", here)).then((r) => r.json()).then((j) => {
      const P = j.prompts;
      aiBox.innerHTML = P.map((p) => `<div class="card feat ai-card reveal in">
        <div class="ic"><svg class="i" viewBox="0 0 24 24">${AI_ICON[p.icon] || AI_ICON.doc}</svg></div>
        <h3>${p.title[L]}</h3><p>${p.desc[L]}</p>
        <button class="btn primary ai-copy" type="button" data-copy="">${t("Copiar prompt", "Copy prompt")}</button></div>`).join("");
      aiBox.querySelectorAll(".ai-copy").forEach((b, i) => (b.dataset.copy = P[i].text[L]));
    }).catch(() => {});
  }

  /* ---------- doações (configuradas em window.MIRANTE_DOAR, na página inicial) ---------- */
  const give = document.getElementById("give");
  if (give) {
    const D = window.MIRANTE_DOAR || {};
    // BR Code (Pix "copia e cola") estático, com CRC16-CCITT no fim
    const pixPayload = ({ chave, nome, cidade }) => {
      const f = (id, v) => id + String(v.length).padStart(2, "0") + v;
      const clean = (s, n) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9 ]/g, "").toUpperCase().slice(0, n);
      const p = f("00", "01") + f("26", f("00", "br.gov.bcb.pix") + f("01", chave)) + f("52", "0000") + f("53", "986") + f("58", "BR") +
        f("59", clean(nome, 25)) + f("60", clean(cidade, 15)) + f("62", f("05", "***")) + "6304";
      let crc = 0xffff;
      for (let i = 0; i < p.length; i++) {
        crc ^= p.charCodeAt(i) << 8;
        for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
      return p + crc.toString(16).toUpperCase().padStart(4, "0");
    };
    const loadQr = () => new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js";
      s.onload = () => ok(window.qrcode); s.onerror = fail; document.head.appendChild(s);
    });
    const ICON = {
      pix: '<svg class="i" viewBox="0 0 24 24" style="color:#32bcad"><path d="M12 2.8l3.6 3.6-3.6 3.6-3.6-3.6zM12 14l3.6 3.6-3.6 3.6-3.6-3.6zM2.8 12l3.6-3.6 3.6 3.6-3.6 3.6zM14 12l3.6-3.6 3.6 3.6-3.6 3.6z"/></svg>',
      gh: '<svg class="i" viewBox="0 0 24 24" style="color:#db61a2"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
      kofi: '<svg class="i" viewBox="0 0 24 24" style="color:#ff5e5b"><path d="M4 8h12v6a5 5 0 01-5 5H9a5 5 0 01-5-5zM16 9h1.5a2.5 2.5 0 010 5H16M8 3.5v2M12 3.5v2"/></svg>',
    };
    const cards = [];
    const pix = D.pix || {};
    if (pix.chave && pix.nome && pix.cidade) {
      const code = pixPayload(pix);
      cards.push(`<div class="card reveal in"><h3>${ICON.pix} Pix</h3>
        <p>${t("Aponte a câmera do app do banco ou use o Pix copia e cola. Qualquer valor ajuda.", "Scan with your bank app or use Pix copy-and-paste. Any amount helps.")}</p>
        <div class="pix-qr" id="pix-qr" aria-label="QR code Pix"></div>
        <button class="btn ghost" type="button" data-copy="${code}">${t("Copiar código Pix", "Copy Pix code")}</button></div>`);
      loadQr().then((qrcode) => {
        const q = qrcode(0, "M"); q.addData(code); q.make();
        const el = document.getElementById("pix-qr");
        if (el) el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
      }).catch(() => {});
    }
    if (D.githubSponsors) cards.push(`<div class="card reveal in"><h3>${ICON.gh} GitHub Sponsors</h3>
      <p>${t("Apoio mensal ou único com cartão, direto pelo GitHub.", "Monthly or one-time support by card, right on GitHub.")}</p>
      <a class="btn primary" href="https://github.com/sponsors/${encodeURIComponent(D.githubSponsors)}">${t("Patrocinar", "Sponsor")}</a></div>`);
    if (D.kofi) cards.push(`<div class="card reveal in"><h3>${ICON.kofi} Ko-fi</h3>
      <p>${t("Pague um café com cartão ou PayPal, de qualquer país.", "Buy a coffee by card or PayPal, from any country.")}</p>
      <a class="btn primary" href="https://ko-fi.com/${encodeURIComponent(D.kofi)}">${t("Pagar um café", "Buy a coffee")}</a></div>`);
    give.innerHTML = cards.join("");
    give.hidden = !cards.length;
  }

  /* ---------- contador de visitas (GoatCounter: sem cookies e sem dados pessoais) ----------
     Só conta no site publicado. Cada link de download conta um clique com o arquivo e a página
     ("baixar Mirante-linux-amd64.deb · início"); quem chega por ?ref=linkedin aparece com essa origem. */
  const GOATCOUNTER = "jose-ribamar";   // o código da conta, o que vem antes de .goatcounter.com
  if (GOATCOUNTER && /(^|\.)github\.io$/.test(location.hostname)) {
    const page = location.pathname.replace(/^.*\/mirante_md_mmd/, "").replace(/(index)?\.html$/, "") || "/";
    document.querySelectorAll('a[href*="/releases/latest/download/"]').forEach((a) => {
      a.dataset.goatcounterClick = `baixar ${a.href.split("/").pop()} · ${page}`;
      a.dataset.goatcounterTitle = a.textContent.trim();
    });
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://gc.zgo.at/count.js";
    s.dataset.goatcounter = `https://${GOATCOUNTER}.goatcounter.com/count`;
    document.head.appendChild(s);
  }

  /* ---------- entrada suave ao rolar ---------- */
  const io = "IntersectionObserver" in window && new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
  }, { rootMargin: "0px 0px -8% 0px" });
  document.querySelectorAll(".reveal").forEach((el) => (io ? io.observe(el) : el.classList.add("in")));
})();
