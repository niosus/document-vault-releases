/** Filed document inspect/edit/reclassify modal and single-document delete confirmation modal. */

import { openBatchReclassifyModal } from "./batch_modals.js";
import { renderClassificationTracePanel } from "./classification_trace.js";
import { closeLicenseModal } from "./license.js";
import { closeAnimatedModal, setModalCompact, showAnimatedModal } from "./modals.js";
import { animatePageRotation, buildRotateButtonsHtml, rotateVaultDocumentPage } from "./page_rotation.js";
import { loadSettings } from "./settings.js";
import { $, state } from "./state.js";
import { switchTab } from "./tabs.js";
import {
  api,
  buildCategoryOptions,
  collectLearnRulePayload,
  esc,
  extractRuleClue,
  formatLabelDisplay,
  getPreviewPageNumber,
  renderLearnRuleBoxHtml,
  renderReliabilityTag,
  resolveCategoryValue,
  syncCategoryRuleFields,
  toast,
} from "./utils.js";
import { loadVaultDocuments } from "./vault_grid.js";
import { openBundleInspectorModal } from "./vault_tags.js";
import { openFullFilePreview } from "./viewer.js";
import { refreshHealth } from "./vlm.js";

export function openDeleteConfirmModal(doc) {
  const modal = $("#doc-modal");
  setModalCompact(true);
  $("#modal-title").textContent = "Confirm Permanent Deletion";
  const needsVerify = ["check_date", "low"].includes(String(doc.reliability_status || "").toLowerCase());
  const verifyBtnHtml = needsVerify
    ? `<button id="modal-verify-btn" type="button" class="btn btn-primary">Confirm &amp; Verify</button>`
    : "";

  $("#modal-body").innerHTML = `
    <div style="display:flex; flex-direction:column; gap:14px;">
      <p style="margin:0;">
        Are you sure you want to permanently delete <strong>${esc(doc.title)}</strong> (${esc(doc.category)}) from your Vault?
      </p>
      <div class="field">
        <span>Exact File Path to Delete</span>
        <div class="danger-path-box">${esc(doc.vault_abs_path)}</div>
      </div>
      <p class="muted">
        This deletes only the file at the path shown above and removes its index entry. Any original file archived in your dump folder's <code>_processed/</code> directory will not be deleted.
      </p>
      <div class="action-buttons" style="justify-content:flex-end;">
        <button id="cancel-delete-btn" type="button" class="btn btn-secondary">Cancel</button>
        <button id="confirm-delete-btn" type="button" class="btn btn-danger">Delete Permanently</button>
      </div>
    </div>
  `;
  $("#cancel-delete-btn").addEventListener("click", () => closeAnimatedModal(modal));
  $("#confirm-delete-btn").addEventListener("click", async () => {
    const btn = $("#confirm-delete-btn");
    btn.disabled = true;
    btn.textContent = "Deleting…";
    try {
      await api(`/api/documents/${doc.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm_path: doc.vault_abs_path }),
      });
      toast(`Deleted ${doc.vault_rel_path}`);
      closeAnimatedModal(modal);
      loadVaultDocuments();
      refreshHealth();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
      btn.textContent = "Delete Permanently";
    }
  });
  showAnimatedModal(modal);
}

export function openDocModal(doc) {
  const modal = $("#doc-modal");
  setModalCompact(false);
  $("#modal-title").textContent = doc.title;
  let currentImgs = [...(doc.preview_images || [])];
  let activePageIdx = 0;
  let modalRotating = false;
  const firstImg = currentImgs[0] ? `/api/previews/${encodeURIComponent(currentImgs[0])}` : "";
  const datePlaceholder = state.settings?.date_format || "YYYY-MM-DD";

  const needsVerify = ["check_date", "low"].includes(String(doc.reliability_status || "").toLowerCase());
  const verifyBtnHtml = needsVerify
    ? `<button id="modal-verify-btn" type="button" class="btn btn-primary">Confirm &amp; Verify</button>`
    : "";

  $("#modal-body").innerHTML = `
    <div class="doc-card" style="box-shadow:none; border:none; padding:0;">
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
          <div class="preview-rotate-inline">
            ${buildRotateButtonsHtml({ compact: true })}
          </div>
        </div>
      </div>
      <div class="doc-meta-pane">
        <div class="doc-card-header">
          <div style="display:flex; flex-direction:column; gap:4px;">
            <div class="muted">Original: ${esc(doc.original_filename)} · Source: ${esc(doc.source_mode)}</div>
            <div class="tag-row">
              ${renderReliabilityTag(doc)}
              ${Array.isArray(doc.reliability_reasons) && doc.reliability_reasons.length ? `<span class="muted" style="font-size:11.5px;">${esc(doc.reliability_reasons.join(" · "))}</span>` : ""}
            </div>
          </div>
          <div style="display:flex; gap:6px;">
            <button id="modal-reclassify-btn" type="button" class="btn btn-secondary btn-sm">Reclassify with AI</button>
          </div>
        </div>
        ${
          doc.suggested_new_label
            ? `<div id="modal-doc-suggestion-banner" class="banner-warn banner-warn-row" style="align-items:center;">
                 <div>
                   <strong>Suggested New Label:</strong> <code>${esc(formatLabelDisplay(doc.suggested_new_label))}</code>
                 </div>
                 <div style="display:flex; gap:6px;">
                   <button id="modal-apply-sug-btn" type="button" class="btn btn-primary btn-xs">Create &amp; Move</button>
                   <button id="modal-inspect-sug-btn" type="button" class="btn btn-secondary btn-xs">Inspect Bundle</button>
                   <button id="modal-dismiss-sug-btn" type="button" class="btn btn-secondary btn-xs">Dismiss</button>
                 </div>
               </div>`
            : ""
        }
        <div class="form-grid-3">
          <label class="field">
            <span>Date</span>
            <input id="modal-date" type="text" value="${esc(doc.doc_date || "")}" placeholder="${esc(datePlaceholder)}" />
          </label>
          <label class="field">
            <span>Label</span>
            <select id="modal-cat">${buildCategoryOptions(doc.category, "", { includeCustom: true })}</select>
            <input id="modal-custom-cat" class="custom-cat-inline hidden" type="text" placeholder="e.g. Personal Correspondence" />
          </label>
          <label class="field">
            <span>Title</span>
            <input id="modal-title-input" type="text" value="${esc(doc.title)}" />
          </label>
        </div>
        <label id="modal-add-cat-row" class="checkbox-field hidden" style="font-size:12px;">
          <input id="modal-add-cat-cb" type="checkbox" />
          <span id="modal-add-cat-label">Add label to saved Settings</span>
        </label>
        ${renderLearnRuleBoxHtml({
          boxId: "modal-learn-rule-box",
          cbId: "modal-learn-rule-cb",
          labelId: "modal-learn-rule-label",
          promptPreviewId: "modal-learn-rule-preview",
          textareaId: "modal-learn-rule-kw",
          clueText: extractRuleClue(doc.title, doc.original_filename, doc.reason),
          targetLabel: doc.category,
        })}
        <div class="path-preview-box">
          <span class="muted">Target Path:</span>
          <code id="modal-target-path">${esc(doc.vault_rel_path)}</code>
        </div>
        <div id="modal-trace-container"></div>
        <div class="action-buttons">
          ${verifyBtnHtml}
          <button id="modal-save-btn" type="button" class="btn ${needsVerify ? "btn-secondary" : "btn-primary"}">Save &amp; Relocate Copy</button>
          <button id="modal-preview-btn" type="button" class="btn btn-secondary">Preview PDF / Full</button>
          <button id="modal-undo-move-btn" type="button" class="btn btn-secondary btn-undo-move hidden">Undo Move</button>
          <button id="modal-delete-btn" type="button" class="btn btn-ghost-danger">Delete…</button>
        </div>
      </div>
    </div>
  `;
  const modalBodyEl = $("#modal-body");
  const jumpToDocPage = (pageNum) => {
    const imgEl = modalBodyEl.querySelector(".preview-img");
    if (!imgEl) return;
    const matchIdx = currentImgs.findIndex((fn, i) => getPreviewPageNumber(fn, i) === Number(pageNum));
    if (matchIdx >= 0) {
      activePageIdx = matchIdx;
      imgEl.src = `/api/previews/${encodeURIComponent(currentImgs[matchIdx])}`;
      modalBodyEl.querySelectorAll(".page-btn").forEach((b) => {
        b.classList.toggle("btn-primary", Number(b.dataset.idx) === matchIdx);
      });
    } else {
      imgEl.src = `/api/documents/${doc.id}/pages/${Number(pageNum)}`;
      modalBodyEl.querySelectorAll(".page-btn").forEach((b) => b.classList.remove("btn-primary"));
    }
  };
  const renderTraceIntoModal = (docData) => {
    const traceContainer = $("#modal-trace-container");
    if (!traceContainer) return;
    traceContainer.innerHTML = "";
    const panel = renderClassificationTracePanel(docData, {
      onJumpToPage: jumpToDocPage,
      onOpenSettings: () => {
        closeAnimatedModal(modal);
        switchTab("settings");
      },
    });
    if (panel) traceContainer.appendChild(panel);
  };
  renderTraceIntoModal(doc);

  const undoBtn = $("#modal-undo-move-btn");
  const wireUndoState = (docData) => {
    if (!undoBtn) return;
    const canUndo = Boolean(docData?.has_previous_location);
    undoBtn.classList.toggle("hidden", !canUndo);
    if (canUndo && docData.previous_category) {
      undoBtn.title = `Revert back to ${docData.previous_category}`;
    }
  };
  wireUndoState(doc);
  undoBtn?.addEventListener("click", async () => {
    undoBtn.disabled = true;
    undoBtn.textContent = "Reverting…";
    try {
      const res = await api(`/api/documents/${doc.id}/revert`, { method: "POST" });
      toast(`Reverted -> ${res.vault_rel_path || res.category || "previous location"}`);
      closeAnimatedModal(modal);
      loadVaultDocuments();
    } catch (err) {
      toast(err.message, true);
      undoBtn.disabled = false;
      undoBtn.textContent = "Undo Move";
    }
  });

  api(`/api/documents/${doc.id}`)
    .then((fullDoc) => {
      if (modal.classList.contains("hidden") || !$("#modal-trace-container")) return;
      renderTraceIntoModal(fullDoc);
      wireUndoState(fullDoc);
    })
    .catch(() => {});

  modalBodyEl.querySelectorAll(".page-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activePageIdx = Number(btn.dataset.idx) || 0;
      const imgEl = modalBodyEl.querySelector(".preview-img");
      if (imgEl && currentImgs[activePageIdx]) {
        imgEl.src = `/api/previews/${encodeURIComponent(currentImgs[activePageIdx])}`;
      }
      modalBodyEl.querySelectorAll(".page-btn").forEach((b) => b.classList.remove("btn-primary"));
      btn.classList.add("btn-primary");
    });
  });

  const previewFrameEl = modalBodyEl.querySelector(".preview-frame");
  if (previewFrameEl) {
    previewFrameEl.addEventListener("click", () =>
      openFullFilePreview(`/api/documents/${doc.id}/file`, doc.title, doc.vault_rel_path, {
        docId: doc.id,
        onBack: () => openDocModal(doc),
      })
    );
  }

  modalBodyEl.querySelectorAll(".preview-rotate-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modalRotating) return;
      const angle = Number(btn.dataset.angle || 90);
      const targetPage = getPreviewPageNumber(currentImgs[activePageIdx], activePageIdx);
      const imgEl = modalBodyEl.querySelector(".preview-img");
      modalRotating = true;
      modalBodyEl.querySelectorAll(".preview-rotate-btn").forEach((b) => { b.disabled = true; });
      try {
        if (imgEl && previewFrameEl) {
          await animatePageRotation({
            imgEl,
            containerEl: previewFrameEl,
            angle,
            mode: "contain",
            onRequest: () => rotateVaultDocumentPage(doc.id, targetPage, angle),
            getNextSrc: (res) => {
              if (res.document) {
                currentImgs = [...(res.document.preview_images || currentImgs)];
                doc.preview_images = currentImgs;
                doc.sha256 = res.document.sha256;
                doc.updated_at = res.document.updated_at;
              }
              const nextName = currentImgs[activePageIdx];
              return nextName ? `/api/previews/${encodeURIComponent(nextName)}` : imgEl.src;
            },
          });
        } else {
          const res = await rotateVaultDocumentPage(doc.id, targetPage, angle);
          if (!modalBodyEl.isConnected) return;
          if (res.document) {
            currentImgs = [...(res.document.preview_images || currentImgs)];
            doc.preview_images = currentImgs;
            doc.sha256 = res.document.sha256;
            doc.updated_at = res.document.updated_at;
          }
        }
        if (!modalBodyEl.isConnected) return;
        const dirLabel = angle === -90 ? "90° left" : angle === 180 ? "180°" : "90° right";
        toast(`Rotated page ${targetPage} ${dirLabel} and updated file`);
      } catch (err) {
        toast(err.message, true);
      } finally {
        modalRotating = false;
        if (modalBodyEl.isConnected) {
          modalBodyEl.querySelectorAll(".preview-rotate-btn").forEach((b) => { b.disabled = false; });
        }
      }
    });
  });

  async function refreshModalTargetPath() {
    const targetEl = $("#modal-target-path");
    if (!targetEl) return;
    try {
      const catVal = resolveCategoryValue($("#modal-cat"), $("#modal-custom-cat"), "Other");
      const { rel_path } = await api("/api/intake/preview-path", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: $("#modal-date").value,
          category: catVal || "Other",
          title: $("#modal-title-input").value,
          filename: doc.vault_rel_path || doc.original_filename || "document.pdf",
        }),
      });
      targetEl.textContent = rel_path;
    } catch {
      // ignore preview errors
    }
  }

  function syncModalAddCatRow() {
    syncCategoryRuleFields({
      catSel: $("#modal-cat"),
      customInp: $("#modal-custom-cat"),
      baseCategory: doc.category,
      addRow: $("#modal-add-cat-row"),
      addCb: $("#modal-add-cat-cb"),
      addLbl: $("#modal-add-cat-label"),
      learnBox: $("#modal-learn-rule-box"),
      learnCb: $("#modal-learn-rule-cb"),
      learnKw: $("#modal-learn-rule-kw"),
      learnLbl: $("#modal-learn-rule-label"),
      previewEl: $("#modal-learn-rule-preview"),
    });
  }

  $("#modal-learn-rule-cb")?.addEventListener("change", syncModalAddCatRow);
  $("#modal-learn-rule-kw")?.addEventListener("input", syncModalAddCatRow);

  $("#modal-apply-sug-btn")?.addEventListener("click", async () => {
    try {
      await api("/api/labels/suggestions/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          suggested_label: doc.suggested_new_label,
          doc_ids: [doc.id],
        }),
      });
      toast(`Moved -> ${formatLabelDisplay(doc.suggested_new_label)}`);
      closeAnimatedModal(modal);
      await loadSettings();
      await loadVaultDocuments({ reason: "refresh", reconcile: false });
    } catch (err) {
      toast(err.message, true);
    }
  });
  $("#modal-inspect-sug-btn")?.addEventListener("click", () => {
    openBundleInspectorModal(doc.suggested_new_label);
  });
  $("#modal-dismiss-sug-btn")?.addEventListener("click", async () => {
    try {
      await api("/api/labels/suggestions/dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suggested_label: doc.suggested_new_label, doc_ids: [doc.id] }),
      });
      $("#modal-doc-suggestion-banner")?.remove();
      toast("Suggestion dismissed");
      loadVaultDocuments({ reason: "filter", reconcile: false });
    } catch (err) {
      toast(err.message, true);
    }
  });

  ["#modal-date", "#modal-cat", "#modal-custom-cat", "#modal-title-input"].forEach((sel) => {
    $(sel)?.addEventListener("input", refreshModalAddCatAndPath);
    $(sel)?.addEventListener("change", refreshModalAddCatAndPath);
  });

  function refreshModalAddCatAndPath() {
    syncModalAddCatRow();
    refreshModalTargetPath();
  }

  $("#modal-reclassify-btn").addEventListener("click", () => {
    openBatchReclassifyModal([doc], {
      onBack: () => openDocModal(doc),
      clearSelection: false,
    });
  });

  $("#modal-preview-btn").addEventListener("click", () =>
    openFullFilePreview(`/api/documents/${doc.id}/file`, doc.title, doc.vault_rel_path, {
      docId: doc.id,
      onBack: () => openDocModal(doc),
    })
  );
  $("#modal-delete-btn").addEventListener("click", () => openDeleteConfirmModal(doc));

  $("#modal-verify-btn")?.addEventListener("click", async () => {
    const btn = $("#modal-verify-btn");
    btn.disabled = true;
    try {
      await api(`/api/documents/${doc.id}/verify`, { method: "POST" });
      toast(`Verified "${doc.title || doc.original_filename}"`);
      closeAnimatedModal(modal);
      refreshHealth();
      loadVaultDocuments({ reason: "refresh", reconcile: false });
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
    }
  });

  $("#modal-save-btn").addEventListener("click", async () => {
    const btn = $("#modal-save-btn");
    const chosenCat = resolveCategoryValue($("#modal-cat"), $("#modal-custom-cat"), "");
    if (!chosenCat) {
      toast("Please enter a custom label", true);
      $("#modal-custom-cat")?.focus();
      return;
    }
    btn.disabled = true;
    const addCategory = Boolean($("#modal-add-cat-cb")?.checked);
    const patchPayload = {
      date: $("#modal-date").value.trim(),
      category: chosenCat,
      title: $("#modal-title-input").value.trim(),
      add_category: addCategory,
    };
    if ($("#modal-learn-rule-cb")?.checked) {
      const learnPayload = collectLearnRulePayload(
        $("#modal-learn-rule-cb"),
        $("#modal-learn-rule-kw"),
        chosenCat,
      );
      if (learnPayload) {
        patchPayload.learn_rule = learnPayload;
      }
    }
    try {
      const updated = await api(`/api/documents/${doc.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patchPayload),
      });
      if (addCategory || patchPayload.learn_rule) {
        await loadSettings();
      }
      toast(patchPayload.learn_rule ? `Updated & learned rule -> ${updated.vault_rel_path}` : `Updated -> ${updated.vault_rel_path}`);
      closeAnimatedModal(modal);
      refreshHealth();
      loadVaultDocuments();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
    }
  });

  showAnimatedModal(modal);
}

