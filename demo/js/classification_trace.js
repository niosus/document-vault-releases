/** Collapsible AI Reasoning & progressive scan trace viewer for documents, activity, and preview. */

import { closeAnimatedModal, showAnimatedModal } from "./modals.js";
import { $ } from "./state.js";
import { api, esc, prefersReducedMotion, renderConfidenceTag, renderReliabilityTag } from "./utils.js";

const STOP_REASON_LABELS = {
  confident_stop: "Confident early stop",
  converged_stop: "Result stabilized",
  all_pages_scanned: "All pages scanned",
  max_pages_reached: "Max page limit reached",
  rule_matched_early: "Rule matched early",
  fallback_suggested_category: "Fallback suggested new category",
  fallback_confirmed_other: 'Fallback confirmed "Other"',
  category_fallback_error: "Fallback skipped (error)",
  continue_missing_or_low_date: "Date uncertain — checked more",
  continue_low_label_confidence: "Category uncertain — checked more",
  continue_model_requested_more_pages: "Model requested more pages",
  continue_low_confidence: "Uncertain result — checked more",
};

const SOFT_TOKEN_LABELS = {
  280: "Fast detail",
  560: "Balanced detail",
  1120: "High detail",
};

function formatDurationMs(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return "";
  return num >= 1000 ? `${(num / 1000).toFixed(1)}s` : `${Math.round(num)}ms`;
}

function inferDateStatusLabel(docOrItem, lastStepRes) {
  const raw = String(lastStepRes?.date_status || docOrItem?.date_status || "").toLowerCase();
  const relStatus = String(docOrItem?.reliability_status || "").toLowerCase();
  if (raw === "missing" || !(docOrItem?.doc_date || docOrItem?.suggested_date || lastStepRes?.date)) {
    return { text: "Date: Missing", cls: "tag-warn" };
  }
  if (relStatus === "check_date" || raw === "uncertain") {
    return { text: "Date: Verify", cls: "tag-warn" };
  }
  return { text: "Date: Clear", cls: "tag-ok" };
}

function inferCategoryStatusLabel(docOrItem, lastStepRes) {
  const raw = String(lastStepRes?.category_status || docOrItem?.category_status || "").toLowerCase();
  const relStatus = String(docOrItem?.reliability_status || "").toLowerCase();
  if (raw === "uncertain" || (relStatus === "low" && raw !== "clear")) {
    return { text: "Category: Uncertain", cls: "tag-warn" };
  }
  return { text: "Category: Clear", cls: "tag-ok" };
}

function renderPagePillsHtml(pagesScanned, dateSourcePage, interactive) {
  if (!Array.isArray(pagesScanned) || !pagesScanned.length) return "";
  return pagesScanned
    .map((p) => {
      const pageNum = Number(p);
      const isDate = Number(dateSourcePage) === pageNum;
      const cls = `trace-page-pill${isDate ? " is-date-source" : ""}${interactive ? " is-clickable" : ""}`;
      const label = isDate ? `p.${pageNum} · date` : `p.${pageNum}`;
      return `<button type="button" class="${cls}" data-jump-page="${pageNum}" title="${interactive ? `Jump preview to page ${pageNum}` : `Page ${pageNum}`}">${esc(label)}</button>`;
    })
    .join("");
}

