/** Action Needed overview section, legacy folder migration helper, and unified stepper launcher. */

import { openActionStepper } from "./action_stepper.js";
import { openConfirmModal } from "./modals.js";
import { loadSettings } from "./settings.js";
import { $, state } from "./state.js";
import {
  REASON_LABELS,
  api,
  esc,
  formatLabelDisplay,
  getCategoryTone,
  renderReliabilityTag,
  syncLegacyMigrationRows,
  toast,
} from "./utils.js";
import { loadVaultDocuments } from "./vault_grid.js";
import { refreshHealth, updateReviewBadge } from "./vlm.js";
import { renderWatcherTopbar } from "./watcher.js";

function getCombinedActionItems() {
  const reviews = (state.reviewItems || []).map((item) => ({ kind: "review", data: item }));
  const verifies = (state.needsCheckDocs || []).map((doc) => ({ kind: "verify", data: doc }));
  return [...reviews, ...verifies];
}

export async function runLegacyUnknownYearMigration(triggerBtn = null) {
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    const res = await api("/api/vault/migrate-unknown-year", { method: "POST" });
    const migrated = Number(res.migrated_count || 0);
    toast(
      migrated > 0
        ? `Moved ${migrated} document${migrated === 1 ? "" : "s"} into “Undated” folders`
        : "No legacy “Unknown Year” folders needed migration"
    );
    state.legacyUnknownYearCount = Number(res.legacy_unknown_year_count || 0);
    syncLegacyMigrationRows(state.legacyUnknownYearCount);
    await Promise.all([
      loadSettings(),
      refreshHealth(),
      loadReviewQueue({ skipTopbar: true }),
      loadVaultDocuments({ reason: "refresh", reconcile: false }),
    ]);
  } catch (err) {
    toast(err?.message || "Migration failed", true);
  } finally {
    if (triggerBtn && triggerBtn.isConnected) triggerBtn.disabled = false;
  }
}

function renderLegacyNoticeHtml(legacyCount) {
  if (!legacyCount || legacyCount <= 0) return "";
  return `
    <div class="legacy-undated-notice">
      <span>${legacyCount} document${legacyCount === 1 ? "" : "s"} in legacy <code>Unknown Year</code> folders can be moved to <code>Undated</code>.</span>
      <button id="action-migrate-unknown-btn" type="button" class="btn btn-secondary btn-xs">Migrate to Undated</button>
    </div>
  `;
}

