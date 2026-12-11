/** Interactive drag-and-drop unified Vault Path Template token builder. */

import { $ } from "./state.js";
import { scheduleDebouncedSettingsSave, updateSettingsPathPreview } from "./settings.js";

export const MASK_TOKENS = [
  { key: "category", label: "Category", token: "{category}", cls: "mask-tok-category", tip: "Full label path including sublabels (e.g. Housing/Property Taxes)" },
  { key: "root_category", label: "Root Category", token: "{root_category}", cls: "mask-tok-root-category", tip: "Top-level label only, without sublabel folders (e.g. Housing)" },
  { key: "year", label: "Year", token: "{year}", cls: "mask-tok-year", tip: "4-digit year (2026) or Undated" },
  { key: "month", label: "Month Number", token: "{month}", cls: "mask-tok-month", tip: "Zero-padded month number (01–12)" },
  { key: "month_name", label: "Month Name", token: "{month_name}", cls: "mask-tok-month-name", tip: "Full English month name (January–December)" },
  { key: "day", label: "Day", token: "{day}", cls: "mask-tok-day", tip: "Zero-padded day of month (01–31)" },
  { key: "quarter", label: "Quarter", token: "{quarter}", cls: "mask-tok-quarter", tip: "Calendar quarter (Q1–Q4)" },
  { key: "date", label: "Date", token: "{date}", cls: "mask-tok-date", tip: "Full formatted document date" },
  { key: "title", label: "Title", token: "{title}", cls: "mask-tok-title", tip: "Document title using your Multi-Word Separator" },
];
const MASK_TOKEN_MAP = Object.fromEntries(MASK_TOKENS.map((t) => [t.key, t]));
const MASK_TOKEN_KEYS_PATTERN = MASK_TOKENS.map((t) => t.key).join("|");
const MASK_SEP_CYCLE = ["/", " ", " - ", "-", "_"];
const DEFAULT_MASK_SEP = " ";

function applySepSample(text) {
  const sep = $("#set-title-separator")?.value || "space";
  if (sep === "underscore" || sep === "_") return text.replace(/[\s_]+/g, "_");
  if (sep === "hyphen" || sep === "-") return text.replace(/[\s-]+/g, "-");
  return text;
}

function getDateSample() {
  const fmt = $("#set-date-format")?.value || "YYYY-MM-DD";
  switch (fmt) {
    case "YYYY.MM.DD": return "2026.03.14";
    case "YYYY_MM_DD": return "2026_03_14";
    case "DD-MM-YYYY": return "14-03-2026";
    case "DD.MM.YYYY": return "14.03.2026";
    case "MM-DD-YYYY": return "03-14-2026";
    default: return "2026-03-14";
  }
}

function getBlockExampleText(key) {
  switch (key) {
    case "category": return `Housing/${applySepSample("Property Taxes")}`;
    case "root_category": return "Housing";
    case "year": return "2026";
    case "month": return "03";
    case "month_name": return "March";
    case "day": return "14";
    case "quarter": return "Q1";
    case "date": return getDateSample();
    case "title": return applySepSample("Acme Bill");
    default: return "";
  }
}

let activeMaskDrag = null;

export function joinUnifiedTemplate(treeTemplate, filenameMask) {
  const tree = String(treeTemplate || "").trim();
  const file = String(filenameMask || "").trim();
  if (tree) {
    return `${tree.replace(/\/+$/, "")}/${file.replace(/^\/+/, "")}`;
  }
  return file;
}

export function splitUnifiedTemplate(unifiedRaw) {
  const raw = String(unifiedRaw || "");
  const lastSlash = raw.lastIndexOf("/");
  if (lastSlash >= 0) {
    return {
      treeTemplate: raw.slice(0, lastSlash).trim(),
      filenameMask: raw.slice(lastSlash + 1).trim(),
    };
  }
  return {
    treeTemplate: "",
    filenameMask: raw.trim(),
  };
}

function parseMaskModel(templateStr) {
  const raw = String(templateStr || "");
  const re = new RegExp(`\\{(${MASK_TOKEN_KEYS_PATTERN})\\}`, "g");
  const matches = [];
  let match;
  while ((match = re.exec(raw)) !== null) {
    matches.push({ key: match[1], start: match.index, end: re.lastIndex });
  }
  if (matches.length === 0) {
    return { prefix: raw, tokens: [], seps: [], suffix: "" };
  }
  const prefix = raw.slice(0, matches[0].start);
  const suffix = raw.slice(matches[matches.length - 1].end);
  const tokens = matches.map((m) => m.key);
  const seps = [];
  for (let i = 0; i < matches.length - 1; i += 1) {
    seps.push(raw.slice(matches[i].end, matches[i + 1].start));
  }
  return { prefix, tokens, seps, suffix };
}