function renderStepsHtml(steps) {
  if (!Array.isArray(steps) || !steps.length) return "";
  const seenPrev = new Set();
  const cards = steps
    .map((step, idx) => {
      const pages = Array.isArray(step.pages) ? step.pages.map(Number) : [];
      const newlyAdded = pages.filter((p) => !seenPrev.has(p));
      pages.forEach((p) => seenPrev.add(p));
      const addedLabel = newlyAdded.length
        ? newlyAdded.map((p) => `p.${p}`).join(", ")
        : pages.map((p) => `p.${p}`).join(", ");
      const res = step.result || {};
      const decisionKey = String(step.decision || "");
      const decisionText = STOP_REASON_LABELS[decisionKey] || decisionKey.replace(/_/g, " ");
      const durText = formatDurationMs(step.duration_ms);
      const stepThinking = String(step.thinking || "").trim();
      const isFallback = step.step_type === "category_fallback";
      const headingLabel = isFallback ? "Category Fallback" : `Pass ${esc(step.step || idx + 1)}`;
      const pagesMeta = isFallback
        ? `Thinking: ${esc(step.thinking_mode || "low")} <span class="muted">(${pages.length} page${pages.length === 1 ? "" : "s"})</span>`
        : `+ ${esc(addedLabel || "Preview")} <span class="muted">(${pages.length} total)</span>`;
      return `
        <div class="trace-step-card">
          <div class="trace-step-head">
            <span class="trace-step-num">${headingLabel}</span>
            <span class="trace-step-pages" title="Cumulative context: ${esc(pages.map((p) => `p.${p}`).join(", "))}">${pagesMeta}</span>
            ${decisionText ? `<span class="tag tag-subtle">${esc(decisionText)}</span>` : ""}
            ${durText ? `<span class="muted trace-step-dur">${esc(durText)}</span>` : ""}
          </div>
          <div class="trace-step-result">
            ${res.date ? `<span>Date: <strong>${esc(res.date)}</strong>${res.date_source_page ? ` <span class="muted">(p.${esc(res.date_source_page)})</span>` : ""}</span>` : `<span class="muted">No date</span>`}
            ${res.category ? `<span>Category: <strong>${esc(res.category)}</strong></span>` : ""}
            ${res.suggested_new_category ? `<span>Suggested: <strong>${esc(res.suggested_new_category)}</strong></span>` : ""}
            ${res.title ? `<span>Title: <strong>${esc(res.title)}</strong></span>` : ""}
          </div>
          ${res.date_evidence ? `<div class="trace-evidence-quote">Evidence: “${esc(res.date_evidence)}”</div>` : ""}
          ${res.reason ? `<div class="trace-step-reason">${esc(res.reason)}</div>` : ""}
          ${stepThinking ? `
            <details class="thinking-details trace-thinking-details">
              <summary>Model thinking (${stepThinking.length} chars)</summary>
              <div class="trace-thinking-shell">
                <div class="trace-thinking-inner">
                  <pre class="thinking-box">${esc(stepThinking)}</pre>
                </div>
              </div>
            </details>
          ` : ""}
        </div>
      `;
    })
    .join("");
  return `
    <div class="trace-steps-section">
      <div class="trace-section-label">Progressive Scan Steps</div>
      <div class="trace-steps-list">${cards}</div>
    </div>
  `;
}

export function bindAnimatedDetails(detailsEl) {
  if (!detailsEl) return;
  const summary = detailsEl.querySelector(":scope > summary") || detailsEl.querySelector("summary");
  if (!summary) return;
  if (detailsEl.open) detailsEl.classList.add("is-expanded");
  let closeTimer = null;
  summary.addEventListener("click", (e) => {
    e.preventDefault();
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (detailsEl.open && !detailsEl.classList.contains("is-closing")) {
      if (prefersReducedMotion()) {
        detailsEl.classList.remove("is-expanded", "is-closing");
        detailsEl.open = false;
        return;
      }
      detailsEl.classList.add("is-closing");
      detailsEl.classList.remove("is-expanded");
      closeTimer = setTimeout(() => {
        detailsEl.open = false;
        detailsEl.classList.remove("is-closing");
        closeTimer = null;
      }, 240);
    } else {
      detailsEl.classList.remove("is-closing");
      detailsEl.open = true;
      if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
        detailsEl.classList.add("is-expanded");
      } else {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (detailsEl.open) detailsEl.classList.add("is-expanded");
          });
        });
      }
    }
  });
}

export function openDrawerAnimated(drawerEl) {
  if (!drawerEl) return;
  clearTimeout(Number(drawerEl.dataset.animTimer || 0));
  drawerEl.classList.remove("hidden");
  if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
    drawerEl.classList.add("is-open");
    return;
  }
  drawerEl.classList.remove("is-open");
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (!drawerEl.classList.contains("hidden")) {
        drawerEl.classList.add("is-open");
      }
    });
  });
}

