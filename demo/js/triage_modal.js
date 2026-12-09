/** Lightweight text-only LLM category triage UI (inline in Bundle Inspector + standalone modal). */

import { closeAnimatedModal, setModalCompact, showAnimatedModal } from "./modals.js";
import { loadSettings } from "./settings.js";
import { $ } from "./state.js";
import {
  api,
  esc,
  formatLabelDisplay,
  getCategoryTone,
  handleActionError,
  renderConfidenceTag,
  toast,
} from "./utils.js";
import { loadVaultDocuments } from "./vault_grid.js";

export function renderTriageMatchRow(match, { checked = true } = {}) {
  const confPct = Math.round((Number(match.confidence) || 0) * 100);
  const metaParts = [match.doc_date || "No date", match.current_category || "Other"];
  if (match.reason) metaParts.push(match.reason);
  return `
    <label class="bundle-doc-row triage-match-row" data-triage-match="1" data-doc-id="${Number(match.doc_id)}">
      <input type="checkbox" class="bundle-doc-cb" data-triage-match="1" value="${Number(match.doc_id)}" ${checked ? "checked" : ""} />
      <div class="bundle-doc-info">
        <div class="bundle-doc-title-row">
          <strong style="font-size:13px;">${esc(match.title || match.vault_rel_path)}</strong>
          <span class="tag tag-info">Triage ${confPct}%</span>
          <span class="tag ${getCategoryTone(match.current_category || "Other")}">${esc(formatLabelDisplay(match.current_category || "Other"))}</span>
        </div>
        <div class="bundle-doc-path muted" style="font-size:11.5px;">${esc(metaParts.join(" · "))}</div>
      </div>
    </label>
  `;
}

export async function runInlineBundleTriage({
  targetCategory,
  scope = "smart",
  excludeDocIds = [],
  statusEl = null,
  listEl = null,
  triggerBtn = null,
  onUpdated = null,
}) {
  if (!targetCategory || !listEl) return null;
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = "Scanning…";
  }
  if (statusEl) statusEl.textContent = "Evaluating existing documents…";
  try {
    const res = await api("/api/labels/triage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_category: targetCategory,
        scope,
        exclude_doc_ids: excludeDocIds,
        min_confidence: 0.65,
      }),
    });
    listEl.querySelectorAll('[data-triage-match="1"]').forEach((el) => el.remove());
    const matches = Array.isArray(res.matches) ? res.matches : [];
    if (matches.length) {
      const html = matches
        .map((m) => renderTriageMatchRow(m, { checked: Number(m.confidence) >= 0.75 }))
        .join("");
      listEl.insertAdjacentHTML("beforeend", html);
    }
    if (statusEl) {
      const secs = ((Number(res.duration_ms) || 0) / 1000).toFixed(1);
      statusEl.textContent = matches.length
        ? `Found ${matches.length} additional match${matches.length === 1 ? "" : "es"} across ${res.evaluated_count} docs (${secs}s)`
        : `No additional matches among ${res.evaluated_count} evaluated docs (${secs}s)`;
    }
    if (typeof onUpdated === "function") onUpdated(res);
    return res;
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message || "Triage scan failed";
    handleActionError(err);
    return null;
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = "Find matching existing docs";
    }
  }
}

