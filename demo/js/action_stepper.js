/** Unified Action Needed modal stepper for reviewing pending scans and verifying filed documents. */

import { createRibbonController, ensureStepperKbdListener, getItemFields, ribbonEntryKey } from "./action_ribbon.js";
import { openBatchReclassifyModal } from "./batch_modals.js";
import { renderClassificationTracePanel } from "./classification_trace.js";
import { attachInlineLabelCreator } from "./label_picker.js";
import { closeAnimatedModal, openConfirmModal, setModalStepper, showAnimatedModal } from "./modals.js";
import { animatePageRotation, buildRotateButtonsHtml, rotateVaultDocumentPage } from "./page_rotation.js";
import { loadSettings } from "./settings.js";
import { $, state } from "./state.js";
import { navigateToVaultDocument, switchTab } from "./tabs.js";
import {
  REASON_LABELS, api, bindPreviewSwitcher, buildCategoryOptions, collectLearnRulePayload,
  esc, extractRuleClue, formatLabelDisplay, getPreviewPageNumber, handleActionError,
  renderLearnRuleBoxHtml, renderReliabilityTag, syncCategoryRuleFields,
  toast, updateLivePathPreview,
} from "./utils.js";
import { openFullFilePreview } from "./viewer.js";
import { refreshHealth } from "./vlm.js";