export function closeDrawerAnimated(drawerEl) {
  if (!drawerEl) return;
  clearTimeout(Number(drawerEl.dataset.animTimer || 0));
  if (prefersReducedMotion()) {
    drawerEl.classList.remove("is-open");
    drawerEl.classList.add("hidden");
    return;
  }
  const finishClose = () => {
    clearTimeout(Number(drawerEl.dataset.animTimer || 0));
    if (!drawerEl.classList.contains("is-open")) {
      drawerEl.classList.add("hidden");
    }
  };
  const onEnd = (e) => {
    if (e.target === drawerEl && e.propertyName === "grid-template-rows") {
      drawerEl.removeEventListener("transitionend", onEnd);
      finishClose();
    }
  };
  drawerEl.addEventListener("transitionend", onEnd);
  drawerEl.classList.remove("is-open");
  const timer = setTimeout(() => {
    drawerEl.removeEventListener("transitionend", onEnd);
    finishClose();
  }, 300);
  drawerEl.dataset.animTimer = String(timer);
}

export function renderClassificationTracePanel(
  docOrItem,
  { onJumpToPage = null, onOpenSettings = null, isReview = false, open = false } = {}
) {
  const trace = docOrItem?.classification_trace || null;
  const reason = String(docOrItem?.reason || "").trim();
  const thinking = String(docOrItem?.thinking || "").trim();
  const hasReliability =
    Array.isArray(docOrItem?.reliability_reasons) && docOrItem.reliability_reasons.length > 0;
  if (!trace && !reason && !thinking && !hasReliability) {
    return null;
  }

  const steps = Array.isArray(trace?.steps) ? trace.steps : [];
  const lastStepRes = steps.length ? steps[steps.length - 1]?.result || {} : {};
  const pagesScanned = Array.isArray(trace?.pages_scanned)
    ? trace.pages_scanned
    : Array.isArray(trace?.scanned_pages)
      ? trace.scanned_pages
      : [];
  const totalPages = Number(trace?.total_pages || docOrItem?.page_count || pagesScanned.length || 0);
  const dateSourcePage = docOrItem?.date_source_page ?? lastStepRes.date_source_page ?? null;
  const dateEvidence = String(docOrItem?.date_evidence || lastStepRes.date_evidence || "").trim();

  const summaryParts = [];
  if (pagesScanned.length) {
    summaryParts.push(totalPages > 1 ? `Scanned ${pagesScanned.length}/${totalPages} pages` : "1 page");
  }
  const stopLabel = STOP_REASON_LABELS[trace?.stop_reason] || "";
  if (stopLabel) summaryParts.push(stopLabel);
  const totalDur = formatDurationMs(trace?.total_duration_ms);
  if (totalDur) summaryParts.push(totalDur);

  const metaTags = [];
  const datePill = inferDateStatusLabel(docOrItem, lastStepRes);
  const catPill = inferCategoryStatusLabel(docOrItem, lastStepRes);
  metaTags.push(`<span class="tag ${datePill.cls}">${esc(datePill.text)}${dateSourcePage ? ` · p.${esc(dateSourcePage)}` : ""}</span>`);
  metaTags.push(`<span class="tag ${catPill.cls}">${esc(catPill.text)}</span>`);
  if (trace?.model) {
    metaTags.push(`<span class="tag tag-subtle">${esc(trace.model)}</span>`);
  }
  const detailLabel = SOFT_TOKEN_LABELS[trace?.vision_soft_tokens];
  if (detailLabel) {
    metaTags.push(`<span class="tag tag-subtle">${esc(detailLabel)}</span>`);
  }
  if (trace?.thinking_mode && trace.thinking_mode !== "off") {
    metaTags.push(`<span class="tag tag-subtle">Thinking: ${esc(trace.thinking_mode)}</span>`);
  }
  if (docOrItem?.manually_categorized) {
    metaTags.push(`<span class="tag tag-info">Manually categorized</span>`);
  }

  const statusBadge = docOrItem?.reliability_status
    ? renderReliabilityTag(docOrItem)
    : renderConfidenceTag(docOrItem?.confidence);

  const reliabilityHtml = hasReliability
    ? `<div class="trace-rel-tags">${docOrItem.reliability_reasons
        .map((r) => `<span class="tag tag-warn">${esc(r)}</span>`)
        .join("")}</div>`
    : "";

  const fallbackThinkingHtml =
    !steps.length && thinking
      ? `<details class="thinking-details trace-thinking-details">
           <summary>Model Thinking</summary>
           <div class="trace-thinking-shell">
             <div class="trace-thinking-inner">
               <pre class="thinking-box">${esc(thinking)}</pre>
             </div>
           </div>
         </details>`
      : "";

  const details = document.createElement("details");
  details.className = `ai-trace-panel${isReview ? " is-review" : ""}${open ? " is-expanded" : ""}`;
  if (open) details.open = true;

  details.innerHTML = `
    <summary class="ai-trace-summary">
      <span class="ai-trace-title">AI Reasoning</span>
      <span class="ai-trace-meta">${esc(summaryParts.join(" · ") || "Decision trace")}</span>
      ${statusBadge}
    </summary>
    <div class="ai-trace-shell">
      <div class="ai-trace-inner">
        <div class="ai-trace-body">
          ${metaTags.length ? `<div class="trace-meta-row">${metaTags.join("")}</div>` : ""}
          ${pagesScanned.length ? `
            <div class="trace-pages-row">
              <span class="trace-section-label">Pages inspected:</span>
              <div class="trace-page-pills">${renderPagePillsHtml(pagesScanned, dateSourcePage, Boolean(onJumpToPage))}</div>
            </div>
          ` : ""}
          ${reliabilityHtml}
          ${dateEvidence ? `<div class="trace-evidence-quote"><strong>Date evidence${dateSourcePage ? ` (p.${esc(dateSourcePage)})` : ""}:</strong> “${esc(dateEvidence)}”</div>` : ""}
          ${reason ? `<div class="trace-final-reason">${esc(reason)}</div>` : ""}
          ${renderStepsHtml(steps)}
          ${fallbackThinkingHtml}
          ${onOpenSettings ? `
            <div class="trace-footer">
              <button type="button" class="btn-link trace-open-settings-btn">Tune AI scan settings →</button>
            </div>
          ` : ""}
        </div>
      </div>
    </div>
  `;

  bindAnimatedDetails(details);
  details.querySelectorAll(".trace-thinking-details").forEach((nested) => {
    bindAnimatedDetails(nested);
  });

  if (onJumpToPage) {
    details.querySelectorAll("[data-jump-page]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        const pageNum = Number(btn.dataset.jumpPage);
        if (Number.isInteger(pageNum) && pageNum >= 1) {
          onJumpToPage(pageNum);
        }
      });
    });
  }

  if (onOpenSettings) {
    details.querySelector(".trace-open-settings-btn")?.addEventListener("click", () => {
      onOpenSettings();
    });
  }

  return details;
}

