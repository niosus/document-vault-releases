/** Minimalist inline custom label + base label creator and AI suggestion helper. */

import { state } from "./state.js";
import { esc, formatLabelDisplay } from "./utils.js";

const NEW_LABEL_VALUE = "__new__";

export function regularizeLabelSegment(
  raw,
  separator = state.settings?.title_separator || "space"
) {
  let clean = String(raw ?? "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\.{2,}/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ .]+|[ .]+$/g, "");
  if (!clean) return "";
  const sep = String(separator || "space").trim().toLowerCase();
  if (sep === "underscore" || sep === "_") {
    clean = clean.replace(/[\s_]+/g, "_").replace(/^_+|_+$/g, "");
  } else if (sep === "hyphen" || sep === "-") {
    clean = clean.replace(/[\s-]+/g, "-").replace(/^-+|-+$/g, "");
  }
  return clean;
}

export function composeLabelPath(
  baseLabel,
  childName,
  separator = state.settings?.title_separator || "space"
) {
  const baseParts = String(baseLabel || "")
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => regularizeLabelSegment(seg, separator))
    .filter(Boolean);
  const childSeg = regularizeLabelSegment(childName, separator);
  if (!childSeg) return "";
  return baseParts.length ? `${baseParts.join("/")}/${childSeg}` : childSeg;
}

function regularizeFullLabelPath(
  rawPath,
  separator = state.settings?.title_separator || "space"
) {
  return String(rawPath || "")
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => regularizeLabelSegment(seg, separator))
    .filter(Boolean)
    .join("/");
}

function isSavedCategory(label) {
  const key = String(label || "").trim().toLowerCase();
  if (!key) return false;
  return (state.settings?.categories || []).some((c) => String(c).toLowerCase() === key);
}