export function openActionStepper(initialItems, { startIndex = 0, onChanged = null } = {}) {
  const queue = Array.isArray(initialItems) ? initialItems.map((it) => ({ ...it })) : [];
  if (!queue.length) return;

  ensureStepperKbdListener();
  const modal = $("#doc-modal");
  let currentIdx = Math.max(0, Math.min(Number(startIndex) || 0, queue.length - 1));
  let ribbon = null;

  const finishIfEmpty = async () => {
    if (typeof onChanged === "function") await onChanged();
    if (!queue.length) {
      const stillBusy = ribbon?.hasInFlight() || false;
      ribbon?.stopPolling();
      closeAnimatedModal(modal);
      toast(stillBusy ? "Remaining item(s) still reclassifying in the background…" : "All clear — no documents remaining");
      return true;
    }
    const byReview = new Map((state.reviewItems || []).map((r) => [r.id, r]));
    const byVerify = new Map((state.needsCheckDocs || []).map((d) => [d.id, d]));
    queue.forEach((it) => {
      const fresh = it.kind === "review" ? byReview.get(it.data?.id) : byVerify.get(it.data?.id);
      if (fresh) it.data = fresh;
    });
    if (currentIdx >= queue.length) currentIdx = queue.length - 1;
    renderCurrent();
    return false;
  };

  const advanceQueueAfterRemove = async () => {
    queue.splice(currentIdx, 1);
    refreshHealth();
    await finishIfEmpty();
  };

  const confirmDeleteCurrent = ({ title, bodyHtml, confirmLabel, url, confirmPath, successMsg }) => {
    openConfirmModal({
      title, bodyHtml, confirmLabel,
      onCancel: () => renderCurrent(),
      onConfirm: async () => {
        try {
          await api(url, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirm_path: confirmPath }),
          });
          toast(successMsg);
          await advanceQueueAfterRemove();
          return true;
        } catch (err) {
          toast(err.message, true);
          return false;
        }
      },
    });
  };

  const renderCurrent = (renderOpts = {}) => {
    const entry = queue[currentIdx];
    if (!entry) return;
    const isReview = entry.kind === "review";
    const obj = entry.data;
    const base = getItemFields(entry);
    const total = queue.length;
    const pct = Math.round(((currentIdx + 1) / total) * 100);
    const verifyRemaining = queue.filter((q) => q.kind === "verify").length;

    let currentImgs = [...(obj.preview_images || [])];
    let activePageIdx = 0;
    let modalRotating = false;
    const firstImg = currentImgs[0] ? `/api/previews/${encodeURIComponent(currentImgs[0])}` : "";
    const fullFileUrl = isReview
      ? `/api/review/${encodeURIComponent(obj.id)}/file`
      : `/api/documents/${encodeURIComponent(obj.id)}/file`;
    const datePlaceholder = state.settings?.date_format || "YYYY-MM-DD";

    const kindBadge = isReview
      ? `<span class="tag tag-warn">Pending Filing</span>`
      : renderReliabilityTag(obj);

    const sugLabel = String(isReview ? (obj.suggested_new_category || "") : (obj.suggested_new_label || "")).trim();
    const existingCatMatch = sugLabel
      ? (state.settings?.categories || []).find((c) => c.toLowerCase() === sugLabel.toLowerCase()) || ""
      : "";
    if (isReview && existingCatMatch && base.category.toLowerCase() === "other") {
      base.category = existingCatMatch;
    }
    const sugBannerHtml = !isReview && sugLabel
      ? `<div id="stepper-sug-banner" class="banner-warn banner-warn-row" style="align-items:center;">
           <div><strong>${existingCatMatch ? "Matching Label Ready:" : "Suggested New Label:"}</strong> <code>${esc(formatLabelDisplay(existingCatMatch || sugLabel))}</code></div>
           <div style="display:flex; gap:6px;">
             <button id="stepper-apply-sug-btn" type="button" class="btn btn-primary btn-xs">${existingCatMatch ? "Move to Label" : "Create &amp; Move"}</button>
             <button id="stepper-dismiss-sug-btn" type="button" class="btn btn-secondary btn-xs">Dismiss</button>
           </div>
         </div>`
      : "";

    const hasSugUi = Boolean(sugBannerHtml || (isReview && sugLabel && !existingCatMatch));
    const rawReasons = isReview
      ? (obj.review_reasons || [])
          .filter((r) => !(hasSugUi && (r === "new_category" || r === "other_category")))
          .map((r) => REASON_LABELS[r] || r)
      : (Array.isArray(obj.reliability_reasons) ? obj.reliability_reasons : []);
    const reasonsHtml = rawReasons.length
      ? `<div class="stepper-reasons-box">
           <strong>Why flagged:</strong>
           <span>${esc(rawReasons.join(" · "))}</span>
         </div>`
      : "";

    const dupHtml =
      isReview && obj.duplicate_document
        ? `<div class="banner-warn banner-warn-row">
             <div>
               <strong>Exact duplicate detected (SHA-256 match):</strong> Already filed at
               <code>${esc(obj.duplicate_document.vault_rel_path)}</code>.
             </div>
             <button id="stepper-dup-vault-btn" type="button" class="btn btn-secondary btn-xs">View in Vault →</button>
           </div>`
        : "";

    const learnClueDefault = extractRuleClue(base.title, obj.original_filename, obj.reason);
    const secondaryActionsHtml = isReview
      ? `<button id="stepper-reclassify-btn" type="button" class="btn btn-secondary">Reclassify with AI</button>
         <button id="stepper-dismiss-btn" type="button" class="btn btn-ghost-danger">Dismiss (Keep Original)</button>
         <button id="stepper-delete-review-btn" type="button" class="btn btn-ghost-danger">Delete File…</button>`
      : `<button id="stepper-reclassify-btn" type="button" class="btn btn-secondary">Reclassify with AI</button>
         <button id="stepper-delete-btn" type="button" class="btn btn-ghost-danger">Delete…</button>`;
    const markAllBtnHtml = verifyRemaining > 1
      ? `<button id="stepper-verify-all-btn" type="button" class="btn btn-secondary btn-xs">Mark All Verified (${verifyRemaining})…</button>`
      : "";
    const animateAdvance = Boolean(renderOpts?.animateAdvance);

    setModalStepper(true);
    const modalBodyEl = $("#modal-body");
    if (modalBodyEl) modalBodyEl.scrollTop = 0;
    $("#modal-title").textContent = isReview
      ? `Review: ${obj.original_filename}`
      : `Verify: ${obj.title || obj.original_filename}`;

    $("#modal-body").innerHTML = `
      <div id="action-stepper-root" class="stepper-shell">
        <div class="stepper-header-bar">
          <div class="stepper-progress-group">
            <span id="stepper-count-pill" class="stepper-count-pill">Item ${currentIdx + 1} of ${total}</span>
            <div class="stepper-progress-track" aria-hidden="true">
              <div id="stepper-progress-fill" class="stepper-progress-fill" style="width:${pct}%"></div>
            </div>
            ${kindBadge}
          </div>
          <div class="stepper-nav-group">
            ${markAllBtnHtml}
            <button id="stepper-prev-btn" type="button" class="btn btn-secondary btn-xs" ${currentIdx <= 0 ? "disabled" : ""}>← Prev</button>
            <button id="stepper-next-btn" type="button" class="btn btn-secondary btn-xs" ${total <= 1 ? "disabled" : ""}>Skip →</button>
          </div>
        </div>
        <div id="stepper-ribbon-mount"></div>

        <div class="doc-card stepper-stage-body ${animateAdvance ? "is-entering" : ""}" style="box-shadow:none; border:none; padding:0;">
          <div class="preview-pane">
            <div class="preview-frame" title="Click to preview full document">
              ${firstImg ? `<img class="preview-img" src="${firstImg}" alt="Preview" />` : `<span class="muted">No preview</span>`}
            </div>
            <div class="page-switcher preview-pane-controls">
              ${
                currentImgs.length > 1
                  ? currentImgs.map((imgName, i) => `<button type="button" class="btn btn-sm btn-secondary page-btn ${i === 0 ? "btn-primary" : ""}" data-idx="${i}">Page ${getPreviewPageNumber(imgName, i)}</button>`).join("")
                  : ""
              }
              ${!isReview ? `<div class="preview-rotate-inline">${buildRotateButtonsHtml({ compact: true })}</div>` : ""}
            </div>
          </div>

          <div class="doc-meta-pane">
            <div class="doc-card-header">
              <div class="muted" style="font-size:12px; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${esc(obj.original_filename)}">
                Original: <strong>${esc(obj.original_filename)}</strong> · Source: ${esc(obj.source_mode || "watcher")}
              </div>
            </div>

            ${reasonsHtml}
            ${dupHtml}
            ${sugBannerHtml}

            <div class="form-grid-3">
              <label class="field">
                <span>Date</span>
                <input id="stepper-date" class="inp-date" type="text" value="${esc(base.date)}" placeholder="${esc(datePlaceholder)}" />
              </label>
              <label class="field">
                <span>Label</span>
                <select id="stepper-cat" class="inp-cat">${buildCategoryOptions(base.category, isReview ? sugLabel : "")}</select>
              </label>
              <label class="field">
                <span>Title</span>
                <input id="stepper-title" class="inp-title" type="text" value="${esc(base.title)}" />
              </label>
            </div>
            <div id="stepper-label-picker-host" class="label-picker-host"></div>

            <label id="stepper-add-cat-row" class="checkbox-field hidden" style="font-size:12px;">
              <input id="stepper-add-cat-cb" type="checkbox" />
              <span id="stepper-add-cat-label">Add label to saved Settings</span>
            </label>

            ${renderLearnRuleBoxHtml({
              boxId: "stepper-learn-box", cbId: "stepper-learn-cb", labelId: "stepper-learn-label",
              promptPreviewId: "stepper-learn-preview", textareaId: "stepper-learn-kw",
              clueText: learnClueDefault, targetLabel: base.category,
            })}

            <div class="path-preview-box">
              <span class="muted">${isReview ? "Target Vault Path:" : "Vault Path:"}</span>
              <code id="stepper-target-path" class="live-path-code">${esc(isReview ? (obj.preview_rel_path || "") : (obj.vault_rel_path || ""))}</code>
            </div>

            <div id="stepper-trace-container"></div>

            <div class="action-buttons">
              <button id="stepper-primary-btn" type="button" class="btn btn-primary">
                ${isReview ? "Approve &amp; File" : "Confirm &amp; Verify"}
              </button>
              ${secondaryActionsHtml}
            </div>

            <div class="stepper-kbd-hint">
              <span><kbd>Cmd/Ctrl</kbd>+<kbd>Enter</kbd> or <kbd>Enter</kbd> Confirm</span>
              <span><kbd>→</kbd> Skip</span>
              <span><kbd>←</kbd> Previous</span>
            </div>
          </div>
        </div>
      </div>
    `;

    const bodyEl = $("#modal-body");
    const jumpToPage = (pageNum) => {
      const imgEl = bodyEl.querySelector(".preview-img");
      if (!imgEl) return;
      const matchIdx = currentImgs.findIndex((fn, i) => getPreviewPageNumber(fn, i) === Number(pageNum));
      if (matchIdx >= 0) {
        activePageIdx = matchIdx;
        imgEl.src = `/api/previews/${encodeURIComponent(currentImgs[matchIdx])}`;
        bodyEl.querySelectorAll(".page-btn").forEach((b) => {
          b.classList.toggle("btn-primary", Number(b.dataset.idx) === matchIdx);
        });
      } else if (!isReview) {
        imgEl.src = `/api/documents/${obj.id}/pages/${Number(pageNum)}`;
        bodyEl.querySelectorAll(".page-btn").forEach((b) => b.classList.remove("btn-primary"));
      }
    };

    const renderTrace = (docData) => {
      const container = $("#stepper-trace-container");
      if (!container) return;
      container.innerHTML = "";
      const panel = renderClassificationTracePanel(docData, {
        isReview,
        onJumpToPage: currentImgs.length || !isReview ? jumpToPage : null,
        onOpenSettings: () => { closeAnimatedModal(modal); switchTab("settings"); },
      });
      if (panel) container.appendChild(panel);
    };
    renderTrace(obj);
    if (!isReview) {
      api(`/api/documents/${obj.id}`)
        .then((fullDoc) => {
          if (modal.classList.contains("hidden") || !$("#stepper-trace-container") || queue[currentIdx]?.data?.id !== obj.id) return;
          renderTrace(fullDoc);
        })
        .catch(() => {});
    }
    if (currentImgs.length > 1) bindPreviewSwitcher(bodyEl, currentImgs);

    const openPreview = () => openFullFilePreview(fullFileUrl, base.title, base.filename, {
      docId: isReview ? null : obj.id,
      doc: isReview ? null : obj,
      onBack: () => renderCurrent(),
    });
    bodyEl.querySelector(".preview-frame")?.addEventListener("click", openPreview);

    if (!isReview) {
      const previewFrameEl = bodyEl.querySelector(".preview-frame");
      bodyEl.querySelectorAll(".preview-rotate-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (modalRotating) return;
          activePageIdx = Number(bodyEl.querySelector(".page-btn.btn-primary")?.dataset.idx || 0);
          const angle = Number(btn.dataset.angle || 90);
          const targetPage = getPreviewPageNumber(currentImgs[activePageIdx], activePageIdx);
          const imgEl = bodyEl.querySelector(".preview-img");
          modalRotating = true;
          bodyEl.querySelectorAll(".preview-rotate-btn").forEach((b) => { b.disabled = true; });
          try {
            if (imgEl && previewFrameEl) {
              await animatePageRotation({
                imgEl,
                containerEl: previewFrameEl,
                angle,
                mode: "contain",
                onRequest: () => rotateVaultDocumentPage(obj.id, targetPage, angle),
                getNextSrc: (res) => {
                  if (res.document) {
                    currentImgs = [...(res.document.preview_images || currentImgs)];
                    obj.preview_images = currentImgs;
                    obj.sha256 = res.document.sha256;
                  }
                  const nextName = currentImgs[activePageIdx];
                  return nextName ? `/api/previews/${encodeURIComponent(nextName)}` : imgEl.src;
                },
              });
            }
            toast(`Rotated page ${targetPage}`);
          } catch (err) {
            toast(err.message, true);
          } finally {
            modalRotating = false;
            if (bodyEl.isConnected) {
              bodyEl.querySelectorAll(".preview-rotate-btn").forEach((b) => { b.disabled = false; });
            }
          }
        });
      });
    }

    let labelCtrl = null;
    const getChosenCat = (fallback = "") => (labelCtrl ? labelCtrl.getEffectiveCategory() : "") || fallback;

    const hasEdits = () =>
      ($("#stepper-date")?.value.trim() || "") !== base.date.trim() ||
      getChosenCat(base.category).toLowerCase() !== base.category.trim().toLowerCase() ||
      ($("#stepper-title")?.value.trim() || "") !== base.title.trim();

    const syncFormState = () => {
      syncCategoryRuleFields({
        labelCtrl, baseCategory: base.category,
        addRow: $("#stepper-add-cat-row"), addCb: $("#stepper-add-cat-cb"), addLbl: $("#stepper-add-cat-label"),
        learnBox: $("#stepper-learn-box"), learnCb: $("#stepper-learn-cb"), learnKw: $("#stepper-learn-kw"),
        learnLbl: $("#stepper-learn-label"), previewEl: $("#stepper-learn-preview"),
      });
      const primaryBtn = $("#stepper-primary-btn");
      if (primaryBtn && !isReview) primaryBtn.textContent = hasEdits() ? "Save & Verify" : "Confirm & Verify";
    };

    const handleInputUpdate = () => {
      syncFormState();
      updateLivePathPreview(bodyEl, base.filename, getChosenCat(base.category));
    };
    labelCtrl = attachInlineLabelCreator({
      selectEl: $("#stepper-cat"),
      hostEl: $("#stepper-label-picker-host"),
      suggestedNewLabel: isReview && !existingCatMatch ? sugLabel : "",
      onChange: handleInputUpdate,
    });
    ["#stepper-date", "#stepper-title"].forEach((sel) => {
      $(sel)?.addEventListener("input", handleInputUpdate);
      $(sel)?.addEventListener("change", handleInputUpdate);
    });
    $("#stepper-learn-cb")?.addEventListener("change", syncFormState);
    $("#stepper-learn-kw")?.addEventListener("input", syncFormState);
    syncFormState();
    $("#stepper-apply-sug-btn")?.addEventListener("click", async () => {
      const b = $("#stepper-apply-sug-btn");
      if (b) b.disabled = true;
      try {
        await api("/api/labels/suggestions/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ suggested_label: sugLabel, doc_ids: [obj.id] }),
        });
        await api(`/api/documents/${obj.id}/verify`, { method: "POST" });
        toast(`Moved -> ${formatLabelDisplay(sugLabel)}`);
        await loadSettings();
        await advanceQueueAfterRemove();
      } catch (err) {
        toast(err.message, true);
        if (b) b.disabled = false;
      }
    });
    $("#stepper-dismiss-sug-btn")?.addEventListener("click", async () => {
      try {
        await api("/api/labels/suggestions/dismiss", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ suggested_label: sugLabel, doc_ids: [obj.id] }),
        });
        obj.suggested_new_label = "";
        $("#stepper-sug-banner")?.remove();
        toast("Suggestion dismissed");
      } catch (err) {
        toast(err.message, true);
      }
    });

    $("#stepper-dup-vault-btn")?.addEventListener("click", () => {
      closeAnimatedModal(modal);
      navigateToVaultDocument({
        documentId: obj.duplicate_document.id,
        category: obj.duplicate_document.category,
        vaultRelPath: obj.duplicate_document.vault_rel_path,
      });
    });

    ribbon?.clearUpdated(ribbonEntryKey(entry));
    ribbon?.renderRibbon($("#stepper-ribbon-mount"));

    $("#stepper-prev-btn")?.addEventListener("click", () => {
      if (currentIdx > 0) { currentIdx -= 1; renderCurrent({ animateAdvance: true }); }
    });
    $("#stepper-next-btn")?.addEventListener("click", () => {
      if (queue.length > 1) { currentIdx = (currentIdx + 1) % queue.length; renderCurrent({ animateAdvance: true }); }
    });

    $("#stepper-primary-btn")?.addEventListener("click", async () => {
      const btn = $("#stepper-primary-btn");
      const chosenCat = getChosenCat(base.category);
      if (labelCtrl?.isCreatorOpen() && !labelCtrl.getEffectiveCategory()) {
        toast("Enter a name for the new label, or click × to cancel.", true);
        labelCtrl.focusNameInput();
        return;
      }
      if (btn) btn.disabled = true;
      const dateVal = ($("#stepper-date")?.value || "").trim();
      const titleVal = ($("#stepper-title")?.value || "").trim();
      const addCategory = Boolean($("#stepper-add-cat-cb")?.checked);
      const learnPayload = collectLearnRulePayload($("#stepper-learn-cb"), $("#stepper-learn-kw"), chosenCat);

      try {
        if (isReview) {
          const payload = { date: dateVal, category: chosenCat, title: titleVal, add_category: addCategory };
          if (learnPayload) payload.learn_rule = learnPayload;
          const res = await api(`/api/review/${obj.id}/approve`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          toast(res.learned_rule ? `Filed & learned rule -> ${res.document.vault_rel_path}` : `Filed -> ${res.document.vault_rel_path}`);
          if (addCategory || learnPayload) await loadSettings();
        } else if (hasEdits()) {
          const payload = { date: dateVal, category: chosenCat, title: titleVal, add_category: addCategory };
          if (learnPayload) payload.learn_rule = learnPayload;
          const updated = await api(`/api/documents/${obj.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          toast(`Saved & verified -> ${updated.vault_rel_path}`);
          if (addCategory || learnPayload) await loadSettings();
        } else {
          await api(`/api/documents/${obj.id}/verify`, { method: "POST" });
          toast(`Verified "${obj.title || obj.original_filename}"`);
        }
        await advanceQueueAfterRemove();
      } catch (err) {
        handleActionError(err);
        if (btn) btn.disabled = false;
      }
    });

    $("#stepper-dismiss-btn")?.addEventListener("click", async () => {
      const btn = $("#stepper-dismiss-btn");
      if (btn) btn.disabled = true;
      try {
        await api(`/api/review/${obj.id}/dismiss`, { method: "POST" });
        toast("Dismissed from queue (original kept untouched)");
        await advanceQueueAfterRemove();
      } catch (err) {
        toast(err.message, true);
        if (btn) btn.disabled = false;
      }
    });

    $("#stepper-delete-review-btn")?.addEventListener("click", () => {
      const dupNote = obj.duplicate_document
        ? `<p class="muted" style="margin:0;">The duplicate copy already filed in your Vault (<code>${esc(obj.duplicate_document.vault_rel_path)}</code>) will not be affected.</p>`
        : "";
      confirmDeleteCurrent({
        title: "Delete Incoming File?",
        bodyHtml: `<p style="margin:0;">Move <strong>${esc(obj.original_filename)}</strong> to the Trash and remove it from the review queue?</p>${dupNote}<div class="field"><span>Incoming File Path</span><div class="danger-path-box">${esc(obj.source_path)}</div></div>`,
        confirmLabel: "Move File to Trash",
        url: `/api/review/${encodeURIComponent(obj.id)}`,
        confirmPath: obj.source_path,
        successMsg: `Deleted ${obj.original_filename}`,
      });
    });

    $("#stepper-reclassify-btn")?.addEventListener("click", () => {
      openBatchReclassifyModal([
        isReview
          ? {
              id: obj.id,
              kind: "review",
              title: base.title,
              category: base.category,
              vault_rel_path: `Pending Filing · ${obj.original_filename}`,
              original_filename: obj.original_filename,
            }
          : obj,
      ], {
        onBack: () => renderCurrent(),
        clearSelection: false,
        isReviewItem: isReview,
        onSubmit: (overrides) => ribbon?.submitReclassify(entry, overrides),
      });
    });

    $("#stepper-delete-btn")?.addEventListener("click", () => confirmDeleteCurrent({
      title: "Confirm Permanent Deletion",
      bodyHtml: `<p style="margin:0;">Permanently delete <strong>${esc(obj.title)}</strong> (${esc(obj.category)}) from your Vault?</p><div class="field"><span>Exact File Path to Delete</span><div class="danger-path-box">${esc(obj.vault_abs_path)}</div></div>`,
      confirmLabel: "Delete Permanently",
      url: `/api/documents/${obj.id}`,
      confirmPath: obj.vault_abs_path,
      successMsg: `Deleted ${obj.vault_rel_path}`,
    }));

    $("#stepper-verify-all-btn")?.addEventListener("click", () => {
      openConfirmModal({
        title: "Mark All Documents Verified?",
        bodyHtml: `
          <p style="margin:0;">
            This will mark all <strong>${verifyRemaining}</strong> filed document(s) currently needing verification as verified without moving or editing them.
            ${queue.some((q) => q.kind === "review") ? "Pending unfiled scans will stay in your queue." : ""}
          </p>`,
        confirmLabel: `Mark ${verifyRemaining} Verified`,
        confirmClass: "btn-primary",
        onCancel: () => renderCurrent(),
        onConfirm: async () => {
          try {
            const res = await api("/api/documents/verify-all", { method: "POST" });
            toast(`Marked ${res.verified_count} document(s) verified`);
            for (let i = queue.length - 1; i >= 0; i -= 1) {
              if (queue[i].kind === "verify") queue.splice(i, 1);
            }
            currentIdx = 0;
            refreshHealth();
            await finishIfEmpty();
            return true;
          } catch (err) {
            toast(err.message, true);
            return false;
          }
        },
      });
    });
  };

  ribbon = createRibbonController({
    modal,
    queue,
    getCurrentIdx: () => currentIdx,
    setCurrentIdx: (idx) => { currentIdx = idx; },
    onSelectKey: (key) => {
      const targetIdx = queue.findIndex((q) => ribbonEntryKey(q) === key);
      if (targetIdx >= 0 && targetIdx !== currentIdx) {
        currentIdx = targetIdx;
        renderCurrent({ animateAdvance: true });
      }
    },
    onRenderCurrent: renderCurrent,
    onChanged,
  });

  renderCurrent();
  showAnimatedModal(modal);
}