function serializeMaskModel(model) {
  if (!model.tokens.length) {
    return `${model.prefix || ""}${model.suffix || ""}`;
  }
  const middle = model.tokens
    .map((key, i) => (i === 0 ? "" : model.seps[i - 1] ?? "") + `{${key}}`)
    .join("");
  return `${model.prefix || ""}${middle}${model.suffix || ""}`;
}

function formatMaskSepLabel(value) {
  if (value === "") return "∅";
  if (value === " ") return "Space";
  if (value === " - ") return "␣ - ␣";
  return value;
}

function insertMaskToken(model, key, insertIdx, defaultSep = DEFAULT_MASK_SEP) {
  const tokens = [...model.tokens];
  const seps = [...model.seps];
  const clampedIdx = Math.max(0, Math.min(tokens.length, insertIdx));
  if (tokens.length === 0) {
    tokens.push(key);
  } else if (clampedIdx === 0) {
    tokens.unshift(key);
    seps.unshift(defaultSep);
  } else if (clampedIdx >= tokens.length) {
    tokens.push(key);
    seps.push(defaultSep);
  } else {
    tokens.splice(clampedIdx, 0, key);
    seps.splice(clampedIdx - 1, 0, defaultSep);
  }
  return { ...model, tokens, seps };
}

function removeMaskToken(model, index) {
  const tokens = [...model.tokens];
  const seps = [...model.seps];
  if (index < 0 || index >= tokens.length) return model;
  tokens.splice(index, 1);
  if (seps.length > 0) {
    seps.splice(index === 0 ? 0 : index - 1, 1);
  }
  return { ...model, tokens, seps };
}

function moveMaskToken(model, fromIdx, toIdx) {
  const tokens = [...model.tokens];
  if (fromIdx < 0 || fromIdx >= tokens.length) return model;
  const [moved] = tokens.splice(fromIdx, 1);
  const clampedTarget = Math.max(0, Math.min(tokens.length, toIdx));
  tokens.splice(clampedTarget, 0, moved);
  return { ...model, tokens };
}

function syncHiddenInputsFromUnified(rawPath) {
  const { treeTemplate, filenameMask } = splitUnifiedTemplate(rawPath);
  const treeInput = $("#set-tree-template");
  const fileInput = $("#set-filename-mask");
  if (treeInput) treeInput.value = treeTemplate;
  if (fileInput) fileInput.value = filenameMask;
}

function getEffectiveUnifiedTemplate() {
  const pathInput = $("#set-path-template");
  if (pathInput && pathInput.id === "set-path-template") {
    return pathInput.value;
  }
  return joinUnifiedTemplate(
    $("#set-tree-template")?.value || "",
    $("#set-filename-mask")?.value || ""
  );
}

function commitMaskModel(model) {
  const serialized = serializeMaskModel(model);
  const pathInput = $("#set-path-template");
  if (pathInput) {
    pathInput.value = serialized;
  }
  syncHiddenInputsFromUnified(serialized);
  renderMaskCanvas(model);
  updateSettingsPathPreview();
  scheduleDebouncedSettingsSave();
}

function hideMaskDropCaret(canvas) {
  if (!canvas) return;
  canvas.classList.remove("is-drag-over");
  if (canvas._dropCaret) {
    canvas._dropCaret.classList.add("hidden");
  }
}

function getMaskDropIndex(canvas, clientX, clientY) {
  const children = Array.from(canvas.children).filter(
    (el) => el.classList && el.classList.contains("mask-token-block") && !el.classList.contains("is-dragging")
  );
  if (children.length === 0) return { index: 0, caretRect: null };

  const rects = children.map((el, idx) => ({ idx, rect: el.getBoundingClientRect() }));
  const target = rects.find(
    ({ rect }) => clientY >= rect.top - 6 && clientY <= rect.bottom + 6 && clientX <= rect.left + rect.width / 2
  );
  if (!target) {
    const sameRow = rects.filter(({ rect }) => clientY >= rect.top - 6 && clientY <= rect.bottom + 6);
    if (sameRow.length > 0) {
      const lastInRow = sameRow[sameRow.length - 1];
      if (clientX > lastInRow.rect.left + lastInRow.rect.width / 2) {
        return { index: lastInRow.idx + 1, caretRect: lastInRow.rect, after: true };
      }
    }
    const below = rects.find(({ rect }) => clientY < rect.top);
    if (below) {
      return { index: below.idx, caretRect: below.rect, after: false };
    }
    const last = rects[rects.length - 1];
    return { index: last.idx + 1, caretRect: last.rect, after: true };
  }
  return { index: target.idx, caretRect: target.rect, after: false };
}