export async function openAiReasoningModal({
  docId = null,
  doc = null,
  title = "",
  onJumpToPage = null,
  onOpenSettings = null,
} = {}) {
  const modal = $("#reasoning-modal");
  if (!modal) return;
  const heading = title || doc?.title || doc?.vault_rel_path || "Document";
  $("#reasoning-modal-title").textContent = `AI Reasoning — ${heading}`;

  $("#reasoning-modal-body").innerHTML = `
    <div class="ai-reasoning-modal-body">
      <div id="reasoning-modal-slot"><span class="muted" style="font-size:13px;">Loading AI reasoning…</span></div>
      <div class="modal-footer-actions" style="justify-content:flex-end;">
        <button id="reasoning-close-btn" type="button" class="btn btn-primary">Close</button>
      </div>
    </div>
  `;

  $("#reasoning-close-btn")?.addEventListener("click", () => closeAnimatedModal(modal));
  showAnimatedModal(modal);

  let resolvedDoc = doc;
  if (!resolvedDoc && docId) {
    try {
      resolvedDoc = await api(`/api/documents/${Number(docId)}`);
    } catch (err) {
      const slot = $("#reasoning-modal-slot");
      if (slot) slot.innerHTML = `<span class="muted" style="font-size:13px;">${esc(err.message || "Could not load trace")}</span>`;
      return;
    }
  }

  const slot = $("#reasoning-modal-slot");
  if (!slot || modal.classList.contains("hidden")) return;
  slot.innerHTML = "";
  const panel = renderClassificationTracePanel(resolvedDoc, {
    open: true,
    onJumpToPage: onJumpToPage
      ? (pageNum) => {
          closeAnimatedModal(modal);
          onJumpToPage(pageNum);
        }
      : null,
    onOpenSettings: onOpenSettings
      ? () => {
          closeAnimatedModal(modal);
          onOpenSettings();
        }
      : null,
  });
  if (panel) {
    slot.appendChild(panel);
  } else {
    slot.innerHTML = `<span class="muted" style="font-size:13px;">No AI reasoning recorded for this document.</span>`;
  }
}
