/** Unified modal scroll-lock, open/close animation, dismissal, and batch modal scaffold helpers. */

import { $ } from "./state.js";
import { esc, getCategoryTone, prefersReducedMotion } from "./utils.js";

const modalCloseTimers = new WeakMap();

function syncModalScrollLock() {
  const docEl = document.documentElement;
  if (!docEl || !docEl.classList) return;
  const modals = [$("#doc-modal"), $("#reasoning-modal"), $("#setup-modal"), $("#license-modal")].filter(Boolean);
  const anyOpen = modals.some((m) => !m.classList.contains("hidden"));
  if (anyOpen) {
    if (!docEl.classList.contains("modal-open")) {
      const innerW = typeof window.innerWidth === "number" ? window.innerWidth : 0;
      const clientW = typeof docEl.clientWidth === "number" ? docEl.clientWidth : 0;
      const scrollbarW = innerW > clientW ? innerW - clientW : 0;
      if (scrollbarW > 0 && docEl.style) {
        docEl.style.paddingRight = `${scrollbarW}px`;
      }
      docEl.classList.add("modal-open");
    }
    if (document.body && document.body.classList) {
      document.body.classList.add("modal-open");
    }
  } else {
    docEl.classList.remove("modal-open");
    if (docEl.style) {
      docEl.style.paddingRight = "";
    }
    if (document.body && document.body.classList) {
      document.body.classList.remove("modal-open");
    }
  }
}

export function showAnimatedModal(modal) {
  if (!modal) return;
  const prevTimer = modalCloseTimers.get(modal);
  if (prevTimer) {
    clearTimeout(prevTimer);
    modalCloseTimers.delete(modal);
  }
  modal.classList.remove("modal-closing", "hidden");
  const card = typeof modal.querySelector === "function" ? modal.querySelector(".modal-card") : null;
  if (card) card.scrollTop = 0;
  syncModalScrollLock();
}

export function closeAnimatedModal(modal) {
  if (!modal || modal.classList.contains("hidden") || modal.classList.contains("modal-closing")) {
    return;
  }
  const prevTimer = modalCloseTimers.get(modal);
  if (prevTimer) {
    clearTimeout(prevTimer);
    modalCloseTimers.delete(modal);
  }
  if (prefersReducedMotion()) {
    modal.classList.remove("modal-closing");
    modal.classList.add("hidden");
    modal.querySelector(".modal-card")?.classList.remove("modal-card-stepper");
    syncModalScrollLock();
    return;
  }
  modal.classList.add("modal-closing");
  const timer = setTimeout(() => {
    modal.classList.remove("modal-closing");
    modal.classList.add("hidden");
    modal.querySelector(".modal-card")?.classList.remove("modal-card-stepper");
    modalCloseTimers.delete(modal);
    syncModalScrollLock();
  }, 255);
  modalCloseTimers.set(modal, timer);
}

export function setModalCompact(compact) {
  const card = $("#doc-modal .modal-card");
  if (card) {
    card.classList.remove("modal-card-stepper");
    card.classList.toggle("modal-card-compact", Boolean(compact));
  }
}

export function setModalStepper(isStepper) {
  const card = $("#doc-modal .modal-card");
  if (!card) return;
  if (isStepper) card.classList.remove("modal-card-compact");
  card.classList.toggle("modal-card-stepper", Boolean(isStepper));
}

export function renderBatchDocRows(docs) {
  return docs.map((d) => {
    const title = d.title || d.suggested_title || d.original_filename || "Document";
    const subPath = d.vault_rel_path || (d.original_filename ? `Pending Filing · ${d.original_filename}` : "Pending Filing");
    const cat = d.category || d.suggested_category || "Other";
    return `
    <div class="reclass-doc-row">
      <div class="reclass-doc-info">
        <div class="reclass-doc-title">${esc(title)}</div>
        <div class="reclass-doc-path">${esc(subPath)}</div>
      </div>
      <span class="tag ${getCategoryTone(cat)}">${esc(cat)}</span>
    </div>
  `;
  }).join("");
}

export function bindModalDismiss(modal, onClose) {
  if (!modal) return;
  const handler = onClose || (() => closeAnimatedModal(modal));
  modal.querySelector(".modal-backdrop")?.addEventListener("click", handler);
  modal.querySelector(".modal-close-btn")?.addEventListener("click", handler);
}

export function createDebouncedCallback(fn, delayMs = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delayMs);
  };
}

export function openConfirmModal({
  title = "Are you sure?",
  bodyHtml = "",
  confirmLabel = "Confirm",
  confirmClass = "btn-danger",
  onConfirm,
  onCancel = null,
}) {
  const modal = $("#doc-modal");
  if (!modal) return;
  setModalCompact(true);
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = `
    <div id="confirm-modal-panel" class="reclass-modal-body">
      ${bodyHtml}
      <div class="modal-footer-actions">
        <button id="confirm-modal-cancel" type="button" class="btn btn-secondary">${typeof onCancel === "function" ? "← Back" : "Cancel"}</button>
        <button id="confirm-modal-ok" type="button" class="btn ${esc(confirmClass)}">${esc(confirmLabel)}</button>
      </div>
    </div>
  `;
  $("#confirm-modal-cancel")?.addEventListener("click", () => {
    if (typeof onCancel === "function") onCancel();
    else closeAnimatedModal(modal);
  });
  $("#confirm-modal-ok")?.addEventListener("click", async () => {
    const btn = $("#confirm-modal-ok");
    if (btn) btn.disabled = true;
    try {
      const ok = onConfirm ? await onConfirm() : true;
      if (ok !== false && typeof onCancel !== "function") {
        closeAnimatedModal(modal);
      } else if (ok === false && btn) {
        btn.disabled = false;
      }
    } catch {
      if (btn) btn.disabled = false;
    }
  });
  showAnimatedModal(modal);
}
