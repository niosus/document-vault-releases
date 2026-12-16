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

_SEMVER_RE = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)(?:[-.]([0-9A-Za-z.-]+))?$")
_CUMULATIVE_STYLE_BLOCK = """<style>
.dv-release { margin-bottom: 14px; }
.dv-release ~ .dv-release { border-top: 1px solid rgba(128, 128, 128, 0.25); padding-top: 12px; }
.dv-release-heading { margin: 0 0 6px 0; font-size: 1.15em; }
.dv-release-marker { display: none; }
.sparkle-installed-version,
.sparkle-installed-version ~ .dv-release { display: none; }
</style>"""

_DV_BLOCK_START_RE = re.compile(
    r'<(?P<tag>section|div)\b[^>]*\bclass="(?P<cls>[^"]*\b(?:dv-release|dv-release-marker)\b[^"]*)"'
    r'[^>]*\bdata-sparkle-version="(?P<ver>[^"]*)"[^>]*>',
    re.IGNORECASE,
)
_DV_HEADING_RE = re.compile(
    r'^\s*<h2\b[^>]*\bclass="[^"]*\bdv-release-heading\b[^"]*"[^>]*>.*?</h2>\s*',
    re.IGNORECASE | re.DOTALL,
)
_SECTION_TAG_RE = re.compile(r"<(/?)section\b[^>]*>", re.IGNORECASE)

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


def _parse_semver(version: str) -> tuple[int, int, int, int, str]:
    """Return a sortable SemVer key where stable releases rank above suffixed builds of the same X.Y.Z."""
    raw = str(version or "").strip()
    match = _SEMVER_RE.match(raw)
    if not match:
        return (0, 0, 0, 0, raw)
    major, minor, patch = int(match.group(1)), int(match.group(2)), int(match.group(3))
    suffix = match.group(4) or ""
    return (major, minor, patch, 1 if not suffix else 0, suffix)


def _scan_cumulative_blocks(raw_html: str) -> list[tuple[str, bool, str]]:
    """Return [(version, is_marker, inner_html), ...] for dv-release / dv-release-marker blocks."""
    blocks: list[tuple[str, bool, str]] = []
    pos = 0
    while pos < len(raw_html):
        match = _DV_BLOCK_START_RE.search(raw_html, pos)
        if not match:
            break
        tag = match.group("tag").lower()
        cls_tokens = match.group("cls").split()
        ver = html.unescape(match.group("ver")).strip()
        is_marker = "dv-release-marker" in cls_tokens or tag == "div"
        content_start = match.end()

        if is_marker:
            close_match = re.search(rf"</{tag}\s*>", raw_html[content_start:], re.IGNORECASE)
            if close_match:
                pos = content_start + close_match.end()
            else:
                pos = content_start
            blocks.append((ver, True, ""))
            continue

        # Track nested <section> depth so inner <section> tags do not terminate prematurely.
        depth = 1
        scan_pos = content_start
        inner_end = len(raw_html)
        next_pos = len(raw_html)
        for tag_match in _SECTION_TAG_RE.finditer(raw_html, content_start):
            is_close = tag_match.group(1) == "/"
            depth += -1 if is_close else 1
            if depth == 0:
                inner_end = tag_match.start()
                next_pos = tag_match.end()
                break
        else:
            scan_pos = len(raw_html)
            inner_end = scan_pos
            next_pos = scan_pos

        inner_html = _DV_HEADING_RE.sub("", raw_html[content_start:inner_end]).strip()
        blocks.append((ver, False, inner_html))
        pos = next_pos

    return blocks


def extract_own_release_notes_html(
    raw_description: str,
    *,
    build_version: str = "",
    short_version: str = "",
) -> str:
    """Extract a single release's own HTML body from either legacy or cumulative <description> content."""
    text = str(raw_description or "").strip()
    if not text:
        return ""

    blocks = _scan_cumulative_blocks(text)
    if blocks:
        candidates = {v.strip() for v in (build_version, short_version) if v and v.strip()}
        if candidates:
            for ver, is_marker, inner_html in blocks:
                if ver in candidates:
                    return "" if is_marker else inner_html
        for _ver, is_marker, inner_html in blocks:
            if not is_marker and inner_html:
                return inner_html
        return ""

    return markdown_to_sparkle_html(text)


