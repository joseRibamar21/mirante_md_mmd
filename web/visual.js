/* Mirante — edição visual do Markdown, no estilo do Notion.
 *
 * O documento é dividido nos blocos de nível de cima do marked (parágrafo, título, lista, citação, tabela,
 * código…). Cada bloco guarda o próprio trecho do arquivo (core) e o espaço até o próximo (tail), e o
 * arquivo é sempre prefixo + Σ(core + tail) + fim. Editar um bloco troca só o core dele: o resto do arquivo
 * não muda nem um caractere.
 *
 * Parágrafos, títulos, listas simples e tabelas são editados direto no texto formatado. Só ganham isso os
 * blocos cujo HTML desenhado volta exatamente ao mesmo Markdown (ida e volta). Fórmulas, links do
 * Obsidian, citações, notas de rodapé, #tags e imagens no meio do texto viram "átomos": não se edita por
 * dentro, mas guardam o Markdown original e voltam iguais. Os outros blocos (código, fórmulas em bloco,
 * diagramas, citações, avisos) abrem o próprio Markdown num campo no lugar e voltam a ser desenhados ao sair.
 */
(function () {
  "use strict";

  const EN = {
    "Editar no documento": "Edit in the document", "Voltar à leitura": "Back to reading",
    "Digite / para ver os blocos": "Type / to see the blocks", "Título": "Heading",
    "Título 1": "Heading 1", "Título 2": "Heading 2", "Título 3": "Heading 3", "Lista": "List",
    "Lista numerada": "Numbered list", "Lista de tarefas": "To-do list", "Citação": "Quote", "Aviso": "Callout",
    "Tabela": "Table", "Fórmula": "Formula", "Diagrama": "Diagram", "Divisória": "Divider",
    "Arraste para mover, clique para ver as opções": "Drag to move, click for options",
    "Adicionar bloco abaixo": "Add a block below", "Editar o Markdown do bloco": "Edit the block's Markdown",
    "Duplicar": "Duplicate", "Excluir": "Delete", "Negrito (Ctrl B)": "Bold (Ctrl B)", "Itálico (Ctrl I)": "Italic (Ctrl I)",
    "Riscado": "Strikethrough", "Código no texto": "Inline code", "Link (Ctrl K)": "Link (Ctrl K)",
    "Endereço do link": "Link address", "Nenhum bloco com esse nome": "No block with that name",
    "A edição visual não funciona neste arquivo: ele mistura quebras de linha do Windows e do Linux.":
      "Visual editing doesn't work on this file: it mixes Windows and Linux line breaks.",
    "Clique duas vezes para editar o diagrama": "Double-click to edit the diagram",
    "Clique duas vezes para editar": "Double-click to edit",
    "Coluna": "Column", "linguagem": "language", "Prévia": "Preview",
    "Fórmula (LaTeX)": "Formula (LaTeX)", "Diagrama Mermaid": "Mermaid diagram", "Diagrama Graphviz": "Graphviz diagram",
    "Enter aplica · Esc cancela": "Enter applies · Esc cancels", "Coluna 1": "Column 1", "Coluna 2": "Column 2",
    "Adicionar linha": "Add row", "Adicionar coluna": "Add column", "Excluir linha": "Delete row", "Excluir coluna": "Delete column",
    "Opções da linha": "Row options", "Opções da coluna": "Column options", "Adicionar linha no fim": "Add row at the end", "Adicionar coluna no fim": "Add column at the end",
    "Inserir linha acima": "Insert row above", "Inserir linha abaixo": "Insert row below", "Inserir coluna à esquerda": "Insert column left", "Inserir coluna à direita": "Insert column right",
    "Mover para cima": "Move up", "Mover para baixo": "Move down", "Mover para a esquerda": "Move left", "Mover para a direita": "Move right",
    "Alinhar à esquerda": "Align left", "Centralizar": "Center", "Alinhar à direita": "Align right",
    "Algo deu errado na edição; o documento foi desenhado de novo.": "Something went wrong while editing; the document was redrawn.",
  };

  // caracteres invisíveis montados em código: no arquivo ficariam ilegíveis
  const NBSP = String.fromCharCode(0xa0), ZW = String.fromCharCode(0x200b), MARKER = String.fromCharCode(0xe000);
  const RE_NBSP = new RegExp(NBSP, "g"), RE_ZW = new RegExp(ZW, "g");
  const RICH = new Set(["paragraph", "heading", "list"]);
  const HOST = /^(P|H[1-6]|UL|OL)$/;
  const FAIL = {};                         // lançado quando o HTML não tem volta exata para Markdown

  function create(ctx) {
    const { doc, tr, lex, parse } = ctx;
    let on = false;
    let M = null;                          // { prefix, blocks, end, crlf }
    let pending = null;                    // o que focar depois do próximo desenho
    let restore = null;                    // onde o cursor estava quando um desenho começou
    let srcOpen = null;                    // bloco com o campo de Markdown aberto
    let srcNext = null;                    // outro bloco clicado enquanto o campo estava aberto
    let menu = null, bar = null, drop = null;

    /* ---------------- divisão em blocos ---------------- */
    const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    function html(text) {
      restore = focusState();
      let crlf = false;
      if (text.includes("\r")) {
        // só CRLF em todas as linhas: edita com \n e devolve com \r\n. Misturado, não dá para garantir.
        if (/\r(?!\n)|(^|[^\r])\n/.test(text)) { ctx.toast(tr("A edição visual não funciona neste arquivo: ele mistura quebras de linha do Windows e do Linux.")); return null; }
        crlf = true; text = text.replace(/\r\n/g, "\n");
      }
      const fm = ctx.frontMatter.exec(text);
      const base = fm ? fm[0].length : 0;
      const blocks = [];
      let prefix = "", out = "";
      const push = (core, tail, type, h) => {
        blocks.push({ core, tail, type });
        out += `<div class="vb" data-vb="${blocks.length - 1}">${h != null && h.trim() ? h : chip(core)}</div>`;
      };
      if (fm) { const core = fm[0].replace(/\s+$/, ""); push(core, fm[0].slice(core.length), "frontmatter", null); }
      const toks = lex(text.slice(base));
      let off = base;
      for (const t of toks) {
        const at = text.startsWith(t.raw, off) ? off : text.indexOf(t.raw, off);
        if (at < 0) return null;
        if (at > off) {                    // trecho que o marked não devolve como token (definições de link)
          const gap = text.slice(off, at), lead = gap.match(/^\s*/)[0], rest = gap.slice(lead.length);
          if (blocks.length) blocks[blocks.length - 1].tail += lead; else prefix += lead;
          if (rest) { const core = rest.replace(/\s+$/, ""); push(core, rest.slice(core.length), "def", null); }
        }
        off = at + t.raw.length;
        if (t.type === "space" || !t.raw.trim()) {
          if (blocks.length) blocks[blocks.length - 1].tail += t.raw; else prefix += t.raw;
          continue;
        }
        const core = t.raw.replace(/\s+$/, ""), one = [t];
        one.links = toks.links;
        push(core, t.raw.slice(core.length), t.type, parse(one));
      }
      if (off < text.length) {
        const rest = text.slice(off);
        if (rest.trim()) return null;
        if (blocks.length) blocks[blocks.length - 1].tail += rest; else prefix += rest;
      }
      let end = "";
      if (blocks.length) { end = blocks[blocks.length - 1].tail; blocks[blocks.length - 1].tail = ""; }
      M = { prefix, blocks, end, crlf };
      return out;
    }
    const chip = (core) => `<pre class="vb-chip">${esc(core)}</pre>`;

    function source() {
      const live = M.blocks.filter((b) => b.core !== "");
      let s = M.prefix;
      live.forEach((b, k) => { s += b.core + (k < live.length - 1 ? b.tail || "\n\n" : M.end); });
      return M.crlf ? s.replace(/\n/g, "\r\n") : s;
    }
    const liveIndex = (i) => M.blocks.slice(0, i).filter((b) => b.core !== "").length;
    function commit(structural) { ctx.commit(source(), { structural }); }
    /* mudança de estrutura: grava, redesenha e põe o cursor no lugar. O que a pessoa digitar enquanto o
     * desenho não termina fica numa fila e é repetido depois (sem isso, digitação rápida se perderia). */
    let busy = false, busyT = 0;
    const queue = [];
    function structural(p) {
      snapshot(true);
      commit(true); pending = p;
      busy = true; clearTimeout(busyT); busyT = setTimeout(release, 1500);
      ctx.redraw();
    }
    function release() {
      busy = false; clearTimeout(busyT);
      while (queue.length && !busy) {
        const q = queue.shift(), t = document.activeElement;
        if (!t || !doc.contains(t)) { queue.length = 0; break; }
        if (q.text != null) { document.execCommand("insertText", false, q.text); continue; }
        const ev = new KeyboardEvent("keydown", { key: q.key, shiftKey: q.shift, bubbles: true, cancelable: true });
        t.dispatchEvent(ev);
        if (ev.defaultPrevented) continue;
        if (q.key === "Backspace") document.execCommand("delete");
        else if (q.key === "Delete") document.execCommand("forwardDelete");
      }
    }
    /* ---------------- animações ----------------
     * Redesenhar troca o HTML inteiro; para nada "pular", antes de redesenhar fica anotada a posição de cada
     * bloco (pelo Markdown que ele tinha) e, depois, cada bloco que continua no documento desliza da posição
     * antiga para a nova (FLIP). Bloco sem par é novo (entra com fade) ou mudou no lugar (um brilho leve).
     * Tudo só com transform e opacity, que o compositor anima sem refazer o layout. */
    const EASE = "cubic-bezier(.32, .72, 0, 1)";
    const still = () => !!(ctx.calm && ctx.calm());
    let snap = null, attachedAt = 0;
    const topIn = (el) => el.getBoundingClientRect().top - doc.getBoundingClientRect().top;
    function snapshot(full) {
      snap = null;
      if (still() || !M) return;
      snap = { full, list: M.blocks.filter((b) => b.el && b.el.isConnected && b.orig).map((b) => ({ core: b.orig, top: topIn(b.el) })) };
    }
    function enter(el, delay = 0) {
      if (still()) return;
      el.animate([{ opacity: 0, transform: "translateY(-6px) scale(.985)" }, { opacity: 1, transform: "none" }],
        { duration: 280, delay, easing: EASE, fill: "backwards" });
    }
    function slide(el, dy) {
      if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 300, easing: EASE });
    }
    /* depois do desenho completo (diagramas já no lugar): casa os blocos novos com os antigos e anima */
    function playFx() {
      const s = snap;
      snap = null;
      if (!s || !M || performance.now() - attachedAt > 160) return;   // desenho demorado: o conteúdo já apareceu
      const byCore = new Map();
      s.list.forEach((o, j) => { if (!byCore.has(o.core)) byCore.set(o.core, []); byCore.get(o.core).push(j); });
      const used = new Set(), rest = [];
      for (const b of M.blocks) {
        if (!b.el) continue;
        const top = topIn(b.el), q = byCore.get(b.core);
        if (q && q.length) { const j = q.shift(); used.add(j); slide(b.el, s.list[j].top - top); }
        else rest.push([b, top]);
      }
      if (!s.full) return;
      let k = 0;
      for (const [b, top] of rest) {
        const same = s.list.findIndex((o, j) => !used.has(j) && Math.abs(o.top - top) < 6);
        if (same >= 0) {                     // mudou no mesmo lugar (título que virou parágrafo, lista nova…)
          used.add(same);
          b.el.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
        } else enter(b.el, 40 * Math.min(k++, 4));
      }
    }
    /* mudança feita direto no DOM (bloco vazio novo, bloco que some): os vizinhos deslizam até o lugar novo */
    function localFlip(mutate) {
      if (still()) return mutate();
      const before = new Map([...doc.querySelectorAll(":scope > .vb")].map((el) => [el, topIn(el)]));
      const r = mutate();
      for (const [el, t] of before) if (el.isConnected) slide(el, t - topIn(el));
      return r;
    }
    /* bloco que sai: encolhe e some; só depois o documento muda */
    function outro(el, done) {
      if (!el || still() || !el.isConnected) return done();
      el.dataset.vb = "-1";                  // já não responde a cliques nem ao teclado
      el.style.pointerEvents = "none";
      const a = el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-10px) scale(.97)" }],
        { duration: 170, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" });
      // janela escondida pode não avançar a animação: o tempo garante que o bloco sai de qualquer jeito
      let gone = false;
      const fin = () => { if (!gone) { gone = true; done(); } };
      a.onfinish = fin; a.oncancel = fin;
      setTimeout(fin, 260);
    }

    /* bloco novo depois de i: com linha em branco dos dois lados, para não grudar em quem está perto */
    function insertAfter(i, b) {
      const prev = M.blocks[i];
      if (prev && !/\n[ \t]*\n/.test(prev.tail || "\n\n")) prev.tail = (prev.tail || "").replace(/\n?$/, "\n\n");
      if (b.tail == null) b.tail = "\n\n";
      M.blocks.splice(i + 1, 0, b);
      return b;
    }

    /* ---------------- HTML → Markdown ---------------- */
    function wrap(mark, inner) {
      if (!inner.trim()) return inner;
      const a = inner.match(/^\s*/)[0], z = inner.match(/\s*$/)[0];
      return a + mark + inner.trim() + mark + z;
    }
    function codeSpan(t) {
      const run = Math.max(0, ...(t.match(/`+/g) || []).map((x) => x.length));
      const f = "`".repeat(run + 1), pad = /^`|`$/.test(t) ? " " : "";
      return f + pad + t + pad + f;
    }
    function inline(node, strict) {
      let s = "";
      for (const n of node.childNodes) {
        if (n.nodeType === 3) { s += n.data.replace(RE_NBSP, " ").replace(RE_ZW, ""); continue; }
        if (n.nodeType !== 1) continue;
        const tag = n.tagName;
        if (n.dataset.md != null) s += decodeURIComponent(n.dataset.md);     // átomo: o Markdown original
        else if (tag === "STRONG" || tag === "B") s += wrap(n.dataset.d === "_" ? "__" : "**", inline(n, strict));
        else if (tag === "EM" || tag === "I") s += wrap(n.dataset.d === "_" ? "_" : "*", inline(n, strict));
        else if (tag === "DEL" || tag === "S" || tag === "STRIKE") s += wrap("~~", inline(n, strict));
        else if (tag === "MARK") s += wrap("==", inline(n, strict));
        else if (tag === "CODE") s += codeSpan(n.textContent.replace(RE_ZW, ""));
        else if (tag === "BR") s += n.nextSibling || !strict ? "  \n" : "";
        else if (tag === "A") {
          const href = n.getAttribute("href") || "", text = inline(n, strict), title = n.getAttribute("title");
          if (strict && (n.className || n.id)) throw FAIL;
          if (!title && (text === href || "mailto:" + text === href)) s += text;
          else s += `[${text}](${/[\s()]/.test(href) ? `<${href}>` : href}${title ? ` "${title}"` : ""})`;
        } else if (strict) throw FAIL;
        else if (tag === "DIV" || tag === "P") s += (s && !s.endsWith("\n") ? "\n" : "") + inline(n, strict);
        else if (tag !== "INPUT") s += inline(n, strict);
      }
      return s;
    }
    function list(el, strict, o) {
      const ordered = el.tagName === "OL";
      let n = +(el.getAttribute("start") || 1);
      const lines = [];
      for (const li of el.childNodes) {
        if (li.nodeType === 3 && !li.data.trim()) continue;
        if (li.nodeName !== "LI") { if (strict) throw FAIL; continue; }
        const marker = ordered ? `${n++}. ` : o.bullet + " ";
        const ind = " ".repeat(ordered ? Math.max(marker.length, o.unit) : o.unit || marker.length);
        const c = li.cloneNode(true), subs = [];
        for (const x of [...c.children]) if (x.tagName === "UL" || x.tagName === "OL") { subs.push(x); x.remove(); }
        if (strict && c.querySelector("p")) throw FAIL;     // lista "solta" (com linha em branco entre os itens)
        const box = c.firstElementChild && c.firstElementChild.tagName === "INPUT" && c.firstElementChild.type === "checkbox" ? c.firstElementChild : null;
        let task = "";
        if (box) { task = box.checked || box.hasAttribute("checked") ? "[x] " : "[ ] "; box.remove(); }
        let head = inline(c, strict).replace(/\s+$/, "");
        if (task) head = head.replace(/^ /, "");
        lines.push(marker + task + head.split("\n").join("\n" + ind));
        for (const sub of subs) lines.push(list(sub, strict, o).split("\n").map((l) => (l ? ind + l : l)).join("\n"));
      }
      return lines.join("\n");
    }
    function listOpts(core) {
      const b = /^\s*([-*+])\s/.exec(core);
      const sub = /\n( +)(?:[-*+]|\d+[.)])\s/.exec(core);
      return { bullet: b ? b[1] : "-", unit: sub ? sub[1].length : 0 };
    }
    function serialize(host, strict, core) {
      const t = host.tagName;
      if (t === "P") return inline(host, strict);
      if (/^H[1-6]$/.test(t)) return "#".repeat(+t[1]) + " " + inline(host, strict).replace(/\n/g, " ");
      if (t === "UL" || t === "OL") return list(host, strict, listOpts(core || ""));
      throw FAIL;
    }
    /* tabela: a primeira edição reescreve a tabela alinhada (as outras partes do arquivo não mudam) */
    const cellText = (c, strict) => inline(c, strict).replace(/\s*\n\s*/g, " ").trim().replace(/(^|[^\\])\|/g, "$1\\|");
    function serializeTable(table) {
      const rows = [...table.rows].map((r) => [...r.cells].map((c) => cellText(c, false)));
      const cols = Math.max(...rows.map((r) => r.length));
      const head = table.rows[0] ? [...table.rows[0].cells] : [];
      const align = [...Array(cols)].map((_, j) => (head[j] && (head[j].getAttribute("align") || head[j].style.textAlign)) || "");
      const w = [...Array(cols)].map((_, j) => Math.max(3, ...rows.map((r) => (r[j] || "").length)));
      const line = (r) => "| " + w.map((n, j) => (r[j] || "").padEnd(n)).join(" | ") + " |";
      const sep = "| " + w.map((n, j) => {
        const a = align[j];
        return a === "center" ? ":" + "-".repeat(n - 2) + ":" : a === "left" ? ":" + "-".repeat(n - 1) : a === "right" ? "-".repeat(n - 1) + ":" : "-".repeat(n);
      }).join(" | ") + " |";
      return [line(rows[0] || []), sep, ...rows.slice(1).map(line)].join("\n");
    }
    const norm = (s) => s.replace(/[ \t]+$/gm, "").replace(/\s+$/, "");

    /* ---------------- depois do desenho ---------------- */
    const hostOf = (b) => (b && b.el && b.mode === "rich" ? b.host || b.el.firstElementChild : null);
    /* Markdown do bloco a partir do que está na tela; citações e avisos põem o "> " de volta em cada linha */
    function ser(b, strict) {
      const host = b.host || hostOf(b);
      if (!b.wrap) return serialize(host, strict, b.core);
      const body = inline(host, strict).replace(/\s+$/, "").split("\n").map((l) => (l ? "> " + l : ">")).join("\n");
      return (b.wrap.head ? b.wrap.head + "\n" : "") + body;
    }
    /* citação simples (um parágrafo) ou corpo de um aviso: o parágrafo de dentro vira editável */
    function quoteHost(b, el) {
      if (el.children.length !== 1) return false;
      const q = el.firstElementChild;
      let box = null, head = "";
      if (q.tagName === "BLOCKQUOTE") box = q;
      else if (q.classList.contains("callout")) {
        box = q.querySelector(":scope > .callout-body");
        head = b.core.split("\n")[0];
        if (!/^>[ \t]*\[!/.test(head)) return false;
      }
      const kids = box ? [...box.children] : [];
      if (kids.length !== 1 || kids[0].tagName !== "P") return false;
      b.host = kids[0]; b.wrap = { head };
      if (norm(ser(b, true)) === norm(b.core)) return true;
      b.host = b.wrap = null;
      return false;
    }
    const tableOf = (b) => (b && b.el && b.mode === "table" ? b.el.querySelector("table") : null);
    const editableOf = (node) => {
      const el = node && (node.nodeType === 1 ? node : node.parentElement);
      const h = el && el.closest && el.closest('[contenteditable="true"]');
      return h && doc.contains(h) ? h : null;
    };
    function attach() {
      if (!M) return;
      on = true;
      doc.classList.add("vb-doc");
      for (const el of doc.querySelectorAll(".vb")) {
        const b = M.blocks[+el.dataset.vb];
        if (!b) continue;
        b.el = el; b.mode = "src"; b.orig = b.core; b.host = b.wrap = null;
        const inner = el.firstElementChild;
        try {
          if (RICH.has(b.type) && el.children.length === 1 && HOST.test(inner.tagName) &&
            norm(serialize(inner, true, b.core)) === norm(b.core)) b.mode = "rich";
          else if (b.type === "blockquote" && quoteHost(b, el)) b.mode = "rich";
          else if (b.type === "code" && codeParts(b.core)) b.mode = "code";
          else if (b.type === "table") {
            const t = el.querySelector("table");
            if (t) { [...t.rows].forEach((r) => [...r.cells].forEach((c) => cellText(c, true))); b.mode = "table"; }
          }
        } catch (e) { if (e !== FAIL) console.error(e); b.mode = "src"; }
        if (b.mode === "rich") makeRich(hostOf(b), b);
        else if (b.mode === "table") makeTable(b);
        else if (b.mode === "code") makeCode(b);
        else {
          el.classList.add("vb-src");
          el.title = tr(el.querySelector(".mermaid-block") ? "Clique duas vezes para editar o diagrama" : "Clique duas vezes para editar");
        }
        el.appendChild(handle());
      }
      attachedAt = performance.now();
      const p = pending || restore;
      pending = restore = null;
      // setTimeout, não requestAnimationFrame: com a janela escondida o rAF não roda e o foco se perderia
      if (p) setTimeout(() => applyFocus(p)); else if (busy) setTimeout(release);
    }
    function makeRich(host, b) {
      host.contentEditable = "true";
      host.spellcheck = true;
      if (!/^(UL|OL)$/.test(host.tagName)) host.dataset.ph = tr(/^H/.test(host.tagName) ? "Título" : b.wrap ? "Citação" : "Digite / para ver os blocos");
      for (const box of host.querySelectorAll("input[type=checkbox]")) { box.disabled = false; box.contentEditable = "false"; }
      atoms(host);
      markEmpty(host);
      b.el.classList.add("vb-rich");
    }
    function makeTable(b) {
      for (const c of b.el.querySelectorAll("th, td")) { c.contentEditable = "true"; c.spellcheck = true; atoms(c); }
      b.el.classList.add("vb-table");
      tableControls(b);
    }
    function atoms(root) {
      for (const a of root.querySelectorAll("[data-md]")) { a.contentEditable = "false"; a.title = tr("Clique duas vezes para editar"); }
    }
    function markEmpty(host) {
      host.classList.toggle("vb-empty", !host.textContent.replace(RE_ZW, "") && !host.querySelector("img, input, [data-md]"));
    }
    function handle() {
      const h = document.createElement("div");
      h.className = "vb-handle"; h.contentEditable = "false";
      h.innerHTML = `<button data-vh="add" title="${esc(tr("Adicionar bloco abaixo"))}">${ctx.icon("plus")}</button>` +
        `<button data-vh="grip" title="${esc(tr("Arraste para mover, clique para ver as opções"))}"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg></button>`;
      return h;
    }
    function detach() {
      on = false; M = null; srcOpen = null; srcNext = null; pending = restore = null;
      closeAtom(true);
      busy = false; queue.length = 0;
      doc.classList.remove("vb-doc");
      closeMenu(); hideBar();
    }

    /* ---------------- cursor ---------------- */
    function textOffset(host, node, off) {
      const r = document.createRange();
      r.selectNodeContents(host); r.setEnd(node, off);
      return r.toString().length;
    }
    function caret(host) {
      const s = getSelection();
      if (!s.rangeCount) return null;
      const r = s.getRangeAt(0);
      if (!host.contains(r.startContainer)) return null;
      return { start: textOffset(host, r.startContainer, r.startOffset), end: textOffset(host, r.endContainer, r.endOffset), collapsed: r.collapsed };
    }
    function placeCaret(host, at) {
      if (!host) return;
      host.focus({ preventScroll: true });
      const r = document.createRange();
      const lis = host.querySelectorAll("li");
      if (at === "all") r.selectNodeContents(host);
      else if (at === "end" || at == null) { r.selectNodeContents(lis.length ? lis[lis.length - 1] : host); r.collapse(false); }
      else {
        const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
        let n, left = at, done = false;
        while ((n = w.nextNode())) {
          if (left <= n.data.length) { r.setStart(n, left); done = true; break; }
          left -= n.data.length;
        }
        if (!done) r.selectNodeContents(lis.length ? lis[0] : host);
        r.collapse(!done ? at === 0 : true);
      }
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      const el = host.closest(".vb");
      if (el) el.scrollIntoView({ block: "nearest" });
    }
    const cellPos = (cell) => ({ table: cell.closest("table"), r: cell.parentElement.rowIndex, c: cell.cellIndex });
    function cellAt(table, r, c) { const row = table && table.rows[r]; return row ? row.cells[Math.min(c, row.cells.length - 1)] : null; }
    function focusBlock(b, at) {
      if (!b) return;
      if (b.mode === "code") {
        const ta = b.el.querySelector(".vb-code-ta");
        ta.focus({ preventScroll: true });
        const p = at === "end" || at == null ? ta.value.length : Math.min(+at || 0, ta.value.length);
        ta.setSelectionRange(p, p);
        b.el.scrollIntoView({ block: "nearest" });
      } else if (b.mode === "rich") placeCaret(hostOf(b), at);
      else if (b.mode === "table") {
        const t = tableOf(b), last = t.rows.length - 1;
        placeCaret(at === "end" ? cellAt(t, last, t.rows[last].cells.length - 1) : cellAt(t, 0, 0), at === "end" ? "end" : 0);
      }
    }
    function focusState() {
      if (!M) return null;
      const a = document.activeElement, el = a && a.closest && a.closest(".vb");
      if (!el || !doc.contains(el)) return null;
      const i = +el.dataset.vb, b = M.blocks[i];
      if (!b || b.core === "" || srcOpen === b) return null;
      const c = a.isContentEditable ? caret(a) : null;
      const p = { i: liveIndex(i), at: c ? c.start : a.tagName === "TEXTAREA" ? a.selectionStart : "end" };
      if (b.mode === "table" && /^T[DH]$/.test(a.tagName)) { const q = cellPos(a); p.cell = [q.r, q.c]; }
      return p;
    }
    function applyFocus(p) {
      if (!M) return;
      const live = M.blocks.filter((b) => b.core !== "");
      if (p.draftAfter != null) { insertDraft(M.blocks.indexOf(live[p.draftAfter])); return release(); }
      const b = live[Math.min(p.i, live.length - 1)];
      if (!b) return release();
      if (b.mode === "table" && p.cell) placeCaret(cellAt(tableOf(b), p.cell[0], p.cell[1]), p.at);
      else if (b.mode === "code") focusBlock(b, p.src != null ? 0 : p.at);
      else if (b.mode === "rich" || b.mode === "table") focusBlock(b, p.at);
      else if (p.src != null || p.open) openSource(M.blocks.indexOf(b), p.src);
      release();
    }

    /* ---------------- blocos novos e vazios ---------------- */
    function insertDraft(after) {
      const el = document.createElement("div");
      el.className = "vb vb-rich vb-draft";
      el.innerHTML = "<p></p>";
      const ref = M.blocks[after] && M.blocks[after].el;
      localFlip(() => {
        if (ref) ref.after(el);
        else if (after < 0 && M.blocks[0] && M.blocks[0].el) M.blocks[0].el.before(el);
        else doc.appendChild(el);
      });
      enter(el);
      const b = { core: "", tail: "\n\n", type: "paragraph", mode: "rich", el, draft: true };
      if (after >= 0) insertAfter(after, b); else M.blocks.unshift(b);
      reindex();
      makeRich(el.firstElementChild, b);
      el.appendChild(handle());
      placeCaret(el.firstElementChild, 0);
      return b;
    }
    function reindex() { M.blocks.forEach((b, i) => { if (b.el) b.el.dataset.vb = i; }); }
    const blockOf = (node) => {
      const el = node && (node.nodeType === 1 ? node : node.parentElement);
      const v = el && el.closest && el.closest(".vb");
      return v && M ? M.blocks[+v.dataset.vb] : null;
    };
    function makeParagraphDraft(b) {
      b.type = "paragraph"; b.draft = true; b.mode = "rich"; b.core = ""; b.host = b.wrap = null;
      b.el.className = "vb vb-rich vb-draft";
      b.el.removeAttribute("title");
      localFlip(() => { b.el.innerHTML = "<p></p>"; });
      if (!still()) b.el.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
      makeRich(b.el.firstElementChild, b);
      b.el.appendChild(handle());
      placeCaret(b.el.firstElementChild, 0);
    }
    function removeBlock(i) {
      const b = M.blocks[i], el = b.el;
      M.blocks.splice(i, 1);
      reindex();
      commit(true);
      if (el) outro(el, () => localFlip(() => el.remove()));
    }
    const focusable = (b) => b && (b.mode === "rich" || b.mode === "table" || b.mode === "code");
    function prevEditable(i) { for (let k = i - 1; k >= 0; k--) if (focusable(M.blocks[k])) return M.blocks[k]; return null; }
    function nextEditable(i) { for (let k = i + 1; k < M.blocks.length; k++) if (focusable(M.blocks[k])) return M.blocks[k]; return null; }

    /* ---------------- formatação enquanto digita: **negrito**, *itálico*, `código`, ~~riscado~~, ==destaque==, [link](url) ---------------- */
    const LIVE = [
      [/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, "STRONG"],
      [/(?<![_\w])__([^_\s](?:[^_]*[^_\s])?)__$/, "STRONG", "_"],
      [/(?<![*\w])\*([^*\s](?:[^*]*[^*\s])?)\*$/, "EM"],
      [/(?<![_\w])_([^_\s](?:[^_]*[^_\s])?)_$/, "EM", "_"],
      [/~~([^~\s](?:[^~]*[^~\s])?)~~$/, "DEL"],
      [/==([^=\s](?:[^=]*[^=\s])?)==$/, "MARK"],
      [/`([^`]+)`$/, "CODE"],
      [/(?<!!)\[([^\]]+)\]\(([^)\s]+)\)$/, "A"],
    ];
    function liveFormat(host, e) {
      if (!e || e.inputType !== "insertText" || !/[*_~=`)]$/.test(e.data || "")) return false;
      const s = getSelection();
      if (!s.rangeCount || !s.isCollapsed) return false;
      const n = s.anchorNode;
      if (!n || n.nodeType !== 3 || !host.contains(n) || n.parentElement.closest("code, a, [data-md]")) return false;
      const before = n.data.slice(0, s.anchorOffset);
      for (const [re, tag, d] of LIVE) {
        const m = re.exec(before);
        if (!m) continue;
        const after = n.splitText(s.anchorOffset);
        const mid = n.splitText(m.index);
        const el = document.createElement(tag);
        el.textContent = m[1];
        if (tag === "A") el.setAttribute("href", m[2]);
        if (d) el.dataset.d = d;
        mid.replaceWith(el);
        if (!after.data) after.data = ZW;            // sem texto depois, o cursor ficaria dentro do negrito
        const r = document.createRange();
        r.setStart(after, after.data === ZW ? 1 : 0); r.collapse(true);
        s.removeAllRanges(); s.addRange(r);
        return true;
      }
      return false;
    }

    /* ---------------- digitação ---------------- */
    // "1. " sozinho o marked desenha como parágrafo: a lista numerada só vira lista com o primeiro caractere
    const SHORTCUT = /^(#{1,6} |[-*+] |\d+[.)] \S|> |\[[ xX]?\] |```|\$\$$|---$|\*\*\*$)/;
    function onInput(e) {
      const b = blockOf(e.target);
      if (!b) return;
      if (b.mode === "table") {
        const cell = e.target.closest && e.target.closest("td, th");
        if (cell) liveFormat(cell, e);
        return tableChanged(b, false);
      }
      if (b.mode !== "rich" || e.target !== hostOf(b)) return;
      const host = hostOf(b);
      if (!e.isComposing) liveFormat(host, e);
      markEmpty(host);
      fixTasks(host);
      const md = ser(b, false);
      let core = md.replace(/\s+$/, "");
      if (/^#{1,6}$/.test(core)) core += " ";                    // título vazio continua título
      if (/^(UL|OL)$/.test(host.tagName) && !host.querySelector("li")) core = "";
      b.core = core;
      if (b.draft && core) b.draft = false;
      const t = host.textContent.replace(RE_NBSP, " ");
      if (!t) b.slashOff = false;                // apagou tudo: o / volta a abrir o menu
      const plain = host.tagName === "P" && !b.wrap;
      if (!menu && plain && /^\/\S*$/.test(t) && !b.slashOff) { openSlash(M.blocks.indexOf(b), false); filterMenu(t.slice(1)); }
      else if (menu && menu.slash) {
        const q = menu.fromButton ? t : t.startsWith("/") ? t.slice(1) : null;
        if (q == null || /\s/.test(q)) { closeMenu(); b.slashOff = true; } else filterMenu(q);
      }
      const i = M.blocks.indexOf(b);
      if (plain && !e.isComposing && SHORTCUT.test(md)) {
        let c = md.replace(/^\[([ xX]?)\] /, (_, x) => `- [${x.trim() ? "x" : " "}] `);
        if (/^[-*+] $/.test(c)) c = c.trim();        // "- " no fim vira parágrafo; "-" é lista vazia
        if (/^```/.test(c) && !/\n```\s*$/.test(c)) c += "\n\n```";
        if (c === "$$") c = "$$\n\n$$";
        b.core = c;
        if (/^(---|\*\*\*)$/.test(c)) return structural({ draftAfter: liveIndex(i) });
        const fence = /^(```|\$\$)/.test(c);
        return structural(fence ? { i: liveIndex(i), src: c.indexOf("\n") + 1 } : { i: liveIndex(i), at: "end", open: true });
      }
      if (/\n\s*\n/.test(md)) return structural({ i: liveIndex(i), at: "end" });   // virou mais de um bloco
      commit(false);
    }
    /* um item novo numa lista de tarefas ganha a caixinha, como os outros */
    function fixTasks(host) {
      if (!/^(UL|OL)$/.test(host.tagName) || !host.querySelector("input[type=checkbox]")) return;
      for (const li of host.querySelectorAll("li")) {
        const f = li.firstChild;
        if (f && f.nodeName === "INPUT") continue;
        if (li.parentElement.querySelector(":scope > li > input[type=checkbox]")) {
          const box = document.createElement("input");
          box.type = "checkbox"; box.contentEditable = "false";
          li.prepend(box, " ");
        }
      }
    }

    function onKey(e) {
      if (e.isComposing || e.keyCode === 229) return;          // escrita com IME (acentos, japonês…)
      if (busy) {
        if (/^(Enter|Tab|Backspace|Delete)$/.test(e.key) && !(e.ctrlKey || e.metaKey || e.altKey)) { e.preventDefault(); queue.push({ key: e.key, shift: e.shiftKey }); }
        return;
      }
      if (menu && menu.slash && menuKey(e)) return;
      const b = blockOf(e.target);
      if (!b) return;
      if (b.mode === "table") return tableKey(e, b);
      if (b.mode !== "rich" || e.target !== hostOf(b)) return;
      const host = hostOf(b), i = M.blocks.indexOf(b), mod = e.ctrlKey || e.metaKey;
      const c = caret(host);
      if (e.key === "Escape") { e.preventDefault(); leave(host); return; }
      if (mod && (e.key === "k" || e.key === "K")) { e.preventDefault(); showBar(true); return; }
      const isList = host.tagName === "UL" || host.tagName === "OL";
      if (isList) return listKey(e, b, host, i, c);
      if (e.key === "Enter" && !e.shiftKey && !mod) { e.preventDefault(); splitBlock(b, host, i); return; }
      if (e.key === "Backspace" && c && c.collapsed && c.start === 0 && !mod) {
        if (b.wrap) {                                           // citação ou aviso → parágrafo
          e.preventDefault();
          b.core = inline(host, false).replace(/\s+$/, "");
          b.wrap = null;
          if (!b.core) { makeParagraphDraft(b); commit(true); return; }
          return structural({ i: liveIndex(i), at: 0 });
        }
        if (/^H/.test(host.tagName)) {                          // título → parágrafo
          e.preventDefault();
          b.core = b.core.replace(/^#{1,6}[ \t]*/, "");
          if (!b.core) { makeParagraphDraft(b); commit(true); return; }
          return structural({ i: liveIndex(i), at: 0 });
        }
        const prev = prevEditable(i);
        if (!host.textContent.replace(RE_ZW, "") && !b.core) {   // bloco vazio: some, e o cursor volta para o de cima
          e.preventDefault();
          removeBlock(i);
          focusBlock(prev, "end");
          return;
        }
        if (prev && prev === M.blocks[i - 1] && prev.mode === "rich" && !prev.wrap && /^(P|H[1-6])$/.test(hostOf(prev).tagName)) {
          e.preventDefault();
          const at = hostOf(prev).textContent.length;
          prev.core += b.core.replace(/^\s+/, "");
          b.core = "";
          return structural({ i: liveIndex(M.blocks.indexOf(prev)), at });
        }
        e.preventDefault();
        return;
      }
      if (e.key === "Delete" && c && c.collapsed && c.start >= host.textContent.length && !mod) {
        const next = M.blocks[i + 1];
        e.preventDefault();
        if (b.wrap || !next || next.mode !== "rich" || next.wrap || !/^(P|H[1-6])$/.test(hostOf(next).tagName)) return;
        const at = host.textContent.length;
        b.core = (b.core.trim() === "" ? "" : b.core) + next.core.replace(/^#{1,6}[ \t]*/, "");
        next.core = "";
        return structural({ i: liveIndex(i), at });
      }
      arrowAcross(e, host, i, c);
    }
    function leave(host) {
      host.blur();
      getSelection().removeAllRanges();
      closeMenu(); hideBar();
    }
    function splitBlock(b, host, i) {
      const s = getSelection();
      const r = s.getRangeAt(0);
      r.deleteContents();
      const c = caret(host);
      if (c && c.start === 0 && host.textContent.replace(RE_ZW, "")) {    // Enter no começo: bloco vazio em cima
        insertDraft(i - 1);
        placeCaret(host, 0);
        return;
      }
      const rest = document.createRange();
      rest.setStart(r.endContainer, r.endOffset); rest.setEnd(host, host.childNodes.length);
      const p = document.createElement("p");
      p.append(rest.extractContents());
      const after = inline(p, false).replace(/^\s+|\s+$/g, "");
      b.core = ser(b, false).replace(/\s+$/, "");
      if (/^#{1,6}$/.test(b.core)) b.core += " ";
      b.draft = false;
      if (!after) { commit(false); insertDraft(i); return; }
      insertAfter(i, { core: after, type: "paragraph" });
      structural({ i: liveIndex(i) + (b.core ? 1 : 0), at: 0 });
    }
    function lineEdge(host, up) {
      const s = getSelection();
      if (!s.rangeCount) return true;
      const rects = s.getRangeAt(0).getClientRects();
      const rect = rects[up ? 0 : rects.length - 1];
      if (!rect) return !host.textContent.replace(RE_ZW, "");
      const h = host.getBoundingClientRect(), lh = parseFloat(getComputedStyle(host).lineHeight) || 24;
      return up ? rect.top - h.top < lh * 0.8 : h.bottom - rect.bottom < lh * 0.8;
    }
    function arrowAcross(e, host, i, c) {
      if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || !c || !c.collapsed) return false;
      const len = host.textContent.length;
      let to = null, at = 0;
      if (e.key === "ArrowUp" && lineEdge(host, true)) { to = prevEditable(i); at = "end"; }
      else if (e.key === "ArrowDown" && lineEdge(host, false)) { to = nextEditable(i); at = 0; }
      else if (e.key === "ArrowLeft" && c.start === 0) { to = prevEditable(i); at = "end"; }
      else if (e.key === "ArrowRight" && c.start >= len) { to = nextEditable(i); at = 0; }
      if (!to) return false;
      e.preventDefault();
      focusBlock(to, at);
      return true;
    }

    /* listas: Enter, Tab e Shift+Tab mexem nos itens; o resto fica com o navegador */
    function listKey(e, b, host, i, c) {
      const s = getSelection();
      const an = s.rangeCount && s.anchorNode;
      const li = an && (an.nodeType === 1 ? an : an.parentElement).closest("li");
      if (!li || !host.contains(li)) return;
      const own = () => [...li.childNodes].filter((n) => n.nodeName !== "UL" && n.nodeName !== "OL").map((n) => n.textContent).join("").replace(RE_ZW, "");
      if (e.key === "Tab") {
        e.preventDefault();
        const at = liOffset(li);
        if (e.shiftKey) outdent(li, host); else indent(li);
        placeIn(li, at);
        onInput({ target: host });
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !(e.ctrlKey || e.metaKey) && !own().trim()) {
        e.preventDefault();
        const at = liOffset(li);
        if (li.parentElement !== host) { outdent(li, host); placeIn(li, at); onInput({ target: host }); return; }
        const last = !li.nextElementSibling;
        li.remove();
        if (!host.querySelector("li")) { makeParagraphDraft(b); commit(true); return; }
        onInput({ target: host });
        if (last) insertDraft(i);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !(e.ctrlKey || e.metaKey)) { e.preventDefault(); splitItem(li, host); return; }
      if (e.key === "Backspace" && c && c.collapsed && liOffset(li) === 0 && !own().trim() && li === host.querySelector("li") && !li.nextElementSibling && li.parentElement === host) {
        e.preventDefault();
        makeParagraphDraft(b); commit(true);
        return;
      }
      if (e.key === "Backspace" && c && c.collapsed && c.start === 0) { e.preventDefault(); return; }
      arrowAcross(e, host, i, c);
    }
    /* Enter no meio de um item: o resto do texto vai para um item novo logo abaixo (a sublista fica onde está) */
    function splitItem(li, host) {
      const s = getSelection(), r = s.getRangeAt(0);
      r.deleteContents();
      const sub = [...li.children].find((x) => x.tagName === "UL" || x.tagName === "OL");
      const tail = document.createRange();
      tail.setStart(r.endContainer, r.endOffset);
      if (sub) tail.setEndBefore(sub); else tail.setEnd(li, li.childNodes.length);
      const frag = tail.extractContents();
      frag.querySelectorAll("input").forEach((x) => x.remove());
      const item = document.createElement("li");
      const task = !!li.querySelector(":scope > input[type=checkbox]");
      if (task) {
        const box = document.createElement("input");
        box.type = "checkbox"; box.contentEditable = "false";
        item.append(box, " ");
      }
      item.append(frag);
      li.after(item);
      const rr = document.createRange();
      if (task) rr.setStart(item.childNodes[1], 1);           // depois da caixinha e do espaço
      else rr.setStart(item, 0);
      rr.collapse(true);
      s.removeAllRanges(); s.addRange(rr);
      onInput({ target: host });
    }
    function liOffset(li) {
      const s = getSelection();
      if (!s.rangeCount || !li.contains(s.anchorNode)) return 0;
      return textOffset(li, s.anchorNode, s.anchorOffset);
    }
    function placeIn(li, at) {
      const w = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
      let n, left = at;
      const r = document.createRange();
      while ((n = w.nextNode())) { if (left <= n.data.length) { r.setStart(n, left); break; } left -= n.data.length; }
      if (!n) r.selectNodeContents(li);
      r.collapse(true);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }
    function indent(li) {
      const prev = li.previousElementSibling;
      if (!prev) return;
      let sub = [...prev.children].find((x) => x.tagName === "UL" || x.tagName === "OL");
      if (!sub) { sub = document.createElement(li.parentElement.tagName); prev.appendChild(sub); }
      sub.appendChild(li);
    }
    function outdent(li, host) {
      const parent = li.parentElement, up = parent.parentElement.closest("li");
      if (!up || !host.contains(up)) return;
      const after = [];
      for (let n = li.nextElementSibling; n; n = n.nextElementSibling) after.push(n);
      if (after.length) {
        let sub = [...li.children].find((x) => x.tagName === "UL" || x.tagName === "OL");
        if (!sub) { sub = document.createElement(parent.tagName); li.appendChild(sub); }
        after.forEach((n) => sub.appendChild(n));
      }
      up.after(li);
      if (!parent.children.length) parent.remove();
    }

    /* ---------------- blocos de código ----------------
     * O código fica editável no próprio bloco: um textarea transparente por cima do código colorido (o mesmo
     * truque do editor ao lado), e a linguagem num campo pequeno. Diagramas e fórmulas continuam como antes. */
    const NOT_CODE = /^(mermaid|mmd|dot|graphviz|gv|math)$/i;
    function codeParts(core) {
      const m = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?\n)?(\1[`~]*)[ \t]*$/.exec(core);
      if (!m || (m[1][0] === "`" && m[2].includes("`"))) return null;
      const lang = m[2].trim();
      if (NOT_CODE.test(lang.split(/\s+/)[0] || "")) return null;
      return { open: m[1], info: m[2], code: (m[3] || "").replace(/\n$/, ""), close: m[4] };
    }
    function makeCode(b) {
      const parts = codeParts(b.core);
      b.code = parts;
      const box = document.createElement("div");
      box.className = "vb-code";
      box.innerHTML = `<input class="vb-lang" spellcheck="false" placeholder="${esc(tr("linguagem"))}" value="${esc(parts.info.trim())}">` +
        `<div class="vb-code-box"><pre class="vb-code-hl" aria-hidden="true"><code class="hljs"></code></pre>` +
        `<textarea class="vb-code-ta" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea></div>`;
      const pre = b.el.querySelector("pre");
      if (pre) pre.replaceWith(box); else b.el.prepend(box);
      b.el.classList.add("vb-codeblock");
      const ta = box.querySelector("textarea"), lang = box.querySelector("input"), hl = box.querySelector("code");
      ta.value = parts.code;
      const paint = () => {
        const l = lang.value.trim().split(/\s+/)[0];
        hl.innerHTML = ctx.highlight(ta.value, l) + (ta.value.endsWith("\n") || !ta.value ? " " : "");
        ta.style.height = "0px"; ta.style.height = hl.parentElement.offsetHeight + "px";
      };
      const save = (hist) => {
        const info = lang.value.trim() ? lang.value.trim() : "";
        b.core = `${parts.open}${info}\n${ta.value}${ta.value ? "\n" : ""}${parts.close}`;
        commit(hist);
      };
      paint();
      requestAnimationFrame(paint);              // a fonte pode chegar depois: mede de novo
      ta.addEventListener("input", () => { paint(); save(false); });
      lang.addEventListener("input", paint);
      lang.addEventListener("change", () => {
        if (NOT_CODE.test(lang.value.trim())) { b.core = `${parts.open}${lang.value.trim()}\n${ta.value}\n${parts.close}`; return structural({ i: liveIndex(M.blocks.indexOf(b)), open: true }); }
        save(true);
      });
      lang.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); lang.blur(); if (e.key === "Enter") ta.focus(); }
      });
      ta.addEventListener("keydown", (e) => codeKey(e, b, ta));
    }
    function codeKey(e, b, ta) {
      const mod = e.ctrlKey || e.metaKey, v = ta.value, a = ta.selectionStart, z = ta.selectionEnd;
      e.stopPropagation();                       // o teclado global (desfazer, setas do mapa) não mexe aqui
      if (busy) return;
      const i = M.blocks.indexOf(b);
      if (e.key === "Escape") { e.preventDefault(); ta.blur(); return; }
      if (mod && /^[zy]$/i.test(e.key)) return;  // desfazer do próprio campo
      if (e.key === "Tab") {
        e.preventDefault();
        const ls = v.lastIndexOf("\n", a - 1) + 1;
        if (!e.shiftKey && a === z) { document.execCommand("insertText", false, "  "); return; }
        const le = v.indexOf("\n", z - (z > a && v[z - 1] === "\n" ? 1 : 0)), end = le < 0 ? v.length : le;
        const out = v.slice(ls, end).split("\n").map((l) => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, "") : "  " + l)).join("\n");
        ta.setSelectionRange(ls, end); document.execCommand("insertText", false, out); ta.setSelectionRange(ls, ls + out.length);
        return;
      }
      if (e.key === "Enter" && mod) { e.preventDefault(); ta.blur(); const nb = nextEditable(i); if (nb) focusBlock(nb, 0); else insertDraft(i); return; }
      if (e.key === "Enter") {                   // a linha nova começa com o mesmo recuo
        e.preventDefault();
        const ls = v.lastIndexOf("\n", a - 1) + 1;
        document.execCommand("insertText", false, "\n" + v.slice(ls).match(/^[ \t]*/)[0]);
        return;
      }
      if (e.key === "Backspace" && !v && a === 0) { e.preventDefault(); b.core = ""; b.code = null; b.mode = "rich"; makeParagraphDraft(b); commit(true); return; }
      const first = v.lastIndexOf("\n", a - 1) < 0, last = v.indexOf("\n", z) < 0;
      if (a !== z || e.shiftKey || e.altKey || mod) return;
      let to = null, at = 0;
      if (e.key === "ArrowUp" && first) { to = prevEditable(i); at = "end"; }
      else if (e.key === "ArrowDown" && last) { to = nextEditable(i); at = 0; }
      else if (e.key === "ArrowLeft" && a === 0) { to = prevEditable(i); at = "end"; }
      else if (e.key === "ArrowRight" && a === v.length) { to = nextEditable(i); at = 0; }
      if (to) { e.preventDefault(); focusBlock(to, at); }
    }

    /* ---------------- tabelas ---------------- */
    function tableChanged(b, hist) {
      const t = tableOf(b);
      if (!t) return;
      b.core = serializeTable(t);
      commit(hist);
      const a = document.activeElement;
      placeCtl(b, a && t.contains(a) && /^T[DH]$/.test(a.tagName) ? a : null);
    }
    function newCell(tag, align) {
      const c = document.createElement(tag);
      if (align) c.setAttribute("align", align);
      c.contentEditable = "true"; c.spellcheck = true;
      return c;
    }
    /* células que entram aparecem deslizando um pouco; as que saem somem antes de sair do documento */
    function popIn(cells, dx, dy) {
      if (still()) return;
      for (const c of cells) c.animate([{ opacity: 0, transform: `translate(${dx}px, ${dy}px)` }, { opacity: 1, transform: "none" }], { duration: 260, easing: EASE });
    }
    function fadeOut(cells, dx, dy, done) {
      if (still()) return done();
      let gone = false;
      const fin = () => { if (!gone) { gone = true; done(); } };
      cells.forEach((c, k) => {
        c.style.pointerEvents = "none";
        const a = c.animate([{ opacity: 1 }, { opacity: 0, transform: `translate(${dx}px, ${dy}px)` }], { duration: 160, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" });
        if (!k) { a.onfinish = fin; a.oncancel = fin; }
      });
      setTimeout(fin, 240);                  // janela escondida: a animação pode não andar
    }
    const colCells = (t, c) => [...t.rows].map((r) => r.cells[c]).filter(Boolean);
    const liveCols = (t) => [...t.rows[0].cells].filter((c) => !c.dataset.gone).length;
    function addRow(b, t, after) {
      const cols = t.rows[0].cells.length, row = document.createElement("tr");
      for (let j = 0; j < cols; j++) row.appendChild(newCell("td", t.rows[0].cells[j].getAttribute("align")));
      if (after <= 0 || !t.tBodies[0]) (t.tBodies[0] || t.createTBody()).prepend(row);
      else t.rows[after].after(row);
      popIn(row.cells, 0, -5);
      tableChanged(b, true);
      return row;
    }
    /* coluna nova depois da coluna "after"; -1 põe no começo */
    function addCol(b, t, after) {
      const cells = [...t.rows].map((r, k) => {
        const c = newCell(k === 0 ? "th" : "td");
        if (k === 0) c.textContent = tr("Coluna");
        const ref = r.cells[after];
        if (after < 0) r.prepend(c); else if (ref) ref.after(c); else r.appendChild(c);
        return c;
      });
      popIn(cells, -6, 0);
      tableChanged(b, true);
      return cells;
    }
    /* o cursor vai para a vizinha antes de a linha (ou coluna) sumir */
    function delRow(b, t, r, c = 0) {
      const row = t.rows[r];
      if (r <= 0 || !row || row.dataset.gone) return;
      row.dataset.gone = "1";
      const to = cellAt(t, r + 1 < t.rows.length ? r + 1 : r - 1, c);
      if (to) placeCaret(to, "end");
      fadeOut([...row.cells], 0, -4, () => { row.remove(); tableChanged(b, true); });
    }
    function delCol(b, t, c, r = 0) {
      const head = t.rows[0].cells[c];
      if (!head || head.dataset.gone || liveCols(t) <= 1) return;
      head.dataset.gone = "1";
      const cells = colCells(t, c);
      const to = cellAt(t, r, c + 1 < t.rows[0].cells.length ? c + 1 : c - 1);
      if (to) placeCaret(to, "end");
      fadeOut(cells, -6, 0, () => { cells.forEach((x) => x.remove()); tableChanged(b, true); });
    }
    /* troca de lugar com a vizinha; as duas deslizam até a posição nova */
    function moveRow(b, t, r, d, c = 0) {
      const a = t.rows[r], z = t.rows[r + d];
      if (r < 1 || r + d < 1 || !a || !z) return;
      const ta = a.getBoundingClientRect().top, tz = z.getBoundingClientRect().top;
      if (d < 0) z.before(a); else z.after(a);
      slideCells([...a.cells], 0, ta - a.getBoundingClientRect().top);
      slideCells([...z.cells], 0, tz - z.getBoundingClientRect().top);
      placeCaret(cellAt(t, r + d, c), "end");
      tableChanged(b, true);
    }
    function moveCol(b, t, c, d, r = 0) {
      const n = t.rows[0].cells.length;
      if (c + d < 0 || c + d >= n) return;
      const a = colCells(t, c), z = colCells(t, c + d);
      const la = a[0].getBoundingClientRect().left, lz = z[0].getBoundingClientRect().left;
      a.forEach((x, k) => { if (z[k]) { if (d < 0) z[k].before(x); else z[k].after(x); } });
      slideCells(a, la - a[0].getBoundingClientRect().left, 0);
      slideCells(z, lz - z[0].getBoundingClientRect().left, 0);
      placeCaret(cellAt(t, r, c + d), "end");
      tableChanged(b, true);
    }
    function slideCells(cells, dx, dy) {
      if (still() || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) return;
      for (const c of cells) c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 300, easing: EASE });
    }
    function alignCol(b, t, c, a) {
      for (const x of colCells(t, c)) { x.style.textAlign = ""; if (a) x.setAttribute("align", a); else x.removeAttribute("align"); }
      tableChanged(b, true);
    }

    /* ---------------- controles da tabela ----------------
     * uma alça na linha e outra na coluna sob o mouse (ou o cursor), cada uma com o seu menu,
     * e uma faixa "+" embaixo e à direita para crescer a tabela no fim */
    const DOTS_ROW = '<svg viewBox="0 0 8 14" fill="currentColor"><circle cx="2" cy="2" r="1.3"/><circle cx="6" cy="2" r="1.3"/><circle cx="2" cy="7" r="1.3"/><circle cx="6" cy="7" r="1.3"/><circle cx="2" cy="12" r="1.3"/><circle cx="6" cy="12" r="1.3"/></svg>';
    const DOTS_COL = '<svg viewBox="0 0 14 8" fill="currentColor"><circle cx="2" cy="2" r="1.3"/><circle cx="7" cy="2" r="1.3"/><circle cx="12" cy="2" r="1.3"/><circle cx="2" cy="6" r="1.3"/><circle cx="7" cy="6" r="1.3"/><circle cx="12" cy="6" r="1.3"/></svg>';
    function tableControls(b) {
      const ctl = document.createElement("div");
      ctl.className = "vb-tctl"; ctl.contentEditable = "false";
      const bt = (k, title, svg) => `<button data-tc="${k}" title="${esc(tr(title))}">${svg}</button>`;
      ctl.innerHTML = bt("row", "Opções da linha", DOTS_ROW) + bt("col", "Opções da coluna", DOTS_COL) +
        bt("addrow", "Adicionar linha no fim", ctx.icon("plus")) + bt("addcol", "Adicionar coluna no fim", ctx.icon("plus"));
      b.el.appendChild(ctl);
      const t = tableOf(b);
      b.tc = { r: t.rows.length > 1 ? 1 : 0, c: 0 };
      placeCtl(b, null);
    }
    function placeCtl(b, cell) {
      const t = tableOf(b), ctl = b && b.el && b.el.querySelector(":scope > .vb-tctl");
      if (!t || !ctl || !t.rows.length) return;
      if (cell && t.contains(cell)) { const p = cellPos(cell); b.tc = { r: p.r, c: p.c }; }
      const tc = b.tc || { r: 0, c: 0 };
      tc.r = Math.min(tc.r, t.rows.length - 1); tc.c = Math.min(tc.c, t.rows[0].cells.length - 1);
      const o = b.el.getBoundingClientRect(), tb = t.getBoundingClientRect();
      const row = t.rows[tc.r].getBoundingClientRect(), col = t.rows[0].cells[tc.c].getBoundingClientRect();
      const [gr, gc, ar, ac] = ctl.children, X = (v) => Math.round(v - o.left), Y = (v) => Math.round(v - o.top);
      gr.style.cssText = `left:${X(tb.left) - 7}px;top:${Y(row.top + row.height / 2) - 11}px`;
      gc.style.cssText = `left:${X(col.left + col.width / 2) - 11}px;top:${Y(tb.top) - 7}px`;
      ar.style.cssText = `left:${X(tb.left)}px;top:${Y(tb.bottom) + 4}px;width:${Math.round(tb.width)}px`;
      ac.style.cssText = `left:${X(tb.right) + 4}px;top:${Y(tb.top) + 16}px;height:${Math.max(16, Math.round(tb.height) - 16)}px`;
    }
    /* destaca as células de uma linha ou coluna; devolve quem desfaz */
    function mark(b, kind, k, cls) {
      const t = tableOf(b);
      const cells = !t ? [] : kind === "row" ? [...(t.rows[k] ? t.rows[k].cells : [])] : colCells(t, k);
      cells.forEach((c) => c.classList.add(cls));
      return { cells, off: () => cells.forEach((c) => c.classList.remove(cls, "vb-tdel")) };
    }
    function tableMenu(b, anchor, kind, items) {
      const k = kind === "row" ? b.tc.r : b.tc.c;
      popMenu(items, anchor, false, M.blocks.indexOf(b));
      const m = menu, sel = mark(b, kind, k, "vb-tsel");
      m.tbl = b; m.off = sel.off;
      m.el.classList.add("wide");
      // passar o mouse em "Excluir" pinta de vermelho o que vai sair
      m.el.addEventListener("mouseover", (e) => {
        const it = e.target.closest("[data-mi]");
        const bad = !!(it && m.items[+it.dataset.mi] && m.items[+it.dataset.mi].danger);
        sel.cells.forEach((c) => c.classList.toggle("vb-tdel", bad));
      });
    }
    function rowMenu(b, anchor) {
      const t = tableOf(b), { r, c } = b.tc, n = t.rows.length;
      const items = [];
      if (r > 0) items.push({ label: "Inserir linha acima", badge: "↑", kbd: "Alt ⇧ ↑", run: () => { addRow(b, t, r - 1); placeCaret(cellAt(t, r, c), 0); } });
      items.push({ label: "Inserir linha abaixo", badge: "↓", kbd: "Alt ⇧ ↓", run: () => { addRow(b, t, r); placeCaret(cellAt(t, r + 1, c), 0); } });
      if (r > 1) items.push({ label: "Mover para cima", badge: "⇡", sep: true, run: () => moveRow(b, t, r, -1, c) });
      if (r > 0 && r < n - 1) items.push({ label: "Mover para baixo", badge: "⇣", sep: r <= 1, run: () => moveRow(b, t, r, 1, c) });
      if (r > 0) items.push({ label: "Excluir linha", badge: "✕", danger: true, sep: true, kbd: "Alt ⇧ ⌫", run: () => delRow(b, t, r, c) });
      tableMenu(b, anchor, "row", items);
    }
    function colMenu(b, anchor) {
      const t = tableOf(b), { r, c } = b.tc, n = t.rows[0].cells.length;
      const cur = t.rows[0].cells[c].getAttribute("align") || t.rows[0].cells[c].style.textAlign || "";
      const al = (label, badge, a) => ({ label, badge, kbd: cur === a ? "✓" : "", run: () => alignCol(b, t, c, cur === a ? "" : a) });
      const items = [
        { label: "Inserir coluna à esquerda", badge: "←", kbd: "Alt ⇧ ←", run: () => { addCol(b, t, c - 1); placeCaret(cellAt(t, r, c), "all"); } },
        { label: "Inserir coluna à direita", badge: "→", kbd: "Alt ⇧ →", run: () => { addCol(b, t, c); placeCaret(cellAt(t, r, c + 1), "all"); } },
        Object.assign(al("Alinhar à esquerda", "⇤", "left"), { sep: true }),
        al("Centralizar", "↔", "center"),
        al("Alinhar à direita", "⇥", "right"),
      ];
      if (c > 0) items.push({ label: "Mover para a esquerda", badge: "⇠", sep: true, run: () => moveCol(b, t, c, -1, r) });
      if (c < n - 1) items.push({ label: "Mover para a direita", badge: "⇢", sep: c === 0, run: () => moveCol(b, t, c, 1, r) });
      if (n > 1) items.push({ label: "Excluir coluna", badge: "✕", danger: true, sep: true, kbd: "Alt ⇧ Del", run: () => delCol(b, t, c, r) });
      tableMenu(b, anchor, "col", items);
    }
    function tableCtl(b, btn) {
      const t = tableOf(b);
      if (!t) return;
      const k = btn.dataset.tc;
      if (/^add/.test(k)) closeMenu();
      if (k === "addrow") { const n = t.rows.length; addRow(b, t, n - 1); placeCaret(cellAt(t, n, b.tc ? b.tc.c : 0), 0); }
      else if (k === "addcol") { const n = t.rows[0].cells.length; addCol(b, t, n - 1); placeCaret(cellAt(t, 0, n), "all"); }
      else if (menu && menu.tbl === b && menu.kind === k) closeMenu();     // clicar de novo na alça fecha o menu
      else { (k === "row" ? rowMenu : colMenu)(b, btn); if (menu) menu.kind = k; }
    }
    function tableKey(e, b) {
      const cell = e.target.closest && e.target.closest("td, th");
      if (!cell) return;
      const { table, r, c } = cellPos(cell), mod = e.ctrlKey || e.metaKey;
      const cols = table.rows[0].cells.length, i = M.blocks.indexOf(b);
      if (e.key === "Escape") { e.preventDefault(); leave(cell); return; }
      if (mod && (e.key === "k" || e.key === "K")) { e.preventDefault(); showBar(true); return; }
      // Alt Shift + seta cria linha ou coluna daquele lado; Alt Shift Backspace/Delete apaga a linha/coluna
      if (e.altKey && e.shiftKey && !mod) {
        const k = e.key, run = {
          ArrowDown: () => { addRow(b, table, r); placeCaret(cellAt(table, r + 1, c), 0); },
          ArrowUp: () => { if (r > 0) { addRow(b, table, r - 1); placeCaret(cellAt(table, r, c), 0); } },
          ArrowRight: () => { addCol(b, table, c); placeCaret(cellAt(table, r, c + 1), "all"); },
          ArrowLeft: () => { addCol(b, table, c - 1); placeCaret(cellAt(table, r, c), "all"); },
          Backspace: () => delRow(b, table, r, c),
          Delete: () => delCol(b, table, c, r),
        }[k];
        if (run) { e.preventDefault(); closeMenu(); run(); return; }
      }
      if (e.key === "Tab") {
        e.preventDefault();
        let nr = r, nc = c + (e.shiftKey ? -1 : 1);
        if (nc >= cols) { nc = 0; nr++; }
        if (nc < 0) { nc = cols - 1; nr--; }
        if (nr < 0) return;
        if (nr >= table.rows.length) addRow(b, table, table.rows.length - 1);
        placeCaret(cellAt(table, nr, nc), "all");
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (r + 1 >= table.rows.length) addRow(b, table, r);
        placeCaret(cellAt(table, r + 1, c), "end");
        return;
      }
      const up = e.key === "ArrowUp", down = e.key === "ArrowDown";
      if ((up || down) && !e.shiftKey && !mod && lineEdge(cell, up)) {
        e.preventDefault();
        const to = cellAt(table, r + (up ? -1 : 1), c);
        if (to) placeCaret(to, "end");
        else focusBlock(up ? prevEditable(i) : nextEditable(i), up ? "end" : 0);
      }
    }

    function onPaste(e) {
      const b = blockOf(e.target);
      if (!b || (b.mode !== "rich" && b.mode !== "table")) return;
      e.preventDefault();
      const t = ((e.clipboardData && e.clipboardData.getData("text/plain")) || "").replace(/\r\n?/g, "\n");
      if (b.mode === "table" || !t.includes("\n")) { document.execCommand("insertText", false, b.mode === "table" ? t.replace(/\s*\n\s*/g, " ") : t); return; }
      // várias linhas: entra como Markdown, no ponto do cursor (uma marca no texto diz onde)
      const host = hostOf(b);
      document.execCommand("insertText", false, MARKER);
      const md = ser(b, false), at = md.indexOf(MARKER);
      if (at < 0) return;
      b.core = (md.slice(0, at) + t + md.slice(at + 1)).replace(/\s+$/, "");
      b.draft = false;
      structural({ i: liveIndex(M.blocks.indexOf(b)), at: "end" });
    }

    /* ---------------- campo de edição no lugar do bloco ----------------
     * Fórmulas e diagramas editam só o conteúdo (sem $$ nem as cercas ```), com a prévia ao vivo logo abaixo;
     * os outros blocos editam o próprio Markdown. O campo fecha com Esc, Ctrl Enter ou um clique fora do
     * bloco: não com o "blur", que também dispara quando a janela perde o foco. */
    function innerOf(b) {
      let m = /^( {0,3})(\$\$|\\\[)([\s\S]*?)(\$\$|\\\])[ \t]*$/.exec(b.core);
      if (b.type === "mathBlock" && m) {
        const multi = m[3].startsWith("\n");
        const text = multi ? m[3].replace(/^\n/, "").replace(/\n[ \t]*$/, "") : m[3].trim();
        return { label: "Fórmula (LaTeX)", text, build: (t) => m[1] + m[2] + (multi || t.includes("\n") ? "\n" + t + "\n" : t) + m[4] };
      }
      m = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?\n)?(\1[`~]*)[ \t]*$/.exec(b.core);
      const lang = m ? (m[2].trim().split(/\s+/)[0] || "").toLowerCase() : "";
      if (b.type === "code" && m && NOT_CODE.test(lang)) {
        const label = lang === "math" ? "Fórmula (LaTeX)" : /^(dot|graphviz|gv)$/.test(lang) ? "Diagrama Graphviz" : "Diagrama Mermaid";
        return { label, text: (m[3] || "").replace(/\n$/, ""), build: (t) => `${m[1]}${m[2]}\n${t}${t ? "\n" : ""}${m[4]}` };
      }
      return null;
    }
    function openSource(i, at) {
      const b = M.blocks[i];
      if (!b || !b.el || srcOpen === b) return;
      if (srcOpen) closeSource();
      closeMenu(); hideBar(); closeAtom(true);
      srcOpen = b;
      const inner = innerOf(b);
      const ta = document.createElement("textarea");
      ta.className = "vb-src-ed" + (inner ? " vb-inner" : ""); ta.spellcheck = false;
      ta.value = inner ? inner.text : b.core;
      b.ta = ta;
      b.el.classList.add("vb-editing");
      b.el.removeAttribute("title");
      const h0 = b.el.getBoundingClientRect().height;
      const after = new Map();
      for (let n = b.el.nextElementSibling; n; n = n.nextElementSibling) after.set(n, topIn(n));
      b.el.replaceChildren(ta);
      if (inner) {
        const label = document.createElement("div");
        label.className = "vb-src-label";
        label.textContent = tr(inner.label);
        b.el.prepend(label);
      }
      // prévia ao vivo logo abaixo (fórmulas, diagramas, avisos…); some quando o campo fecha
      let prev = null, prevT = 0;
      if (ctx.preview && b.type !== "frontmatter" && b.type !== "def") {
        prev = document.createElement("div");
        prev.className = "vb-src-prev";
        prev.dataset.label = tr("Prévia");
        b.el.appendChild(prev);
        ctx.preview(prev, b.core);
      }
      const size = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 2 + "px"; };
      size();
      if (!still()) {                        // o campo cresce do tamanho do bloco desenhado até o do texto
        const h1 = ta.getBoundingClientRect().height;
        ta.animate([{ height: Math.max(24, h0) + "px", opacity: 0.4 }, { height: h1 + "px", opacity: 1 }], { duration: 240, easing: EASE });
        for (const [n, t] of after) slide(n, t - topIn(n) + (h1 - Math.max(24, h0)));
      }
      ta.focus({ preventScroll: true });
      const p = inner || at == null ? ta.value.length : Math.max(0, Math.min(at, ta.value.length));
      ta.setSelectionRange(p, p);
      b.el.scrollIntoView({ block: "nearest" });
      ta.addEventListener("input", () => {
        size();
        b.core = inner ? inner.build(ta.value.replace(/\s+$/, "")) : ta.value.replace(/\s+$/, "");
        commit(false);
        if (prev) { clearTimeout(prevT); prevT = setTimeout(() => ctx.preview(prev, b.core), 220); }
      });
      ta.addEventListener("keydown", (e) => {
        const mod = e.ctrlKey || e.metaKey;
        e.stopPropagation();                   // o teclado do documento (fila, atalhos) não mexe aqui
        if (e.key === "Escape" || (e.key === "Enter" && mod)) { e.preventDefault(); closeSource(); }
        else if (e.key === "Tab") { e.preventDefault(); document.execCommand("insertText", false, "  "); }
      });
    }
    /* fecha o campo e desenha o bloco de novo; o redesenho espera o clique terminar de mover o cursor */
    function closeSource() {
      const b = srcOpen;
      if (!b) return;
      srcOpen = null;
      pending = srcNext; srcNext = null;
      snapshot(false);
      if (snap) for (const o of snap.list) if (o.core === b.orig) o.core = b.core;   // o mesmo bloco, com o texto novo
      if (b.ta && document.activeElement === b.ta) b.ta.blur();
      setTimeout(() => ctx.redraw());
    }
    function openSourceAt(b, raw) {
      const k = b.core.indexOf(raw);
      openSource(M.blocks.indexOf(b), k < 0 ? null : k);
    }

    /* ---------------- átomos: fórmula no meio do texto, [[link]], citação… ----------------
     * Clique duplo abre um balão só com o conteúdo (a fórmula sem os $), com prévia; Enter aplica. */
    let atomBox = null;
    function openAtom(b, atom) {
      closeAtom(true); closeMenu(); hideBar();
      const raw = decodeURIComponent(atom.dataset.md);
      const m = /^(\$\$?|\\\(|\\\[)([\s\S]+?)(\$\$?|\\\)|\\\])$/.exec(raw);
      const math = !!m && raw.length > 2;
      const box = document.createElement("div");
      box.id = "vb-atom"; box.className = "glass-card";
      box.innerHTML = `<div class="vb-src-label">${esc(tr(math ? "Fórmula (LaTeX)" : "Markdown"))}</div>` +
        `<textarea rows="1" spellcheck="false"></textarea>` + (math ? '<div class="vb-atom-prev"></div>' : "") +
        `<div class="vb-atom-hint">${esc(tr("Enter aplica · Esc cancela"))}</div>`;
      document.body.appendChild(box);
      const ta = box.querySelector("textarea"), prev = box.querySelector(".vb-atom-prev");
      ta.value = math ? m[2] : raw;
      const size = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 2 + "px"; };
      const paint = () => { if (prev) ctx.preview(prev, "$$\n" + (ta.value.trim() || "\;") + "\n$$"); };
      const place = () => {
        const r = atom.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
        box.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
        box.style.top = (r.bottom + 8 + h > innerHeight - 8 ? Math.max(8, r.top - h - 8) : r.bottom + 8) + "px";
      };
      size(); paint(); place();
      ta.focus(); ta.select();
      let pt = 0;
      ta.addEventListener("input", () => { size(); place(); clearTimeout(pt); pt = setTimeout(() => { paint(); setTimeout(place, 60); }, 180); });
      const apply = () => {
        const v = ta.value.trim();
        const next = !v ? "" : math ? m[1] + v + m[3] : v;
        closeAtom(true);
        if (next === raw || !M || !atom.isConnected) return;
        atom.dataset.md = encodeURIComponent(next);
        const i = M.blocks.indexOf(b);
        if (b.mode === "table") b.core = serializeTable(tableOf(b));
        else b.core = ser(b, false).replace(/\s+$/, "");
        structural({ i: liveIndex(i), at: "end" });
      };
      ta.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); apply(); }
        else if (e.key === "Escape") { e.preventDefault(); closeAtom(true); const h = editableOf(atom); if (h) h.focus({ preventScroll: true }); }
      });
      atomBox = { el: box, apply };
    }
    function closeAtom(silent) {
      if (!atomBox) return;
      const a = atomBox;
      atomBox = null;
      if (!silent) a.apply();
      a.el.remove();
    }

    /* ---------------- menu do / e das opções do bloco ---------------- */
    const BLOCKS = [
      { id: "p", label: "Texto", badge: "T", md: "", k: "text texto paragrafo paragraph" },
      { id: "h1", label: "Título 1", badge: "H1", md: "# ", k: "h1 titulo heading" },
      { id: "h2", label: "Título 2", badge: "H2", md: "## ", k: "h2 titulo heading subtitulo" },
      { id: "h3", label: "Título 3", badge: "H3", md: "### ", k: "h3 titulo heading" },
      { id: "ul", label: "Lista", badge: "•", md: "-", k: "lista list bullet marcadores" },
      { id: "ol", label: "Lista numerada", badge: "1.", md: "1. ", k: "lista numerada numbered ordered" },
      { id: "task", label: "Lista de tarefas", badge: "☐", md: "- [ ] ", k: "tarefas todo checklist tasks" },
      { id: "quote", label: "Citação", badge: "❝", md: "> ", src: 2, k: "citacao quote blockquote" },
      { id: "callout", label: "Aviso", badge: "!", md: "> [!note]\n> ", src: 12, k: "aviso callout nota note alerta" },
      { id: "table", label: "Tabela", badge: "▦", cell: [0, 0], k: "tabela table",
        md: () => `| ${tr("Coluna 1")} | ${tr("Coluna 2")} |\n| --- | --- |\n|  |  |` },
      { id: "code", label: "Código", badge: "</>", md: "```\n\n```", src: 4, k: "codigo code" },
      { id: "math", label: "Fórmula", badge: "∑", md: "$$\n\n$$", src: 3, k: "formula equacao math latex" },
      { id: "mermaid", label: "Diagrama", badge: "◇", md: "```mermaid\nflowchart LR\n  A --> B\n```", src: 25, k: "diagrama diagram mermaid fluxograma flowchart" },
      { id: "hr", label: "Divisória", badge: "—", md: "---", k: "divisoria divider linha hr separador" },
    ];
    const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    function popMenu(items, anchor, slash, i) {
      closeMenu();
      const el = document.createElement("div");
      el.id = "vb-menu"; el.className = "glass-card";
      document.body.appendChild(el);
      menu = { el, items, all: items, sel: 0, slash, i, t0: performance.now() };
      renderMenu();
      const r = anchor.getBoundingClientRect();
      const h = el.offsetHeight, w = el.offsetWidth;
      const top = r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6;
      el.style.top = top + "px";
      el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
      el.addEventListener("mousedown", (e) => e.preventDefault());
      el.addEventListener("click", (e) => {
        const it = e.target.closest("[data-mi]");
        if (it) choose(menu.items[+it.dataset.mi]);
      });
    }
    function renderMenu() {
      const { el, items, sel } = menu;
      el.innerHTML = items.length
        ? items.map((it, k) => (it.sep ? '<hr class="vb-sep">' : "") + `<button data-mi="${k}" class="${k === sel ? "on" : ""}"${it.danger ? ' data-danger=""' : ""}><span class="vb-badge">${esc(it.badge)}</span>${esc(tr(it.label))}${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ""}</button>`).join("")
        : `<div class="vb-none">${esc(tr("Nenhum bloco com esse nome"))}</div>`;
      const cur = el.querySelector(".on");
      if (cur) cur.scrollIntoView({ block: "nearest" });
    }
    function filterMenu(q) {
      const f = fold(q);
      menu.items = menu.all.filter((it) => !f || fold(tr(it.label)).includes(f) || fold(it.label).includes(f) || (it.k || "").includes(f));
      menu.sel = 0;
      renderMenu();
    }
    function closeMenu() { if (menu) { if (menu.off) menu.off(); menu.el.remove(); menu = null; } }
    function menuKey(e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = menu.items.length;
        if (n) menu.sel = (menu.sel + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
        renderMenu();
        return true;
      }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); if (menu.items[menu.sel]) choose(menu.items[menu.sel]); else closeMenu(); return true; }
      if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation();
        const b = M && M.blocks[menu.i];
        if (b) b.slashOff = true;
        closeMenu();
        return true;
      }
      return false;
    }
    function openSlash(i, fromButton) {
      const host = hostOf(M.blocks[i]);
      if (!host) return;
      let anchor = host;
      const s = getSelection();
      if (s.rangeCount) { const r = s.getRangeAt(0).getBoundingClientRect(); if (r.width || r.height) anchor = { getBoundingClientRect: () => r }; }
      popMenu(BLOCKS, anchor, true, i);
      menu.fromButton = fromButton;
    }
    function choose(it) {
      const m = menu;
      closeMenu();
      if (it.run) return it.run();
      const b = M.blocks[m.i];
      if (!b) return;
      const host = hostOf(b), i = M.blocks.indexOf(b);
      if (it.id === "p") {
        if (host) { host.textContent = ""; markEmpty(host); placeCaret(host, 0); }
        b.core = ""; commit(false);
        return;
      }
      if (it.id === "ol" && host && host.tagName === "P") {   // vira lista quando a pessoa digitar o item
        host.textContent = "1." + NBSP; markEmpty(host); placeCaret(host, "end");
        b.core = "1. "; b.draft = false; commit(false);
        return;
      }
      b.core = typeof it.md === "function" ? it.md() : it.md;
      b.draft = false; b.type = "paragraph";
      if (it.id === "hr") return structural({ draftAfter: liveIndex(i) });
      if (it.cell) return structural({ i: liveIndex(i), cell: it.cell, at: "all" });
      structural(it.src != null ? { i: liveIndex(i), src: it.src } : { i: liveIndex(i), at: "end" });
    }
    function blockMenu(i, anchor) {
      const b = M.blocks[i];
      const items = [];
      if (b.mode === "table") {
        const t = tableOf(b), cell = b.cell && t.contains(b.cell) ? b.cell : cellAt(t, t.rows.length - 1, 0);
        const { r, c } = cellPos(cell);
        items.push(
          { label: "Adicionar linha", badge: "+≡", kbd: "Alt ⇧ ↓", run: () => { addRow(b, t, r); placeCaret(cellAt(t, r + 1, c), 0); } },
          { label: "Adicionar coluna", badge: "+‖", kbd: "Alt ⇧ →", run: () => { addCol(b, t, c); placeCaret(cellAt(t, r, c + 1), "all"); } },
        );
        if (r > 0) items.push({ label: "Excluir linha", badge: "−≡", kbd: "Alt ⇧ ⌫", run: () => delRow(b, t, r, c) });
        if (t.rows[0].cells.length > 1) items.push({ label: "Excluir coluna", badge: "−‖", kbd: "Alt ⇧ Del", run: () => delCol(b, t, c, r) });
      }
      items.push(
        { label: "Editar o Markdown do bloco", badge: "M↓", sep: items.length > 0, run: () => openSource(M.blocks.indexOf(b)) },
        { label: "Duplicar", badge: "⧉", run: () => { const k = M.blocks.indexOf(b); insertAfter(k, { core: b.core, type: b.type }); structural({ i: liveIndex(k) + 1, at: "end" }); } },
        { label: "Excluir", badge: "✕", danger: true, run: () => outro(b.el, () => { b.core = ""; structural(null); }) },
      );
      popMenu(b.core ? items : items.slice(-1), anchor, false, i);
    }

    /* ---------------- barra de formatação ---------------- */
    function showBar(link) {
      const s = getSelection();
      if (!s.rangeCount) return hideBar();
      const host = editableOf(s.anchorNode);
      if (!host || (s.isCollapsed && !link)) return hideBar();
      if (!bar) {
        bar = document.createElement("div");
        bar.id = "vb-bar"; bar.className = "glass-pill";
        document.body.appendChild(bar);
        bar.addEventListener("mousedown", (e) => { if (!e.target.closest("input")) e.preventDefault(); });
        bar.addEventListener("click", (e) => { const x = e.target.closest("[data-fmt]"); if (x) format(x.dataset.fmt); });
      }
      bar.range = s.getRangeAt(0).cloneRange();
      bar.host = host;
      const B = (f, label, title) => `<button data-fmt="${f}" title="${esc(tr(title))}">${label}</button>`;
      bar.innerHTML = link
        ? `<input type="url" placeholder="${esc(tr("Endereço do link"))}" spellcheck="false">`
        : B("bold", "<b>B</b>", "Negrito (Ctrl B)") + B("italic", "<i>I</i>", "Itálico (Ctrl I)") +
          B("strike", "<s>S</s>", "Riscado") + B("code", "<code>&lt;/&gt;</code>", "Código no texto") + B("link", ctx.icon("external"), "Link (Ctrl K)");
      bar.hidden = false;
      const r = bar.range.getBoundingClientRect(), w = bar.offsetWidth;
      bar.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + "px";
      bar.style.top = Math.max(8, r.top - bar.offsetHeight - 8) + "px";
      if (link) {
        const inp = bar.querySelector("input");
        const a = editableOf(s.anchorNode) && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest("a");
        if (a) inp.value = a.getAttribute("href") || "";
        inp.focus(); inp.select();
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back(); hideBar(); }
          if (e.key !== "Enter") return;
          e.preventDefault();
          const url = inp.value.trim();
          back();
          if (url && getSelection().isCollapsed && !a) {             // sem texto selecionado: o próprio endereço vira o texto
            document.execCommand("insertHTML", false, `<a href="${esc(url)}">${esc(url)}</a>`);
          } else if (url) document.execCommand("createLink", false, url);
          else if (a) document.execCommand("unlink");
          hideBar();
        });
      }
    }
    function back() {
      if (!bar || !bar.range) return;
      bar.host.focus({ preventScroll: true });
      const s = getSelection(); s.removeAllRanges(); s.addRange(bar.range);
    }
    function hideBar() { if (bar) bar.hidden = true; }
    function format(f) {
      if (f === "link") return showBar(true);
      back();
      if (f === "bold") document.execCommand("bold");
      else if (f === "italic") document.execCommand("italic");
      else if (f === "strike") document.execCommand("strikeThrough");
      else if (f === "code") {
        const s = getSelection(), r = s.getRangeAt(0), t = r.toString();
        if (!t) return;
        const code = document.createElement("code");
        code.textContent = t;
        r.deleteContents(); r.insertNode(code);
        r.setStartAfter(code); r.collapse(true); s.removeAllRanges(); s.addRange(r);
        bar.host.dispatchEvent(new Event("input", { bubbles: true }));
      }
      setTimeout(() => showBar(false));
    }

    /* ---------------- arrastar para mover ---------------- */
    function startDrag(e, b, btn) {
      const y0 = e.clientY;
      let moving = false, target = null;
      try { btn.setPointerCapture(e.pointerId); } catch (_) { /* evento sintético */ }
      const move = (ev) => {
        if (!moving && Math.abs(ev.clientY - y0) < 5) return;
        if (!moving) { moving = true; b.el.classList.add("vb-dragging"); closeMenu(); hideBar(); }
        const live = M.blocks.filter((x) => x.el && x.core !== "");
        target = live.length;
        for (let k = 0; k < live.length; k++) {
          const r = live[k].el.getBoundingClientRect();
          if (ev.clientY < r.top + r.height / 2) { target = k; break; }
        }
        if (!drop) { drop = document.createElement("div"); drop.id = "vb-drop"; document.body.appendChild(drop); }
        const ref = live[Math.min(target, live.length - 1)].el.getBoundingClientRect();
        const docR = doc.getBoundingClientRect();
        drop.style.cssText = `top:${(target < live.length ? ref.top - 4 : ref.bottom + 2)}px;left:${docR.left + 40}px;width:${docR.width - 80}px`;
        drop.hidden = false;
        // perto da borda, a página rola sozinha
        const sc = doc.parentElement, sr = sc.getBoundingClientRect();
        if (ev.clientY < sr.top + 40) sc.scrollTop -= 12; else if (ev.clientY > sr.bottom - 40) sc.scrollTop += 12;
      };
      const up = () => {
        btn.removeEventListener("pointermove", move);
        btn.removeEventListener("pointerup", up);
        btn.removeEventListener("pointercancel", up);
        if (drop) drop.hidden = true;
        b.el.classList.remove("vb-dragging");
        if (!moving) { blockMenu(M.blocks.indexOf(b), btn); return; }
        const live = M.blocks.filter((x) => x.el && x.core !== "");
        const from = live.indexOf(b);
        if (target == null || target === from || target === from + 1) return;
        const core = b.core, type = b.type;
        const ref = live[target - 1];          // vai para depois deste (ou para o começo)
        b.core = "";
        let k;
        if (ref) { const ri = M.blocks.indexOf(ref); insertAfter(ri, { core, type }); k = liveIndex(ri + 1); }
        else { M.blocks.unshift({ core, type, tail: "\n\n" }); k = 0; }
        structural({ i: k, at: "end" });
      };
      btn.addEventListener("pointermove", move);
      btn.addEventListener("pointerup", up);
      btn.addEventListener("pointercancel", up);
    }

    /* ---------------- eventos ----------------
     * um erro no meio de uma edição não pode deixar o documento num estado estranho: redesenha a partir do texto */
    const safe = (fn) => (e) => {
      if (!on) return;
      try { fn(e); } catch (err) {
        console.error(err);
        ctx.toast(tr("Algo deu errado na edição; o documento foi desenhado de novo."));
        pending = null; ctx.redraw();
      }
    };
    doc.addEventListener("beforeinput", (e) => {
      if (!on || !busy || e.isComposing) return;
      if (/^insert(Text|ReplacementText|FromPaste)$/.test(e.inputType) && e.data) { e.preventDefault(); queue.push({ text: e.data }); }
    });
    doc.addEventListener("input", safe(onInput));
    doc.addEventListener("keydown", safe(onKey));
    doc.addEventListener("paste", safe(onPaste));
    doc.addEventListener("focusin", (e) => {
      if (!on) return;
      const b = blockOf(e.target);
      if (b && b.mode === "table" && /^T[DH]$/.test(e.target.tagName)) { b.cell = e.target; if (!(menu && menu.tbl === b)) placeCtl(b, e.target); }
    });
    /* as alças da tabela seguem o mouse; com o menu aberto ficam paradas na linha/coluna dele */
    let hl = null;
    doc.addEventListener("mouseover", (e) => {
      if (!on) return;
      const b = blockOf(e.target);
      if (!b || b.mode !== "table") return;
      const g = e.target.closest(".vb-tctl button");
      if (hl) { hl.off(); hl = null; }
      if (g && (g.dataset.tc === "row" || g.dataset.tc === "col")) { if (b.tc) hl = mark(b, g.dataset.tc, g.dataset.tc === "row" ? b.tc.r : b.tc.c, "vb-thl"); return; }
      if (g || (menu && menu.tbl === b)) return;
      const cell = e.target.closest("td, th");
      placeCtl(b, cell && tableOf(b).contains(cell) ? cell : null);
    });
    doc.addEventListener("pointerdown", safe((e) => {
      if (e.target.closest(".vb-tctl button")) { e.preventDefault(); return; }   // a célula não perde o cursor
      const btn = e.target.closest(".vb-handle button");
      if (!btn) return;
      e.preventDefault();
      const b = blockOf(btn);
      if (b && btn.dataset.vh === "grip" && e.button === 0) startDrag(e, b, btn);
    }));
    doc.addEventListener("click", safe((e) => {
      const btn = e.target.closest(".vb-handle button");
      const b = blockOf(e.target);
      const tc = e.target.closest(".vb-tctl button");
      if (tc) { e.preventDefault(); if (b && b.mode === "table") tableCtl(b, tc); return; }
      if (btn) {
        e.preventDefault();
        if (btn.dataset.vh === "add" && b) {
          const nb = insertDraft(M.blocks.indexOf(b));
          openSlash(M.blocks.indexOf(nb), true);
        }
        return;
      }
      if (!b) {                                 // clique no espaço livre abaixo do texto: um bloco novo no fim
        if (e.target !== doc) return;
        const last = M.blocks[M.blocks.length - 1];
        if (last && last.el && e.clientY < last.el.getBoundingClientRect().bottom) return;
        if (last && last.draft) { placeCaret(hostOf(last), 0); return; }
        insertDraft(M.blocks.length - 1);
        return;
      }
      const a = e.target.closest("a[href]");
      if (a && (b.mode === "rich" || b.mode === "table") && !(e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); return; }
      const box = e.target.closest("input[type=checkbox]");
      if (box && b.mode === "rich") { setTimeout(() => hostOf(b) && onInput({ target: hostOf(b) })); return; }
    }), true);
    doc.addEventListener("dblclick", safe((e) => {
      const b = blockOf(e.target);
      if (!b || e.target.closest("[data-blk], .vb-handle")) return;
      const atom = e.target.closest("[data-md]");
      if (atom && (b.mode === "rich" || b.mode === "table")) { openAtom(b, atom); return; }
      if (b.mode === "src") {
        if (!e.target.closest("a, summary, button, .tbl-tex")) openSource(M.blocks.indexOf(b));
      }
    }));
    document.addEventListener("selectionchange", () => {
      if (!on || (bar && !bar.hidden && bar.querySelector("input") === document.activeElement)) return;
      const s = getSelection();
      if (s.isCollapsed) { hideBar(); return; }
      clearTimeout(showBar.t);
      showBar.t = setTimeout(() => showBar(false), 120);
    });
    document.addEventListener("mousedown", (e) => {
      if (menu && !menu.el.contains(e.target) && !(menu.tbl && e.target.closest && e.target.closest(".vb-tctl button"))) closeMenu();
      if (atomBox && !atomBox.el.contains(e.target)) closeAtom(false);   // clicar fora aplica
      // clique fora do bloco aberto: fecha o campo; se o clique foi em outro bloco de Markdown, ele abre depois
      if (!srcOpen || !on || srcOpen.el.contains(e.target)) return;
      const b = blockOf(e.target);
      srcNext = b && b !== srcOpen && b.mode === "src" && b.core ? { i: liveIndex(M.blocks.indexOf(b)), open: true } : null;
      closeSource();
    }, true);
    document.addEventListener("focusin", (e) => {      // Tab ou atalho levou o foco para outro lugar do documento
      if (on && srcOpen && doc.contains(e.target) && !srcOpen.el.contains(e.target)) closeSource();
    });
    addEventListener("resize", () => {
      closeMenu(); hideBar(); closeAtom(true);
      if (M) for (const b of M.blocks) if (b.mode === "table" && b.el && b.el.isConnected) placeCtl(b, null);
    });
    doc.parentElement.addEventListener("scroll", () => {
      if (menu && performance.now() - menu.t0 > 400) closeMenu();
      hideBar();
    }, { passive: true });

    return {
      html, attach, detach, playFx,
      animateNext: () => { if (on) snapshot(true); },   // desfazer/refazer: o próximo desenho anima
      get on() { return on; },
    };
  }

  window.MiranteVisual = { create, EN };
})();