export function openCategoryTriageModal(targetCategory) {
  const modal = $("#doc-modal");
  setModalCompact(true);
  const labelDisplay = formatLabelDisplay(targetCategory);
  $("#modal-title").textContent = `Find Docs for “${labelDisplay}”`;
  $("#modal-body").innerHTML = `
    <div class="triage-modal-body">
      <p class="muted" style="margin:0; font-size:13px;">
        Lightweight text-only triage checks existing document metadata and extracted text against
        <strong>${esc(labelDisplay)}</strong> without re-scanning PDF images.
      </p>
      <div class="triage-bar">
        <label class="field" style="flex:1; margin:0;">
          <span>Search Scope</span>
          <select id="triage-modal-scope">
            <option value="smart">Smart (Other + unruled docs)</option>
            <option value="parent_other">Other / parent category docs</option>
            <option value="all">All other categories</option>
          </select>
        </label>
        <button id="triage-modal-scan-btn" type="button" class="btn btn-secondary">Scan Existing Docs</button>
      </div>
      <div id="triage-modal-status" class="muted" style="font-size:12.5px;">Choose a scope and run a scan.</div>
      <div id="triage-modal-list" class="bundle-doc-list"></div>
      <div class="triage-modal-footer">
        <button id="triage-modal-apply-btn" type="button" class="btn btn-primary" disabled>Move Selected (0)</button>
      </div>
    </div>
  `;

  const scopeSel = $("#triage-modal-scope");
  const scanBtn = $("#triage-modal-scan-btn");
  const statusEl = $("#triage-modal-status");
  const listEl = $("#triage-modal-list");
  const applyBtn = $("#triage-modal-apply-btn");

  const updateApplyCount = () => {
    const count = listEl.querySelectorAll(".bundle-doc-cb:checked").length;
    applyBtn.disabled = count === 0;
    applyBtn.textContent = `Move Selected (${count})`;
  };

  listEl.addEventListener("change", updateApplyCount);

  scanBtn.addEventListener("click", async () => {
    scanBtn.disabled = true;
    scanBtn.textContent = "Scanning…";
    statusEl.textContent = "Running lightweight text triage…";
    listEl.innerHTML = "";
    updateApplyCount();
    try {
      const res = await api("/api/labels/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_category: targetCategory,
          scope: scopeSel.value,
          min_confidence: 0.65,
        }),
      });
      const matches = Array.isArray(res.matches) ? res.matches : [];
      const secs = ((Number(res.duration_ms) || 0) / 1000).toFixed(1);
      if (!matches.length) {
        statusEl.textContent = `Evaluated ${res.evaluated_count} docs in ${secs}s — no matches found.`;
      } else {
        statusEl.textContent = `Found ${matches.length} candidate${matches.length === 1 ? "" : "s"} out of ${res.evaluated_count} docs (${secs}s).`;
        listEl.innerHTML = matches
          .map((m) => `
            <label class="bundle-doc-row triage-match-row">
              <input type="checkbox" class="bundle-doc-cb" value="${Number(m.doc_id)}" ${Number(m.confidence) >= 0.75 ? "checked" : ""} />
              <div class="bundle-doc-info">
                <div class="bundle-doc-title-row">
                  <strong style="font-size:13px;">${esc(m.title || m.vault_rel_path)}</strong>
                  ${renderConfidenceTag(m.confidence)}
                  <span class="tag ${getCategoryTone(m.current_category || "Other")}">${esc(formatLabelDisplay(m.current_category || "Other"))}</span>
                </div>
                <div class="bundle-doc-path muted" style="font-size:11.5px;">${esc([m.doc_date || "No date", m.reason].filter(Boolean).join(" · "))}</div>
              </div>
            </label>
          `)
          .join("");
      }
      updateApplyCount();
    } catch (err) {
      statusEl.textContent = err.message || "Triage failed";
      handleActionError(err);
    } finally {
      scanBtn.disabled = false;
      scanBtn.textContent = "Scan Existing Docs";
    }
  });

  applyBtn.addEventListener("click", async () => {
    const docIds = Array.from(listEl.querySelectorAll(".bundle-doc-cb:checked")).map((cb) =>
      Number(cb.value)
    );
    if (!docIds.length) return;
    applyBtn.disabled = true;
    applyBtn.textContent = "Moving…";
    try {
      const res = await api("/api/labels/triage/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_category: targetCategory,
          doc_ids: docIds,
          add_category: true,
        }),
      });
      toast(`Moved ${res.moved_count} document(s) into “${labelDisplay}”`);
      closeAnimatedModal(modal);
      await Promise.all([loadSettings(), loadVaultDocuments()]);
    } catch (err) {
      handleActionError(err);
      applyBtn.disabled = false;
      updateApplyCount();
    }
  });

  showAnimatedModal(modal);
}
