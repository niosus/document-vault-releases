/** Visual MLX model cards, model-aware speed/accuracy presets, fine-tune drawer, and segmented controls. */

import { saveSettingsAuto } from "./settings.js";
import { updateModelSelectButtons } from "./settings_models.js";
import { $, state } from "./state.js";
import { esc, shortModelLabel } from "./utils.js";

const THINKING_LABELS = { off: "Off", low: "Low", on: "Deep" };
const DETAIL_LABELS = { auto: "Auto", fast: "Fast", balanced: "Balanced", high: "High" };

export function getPresetsForModel(modelId) {
  const isLarge = String(modelId || "").toLowerCase().includes("12b");
  if (isLarge) {
    return [
      {
        key: "fast",
        label: "Fast",
        desc: "Quick OCR · No thinking · 3 pages",
        thinking_mode: "off",
        vision_detail: "fast",
        max_progressive_pages: 3,
        confidence_threshold: 0.70,
      },
      {
        key: "balanced",
        label: "Balanced",
        desc: "560-token detail · 6 pages · Recommended",
        thinking_mode: "off",
        vision_detail: "auto",
        max_progressive_pages: 6,
        confidence_threshold: 0.75,
      },
      {
        key: "thorough",
        label: "Thorough",
        desc: "Low thinking · High OCR · 10 pages",
        thinking_mode: "low",
        vision_detail: "high",
        max_progressive_pages: 10,
        confidence_threshold: 0.85,
      },
    ];
  }
  return [
    {
      key: "fast",
      label: "Fast",
      desc: "280-token detail · 3 pages",
      thinking_mode: "off",
      vision_detail: "fast",
      max_progressive_pages: 3,
      confidence_threshold: 0.70,
    },
    {
      key: "balanced",
      label: "Balanced",
      desc: "Auto detail · 6 pages · Recommended",
      thinking_mode: "off",
      vision_detail: "auto",
      max_progressive_pages: 6,
      confidence_threshold: 0.75,
    },
    {
      key: "thorough",
      label: "Thorough",
      desc: "Deep thinking · High OCR · 10 pages",
      thinking_mode: "on",
      vision_detail: "high",
      max_progressive_pages: 10,
      confidence_threshold: 0.85,
    },
  ];
}

function getSelectedModelId() {
  return $("#set-vlm-model")?.value || state.settings?.vlm_model || "";
}

function getCurrentTuningValues() {
  return {
    thinking_mode: $("#set-thinking-mode")?.value || "off",
    vision_detail: $("#set-vision-detail")?.value || "auto",
    max_progressive_pages: Number($("#set-max-progressive-pages")?.value || 6),
    confidence_threshold: Number($("#set-threshold")?.value ?? 0.75),
  };
}

function findMatchingPresetKey(presets, cur) {
  const hit = presets.find(
    (p) =>
      p.thinking_mode === cur.thinking_mode &&
      p.vision_detail === cur.vision_detail &&
      p.max_progressive_pages === cur.max_progressive_pages &&
      Math.abs(p.confidence_threshold - cur.confidence_threshold) < 0.005
  );
  return hit ? hit.key : null;
}

export function renderSettingsModelCards() {
  const cardsEl = $("#settings-model-cards");
  const selectEl = $("#set-vlm-model");
  const models = state.models || [];

  if (selectEl && selectEl.id === "set-vlm-model") {
    selectEl.classList.toggle("hidden", models.length > 0);
  }
  if (!cardsEl) return;

  if (!models.length) {
    cardsEl.classList.add("hidden");
    cardsEl.innerHTML = "";
    return;
  }

  cardsEl.classList.remove("hidden");
  const selectedId = getSelectedModelId();
  const loadedModel = state.vlmRuntime?.loaded_model || state.latestHealth?.vlm?.loaded_model || null;

  cardsEl.innerHTML = models
    .map((m) => {
      const isSelected = m.name === selectedId;
      const isInRam = loadedModel === m.name;
      const isTight = m.ram_fit === "tight";

      let badgeHtml = "";
      if (isInRam) {
        badgeHtml = `<span class="settings-model-badge is-ram">In RAM</span>`;
      } else if (m.downloaded) {
        badgeHtml = `<span class="settings-model-badge is-ready">Cached ✓</span>`;
      } else if (m.recommended_for_device) {
        badgeHtml = `<span class="settings-model-badge is-rec">Recommended</span>`;
      } else if (isTight) {
        badgeHtml = `<span class="settings-model-badge is-tight">RAM tight</span>`;
      }

      const metaParts = [];
      if (m.parameter_size) metaParts.push(m.parameter_size);
      if (m.size_gb !== undefined && m.size_gb !== null) metaParts.push(`${m.size_gb} GB`);

      return `
        <button type="button" class="settings-model-card ${isSelected ? "is-selected" : ""} ${isTight ? "is-tight" : ""}" data-settings-model-id="${esc(m.name)}" role="radio" aria-checked="${isSelected ? "true" : "false"}">
          <div class="settings-model-card-top">
            <span class="settings-model-card-name">${esc(shortModelLabel(m.name))}</span>
            ${badgeHtml}
          </div>
          <div class="settings-model-card-meta">
            <span>${esc(metaParts.join(" · "))}</span>
          </div>
        </button>
      `;
    })
    .join("");

  if (typeof cardsEl.querySelectorAll === "function") {
    cardsEl.querySelectorAll(".settings-model-card").forEach((card) => {
      card.addEventListener("click", () => {
        const modelId = card.dataset.settingsModelId || "";
        if (selectEl) {
          selectEl.value = modelId;
        }
        updateModelSelectButtons();
        syncVlmPresetCards();
        renderSettingsModelCards();
        saveSettingsAuto();
      });
    });
  }
}