export function attachInlineLabelCreator({
  selectEl,
  hostEl,
  suggestedNewLabel = "",
  onChange = null,
}) {
  if (!selectEl || !hostEl) {
    return {
      getEffectiveCategory: () => selectEl?.value || "",
      getValue: () => selectEl?.value || "",
      isNewCustom: () => false,
      isCreatorOpen: () => false,
      setSuggestedLabel: () => {},
      destroy: () => {},
    };
  }

  let currentSuggestion = String(suggestedNewLabel || "").trim();
  let creatorOpen = false;
  let previousValue = selectEl.value && selectEl.value !== NEW_LABEL_VALUE ? selectEl.value : "";

  if (!Array.from(selectEl.options || []).some((o) => o.value === NEW_LABEL_VALUE)) {
    const newOpt = document.createElement("option");
    newOpt.value = NEW_LABEL_VALUE;
    newOpt.textContent = "+ New label…";
    selectEl.appendChild(newOpt);
  }

  let wrapEl = null;
  let plusBtn = null;
  if (selectEl.parentNode && typeof document.createElement === "function") {
    wrapEl = document.createElement("div");
    wrapEl.className = "label-select-wrap";
    selectEl.parentNode.insertBefore(wrapEl, selectEl);
    wrapEl.appendChild(selectEl);

    plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "btn btn-secondary btn-label-new-inline";
    plusBtn.title = "Create new label";
    plusBtn.setAttribute("aria-label", "Create new label");
    plusBtn.textContent = "+";
    wrapEl.appendChild(plusBtn);
  }

  let creatorRow = null;
  let baseSel = null;
  let nameInput = null;
  let previewEl = null;
  let previewCode = null;
  let sugRow = null;

  const ensureOptionSelected = (labelPath) => {
    const val = String(labelPath || "").trim();
    if (!val) return;
    const existing = Array.from(selectEl.options || []).find(
      (o) => o.value !== NEW_LABEL_VALUE && o.value.toLowerCase() === val.toLowerCase()
    );
    if (existing) {
      selectEl.value = existing.value;
      previousValue = existing.value;
      return;
    }
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = formatLabelDisplay(val);
    const newOpt = Array.from(selectEl.options || []).find((o) => o.value === NEW_LABEL_VALUE);
    if (newOpt) {
      selectEl.insertBefore(opt, newOpt);
    } else {
      selectEl.appendChild(opt);
    }
    selectEl.value = val;
    previousValue = val;
  };

  const getEffectiveCategory = () => {
    if (creatorOpen && baseSel && nameInput) {
      return composeLabelPath(baseSel.value, nameInput.value);
    }
    return selectEl.value === NEW_LABEL_VALUE ? previousValue : String(selectEl.value || "");
  };

  const isNewCustom = () => {
    const eff = getEffectiveCategory();
    if (!eff) return false;
    if (creatorOpen) return true;
    return !isSavedCategory(eff);
  };

  const notifyChange = () => {
    if (typeof onChange === "function") {
      onChange(getEffectiveCategory(), isNewCustom());
    }
  };

  const syncCreatorPreview = () => {
    if (!previewEl || !previewCode || !baseSel || !nameInput) return;
    const composed = composeLabelPath(baseSel.value, nameInput.value);
    previewEl.classList.toggle("hidden", !composed);
    previewCode.textContent = composed ? formatLabelDisplay(composed) : "";
  };

  const populateBaseSelect = (preferredBase = "") => {
    if (!baseSel) return;
    const sorted = [...(state.settings?.categories || [])].sort((a, b) =>
      String(a).localeCompare(String(b), undefined, { sensitivity: "base" })
    );
    const opts = [`<option value="">Base: Top-level (None)</option>`];
    const prefNorm = String(preferredBase || "").trim();
    let matchedPref = "";
    sorted.forEach((cat) => {
      if (prefNorm && String(cat).toLowerCase() === prefNorm.toLowerCase()) {
        matchedPref = String(cat);
      }
      opts.push(`<option value="${esc(cat)}">Base: ${esc(formatLabelDisplay(cat))}</option>`);
    });
    if (prefNorm && !matchedPref) {
      opts.push(`<option value="${esc(prefNorm)}">Base: ${esc(formatLabelDisplay(prefNorm))}</option>`);
      matchedPref = prefNorm;
    }
    baseSel.innerHTML = opts.join("");
    baseSel.value = matchedPref;
  };

  const syncHostVisibility = () => {
    const hasContent = Boolean(creatorRow || sugRow);
    hostEl.classList.toggle("hidden", !hasContent);
  };

  const closeCreator = ({ restorePrevious = true, silent = false } = {}) => {
    creatorOpen = false;
    if (plusBtn) plusBtn.classList.remove("is-active");
    if (creatorRow) {
      creatorRow.remove();
      creatorRow = null;
      baseSel = null;
      nameInput = null;
      previewEl = null;
      previewCode = null;
    }
    syncHostVisibility();
    if (restorePrevious && selectEl.value === NEW_LABEL_VALUE && previousValue) {
      selectEl.value = previousValue;
    }
    if (!silent) notifyChange();
  };

  const openCreator = ({ base = "", name = "", focusInput = true } = {}) => {
    if (!creatorRow) {
      creatorRow = document.createElement("div");
      creatorRow.className = "inline-label-creator";
      creatorRow.innerHTML = `
        <select class="inline-label-base" aria-label="Base label"></select>
        <input type="text" class="inline-label-name" placeholder="New label name…" aria-label="New label name" />
        <button type="button" class="btn btn-secondary btn-xs inline-label-cancel" title="Cancel new label" aria-label="Cancel new label">×</button>
        <div class="inline-label-preview hidden"><span>Will file under:</span><code></code></div>
      `;
      baseSel = creatorRow.querySelector(".inline-label-base");
      nameInput = creatorRow.querySelector(".inline-label-name");
      previewEl = creatorRow.querySelector(".inline-label-preview");
      previewCode = creatorRow.querySelector(".inline-label-preview code");
      const cancelBtn = creatorRow.querySelector(".inline-label-cancel");

      baseSel.addEventListener("change", () => {
        syncCreatorPreview();
        notifyChange();
      });
      nameInput.addEventListener("input", () => {
        syncCreatorPreview();
        notifyChange();
      });
      cancelBtn.addEventListener("click", () => closeCreator({ restorePrevious: true }));
      hostEl.appendChild(creatorRow);
    }

    creatorOpen = true;
    selectEl.value = NEW_LABEL_VALUE;
    if (plusBtn) plusBtn.classList.add("is-active");
    populateBaseSelect(base);
    nameInput.value = name;
    syncCreatorPreview();
    syncHostVisibility();
    if (focusInput) nameInput.focus();
    notifyChange();
  };

  const renderSuggestionPill = () => {
    if (sugRow) {
      sugRow.remove();
      sugRow = null;
    }
    const cleanSug = regularizeFullLabelPath(currentSuggestion);
    if (!cleanSug) {
      syncHostVisibility();
      return;
    }

    sugRow = document.createElement("div");
    sugRow.className = "label-sug-pill-row";
    sugRow.innerHTML = `
      <span>AI suggests: <strong>${esc(formatLabelDisplay(cleanSug))}</strong></span>
      <span class="label-sug-actions">
        <button type="button" class="btn btn-secondary btn-xs label-sug-use-btn">Use</button>
        <button type="button" class="btn btn-secondary btn-xs label-sug-edit-btn">Edit</button>
      </span>
    `;
    sugRow.querySelector(".label-sug-use-btn")?.addEventListener("click", () => {
      closeCreator({ restorePrevious: false, silent: true });
      ensureOptionSelected(cleanSug);
      notifyChange();
    });
    sugRow.querySelector(".label-sug-edit-btn")?.addEventListener("click", () => {
      const parts = cleanSug.split("/").filter(Boolean);
      const leaf = parts.pop() || "";
      const base = parts.join("/");
      openCreator({ base, name: leaf, focusInput: true });
    });
    hostEl.prepend(sugRow);
    syncHostVisibility();
  };

  const onSelectChange = () => {
    if (selectEl.value === NEW_LABEL_VALUE) {
      openCreator({ base: "", name: "", focusInput: true });
    } else {
      previousValue = selectEl.value;
      if (creatorOpen) {
        closeCreator({ restorePrevious: false, silent: true });
      }
      notifyChange();
    }
  };

  const onPlusClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (creatorOpen) {
      closeCreator({ restorePrevious: true });
    } else {
      openCreator({ base: "", name: "", focusInput: true });
    }
  };

  selectEl.addEventListener("change", onSelectChange);
  plusBtn?.addEventListener("click", onPlusClick);
  renderSuggestionPill();

  return {
    getEffectiveCategory,
    getValue: getEffectiveCategory,
    isNewCustom,
    isCreatorOpen: () => creatorOpen,
    focusNameInput: () => nameInput?.focus(),
    setSuggestedLabel: (nextSug) => {
      currentSuggestion = String(nextSug || "").trim();
      renderSuggestionPill();
    },
    destroy: () => {
      selectEl.removeEventListener("change", onSelectChange);
      plusBtn?.removeEventListener("click", onPlusClick);
      sugRow?.remove();
      creatorRow?.remove();
    },
  };
}