function renderActionNeededSection() {
  const section = $("#action-needed-section");
  if (!section) return;

  const combined = getCombinedActionItems();
  const reviewCount = (state.reviewItems || []).length;
  const verifyCount = (state.needsCheckDocs || []).length;
  const totalCount = combined.length;
  const legacyCount = Math.max(0, Number(state.legacyUnknownYearCount || 0));

  section.classList.toggle("is-all-clear", totalCount === 0);

  if (totalCount === 0) {
    section.innerHTML = `
      <div class="action-clear-bar">
        <div class="action-clear-left">
          <span class="action-clear-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
          </span>
          <div>
            <div class="action-clear-title">All clear</div>
            <div class="action-clear-sub">No documents need review or verification.</div>
          </div>
        </div>
      </div>
      ${renderLegacyNoticeHtml(legacyCount)}
    `;
    section.querySelector("#action-migrate-unknown-btn")?.addEventListener("click", (e) => {
      runLegacyUnknownYearMigration(e.currentTarget);
    });
    return;
  }

  const breakdownParts = [];
  if (reviewCount > 0) breakdownParts.push(`<span class="tag tag-warn">${reviewCount} pending filing</span>`);
  if (verifyCount > 0) breakdownParts.push(`<span class="tag tag-subtle">${verifyCount} to verify</span>`);

  const rowsHtml = combined
    .map((entry, idx) => {
      const isReview = entry.kind === "review";
      const obj = entry.data;
      const thumbSrc = obj.preview_images?.[0]
        ? `/api/previews/${encodeURIComponent(obj.preview_images[0])}`
        : "";
      const title = isReview
        ? (obj.suggested_title || obj.original_filename)
        : (obj.title || obj.original_filename);
      const statusPill = isReview
        ? `<span class="tag tag-warn">Pending Filing</span>`
        : renderReliabilityTag(obj);
      const catText = isReview
        ? (obj.suggested_category || "Other")
        : (obj.category || "Other");
      const catTone = getCategoryTone(catText);
      const reasons = isReview
        ? (obj.review_reasons || []).map((r) => REASON_LABELS[r] || r)
        : (Array.isArray(obj.reliability_reasons) ? obj.reliability_reasons : []);
      const subParts = [
        isReview ? obj.original_filename : obj.vault_rel_path,
        ...reasons,
      ].filter(Boolean);

      return `
        <button type="button" class="action-overview-row" data-action-idx="${idx}">
          <span class="action-overview-thumb">
            ${thumbSrc ? `<img src="${thumbSrc}" alt="" loading="lazy" />` : `<span>DOC</span>`}
          </span>
          <span class="action-overview-main">
            <span class="action-overview-top">
              <span class="action-overview-title">${esc(title)}</span>
              ${statusPill}
              <span class="tag ${catTone}">${esc(formatLabelDisplay(catText))}</span>
            </span>
            <span class="action-overview-sub">${esc(subParts.join(" · "))}</span>
          </span>
          <span class="action-overview-cta">${isReview ? "Review →" : "Verify →"}</span>
        </button>
      `;
    })
    .join("");

  section.innerHTML = `
    <div class="action-needed-head">
      <div class="action-needed-title-wrap">
        <h3>Action Needed</h3>
        <span class="muted-chip">${totalCount}</span>
        ${breakdownParts.join("")}
      </div>
      <div class="action-needed-actions">
        ${verifyCount > 0 ? `<button id="action-mark-all-verified-btn" type="button" class="btn btn-secondary btn-sm">Mark All Verified (${verifyCount})…</button>` : ""}
        <button id="action-start-stepper-btn" type="button" class="btn btn-primary btn-sm">Review &amp; Verify (${totalCount})</button>
      </div>
    </div>
    <div class="action-overview-list">${rowsHtml}</div>
    ${renderLegacyNoticeHtml(legacyCount)}
  `;

  const launchStepperAt = (idx = 0) => {
    openActionStepper(getCombinedActionItems(), {
      startIndex: idx,
      onChanged: async () => {
        await loadReviewQueue({ skipTopbar: true });
        loadVaultDocuments({ reason: "refresh", reconcile: false });
      },
    });
  };

  section.querySelector("#action-start-stepper-btn")?.addEventListener("click", () => launchStepperAt(0));
  section.querySelectorAll(".action-overview-row").forEach((row) => {
    row.addEventListener("click", () => launchStepperAt(Number(row.dataset.actionIdx || 0)));
  });
  section.querySelector("#action-mark-all-verified-btn")?.addEventListener("click", () => {
    openConfirmModal({
      title: "Mark All Documents Verified?",
      bodyHtml: `<p style="margin:0;">Mark all <strong>${verifyCount}</strong> filed document(s) needing verification as verified without moving or editing them?</p>`,
      confirmLabel: `Mark ${verifyCount} Verified`,
      confirmClass: "btn-primary",
      onConfirm: async () => {
        const res = await api("/api/documents/verify-all", { method: "POST" });
        toast(`Marked ${res.verified_count} document(s) verified`);
        await refreshHealth();
        await loadReviewQueue({ skipTopbar: true });
        loadVaultDocuments({ reason: "refresh", reconcile: false });
      },
    });
  });
  section.querySelector("#action-migrate-unknown-btn")?.addEventListener("click", (e) => {
    runLegacyUnknownYearMigration(e.currentTarget);
  });
}

export async function loadReviewQueue({ skipTopbar = false } = {}) {
  if (state.reviewLoading) {
    state.reviewReloadQueued = true;
    return;
  }
  state.reviewLoading = true;
  try {
    const data = await api("/api/review");
    state.reviewItems = data.items || [];
    state.needsCheckDocs = data.needs_check_docs || [];
    state.reviewLoadedOnce = true;
    const pendingCount = Number(data.pending_count || 0);
    const needsCheckCount = Number(data.needs_check_count ?? state.needsCheckDocs.length);
    const legacyCount = Number(data.legacy_unknown_year_count || 0);
    state.lastPendingReviews = pendingCount;
    state.lastNeedsCheckCount = needsCheckCount;
    state.legacyUnknownYearCount = legacyCount;
    updateReviewBadge(pendingCount + needsCheckCount);
    syncLegacyMigrationRows(legacyCount);
    renderActionNeededSection();
    if (!skipTopbar) {
      const w = await api("/api/watcher/status");
      renderWatcherTopbar(w, { skipReviewReload: true });
    }
  } catch (err) {
    toast(err.message, true);
  } finally {
    state.reviewLoading = false;
    if (state.reviewReloadQueued) {
      state.reviewReloadQueued = false;
      loadReviewQueue({ skipTopbar: true });
    }
  }
}

export function initReviewListeners() {
  $("#refresh-review-btn")?.addEventListener("click", () => loadReviewQueue());
}