export function syncVlmPresetCards() {
  const container = $("#settings-vlm-presets");
  const customBadge = $("#vlm-preset-custom-badge");
  const modelId = getSelectedModelId();
  const presets = getPresetsForModel(modelId);
  const cur = getCurrentTuningValues();
  const matchedKey = findMatchingPresetKey(presets, cur);

  if (customBadge) {
    customBadge.classList.toggle("hidden", Boolean(matchedKey));
  }
  if (!container) return;

  container.innerHTML = presets
    .map((p) => {
      const active = p.key === matchedKey;
      return `
        <button type="button" class="vlm-preset-pill ${active ? "is-selected" : ""}" data-vlm-preset="${esc(p.key)}" aria-pressed="${active ? "true" : "false"}">
          <span class="vlm-preset-label">${esc(p.label)}</span>
          <span class="vlm-preset-desc">${esc(p.desc)}</span>
        </button>
      `;
    })
    .join("");

  if (typeof container.querySelectorAll === "function") {
    container.querySelectorAll(".vlm-preset-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = presets.find((p) => p.key === btn.dataset.vlmPreset);
        if (!preset) return;
        if ($("#set-thinking-mode")) $("#set-thinking-mode").value = preset.thinking_mode;
        if ($("#set-vision-detail")) $("#set-vision-detail").value = preset.vision_detail;
        if ($("#set-max-progressive-pages")) {
          $("#set-max-progressive-pages").value = String(preset.max_progressive_pages);
        }
        if ($("#set-threshold")) {
          $("#set-threshold").value = String(preset.confidence_threshold);
        }
        if ($("#threshold-val")) {
          $("#threshold-val").textContent = Number(preset.confidence_threshold).toFixed(2);
        }
        if ($("#max-pages-val")) {
          const n = preset.max_progressive_pages;
          $("#max-pages-val").textContent = `${n} page${n === 1 ? "" : "s"}`;
        }
        syncVlmSettingsUi();
        saveSettingsAuto();
      });
    });
  }
}

function syncFineTuneSummary() {
  const summaryEl = $("#vlm-finetune-summary");
  if (!summaryEl) return;
  const cur = getCurrentTuningValues();
  const thinkLabel = THINKING_LABELS[cur.thinking_mode] || cur.thinking_mode;
  const detailLabel = DETAIL_LABELS[cur.vision_detail] || cur.vision_detail;
  const pagesLabel = `${cur.max_progressive_pages} page${cur.max_progressive_pages === 1 ? "" : "s"}`;
  const pctLabel = `${Math.round(cur.confidence_threshold * 100)}%`;
  summaryEl.textContent = `Thinking: ${thinkLabel} · Detail: ${detailLabel} · ${pagesLabel} · ${pctLabel}`;
}

function syncSegmentedGroups() {
  if (typeof document.querySelectorAll !== "function") return;
  document.querySelectorAll("[data-seg-for]").forEach((group) => {
    const targetId = group.dataset?.segFor || group.getAttribute?.("data-seg-for");
    if (!targetId) return;
    const selectEl = $(`#${targetId}`);
    const curVal = selectEl ? selectEl.value : "";
    if (typeof group.querySelectorAll !== "function") return;
    group.querySelectorAll("[data-seg-value]").forEach((btn) => {
      const btnVal = btn.dataset?.segValue ?? btn.getAttribute?.("data-seg-value");
      const active = btnVal === curVal;
      btn.classList.toggle("is-active", active);
      if (typeof btn.setAttribute === "function") {
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      }
    });
  });
}

export function syncVlmSettingsUi() {
  renderSettingsModelCards();
  syncVlmPresetCards();
  syncFineTuneSummary();
  syncSegmentedGroups();
}

export function initVlmSettingsUi() {
  const toggleBtn = $("#vlm-finetune-toggle");
  const panel = $("#vlm-finetune-panel");
  const chevron = $("#vlm-finetune-chevron");
  if (toggleBtn && panel) {
    toggleBtn.addEventListener("click", () => {
      const opening = panel.classList.contains("hidden");
      panel.classList.toggle("hidden", !opening);
      if (typeof toggleBtn.setAttribute === "function") {
        toggleBtn.setAttribute("aria-expanded", opening ? "true" : "false");
      }
      if (chevron) {
        chevron.textContent = opening ? "Hide ▾" : "Customize ▸";
      }
    });
  }

  if (typeof document.querySelectorAll === "function") {
    document.querySelectorAll("[data-seg-for]").forEach((group) => {
      const targetId = group.dataset?.segFor || group.getAttribute?.("data-seg-for");
      if (!targetId || typeof group.querySelectorAll !== "function") return;
      group.querySelectorAll("[data-seg-value]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const selectEl = $(`#${targetId}`);
          const nextVal = btn.dataset?.segValue ?? btn.getAttribute?.("data-seg-value") ?? "";
          if (!selectEl || selectEl.value === nextVal) return;
          selectEl.value = nextVal;
          selectEl.dispatchEvent(new Event("change", { bubbles: true }));
        });
      });
    });
  }

  syncVlmSettingsUi();
}