function showMaskDropCaret(canvas, clientX, clientY) {
  if (!canvas || typeof canvas.getBoundingClientRect !== "function") return 0;
  const { index, caretRect, after } = getMaskDropIndex(canvas, clientX, clientY);
  if (!canvas._dropCaret) {
    const caret = document.createElement("div");
    caret.className = "mask-drop-caret hidden";
    canvas._dropCaret = caret;
    canvas.appendChild(caret);
  }
  const caret = canvas._dropCaret;
  if (!caret.parentNode) canvas.appendChild(caret);
  const canvasRect = canvas.getBoundingClientRect();
  if (!caretRect) {
    caret.style.left = "10px";
    caret.style.top = "10px";
    caret.style.height = "26px";
  } else {
    const x = (after ? caretRect.right + 3 : caretRect.left - 4) - canvasRect.left;
    const y = caretRect.top - canvasRect.top;
    caret.style.left = `${Math.max(4, x)}px`;
    caret.style.top = `${Math.max(6, y)}px`;
    caret.style.height = `${Math.max(22, caretRect.height)}px`;
  }
  caret.classList.remove("hidden");
  return index;
}

export function renderMaskCanvas(kindOrModel = null, maybeModel = null) {
  const explicitModel = typeof kindOrModel === "string" ? maybeModel : kindOrModel;
  const canvas = $("#path-mask-canvas");
  if (!canvas) return;

  const model = explicitModel ?? parseMaskModel(getEffectiveUnifiedTemplate());
  canvas.innerHTML = "";
  canvas._dropCaret = null;

  if (model.tokens.length === 0 && !model.prefix && !model.suffix) {
    const empty = document.createElement("span");
    empty.className = "mask-canvas-empty";
    empty.textContent = "Drop blocks here or click a block above to add…";
    canvas.appendChild(empty);
    return;
  }

  if (model.prefix) {
    const prefixEl = document.createElement("span");
    prefixEl.className = "mask-literal-chip";
    prefixEl.textContent = model.prefix;
    canvas.appendChild(prefixEl);
  }

  model.tokens.forEach((key, index) => {
    if (index > 0) {
      const sepIdx = index - 1;
      const sepVal = model.seps[sepIdx] ?? DEFAULT_MASK_SEP;
      const sepBtn = document.createElement("button");
      sepBtn.type = "button";
      sepBtn.className = sepVal === "/" ? "mask-sep-btn is-folder-sep" : "mask-sep-btn";
      sepBtn.textContent = formatMaskSepLabel(sepVal);
      sepBtn.title = sepVal === "/" ? "Folder separator — click to cycle" : "Click to cycle separator";
      sepBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const curModel = parseMaskModel(getEffectiveUnifiedTemplate());
        const curPos = MASK_SEP_CYCLE.indexOf(curModel.seps[sepIdx]);
        curModel.seps[sepIdx] = MASK_SEP_CYCLE[(curPos + 1) % MASK_SEP_CYCLE.length];
        commitMaskModel(curModel);
      });
      canvas.appendChild(sepBtn);
    }

    const meta = MASK_TOKEN_MAP[key];
    const block = document.createElement("span");
    block.draggable = true;
    block.dataset.index = String(index);
    block.className = `mask-block mask-token-block ${meta ? meta.cls : "mask-tok-category"}`;

    const grip = document.createElement("span");
    grip.className = "mask-block-grip";
    grip.textContent = "⋮⋮";
    block.appendChild(grip);

    const label = document.createElement("span");
    label.textContent = meta ? meta.label : key;
    block.appendChild(label);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "mask-block-remove";
    removeBtn.title = "Remove block";
    removeBtn.textContent = "×";
    removeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const curModel = parseMaskModel(getEffectiveUnifiedTemplate());
      commitMaskModel(removeMaskToken(curModel, index));
    });
    block.appendChild(removeBtn);

    block.addEventListener("dragstart", (e) => {
      activeMaskDrag = { source: "canvas", fromIndex: index, key };
      block.classList.add("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copyMove";
        e.dataTransfer.setData("text/plain", JSON.stringify(activeMaskDrag));
      }
    });

    block.addEventListener("dragend", () => {
      block.classList.remove("is-dragging");
      activeMaskDrag = null;
      hideMaskDropCaret(canvas);
    });

    canvas.appendChild(block);
  });

  if (model.suffix) {
    const suffixEl = document.createElement("span");
    suffixEl.className = "mask-literal-chip";
    suffixEl.textContent = model.suffix;
    canvas.appendChild(suffixEl);
  }

  const extChip = document.createElement("span");
  extChip.className = "mask-ext-chip";
  extChip.textContent = ".pdf";
  extChip.title = "File extension";
  canvas.appendChild(extChip);
}

