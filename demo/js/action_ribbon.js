/** Animated document ribbon and background AI reclassification coordinator for the Action Needed stepper. */

import { closeAnimatedModal } from "./modals.js";
import { $, state } from "./state.js";
import { api, esc, prefersReducedMotion, toast } from "./utils.js";
import { ensureFastQueuePoll, refreshHealth } from "./vlm.js";

const ACTIVE_QUEUE_STATES = new Set(["pending", "waiting_for_model", "loading", "rendering", "thinking", "classifying"]);

let kbdListenerBound = false;

export function ensureStepperKbdListener() {
  if (kbdListenerBound || typeof document === "undefined") return;
  kbdListenerBound = true;
  document.addEventListener("keydown", (e) => {
    const modal = $("#doc-modal");
    const root = $("#action-stepper-root");
    const reasoningModal = $("#reasoning-modal");
    if (!modal || modal.classList.contains("hidden") || !root || !root.isConnected) return;
    if (reasoningModal && !reasoningModal.classList.contains("hidden")) return;
    if ($("#confirm-modal-panel")) return;

    const tag = (e.target && e.target.tagName ? e.target.tagName : "").toLowerCase();
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      $("#stepper-primary-btn")?.click();
      return;
    }
    if (tag === "input" || tag === "textarea" || tag === "select" || tag === "button") return;

    if (e.key === "Enter") {
      e.preventDefault();
      $("#stepper-primary-btn")?.click();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      $("#stepper-next-btn")?.click();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      $("#stepper-prev-btn")?.click();
    }
  });
}

export function getItemFields(entry) {
  if (entry.kind === "review") {
    const item = entry.data;
    return {
      date: String(item.suggested_date || ""),
      category: String(item.suggested_category || "Other"),
      title: String(item.suggested_title || item.original_filename || ""),
      filename: String(item.original_filename || "document.pdf"),
    };
  }
  const doc = entry.data;
  return {
    date: String(doc.doc_date || ""),
    category: String(doc.category || "Other"),
    title: String(doc.title || doc.original_filename || ""),
    filename: String(doc.vault_rel_path || doc.original_filename || "document.pdf"),
  };
}

export function ribbonEntryKey(entry) {
  return `${entry?.kind || "review"}:${entry?.data?.id ?? ""}`;
}

