/** Shared formatting, escaping, API client, toast, reliability badges, and live path preview helpers. */

import { openLicenseModal } from "./license.js";
import { $, state } from "./state.js";
import { refreshHealth } from "./vlm.js";

export function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

export function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getCategoryTone(category) {
  const root = String(category || "").split("/")[0].trim();
  let hash = 0;
  for (let i = 0; i < root.length; i += 1) {
    hash = (hash * 31 + root.charCodeAt(i)) >>> 0;
  }
  return `tone-${hash % 8}`;
}

export function formatLabelDisplay(label) {
  return String(label || "")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" / ");
}

export function extractRuleClue(title, filename, reason = "") {
  const cleanTitle = String(title || filename || "")
    .replace(/\.[^.]+$/, "")
    .replace(/^(?:undated|\d{4}[-_.]\d{2}[-_.]\d{2}|\d{2}[-_.]\d{2}[-_.]\d{4})[\s_-]+/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let cleanReason = String(reason || "")
    .replace(/Initial\s+(?:classification\s+|pass\s+)?(?:fell back to|selected|picked)\s+"?Other"?[^.]*\.?/gi, "")
    .replace(/(?:Primary|Signature|Execution|Issue|Statement)?\s*Date\s+[\w./-]+\s+(?:found|visible|cited)[^.]*\.?/gi, "")
    .replace(/No\s+(?:primary\s+)?date\s+(?:found|visible)[^.]*\.?/gi, "")
    .replace(/\s*(?:citing|on|from)\s+(?:the\s+)?(?:Document\s+)?Page\s+\d+\.?/gi, "")
    .replace(/\s*\((?:Document\s+)?[Pp]age\s+\d+\)/g, "")
    .replace(/\bDocument\s+Page\s+\d+\b/gi, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s.,;:-]+|[\s.,;:-]+$/g, "")
    .trim();

  let desc = "";
  if (cleanReason.length >= 12) {
    if (cleanTitle) {
      const reasonLower = cleanReason.toLowerCase();
      const titleTokens = cleanTitle
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !/^\d+$/.test(w));
      const hasNovelToken = titleTokens.some((tok) => !reasonLower.includes(tok.toLowerCase()));
      desc = hasNovelToken ? `${cleanTitle} — ${cleanReason}` : cleanReason;
    } else {
      desc = cleanReason;
    }
  } else if (cleanTitle) {
    desc = `documents like ${cleanTitle}`;
  }

  if (desc.length > 160) {
    const cut = desc.slice(0, 157);
    const lastSpace = cut.lastIndexOf(" ");
    desc = `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trim()}…`;
  }
  return desc;
}