function renderMaskPool() {
  const pool = $("#mask-block-pool");
  if (!pool) return;
  pool.innerHTML = "";

  MASK_TOKENS.forEach((tok) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.draggable = true;
    btn.dataset.tokenKey = tok.key;
    btn.className = `mask-block mask-palette-btn ${tok.cls}`;

    const grip = document.createElement("span");
    grip.className = "mask-block-grip";
    grip.textContent = "⋮⋮";
    btn.appendChild(grip);

    const text = document.createElement("span");
    text.textContent = tok.label;
    btn.appendChild(text);

    const exText = getBlockExampleText(tok.key);
    if (exText) {
      const ex = document.createElement("span");
      ex.className = "mask-block-ex";
      ex.textContent = exText;
      btn.appendChild(ex);
    }

    btn.title = `${tok.tip || tok.label} — Drag into template or click to add`;

    btn.addEventListener("click", () => {
      const model = parseMaskModel(getEffectiveUnifiedTemplate());
      commitMaskModel(insertMaskToken(model, tok.key, model.tokens.length, DEFAULT_MASK_SEP));
    });

    btn.addEventListener("dragstart", (e) => {
      activeMaskDrag = { source: "pool", key: tok.key };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", JSON.stringify(activeMaskDrag));
      }
    });

    btn.addEventListener("dragend", () => {
      activeMaskDrag = null;
      hideMaskDropCaret($("#path-mask-canvas"));
    });

    pool.appendChild(btn);
  });
}

export function renderMaskBuilders() {
  renderMaskPool();
  renderMaskCanvas();
}

export function initMaskBuilders() {
  renderMaskPool();
  const hint = $("#mask-pool-hint");
  if (hint) {
    hint.textContent = "Drag blocks into the path template below, or click to add";
  }

  const canvas = $("#path-mask-canvas");
  const builder = $("#path-mask-builder");
  const input = $("#set-path-template");
  const toggleBtn = $("#toggle-path-raw-btn");

  if (canvas) {
    canvas.addEventListener("dragover", (e) => {
      if (!activeMaskDrag) return;
      e.preventDefault();
      canvas.classList.add("is-drag-over");
      showMaskDropCaret(canvas, e.clientX, e.clientY);
    });

    canvas.addEventListener("dragleave", (e) => {
      if (!e.relatedTarget || (typeof canvas.contains === "function" && !canvas.contains(e.relatedTarget))) {
        hideMaskDropCaret(canvas);
      }
    });

    canvas.addEventListener("drop", (e) => {
      e.preventDefault();
      let drag = activeMaskDrag;
      if (!drag && e.dataTransfer) {
        try {
          drag = JSON.parse(e.dataTransfer.getData("text/plain") || "null");
        } catch {
          drag = null;
        }
      }
      const insertIdx = showMaskDropCaret(canvas, e.clientX, e.clientY);
      hideMaskDropCaret(canvas);
      activeMaskDrag = null;
      if (!drag || !drag.key) return;

      const model = parseMaskModel(getEffectiveUnifiedTemplate());
      if (drag.source === "canvas" && Number.isInteger(drag.fromIndex)) {
        commitMaskModel(moveMaskToken(model, drag.fromIndex, insertIdx));
      } else {
        commitMaskModel(insertMaskToken(model, drag.key, insertIdx, DEFAULT_MASK_SEP));
      }
    });
  }

  if (toggleBtn && builder && input) {
    toggleBtn.addEventListener("click", () => {
      const showingRaw = !input.classList.contains("hidden");
      if (showingRaw) {
        input.classList.add("hidden");
        builder.classList.remove("hidden");
        toggleBtn.textContent = "Edit as text";
        syncHiddenInputsFromUnified(input.value);
        renderMaskCanvas();
      } else {
        builder.classList.add("hidden");
        input.classList.remove("hidden");
        toggleBtn.textContent = "Use blocks";
        if (typeof input.focus === "function") input.focus();
      }
    });
  }
}