function dismissDocModal() {
  const previewBackHook = $("#full-preview-root")?.__onBackClose;
  if (typeof previewBackHook === "function") {
    previewBackHook();
    return;
  }
  closeAnimatedModal($("#doc-modal"));
}

export function initDocModalListeners() {
  $("#modal-close").addEventListener("click", dismissDocModal);
  $("#doc-modal .modal-backdrop").addEventListener("click", dismissDocModal);
  $("#reasoning-modal-close")?.addEventListener("click", () => closeAnimatedModal($("#reasoning-modal")));
  $("#reasoning-modal .modal-backdrop")?.addEventListener("click", () => closeAnimatedModal($("#reasoning-modal")));
  document.addEventListener("keydown", (e) => {
    const licModal = $("#license-modal");
    if (e.key === "Escape" && licModal && !licModal.classList.contains("hidden")) {
      closeLicenseModal();
      return;
    }
    const reasoningModal = $("#reasoning-modal");
    if (e.key === "Escape" && reasoningModal && !reasoningModal.classList.contains("hidden")) {
      closeAnimatedModal(reasoningModal);
      return;
    }
    const modal = $("#doc-modal");
    if (!modal || modal.classList.contains("hidden")) return;
    if (e.key === "Escape") {
      dismissDocModal();
      return;
    }
    const tag = (e.target && e.target.tagName ? e.target.tagName : "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.key === "ArrowLeft") {
      const prevBtn = $("#preview-prev-page");
      if (prevBtn && !prevBtn.disabled) prevBtn.click();
    } else if (e.key === "ArrowRight") {
      const nextBtn = $("#preview-next-page");
      if (nextBtn && !nextBtn.disabled) nextBtn.click();
    }
  });
}