def render_cumulative_release_notes_html(entries: list[tuple[str, str, str]]) -> str:
    """Render newest-first (build_version, display_version, own_body_html) entries for Sparkle 2.5+."""
    if not any(body.strip() for _build, _display, body in entries):
        return ""

    parts: list[str] = [_CUMULATIVE_STYLE_BLOCK]
    for build_ver, display_ver, body_html in entries:
        attr_ver = html.escape((build_ver or display_ver).strip(), quote=True)
        label_ver = html.escape((display_ver or build_ver).strip())
        cleaned_body = body_html.strip()
        if cleaned_body:
            parts.append(
                f'<section class="dv-release" data-sparkle-version="{attr_ver}">\n'
                f'<h2 class="dv-release-heading">Version {label_ver}</h2>\n'
                f"{cleaned_body}\n"
                f"</section>"
            )
        else:
            parts.append(f'<div class="dv-release-marker" data-sparkle-version="{attr_ver}"></div>')
    return "\n".join(parts)


def apply_cumulative_release_notes(channel_el: ET.Element, *, max_versions: int = 30) -> None:
    """Rewrite each appcast <item>'s <description> to include cumulative notes up to the user's installed version."""
    items = list(channel_el.findall("item"))
    if not items:
        return

    sparkle_ver_attr = f"{{{SPARKLE_NS}}}version"
    sparkle_short_attr = f"{{{SPARKLE_NS}}}shortVersionString"
    sparkle_ver_tag = f"{{{SPARKLE_NS}}}version"
    sparkle_short_tag = f"{{{SPARKLE_NS}}}shortVersionString"

    records: list[tuple[tuple[int, int, int, int, str], ET.Element, str, str, str]] = []
    for item in items:
        enc = item.find("enclosure")
        short_ver = (
            enc.attrib.get(sparkle_short_attr, "").strip()
            if enc is not None and sparkle_short_attr in enc.attrib
            else (item.findtext(sparkle_short_tag) or "").strip()
        )
        build_ver = (
            enc.attrib.get(sparkle_ver_attr, "").strip()
            if enc is not None and sparkle_ver_attr in enc.attrib
            else (item.findtext(sparkle_ver_tag) or "").strip()
        )
        if not short_ver:
            short_ver = build_ver
        if not build_ver:
            build_ver = short_ver

        raw_desc = item.findtext("description") or ""
        own_html = extract_own_release_notes_html(
            raw_desc,
            build_version=build_ver,
            short_version=short_ver,
        )
        sort_key = _parse_semver(short_ver or build_ver)
        records.append((sort_key, item, build_ver, short_ver, own_html))

    sorted_records = sorted(records, key=lambda rec: rec[0], reverse=True)
    limit = max(1, max_versions)

    for idx, (_key, item, _build_ver, _short_ver, _own_html) in enumerate(sorted_records):
        window = [
            (rec_build, rec_short, rec_html)
            for _k, _it, rec_build, rec_short, rec_html in sorted_records[idx : idx + limit]
        ]
        cumulative_html = render_cumulative_release_notes_html(window)
        desc_el = item.find("description")
        if cumulative_html:
            if desc_el is None:
                desc_el = ET.Element("description")
                enc_el = item.find("enclosure")
                if enc_el is not None:
                    enc_idx = list(item).index(enc_el)
                    item.insert(enc_idx, desc_el)
                else:
                    item.append(desc_el)
            desc_el.text = cumulative_html
        elif desc_el is not None:
            item.remove(desc_el)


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
                    old_build = (
                        old_enc.attrib.get(f"{{{SPARKLE_NS}}}version")
                        if old_enc is not None
                        else None
                    )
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
                    is_duplicate = (old_short == version) or (
                        old_short is None and old_build == effective_build
                    )
                    if not is_duplicate and not old_sig.startswith("ERROR"):
                        rss_channel.append(old_item)
        except ET.ParseError:
            pass

    apply_cumulative_release_notes(rss_channel)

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
