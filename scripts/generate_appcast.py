#!/usr/bin/env python3
"""Generate or update a Sparkle 2 appcast.xml feed for Document Vault .dmg releases."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from email.utils import format_datetime
import html
from pathlib import Path
import re
import xml.etree.ElementTree as ET

SPARKLE_NS = "http://www.andymatuschak.org/xml-namespaces/sparkle"
DC_NS = "http://purl.org/dc/elements/1.1/"
ET.register_namespace("sparkle", SPARKLE_NS)
ET.register_namespace("dc", DC_NS)

_HTML_BLOCK_RE = re.compile(
    r"^\s*<(?:p|h[1-6]|ul|ol|div|section|article|blockquote|br|hr)\b",
    re.IGNORECASE,
)
_HEADING_RE = re.compile(r"^(#{1,4})\s+(.+?)\s*$")
_HR_RE = re.compile(r"^(?:---+|\*\*\*+|___+)\s*$")
_UL_RE = re.compile(r"^[-*•]\s+(.+?)\s*$")
_OL_RE = re.compile(r"^\d+\.\s+(.+?)\s*$")
_INLINE_TOKEN_RE = re.compile(
    r"`([^`\n]+)`"
    r"|\[([^\]]+)\]\((https?://[^\s)]+)\)"
    r"|\*\*([^*\n]+)\*\*"
    r"|\*([^*\n]+)\*"
)


def _format_inline_markdown(text: str) -> str:
    """Escape plain text and render inline code, links, bold, and italics as HTML."""
    parts: list[str] = []
    pos = 0
    for match in _INLINE_TOKEN_RE.finditer(text):
        if match.start() > pos:
            parts.append(html.escape(text[pos : match.start()]))
        code_text, link_label, link_url, bold_text, italic_text = match.groups()
        if code_text is not None:
            parts.append(f"<code>{html.escape(code_text)}</code>")
        elif link_label is not None and link_url is not None:
            parts.append(
                f'<a href="{html.escape(link_url, quote=True)}">{html.escape(link_label)}</a>'
            )
        elif bold_text is not None:
            parts.append(f"<strong>{html.escape(bold_text)}</strong>")
        elif italic_text is not None:
            parts.append(f"<em>{html.escape(italic_text)}</em>")
        pos = match.end()
    if pos < len(text):
        parts.append(html.escape(text[pos:]))
    return "".join(parts)


def markdown_to_sparkle_html(raw_text: str) -> str:
    """Convert Markdown/plain release notes into clean semantic HTML for Sparkle 2."""
    text = str(raw_text or "").replace("\r\n", "\n").strip()
    if not text:
        return ""
    if _HTML_BLOCK_RE.match(text):
        return text

    blocks: list[str] = []
    paragraph_lines: list[str] = []
    list_tag: str | None = None
    list_items: list[str] = []

    def flush_paragraph() -> None:
        if not paragraph_lines:
            return
        joined = " ".join(line.strip() for line in paragraph_lines if line.strip())
        if joined:
            blocks.append(f"<p>{_format_inline_markdown(joined)}</p>")
        paragraph_lines.clear()

    def flush_list() -> None:
        nonlocal list_tag
        if list_tag and list_items:
            items_html = "\n".join(f"  <li>{item}</li>" for item in list_items)
            blocks.append(f"<{list_tag}>\n{items_html}\n</{list_tag}>")
        list_tag = None
        list_items.clear()

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            flush_paragraph()
            flush_list()
            continue

        heading_match = _HEADING_RE.match(line)
        if heading_match:
            flush_paragraph()
            flush_list()
            level = max(2, min(4, len(heading_match.group(1))))
            blocks.append(f"<h{level}>{_format_inline_markdown(heading_match.group(2))}</h{level}>")
            continue

        if _HR_RE.match(line):
            flush_paragraph()
            flush_list()
            blocks.append("<hr />")
            continue

        ul_match = _UL_RE.match(line)
        if ul_match:
            flush_paragraph()
            if list_tag != "ul":
                flush_list()
                list_tag = "ul"
            list_items.append(_format_inline_markdown(ul_match.group(1)))
            continue

        ol_match = _OL_RE.match(line)
        if ol_match:
            flush_paragraph()
            if list_tag != "ol":
                flush_list()
                list_tag = "ol"
            list_items.append(_format_inline_markdown(ol_match.group(1)))
            continue

        flush_list()
        paragraph_lines.append(line)

    flush_paragraph()
    flush_list()
    return "\n".join(blocks)


def build_appcast_xml(
    *,
    version: str,
    build_version: str | None = None,
    dmg_path: Path,
    download_url: str,
    ed_signature: str = "",
    release_notes: str = "",
    min_system_version: str = "14.0",
    channel: str = "",
    title: str = "Document Vault",
    existing_appcast_path: Path | None = None,
) -> str:
    """Build a Sparkle 2 RSS appcast XML string for the given DMG artifact."""
    dmg_file = Path(dmg_path).resolve()
    if not dmg_file.is_file():
        raise FileNotFoundError(f"DMG artifact not found: {dmg_file}")

    file_size = dmg_file.stat().st_size
    effective_build = build_version or version
    pub_date = format_datetime(datetime.now(timezone.utc))

    rss = ET.Element("rss", {"version": "2.0"})
    rss_channel = ET.SubElement(rss, "channel")
    title_el = ET.SubElement(rss_channel, "title")
    title_el.text = title

    new_item = ET.SubElement(rss_channel, "item")
    item_title = ET.SubElement(new_item, "title")
    item_title.text = f"Version {version}"

    pub_el = ET.SubElement(new_item, "pubDate")
    pub_el.text = pub_date

    min_os_el = ET.SubElement(new_item, f"{{{SPARKLE_NS}}}minimumSystemVersion")
    min_os_el.text = min_system_version

    normalized_channel = channel.strip()
    if normalized_channel and normalized_channel.lower() not in {"stable", "default"}:
        chan_el = ET.SubElement(new_item, f"{{{SPARKLE_NS}}}channel")
        chan_el.text = normalized_channel

    if release_notes.strip():
        desc_el = ET.SubElement(new_item, "description")
        desc_el.text = markdown_to_sparkle_html(release_notes)

    enclosure_attrs: dict[str, str] = {
        "url": download_url,
        f"{{{SPARKLE_NS}}}version": effective_build,
        f"{{{SPARKLE_NS}}}shortVersionString": version,
        "length": str(file_size),
        "type": "application/octet-stream",
    }
    cleaned_sig = ed_signature.strip()
    if cleaned_sig and not cleaned_sig.startswith("ERROR"):
        enclosure_attrs[f"{{{SPARKLE_NS}}}edSignature"] = cleaned_sig
    ET.SubElement(new_item, "enclosure", enclosure_attrs)

    # Preserve older release items when updating an existing appcast.xml
    if existing_appcast_path is not None and Path(existing_appcast_path).is_file():
        try:
            old_tree = ET.parse(existing_appcast_path)
            old_channel = old_tree.getroot().find("channel")
            if old_channel is not None:
                for old_item in old_channel.findall("item"):
                    old_enc = old_item.find("enclosure")
                    old_short = (
                        old_enc.attrib.get(f"{{{SPARKLE_NS}}}shortVersionString")
                        if old_enc is not None
                        else None
                    )
                    old_sig = (
                        old_enc.attrib.get(f"{{{SPARKLE_NS}}}edSignature", "")
                        if old_enc is not None
                        else ""
                    )
                    if old_short != version and not old_sig.startswith("ERROR"):
                        rss_channel.append(old_item)
        except ET.ParseError:
            pass

    ET.indent(rss, space="  ")
    body = ET.tostring(rss, encoding="unicode", xml_declaration=False)
    return f'<?xml version="1.0" encoding="utf-8"?>\n{body}\n'


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Sparkle 2 appcast.xml for Document Vault.")
    parser.add_argument("--version", required=True, help="Semantic version (e.g. 0.1.3)")
    parser.add_argument("--build-version", default="", help="Build version (defaults to --version)")
    parser.add_argument("--dmg", required=True, type=Path, help="Path to built .dmg file")
    parser.add_argument("--download-url", required=True, help="Public HTTPS download URL for the .dmg")
    parser.add_argument("--ed-signature", default="", help="Sparkle EdDSA signature string")
    parser.add_argument("--notes", default="", help="Release notes text or HTML")
    parser.add_argument("--min-macos", default="14.0", help="Minimum macOS version (default: 14.0)")
    parser.add_argument("--channel", default="", help="Sparkle 2 release channel (e.g. prerelease; omit for default/stable)")
    parser.add_argument("--merge-existing", type=Path, default=None, help="Existing appcast.xml to preserve history")
    parser.add_argument("--output", required=True, type=Path, help="Output appcast.xml path")
    args = parser.parse_args()

    xml_text = build_appcast_xml(
        version=args.version,
        build_version=args.build_version or args.version,
        dmg_path=args.dmg,
        download_url=args.download_url,
        ed_signature=args.ed_signature,
        release_notes=args.notes,
        min_system_version=args.min_macos,
        channel=args.channel,
        existing_appcast_path=args.merge_existing,
    )
    out_path = Path(args.output).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(xml_text, encoding="utf-8")
    print(f"Generated Sparkle appcast: {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