export function formatRelativeOrShortTime(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec >= 0 && diffSec < 60) return "Just now";
  if (diffSec >= 60 && diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" }) +
    " · " +
    d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function toast(message, isError = false) {
  const el = document.createElement("div");
  el.className = `toast ${isError ? "toast-error" : ""}`;
  el.textContent = message;
  $("#toast-container").appendChild(el);
  setTimeout(() => {
    el.classList.add("toast-hide");
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

export function removeCardSmoothly(cardEl, onDone) {
  cardEl.classList.add("card-exiting");
  setTimeout(() => {
    cardEl.remove();
    if (onDone) onDone();
  }, 200);
}

const API_TOKEN_HEADER = "X-DV-Token";
const TOKEN_RELOAD_KEY = "dv-api-token-reload-at";
let cachedApiToken = null;

/** Per-launch API token the server injected into `<meta name="dv-api-token">` (empty in the demo). */
export function apiToken() {
  if (cachedApiToken === null) {
    const meta =
      typeof document?.querySelector === "function" ? document.querySelector('meta[name="dv-api-token"]') : null;
    cachedApiToken = meta?.getAttribute("content") || "";
  }
  return cachedApiToken;
}

/**
 * `fetch` for `/api/*` that adds the `X-DV-Token` header. Use this (or `api()`) for every
 * API call; `<img src>` and download links rely on the server's SameSite=Strict cookie instead.
 */
export async function apiFetch(url, options = {}) {
  const token = apiToken();
  const headers = new Headers(options.headers || {});
  if (token && !headers.has(API_TOKEN_HEADER)) headers.set(API_TOKEN_HEADER, token);
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) recoverFromStaleApiToken(res);
  return res;
}

/** The server restarted with a new token (app relaunch, dev reload): reload once to pick it up. */
function recoverFromStaleApiToken(res) {
  res
    .clone()
    .json()
    .then((data) => {
      if (data?.detail?.code !== "invalid_api_token") return;
      const last = Number(sessionStorage.getItem(TOKEN_RELOAD_KEY) || 0);
      if (Date.now() - last < 30000) return;
      sessionStorage.setItem(TOKEN_RELOAD_KEY, String(Date.now()));
      window.location.reload();
    })
    .catch(() => {});
}

export async function api(url, options = {}) {
  const res = await apiFetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detailObj =
      data && typeof data.detail === "object" && data.detail !== null ? data.detail : null;
    const message =
      detailObj?.message ||
      (typeof data?.detail === "string" ? data.detail : "") ||
      `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    if (detailObj?.code) err.code = detailObj.code;
    if (data?.detail !== undefined) err.detail = data.detail;
    throw err;
  }
  return data;
}

export function isLicenseRequiredError(err) {
  return Boolean(err && (err.code === "license_required" || err.status === 402));
}

export function handleActionError(err, { openModalOnLimit = true } = {}) {
  if (isLicenseRequiredError(err)) {
    refreshHealth();
    toast(err.message, true);
    if (openModalOnLimit) {
      openLicenseModal({ reason: "limit_reached" });
    }
    return true;
  }
  toast(err?.message || "Request failed", true);
  return false;
}

export function shortModelLabel(modelId) {
  if (!modelId) return "";
  const parts = String(modelId).split("/");
  return parts[parts.length - 1] || String(modelId);
}

export function formatBytesGiB(bytes) {
  const n = Number(bytes || 0);
  if (n <= 0) return "0 MB";
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  return `${(n / 1024 ** 2).toFixed(0)} MB`;
}

export function formatUnloadTooltip(seconds) {
  const s = Math.max(0, Math.round(Number(seconds)));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins > 0) return `${mins}m ${rem}s`;
  return `${rem}s`;
}

export function getConfidenceThresholdPct() {
  return Math.round((state.settings?.confidence_threshold ?? 0.75) * 100);
}

export function renderConfidenceTag(confidence, reliabilityStatus = "") {
  const status = String(reliabilityStatus || "").toLowerCase();
  if (status === "verified") {
    return `<span class="tag tag-ok" title="Date and label verified">Verified</span>`;
  }
  if (status === "check_date") {
    return `<span class="tag tag-warn" title="Verify extracted date">Check Date</span>`;
  }
  if (status === "low") {
    return `<span class="tag tag-warn" title="Needs review">Needs Check</span>`;
  }
  if (typeof confidence !== "number" || !Number.isFinite(confidence)) return "";
  const ok = confidence >= (state.settings?.confidence_threshold ?? 0.75);
  return `<span class="tag ${ok ? "tag-ok" : "tag-warn"}">${ok ? "Verified" : "Needs Check"}</span>`;
}

export function renderReliabilityTag(item, { quietIfVerified = false } = {}) {
  const status = String(item?.reliability_status || "").toLowerCase();
  const reasons = Array.isArray(item?.reliability_reasons) ? item.reliability_reasons : [];
  const tip = reasons.length ? reasons.join(" · ") : "";

  if (status === "check_date") {
    return `<span class="tag tag-warn" title="${esc(tip || "Please verify the extracted date")}">Check Date</span>`;
  }
  if (status === "low") {
    return `<span class="tag tag-danger" title="${esc(tip || "Low extraction reliability")}">Low Reliability</span>`;
  }
  if (status === "verified") {
    if (quietIfVerified) return "";
    return `<span class="tag tag-ok" title="${esc(tip || "Date and label verified")}">Verified</span>`;
  }
  if (quietIfVerified) return "";
  return typeof item?.confidence === "number" ? renderConfidenceTag(item.confidence) : "";
}

export function getPreviewPageNumber(filename, fallbackIdx = 0) {
  const match = String(filename || "").match(/_p(\d+)\.png$/i);
  if (match) {
    const n = Number(match[1]);
    if (Number.isInteger(n) && n >= 1) return n;
  }
  return Number(fallbackIdx) + 1;
}

export function extractFiledMeta(entry) {
  const relPath =
    entry.vault_rel_path ||
    (entry.message && entry.message.startsWith("Filed -> ") ? entry.message.slice(9).trim() : "");
  const parts = relPath ? relPath.split("/") : [];
  const category = entry.category || (parts.length > 1 ? parts[0] : "");
  const filenameFromPath = parts.length ? parts[parts.length - 1] : "";
  const title = entry.title || filenameFromPath || entry.filename || "Filed document";
  return { relPath, category, title };
}

export function buildCategoryOptions(selected, extraSuggestion, opts = {}) {
  const { includeCustom = false } = opts;
  const cats = [...(state.settings?.categories || ["Finance", "Taxes", "Medical", "Other"])];
  if (extraSuggestion && !cats.some((c) => c.toLowerCase() === extraSuggestion.toLowerCase())) {
    cats.push(extraSuggestion);
  }
  if (selected && selected !== "__custom__" && !cats.some((c) => c.toLowerCase() === selected.toLowerCase())) {
    cats.push(selected);
  }
  const sorted = [...cats].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const html = sorted
    .map((c) => `<option value="${esc(c)}" ${c.toLowerCase() === String(selected).toLowerCase() ? "selected" : ""}>${esc(formatLabelDisplay(c))}</option>`)
    .join("");
  return includeCustom
    ? `${html}<option value="__custom__"${selected === "__custom__" ? " selected" : ""}>+ Custom label…</option>`
    : html;
}

export function resolveCategoryValue(selectEl, customInputEl, fallback = "Other") {
  const raw = (selectEl?.value || "").trim();
  if (raw === "__custom__") {
    return (customInputEl?.value || "").trim();
  }
  return raw || fallback;
}

export const REASON_LABELS = {
  low_confidence: "Low Confidence",
  missing_date: "Missing Date",
  duplicate_hash: "Exact Duplicate",
  new_category: "New Category Suggested",
  other_category: 'Confirm "Other" Category',
  missing_title: "Missing Title",
  model_error: "Model Error",
  ollama_error: "Model Error",
};

export function bindPreviewSwitcher(cardEl, previewImages) {
  const imgEl = cardEl.querySelector(".preview-img");
  cardEl.querySelectorAll(".page-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.idx);
      imgEl.src = `/api/previews/${encodeURIComponent(previewImages[idx])}`;
      cardEl.querySelectorAll(".page-btn").forEach((b) => b.classList.remove("btn-primary"));
      btn.classList.add("btn-primary");
    });
  });
}

export async function updateLivePathPreview(cardEl, filename, categoryOverride = "") {
  const dateVal = cardEl.querySelector(".inp-date").value;
  const catEl = cardEl.querySelector(".inp-cat");
  const customCatEl = cardEl.querySelector(".inp-custom-cat");
  const catVal = String(categoryOverride || "").trim() || (
    catEl?.value === "__custom__"
      ? (customCatEl?.value || "").trim() || "Other"
      : (catEl?.value || "Other")
  );
  const titleVal = cardEl.querySelector(".inp-title").value;
  try {
    const { rel_path } = await api("/api/intake/preview-path", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: dateVal,
        category: catVal,
        title: titleVal,
        filename,
      }),
    });
    cardEl.querySelector(".live-path-code").textContent = rel_path;
  } catch {
    // ignore
  }
}

export function syncLegacyMigrationRows(count = state.legacyUnknownYearCount) {
  const legacyCount = Math.max(0, Number(count || 0));
  state.legacyUnknownYearCount = legacyCount;
  const row = $("#settings-legacy-undated-row");
  const textEl = $("#settings-legacy-undated-text");
  if (row) {
    row.classList.toggle("hidden", legacyCount === 0);
  }
  if (textEl && legacyCount > 0) {
    textEl.textContent = `${legacyCount} document${legacyCount === 1 ? "" : "s"} still in legacy “Unknown Year” folders.`;
  }
}

export function syncLearnRulePromptPreview(previewEl, messageText, targetLabel, isVisible) {
  if (!previewEl) return;
  if (typeof isVisible === "boolean") {
    previewEl.classList.toggle("hidden", !isVisible);
  }
  const cleanMsg = String(messageText || "").replace(/\s+/g, " ").trim();
  const displayMsg = cleanMsg.length > 72 ? `${cleanMsg.slice(0, 69).trim()}…` : cleanMsg;
  const labelText = targetLabel ? formatLabelDisplay(targetLabel) : "your label";
  previewEl.innerHTML =
    `<span class="prompt-preview-tag">AI prompt:</span> ` +
    `If <span class="prompt-preview-msg">${esc(displayMsg || "<your description>")}</span> ` +
    `→ file under <code>${esc(labelText)}</code>`;
}

export function renderLearnRuleBoxHtml({
  boxId,
  cbId,
  labelId,
  promptPreviewId,
  textareaId,
  clueText = "",
  targetLabel = "",
  boxHidden = true,
  fieldHidden = true,
}) {
  return `<div id="${boxId}" class="learn-rule-box${boxHidden ? " hidden" : ""}">
    <label class="checkbox-field" style="font-size:12px;">
      <input id="${cbId}" type="checkbox" />
      <span id="${labelId}">Always file similar documents under this label</span>
    </label>
    <textarea id="${textareaId}" class="prompt-textarea learn-rule-textarea${fieldHidden ? " hidden" : ""}" rows="3" placeholder="Describe when to file under this label (e.g. Monthly Telekom fiber invoices)">${esc(clueText)}</textarea>
    <div id="${promptPreviewId}" class="learn-rule-prompt-preview${fieldHidden ? " hidden" : ""}" data-target="${esc(targetLabel)}"></div>
  </div>`;
}

export function syncCategoryRuleFields({
  labelCtrl,
  catSel,
  customInp,
  baseCategory,
  addRow,
  addCb,
  addLbl,
  learnBox,
  learnCb,
  learnKw,
  learnLbl,
  previewEl,
}) {
  const isCustom = labelCtrl ? labelCtrl.isCreatorOpen() : catSel?.value === "__custom__";
  if (customInp) customInp.classList.toggle("hidden", !isCustom);
  const chosenCat = labelCtrl
    ? labelCtrl.getEffectiveCategory()
    : resolveCategoryValue(catSel, customInp, isCustom ? "" : baseCategory);
  if (addRow && addCb) {
    const known = (state.settings?.categories || []).some(
      (c) => c.toLowerCase() === chosenCat.toLowerCase()
    );
    addRow.classList.toggle("hidden", known || !chosenCat);
    const key = chosenCat.toLowerCase();
    if (!known && chosenCat) {
      if (addCb.dataset.lastAutoKey !== key) {
        addCb.checked = true;
        addCb.dataset.lastAutoKey = key;
      }
      if (addLbl) addLbl.textContent = `Add "${formatLabelDisplay(chosenCat)}" to saved labels`;
    } else {
      addCb.checked = false;
      delete addCb.dataset.lastAutoKey;
    }
  }
  const displayTarget = chosenCat || "custom label";
  const catChanged = Boolean(chosenCat) && chosenCat.toLowerCase() !== String(baseCategory || "").toLowerCase();
  if (learnBox) learnBox.classList.toggle("hidden", !isCustom && !catChanged && !learnCb?.checked);
  if (learnLbl) learnLbl.textContent = `Always file similar documents under ${formatLabelDisplay(displayTarget)}`;
  if (learnKw && learnCb) learnKw.classList.toggle("hidden", !learnCb.checked);
  syncLearnRulePromptPreview(previewEl, learnKw?.value, displayTarget, Boolean(learnCb?.checked));
  return { chosenCat, isCustom, catChanged };
}

export function collectLearnRulePayload(cbEl, descEl, targetLabel) {
  if (!cbEl?.checked) return null;
  const instr = (descEl?.value || "").trim();
  if (!instr) return null;
  return {
    target_label: targetLabel,
    instruction: instr,
  };
}
