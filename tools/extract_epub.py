from __future__ import annotations

import base64
import html
import json
import re
import shutil
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET
from zipfile import ZipFile


EPUB_PATH = Path(
    "/Volumes/Seagate Backup Plus/00 LIBRI /PIETRO FALSETTI FORNACE ROMANZO 2024/"
    "2. FORNACE nonno Francesco EPUB/La fornace di nonno Francesco v2.epub"
)
ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT
DATA = PUBLIC / "data"
ASSETS = PUBLIC / "assets"

BOOK_TITLE = "La fornace di nonno Francesco"
BOOK_AUTHOR = "Pietro Falsetti"


@dataclass
class Block:
    tag: str
    ids: list[str]
    text: str


class BlockParser(HTMLParser):
    block_tags = {"p", "h1", "h2", "h3", "h4"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.in_body = False
        self.current: dict[str, Any] | None = None
        self.blocks: list[Block] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr = {k: v for k, v in attrs if v is not None}
        if tag == "body":
            self.in_body = True
        if not self.in_body:
            return
        if tag in self.block_tags:
            self.current = {"tag": tag, "ids": [], "parts": []}
        if self.current is not None and "id" in attr:
            self.current["ids"].append(attr["id"])

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if not self.in_body:
            return
        attr = {k: v for k, v in attrs if v is not None}
        if self.current is not None and "id" in attr:
            self.current["ids"].append(attr["id"])

    def handle_data(self, data: str) -> None:
        if self.in_body and self.current is not None:
            self.current["parts"].append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "body":
            self.in_body = False
        if self.current is not None and tag == self.current["tag"]:
            text = "".join(self.current["parts"]).replace("\xa0", " ")
            text = re.sub(r"[ \t\r\f\v]+", " ", text)
            text = re.sub(r"\n+", "\n", text).strip()
            self.blocks.append(Block(self.current["tag"], self.current["ids"], text))
            self.current = None


def read_xml(zf: ZipFile, name: str) -> ET.Element:
    return ET.fromstring(zf.read(name))


def extract_metadata(zf: ZipFile) -> dict[str, Any]:
    opf = read_xml(zf, "OPS/epb.opf")
    ns = {
        "opf": "http://www.idpf.org/2007/opf",
        "dc": "http://purl.org/dc/elements/1.1/",
    }
    raw_title = opf.findtext(".//dc:title", namespaces=ns) or BOOK_TITLE
    raw_creator = opf.findtext(".//dc:creator", namespaces=ns) or BOOK_AUTHOR
    date = opf.findtext(".//dc:date", namespaces=ns) or "2026"
    language = opf.findtext(".//dc:language", namespaces=ns) or "it"
    subject = opf.findtext(".//dc:subject", namespaces=ns) or "Narrativa e letteratura"
    identifier = opf.findtext(".//dc:identifier", namespaces=ns) or ""
    return {
        "title": BOOK_TITLE,
        "author": BOOK_AUTHOR,
        "sourceTitle": raw_title,
        "sourceCreator": raw_creator,
        "date": date,
        "year": date[:4],
        "language": language,
        "subject": subject,
        "identifier": identifier,
        "description": f"Leggi online {BOOK_TITLE}, racconto di {BOOK_AUTHOR}.",
        "cover": "assets/cover.jpeg",
    }


def extract_toc(zf: ZipFile) -> list[dict[str, str]]:
    root = read_xml(zf, "OPS/toc.xhtml")
    ns = {"x": "http://www.w3.org/1999/xhtml"}
    entries: list[dict[str, str]] = []
    for a in root.findall(".//x:a", ns):
        label = "".join(a.itertext()).strip()
        href = a.attrib.get("href", "")
        if not label or "#" not in href:
            continue
        if re.fullmatch(r"Capitolo\s+\d+", label, re.IGNORECASE):
            entries.append({"number": label, "anchor": href.split("#", 1)[1]})
        elif entries:
            entries[-1]["title"] = label
            entries[-1]["titleAnchor"] = href.split("#", 1)[1]
    return [entry for entry in entries if "title" in entry]


def block_html(block: Block, index: int) -> str:
    escaped = html.escape(block.text, quote=False)
    if not escaped:
        return ""
    element_id = f"p-{index}"
    if block.tag == "h2":
        return f'<h2 id="{element_id}">{escaped}</h2>'
    if block.tag in {"h3", "h4"}:
        return f'<h3 id="{element_id}">{escaped}</h3>'
    return f'<p id="{element_id}">{escaped}</p>'


def extract_chapters(zf: ZipFile, toc: list[dict[str, str]]) -> list[dict[str, Any]]:
    parser = BlockParser()
    parser.feed(zf.read("OPS/chapter-1.xhtml").decode("utf-8"))
    blocks = parser.blocks

    anchor_to_index: dict[str, int] = {}
    for i, block in enumerate(blocks):
        for block_id in block.ids:
            anchor_to_index[block_id] = i

    starts = [anchor_to_index[entry["anchor"]] for entry in toc]
    chapters: list[dict[str, Any]] = []
    total_words = 0
    for i, entry in enumerate(toc):
        start = starts[i]
        end = starts[i + 1] if i + 1 < len(starts) else len(blocks)
        chapter_blocks = blocks[start:end]
        html_blocks = [block_html(block, n) for n, block in enumerate(chapter_blocks)]
        content = "\n".join(item for item in html_blocks if item)
        plain_text = "\n".join(block.text for block in chapter_blocks if block.text)
        words = len(re.findall(r"\w+", plain_text, flags=re.UNICODE))
        total_words += words
        chapters.append(
            {
                "id": f"chapter-{i + 1}",
                "index": i,
                "number": entry["number"],
                "title": entry["title"],
                "anchor": entry["anchor"],
                "titleAnchor": entry["titleAnchor"],
                "wordCount": words,
                "html": content,
                "text": plain_text,
            }
        )

    cumulative = 0
    for chapter in chapters:
        chapter["startPercent"] = round(cumulative / max(total_words, 1) * 100, 2)
        cumulative += chapter["wordCount"]
        chapter["endPercent"] = round(cumulative / max(total_words, 1) * 100, 2)
    return chapters


def write_json(path: Path, data: Any) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def write_embedded_data(book: dict[str, Any], toc: list[dict[str, Any]], chapters: list[dict[str, Any]]) -> None:
    payload = {
        "book": book,
        "toc": toc,
        "chapters": {chapter["id"]: chapter for chapter in chapters},
        "searchIndex": [{k: c[k] for k in ("id", "index", "number", "title", "text")} for c in chapters],
    }
    script = "window.__FORNACE_DATA__ = "
    script += json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    script += ";\n"
    (DATA / "app-data.js").write_text(script, encoding="utf-8")


def write_icons() -> None:
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="96" fill="#f7f0df"/>
<rect x="128" y="80" width="256" height="352" rx="18" fill="#7f351f"/>
<rect x="154" y="108" width="204" height="296" rx="10" fill="#ead9b3"/>
<path d="M188 166h136M188 212h136M188 258h136M188 304h96" stroke="#5a2618" stroke-width="18" stroke-linecap="round"/>
</svg>"""
    (ASSETS / "icon.svg").write_text(svg, encoding="utf-8")
    encoded = base64.b64encode(svg.encode("utf-8")).decode("ascii")
    favicon = f"data:image/svg+xml;base64,{encoded}"
    (ASSETS / "favicon.txt").write_text(favicon, encoding="utf-8")


def main() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    ASSETS.mkdir(parents=True, exist_ok=True)
    with ZipFile(EPUB_PATH) as zf:
        metadata = extract_metadata(zf)
        toc = extract_toc(zf)
        chapters = extract_chapters(zf, toc)
        (ASSETS / "cover.jpeg").write_bytes(zf.read("OPS/images/Copertina_La_fornace_2.jpeg"))

    book = {**metadata, "chapterCount": len(chapters), "totalWords": sum(c["wordCount"] for c in chapters)}
    toc_data = [{k: c[k] for k in ("id", "index", "number", "title", "wordCount", "startPercent", "endPercent")} for c in chapters]

    write_json(DATA / "book.json", book)
    write_json(DATA / "toc.json", toc_data)
    for chapter in chapters:
        write_json(DATA / f"{chapter['id']}.json", chapter)
    write_json(DATA / "search-index.json", [{k: c[k] for k in ("id", "index", "number", "title", "text")} for c in chapters])
    write_embedded_data(book, toc_data, chapters)
    write_icons()
    shutil.copyfile(ASSETS / "icon.svg", PUBLIC / "favicon.svg")


if __name__ == "__main__":
    main()