export function createRibbonController({
  modal,
  queue,
  getCurrentIdx,
  setCurrentIdx,
  onSelectKey,
  onRenderCurrent,
  onChanged,
}) {
  const inFlightReclass = new Map();
  const justUpdatedKeys = new Set();
  const reappearingKeys = new Set();
  let pollTimer = null;
  let reappearClearTimer = null;

  const stopPolling = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (reappearClearTimer) {
      clearTimeout(reappearClearTimer);
      reappearClearTimer = null;
    }
  };

  const renderRibbonIntoMount = (mountEl = $("#stepper-ribbon-mount")) => {
    if (!mountEl) return;
    const curIdx = getCurrentIdx();
    const tilesHtml = queue
      .map((entry, idx) => {
        const key = ribbonEntryKey(entry);
        const obj = entry.data || {};
        const isReview = entry.kind === "review";
        const isActive = idx === curIdx;
        const label = isReview ? (obj.suggested_title || obj.original_filename || "Document") : (obj.title || obj.original_filename || "Document");
        const img = obj.preview_images?.[0] ? `/api/previews/${encodeURIComponent(obj.preview_images[0])}` : "";
        const isUpdated = justUpdatedKeys.has(key);
        const isReappearing = reappearingKeys.has(key);
        const dotCls = isUpdated ? "is-updated" : isReview ? "is-review" : "is-verify";
        const dotTip = isUpdated ? "Updated by AI" : isReview ? "Pending Filing" : "Needs Verification";
        return `
          <button
            type="button"
            class="${["stepper-ribbon-tile", isActive ? "is-active" : "", isReappearing ? "is-reappearing" : ""].filter(Boolean).join(" ")}"
            data-ribbon-key="${esc(key)}"
            title="${esc(label)} — ${esc(dotTip)}"
          >
            <span class="stepper-ribbon-thumb">
              ${img ? `<img src="${img}" alt="" loading="lazy" />` : `<span>DOC</span>`}
            </span>
            <span class="stepper-ribbon-name">${esc(label)}</span>
            <span class="stepper-ribbon-dot ${dotCls}" aria-hidden="true"></span>
          </button>
        `;
      })
      .join("");

    const chipHtml =
      inFlightReclass.size > 0
        ? `<div class="stepper-reclass-chip" title="Reclassifying in background — items return automatically if they still need review">
             <span class="stepper-reclass-spinner" aria-hidden="true"></span>
             <span>Reclassifying ${inFlightReclass.size}…</span>
           </div>`
        : "";

    mountEl.innerHTML = `
      <div class="stepper-ribbon-shell">
        <div class="stepper-ribbon-strip" role="tablist" aria-label="Documents in queue">
          ${tilesHtml}
        </div>
        ${chipHtml}
      </div>
    `;

    mountEl.querySelectorAll(".stepper-ribbon-tile").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.ribbonKey || "";
        justUpdatedKeys.delete(key);
        onSelectKey(key);
      });
    });

    const activeTile = mountEl.querySelector(".stepper-ribbon-tile.is-active");
    if (activeTile && typeof activeTile.scrollIntoView === "function") {
      try {
        activeTile.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest", inline: "nearest" });
      } catch {
        // ignore in non-browser harnesses
      }
    }
  };

  const syncHeaderCounts = () => {
    const total = queue.length;
    const curIdx = getCurrentIdx();
    const countEl = $("#stepper-count-pill");
    const fillEl = $("#stepper-progress-fill");
    const prevBtn = $("#stepper-prev-btn");
    const nextBtn = $("#stepper-next-btn");
    if (countEl) countEl.textContent = `Item ${curIdx + 1} of ${total}`;
    if (fillEl) fillEl.style.width = `${total > 0 ? Math.round(((curIdx + 1) / total) * 100) : 0}%`;
    if (prevBtn) prevBtn.disabled = curIdx <= 0;
    if (nextBtn) nextBtn.disabled = total <= 1;
  };

  const pollInFlight = async () => {
    const root = $("#action-stepper-root");
    if (!root || !root.isConnected || !modal || modal.classList.contains("hidden") || inFlightReclass.size === 0) {
      if (!root || !root.isConnected || !modal || modal.classList.contains("hidden")) {
        inFlightReclass.clear();
        stopPolling();
      }
      return;
    }

    try {
      const w = await api("/api/watcher/status");
      const activeReviewSet = new Set((w.reclassifying_review_ids || []).map(Number));
      const activeDocSet = new Set((w.reclassifying_doc_ids || []).map(Number));
      for (const qItem of w.scan_queue || []) {
        if (!ACTIVE_QUEUE_STATES.has(String(qItem.status || ""))) continue;
        if (qItem.job_type === "review_reclassify" && qItem.review_item_id != null) {
          activeReviewSet.add(Number(qItem.review_item_id));
        } else if (qItem.job_type === "reclassify" && qItem.document_id != null) {
          activeDocSet.add(Number(qItem.document_id));
        }
      }

      const completed = [];
      inFlightReclass.forEach((rec) => {
        const stillBusy = rec.kind === "review" ? activeReviewSet.has(rec.id) : activeDocSet.has(rec.id);
        if (!stillBusy) completed.push(rec);
      });
      if (!completed.length) return;

      completed.forEach((rec) => inFlightReclass.delete(rec.key));
      if (inFlightReclass.size === 0 && pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }

      const fresh = await api("/api/review");
      const freshItems = fresh.items || [];
      const freshVerify = fresh.needs_check_docs || [];
      state.reviewItems = freshItems;
      state.needsCheckDocs = freshVerify;

      let returnedCount = 0;
      completed.forEach((rec) => {
        const match = rec.kind === "review"
          ? freshItems.find((r) => Number(r.id) === rec.id)
          : freshVerify.find((d) => Number(d.id) === rec.id);
        if (match && !queue.some((q) => ribbonEntryKey(q) === rec.key)) {
          const insertIdx = Math.max(0, Math.min(rec.origIdx, queue.length));
          if (insertIdx <= getCurrentIdx()) {
            setCurrentIdx(getCurrentIdx() + 1);
          }
          queue.splice(insertIdx, 0, { kind: rec.kind, data: match });
          justUpdatedKeys.add(rec.key);
          reappearingKeys.add(rec.key);
          returnedCount += 1;
          toast(`AI updated "${rec.label}" — back in your ribbon`);
        } else if (!match) {
          toast(`AI finished "${rec.label}"`);
        }
      });

      renderRibbonIntoMount();
      syncHeaderCounts();
      refreshHealth();
      if (typeof onChanged === "function") await onChanged();

      if (returnedCount > 0) {
        clearTimeout(reappearClearTimer);
        reappearClearTimer = setTimeout(() => {
          reappearingKeys.clear();
          document.querySelectorAll(".stepper-ribbon-tile.is-reappearing").forEach((el) => el.classList.remove("is-reappearing"));
        }, 420);
      }
    } catch {
      // ignore transient poll failure
    }
  };

  const startPolling = () => {
    if (pollTimer || inFlightReclass.size === 0) return;
    pollTimer = setInterval(pollInFlight, 900);
  };

  const submitReclassify = async (entry, overrides = {}) => {
    if (!entry) return;
    const isReview = entry.kind === "review";
    const obj = entry.data;
    const key = ribbonEntryKey(entry);
    const curIdx = queue.findIndex((q) => ribbonEntryKey(q) === key);
    const label = isReview ? (obj.suggested_title || obj.original_filename) : (obj.title || obj.original_filename);

    if (isReview) {
      const reviewBody = {};
      if (overrides.thinking_mode) reviewBody.thinking_mode = overrides.thinking_mode;
      if (overrides.vision_detail) reviewBody.vision_detail = overrides.vision_detail;
      if (overrides.max_progressive_pages) reviewBody.max_progressive_pages = overrides.max_progressive_pages;
      await api(`/api/review/${encodeURIComponent(obj.id)}/reclassify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reviewBody),
      });
    } else {
      await api("/api/documents/batch/reclassify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...overrides,
          doc_ids: [Number(obj.id)],
          category_only: false,
        }),
      });
    }

    if (queue.length <= 1) {
      stopPolling();
      inFlightReclass.clear();
      queue.splice(0, queue.length);
      closeAnimatedModal(modal);
      ensureFastQueuePoll();
      refreshHealth();
      if (typeof onChanged === "function") await onChanged();
      toast(`Reclassifying "${label}" in the background…`);
      return;
    }

    const removalIdx = curIdx >= 0 ? curIdx : getCurrentIdx();
    justUpdatedKeys.delete(key);
    inFlightReclass.set(key, { key, kind: entry.kind, id: Number(obj.id), label, origIdx: removalIdx });
    if (removalIdx >= 0) queue.splice(removalIdx, 1);
    setCurrentIdx(Math.max(0, Math.min(removalIdx, queue.length - 1)));
    ensureFastQueuePoll();
    refreshHealth();
    startPolling();
    toast(`Reclassifying "${label}" in the background…`);
    onRenderCurrent({ animateAdvance: true });
  };

  return {
    renderRibbon: renderRibbonIntoMount,
    submitReclassify,
    clearUpdated: (key) => justUpdatedKeys.delete(key),
    hasInFlight: () => inFlightReclass.size > 0,
    stopPolling,
  };
}
