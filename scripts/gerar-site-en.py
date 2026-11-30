#!/usr/bin/env python3
"""Gera a versão em inglês do site (docs/en/) a partir das páginas em português de docs/.

As páginas têm os textos nos dois idiomas; aqui só mudam o idioma padrão, os metadados, os nomes das
páginas e os caminhos. Rode depois de editar qualquer página:  python3 scripts/gerar-site-en.py
"""
import re
import sys
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "docs"
URL = "https://joseribamar21.github.io/mirante_md_mmd/"

# página em português → página em inglês, com o título e as descrições em inglês
PAGINAS = {
    "index.html": {
        "en": "index.html",
        "title": "Mirante — free Markdown, Mermaid and Graphviz viewer and editor",
        "desc": "Mirante is a free Markdown, LaTeX, Mermaid (flowcharts, mind maps) and Graphviz viewer and editor for Windows, macOS and Linux, with live editing and automatic reload.",
        "og_title": "Mirante — Markdown, Mermaid and Graphviz viewer and editor",
        "og_desc": "Free Markdown, mind map and diagram viewer and editor for Windows, macOS and Linux.",
    },
    "recursos.html": {
        "en": "features.html",
        "title": "Features — Mirante",
        "desc": "Everything Mirante does: in-document editing, a live editor, mind maps, presentation mode, Typst, Word and LaTeX export, ABNT citations, Obsidian notes and AI-made study material.",
        "og_title": "Features — Mirante",
        "og_desc": "Live editor, mind maps, presentations, Typst, Word, LaTeX and ABNT: everything Mirante does.",
    },
    "novidades.html": {
        "en": "whats-new.html",
        "title": "What's new — Mirante",
        "desc": "What's new in Mirante: editing right in the document, editable tables, presentation mode, Typst, Word, ABNT and the history of every version.",
        "og_title": "What's new — Mirante",
        "og_desc": "Editing right in the document and everything that arrived in each Mirante version.",
    },
    "formatos.html": {
        "en": "formats.html",
        "title": "Supported formats — Mirante",
        "desc": "The files Mirante opens (Markdown, Mermaid, Graphviz, LaTeX, Typst, BibTeX and plain text) and the formats it exports to (PDF, Word, LaTeX, ABNT and SVG).",
        "og_title": "Supported formats — Mirante",
        "og_desc": "Markdown, Mermaid, Graphviz, LaTeX, Typst and BibTeX: what Mirante opens and where it exports to.",
    },
    "baixar.html": {
        "en": "download.html",
        "title": "Download — Mirante",
        "desc": "Download Mirante for free for Windows 10 and 11, Ubuntu and Debian, and macOS (Apple Silicon and Intel). Installer, .deb package and .dmg.",
        "og_title": "Download — Mirante",
        "og_desc": "Mirante, free for Windows, Linux and macOS.",
    },
}

# só na página inicial (dados estruturados)
TROCAS_INICIO = [
    (
        '"description": "Visualizador e editor grátis de Markdown, diagramas Mermaid e Graphviz e mapas mentais, com edição ao vivo."',
        '"description": "Free Markdown, Mermaid, Graphviz and mind map viewer and editor, with live editing."',
    ),
    (f'"url": "{URL}",', f'"url": "{URL}en/",'),
    ('"priceCurrency": "BRL"', '"priceCurrency": "USD"'),
]


def url_pt(pt: str) -> str:
    return URL if pt == "index.html" else URL + pt


def url_en(pt: str) -> str:
    en = PAGINAS[pt]["en"]
    return URL + "en/" if en == "index.html" else URL + "en/" + en


def trocar(html: str, padrao: str, novo: str, origem: str, obrigatorio: bool = True) -> str:
    out, n = re.subn(padrao, lambda _m: novo, html, count=1)
    if obrigatorio and n != 1:
        raise SystemExit(f"não achei em docs/{origem}: {padrao}")
    return out


def gerar(pt: str) -> None:
    p = PAGINAS[pt]
    html = (DOCS / pt).read_text(encoding="utf-8")
    html = trocar(html, r'<html lang="pt-BR" data-lang="pt">', '<html lang="en" data-lang="en">', pt)
    html = trocar(html, r"<title>.*?</title>", f"<title>{p['title']}</title>", pt)
    html = trocar(html, r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{p["desc"]}">', pt)
    html = trocar(html, r'<meta property="og:title" content="[^"]*">', f'<meta property="og:title" content="{p["og_title"]}">', pt)
    html = trocar(html, r'<meta property="og:description" content="[^"]*">', f'<meta property="og:description" content="{p["og_desc"]}">', pt)
    html = trocar(html, r'<link rel="canonical" href="[^"]*">', f'<link rel="canonical" href="{url_en(pt)}">', pt)
    html = trocar(html, r'<meta property="og:url" content="[^"]*">', f'<meta property="og:url" content="{url_en(pt)}">', pt)
    html = trocar(html, r'<meta property="og:locale" content="pt_BR">', '<meta property="og:locale" content="en_US">', pt)
    html = trocar(html, r'<meta property="og:locale:alternate" content="en_US">', '<meta property="og:locale:alternate" content="pt_BR">', pt, False)
    volta = "../" if pt == "index.html" else "../" + pt
    html = trocar(html, r'<a class="pill-btn" id="lang-link" href="[^"]*" hreflang="en" title="English">EN</a>',
                  f'<a class="pill-btn" id="lang-link" href="{volta}" hreflang="pt-BR" title="Português">PT</a>', pt)
    if pt == "index.html":
        for old, new in TROCAS_INICIO:
            if html.count(old) != 1:
                raise SystemExit(f"não achei (ou achei mais de uma vez) em docs/{pt}:\n  {old[:90]}")
            html = html.replace(old, new)
    # links entre as páginas: os nomes mudam no inglês
    for outra, q in PAGINAS.items():
        if outra != "index.html":
            html = re.sub(rf'href="{re.escape(outra)}(#[^"]*)?"', lambda m, e=q["en"]: f'href="{e}{m.group(1) or ""}"', html)
    # arquivos da pasta docs/ ficam um nível acima
    html = re.sub(r'\b(href|src|poster)="(assets|capturas|loja|ia)/', r'\1="../\2/', html)
    html = html.replace('href="privacidade.html"', 'href="../privacidade.html"')
    aviso = f"<!-- Gerado por scripts/gerar-site-en.py a partir de docs/{pt}: edite lá e rode o script. -->\n"
    out = DOCS / "en" / p["en"]
    out.parent.mkdir(exist_ok=True)
    out.write_text(html.replace("<!doctype html>\n", "<!doctype html>\n" + aviso, 1), encoding="utf-8")
    print(f"gerado {out.relative_to(DOCS.parent)}")


def main() -> int:
    for pt in PAGINAS:
        gerar(pt)
    return 0


if __name__ == "__main__":
    sys.exit(main())
