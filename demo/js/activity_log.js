/** Recent activity feed rendering and filter pills. */

import { closeDrawerAnimated, openDrawerAnimated, renderClassificationTracePanel } from "./classification_trace.js";
import { closeQueueBanner } from "./queue_banner.js";
import { $, state } from "./state.js";
import { navigateToVaultDocument, switchTab } from "./tabs.js";
import {
  REASON_LABELS,
  api,
  esc,
  extractFiledMeta,
  formatRelativeOrShortTime,
  getCategoryTone,
  getConfidenceThresholdPct,
  renderConfidenceTag,
  toast,
} from "./utils.js";
import { loadVaultDocuments } from "./vault_grid.js";
import { openFullFilePreview } from "./viewer.js";

const expandedActivityTraceIds = new Set();

const ACTIVITY_KIND_META = {
  filed: { label: "Filed", cls: "tag-ok" },
  queued: { label: "Needs Review", cls: "tag-warn" },
  resolved: { label: "Resolved", cls: "tag-ok" },
  error: { label: "Error", cls: "tag-danger" },
  stopped: { label: "Stopped", cls: "tag-danger" },
  watcher: { label: "Watcher", cls: "tag-info" },
};

export function renderActivityLog(items, lastScanAt) {
  if (lastScanAt !== undefined) {
    $("#last-scan-label").textContent = lastScanAt
      ? `Last scan: ${new Date(lastScanAt).toLocaleString()}`
      : "No manual scan run yet";
  }

  state.latestActivity = items || [];
  const filtered = state.latestActivity;

  const countChip = $("#activity-count-chip");
  if (countChip) {
    countChip.textContent = `${state.latestActivity.length}`;
  }

  const renderKey = JSON.stringify({
    threshold: getConfidenceThresholdPct(),
    items: filtered.map((e) => [e.timestamp, e.kind, e.document_id, e.vault_rel_path, e.confidence, e.message]),
  });
  if (renderKey === state.lastActivityRenderKey) {
    return;
  }
  state.lastActivityRenderKey = renderKey;

  const logEl = $("#activity-log");
  if (!filtered.length) {
    logEl.innerHTML = `<li class="activity-empty muted">No recent watcher or scan activity yet.</li>`;
    return;
  }

  logEl.innerHTML = "";
  filtered.forEach((entry) => {
    const li = document.createElement("li");
    const timeLabel = formatRelativeOrShortTime(entry.timestamp);

    if (entry.kind === "filed" || entry.kind === "reclassified") {
      const { relPath, category, title } = extractFiledMeta(entry);
      const thumbSrc = entry.preview_images?.[0]
        ? `/api/previews/${encodeURIComponent(entry.preview_images[0])}`
        : "";
      const tone = category ? getCategoryTone(category) : "";
      const dateBadge = entry.doc_date
        ? `<span class="tag tag-subtle">${esc(entry.doc_date)}</span>`
        : "";
      const prevCatHtml =
        entry.kind === "reclassified" && entry.previous_category && entry.previous_category !== category
          ? `<span class="tag tag-subtle">${esc(entry.previous_category)}</span><span class="activity-arrow" aria-hidden="true">→</span>`
          : "";
      const catBtn = category
        ? `<button type="button" class="tag tag-cat-btn ${tone}" title="Browse ${esc(category)} in Vault">${esc(category)}</button>`
        : "";
      const kindBadge =
        entry.kind === "reclassified"
          ? `<span class="tag tag-info">Reclassified</span>`
          : `<span class="tag tag-ok">Filed</span>`;
      const confBadge = renderConfidenceTag(entry.confidence);
      const origHtml = entry.filename
        ? `<span class="activity-orig" title="Original file: ${esc(entry.filename)}">${esc(entry.filename)}</span><span class="activity-arrow" aria-hidden="true">→</span>`
        : "";
      const pathBtn = relPath
        ? `<button type="button" class="activity-vault-path" title="Navigate to document in Vault">${esc(relPath)}</button>`
        : "";

      li.className = "activity-row activity-row-filed";
      const canUndo = Boolean(entry.kind === "reclassified" && entry.document_id && entry.previous_category);
      const undoBtnHtml = canUndo
        ? `<button type="button" class="btn btn-secondary btn-xs btn-undo-move" title="Revert back to ${esc(entry.previous_category)}">Undo</button>`
        : "";
      const canTrace = Boolean(entry.document_id);
      const traceBtnHtml = canTrace
        ? `<button type="button" class="btn btn-secondary btn-xs btn-activity-trace">AI Reasoning</button>`
        : "";
      li.innerHTML = `
        <button type="button" class="activity-thumb" title="${entry.document_id ? "Preview document" : "View in Vault"}">
          ${thumbSrc ? `<img src="${thumbSrc}" alt="" />` : `<span>PDF</span>`}
        </button>
        <div class="activity-main">
          <div class="activity-top-line">
            <span class="activity-doc-title">${esc(title)}</span>
            ${kindBadge}
            ${confBadge}
            ${prevCatHtml}
            ${catBtn}
            ${dateBadge}
          </div>
          <div class="activity-sub-line">
            ${origHtml}
            ${pathBtn}
          </div>
        </div>
        <div class="activity-right">
          <span class="activity-time" title="${esc(new Date(entry.timestamp).toLocaleString())}">${esc(timeLabel)}</span>
          ${traceBtnHtml}
          ${undoBtnHtml}
          <button type="button" class="btn btn-secondary btn-xs btn-jump-vault">View in Vault →</button>
        </div>
        ${canTrace ? `<div class="activity-trace-drawer trace-drawer-shell hidden"><div class="trace-drawer-inner"></div></div>` : ""}
      `;

      if (canTrace) {
        const traceBtn = li.querySelector(".btn-activity-trace");
        const drawerEl = li.querySelector(".activity-trace-drawer");
        const innerEl = drawerEl?.querySelector(".trace-drawer-inner") || drawerEl;
        const docIdNum = Number(entry.document_id);
        let cachedFullDoc = null;
        const openActivityDrawer = async () => {
          expandedActivityTraceIds.add(docIdNum);
          openDrawerAnimated(drawerEl);
          traceBtn.classList.add("is-active");
          if (!cachedFullDoc) {
            innerEl.innerHTML = `<span class="muted" style="font-size:12px;">Loading AI reasoning…</span>`;
            try {
              cachedFullDoc = await api(`/api/documents/${docIdNum}`);
            } catch (err) {
              innerEl.innerHTML = `<span class="muted" style="font-size:12px;">${esc(err.message || "Could not load trace")}</span>`;
              return;
            }
          }
          innerEl.innerHTML = "";
          const panel = renderClassificationTracePanel(cachedFullDoc, {
            open: true,
            onJumpToPage: (pageNum) => {
              openFullFilePreview(
                `/api/documents/${docIdNum}/file`,
                cachedFullDoc.title || title,
                cachedFullDoc.vault_rel_path || relPath || entry.filename,
                { docId: docIdNum, initialPage: pageNum, doc: cachedFullDoc }
              );
            },
            onOpenSettings: () => switchTab("settings"),
          });
          if (panel) {
            innerEl.appendChild(panel);
          } else {
            innerEl.innerHTML = `<span class="muted" style="font-size:12px;">No AI reasoning recorded for this document.</span>`;
          }
        };
        traceBtn?.addEventListener("click", () => {
          if (drawerEl.classList.contains("hidden") || !drawerEl.classList.contains("is-open")) {
            openActivityDrawer();
          } else {
            expandedActivityTraceIds.delete(docIdNum);
            closeDrawerAnimated(drawerEl);
            traceBtn.classList.remove("is-active");
          }
        });
        if (expandedActivityTraceIds.has(docIdNum)) {
          openActivityDrawer();
        }
      }

      const undoBtn = li.querySelector(".btn-undo-move");
      if (undoBtn) {
        undoBtn.addEventListener("click", async () => {
          undoBtn.disabled = true;
          undoBtn.textContent = "Undoing…";
          try {
            const res = await api(`/api/documents/${entry.document_id}/revert`, { method: "POST" });
            undoBtn.textContent = "Undone";
            toast(`Reverted -> ${res.vault_rel_path || res.category || "previous location"}`);
            loadVaultDocuments({ reason: "refresh", reconcile: false });
          } catch (err) {
            undoBtn.disabled = false;
            undoBtn.textContent = "Undo";
            toast(err.message, true);
          }
        });
      }

      const goVault = () =>
        navigateToVaultDocument({
          documentId: entry.document_id || null,
          category,
          vaultRelPath: relPath,
        });

      li.querySelector(".btn-jump-vault").addEventListener("click", goVault);
      const pathEl = li.querySelector(".activity-vault-path");
      if (pathEl) pathEl.addEventListener("click", goVault);

      const catEl = li.querySelector(".tag-cat-btn");
      if (catEl) {
        catEl.addEventListener("click", () => {
          navigateToVaultDocument({ category });
        });
      }

      li.querySelector(".activity-thumb").addEventListener("click", () => {
        if (entry.document_id) {
          openFullFilePreview(
            `/api/documents/${entry.document_id}/file`,
            title,
            relPath || entry.filename,
            { docId: entry.document_id }
          );
        } else {
          goVault();
        }
      });
    } else {
      const meta = ACTIVITY_KIND_META[entry.kind] || { label: entry.kind, cls: "" };
      const confBadge = renderConfidenceTag(entry.confidence);
      const reasonCls = entry.kind === "resolved" ? "tag-subtle" : "tag-warn";
      const reasonsHtml = (entry.review_reasons || [])
        .map((r) => `<span class="tag ${reasonCls}">${esc(REASON_LABELS[r] || r)}</span>`)
        .join("");
      const dotHtml =
        entry.kind === "resolved" || entry.kind === "stopped"
          ? ""
          : `<span class="activity-status-dot"></span>`;
      li.className = `activity-row activity-row-event activity-kind-${esc(entry.kind)}`;
      li.innerHTML = `
        ${dotHtml}
        <div class="activity-main">
          <div class="activity-top-line">
            <span class="tag ${meta.cls}">${esc(meta.label)}</span>
            ${entry.filename ? `<span class="activity-event-file">${esc(entry.filename)}</span>` : ""}
            ${confBadge}
            ${reasonsHtml}
          </div>
          <div class="activity-event-msg">${esc(entry.message)}</div>
        </div>
        <div class="activity-right">
          <span class="activity-time" title="${esc(new Date(entry.timestamp).toLocaleString())}">${esc(timeLabel)}</span>
        </div>
      `;
    }

    logEl.appendChild(li);
  });
}

export function initActivityLogListeners() {
  // Activity feed filter pills removed; all activity items render directly.
}

const BANNER_RECENT_LIMIT = 5;
let lastBannerRecentKey = "";

/** Compact "recent activity" list shown in the idle Activity banner. */
export function renderBannerRecentActivity(items) {
  const listEl = $("#banner-recent-list");
  if (!listEl) return;
  const recent = (items || []).slice(0, BANNER_RECENT_LIMIT);
  const rows = recent.map((entry) => {
    const meta = ACTIVITY_KIND_META[entry.kind] || (entry.kind === "reclassified"
      ? { label: "Reclassified", cls: "tag-info" }
      : { label: entry.kind || "Event", cls: "" });
    const isFiled = entry.kind === "filed" || entry.kind === "reclassified";
    const filed = isFiled ? extractFiledMeta(entry) : null;
    const title = filed ? filed.title : entry.filename || entry.message || "Activity";
    return { entry, meta, filed, title, time: formatRelativeOrShortTime(entry.timestamp) };
  });
  const key = JSON.stringify(rows.map((r) => [r.entry.timestamp, r.entry.kind, r.title, r.time]));
  if (key === lastBannerRecentKey) return;
  lastBannerRecentKey = key;

  if (!rows.length) {
    listEl.innerHTML = `<li class="banner-recent-empty muted">No recent activity yet.</li>`;
    return;
  }
  listEl.innerHTML = "";
  rows.forEach(({ entry, meta, filed, title, time }) => {
    const li = document.createElement("li");
    li.innerHTML = `
      <button type="button" class="banner-recent-row" title="${filed?.relPath ? esc(filed.relPath) : "Open Activity & Review"}">
        <span class="tag ${meta.cls}">${esc(meta.label)}</span>
        <span class="banner-recent-title">${esc(title)}</span>
        <span class="banner-recent-time">${esc(time)}</span>
      </button>`;
    li.querySelector("button").addEventListener("click", () => {
      closeQueueBanner();
      if (filed && (entry.document_id || filed.relPath)) {
        navigateToVaultDocument({
          documentId: entry.document_id || null,
          category: filed.category,
          vaultRelPath: filed.relPath,
        });
      } else {
        switchTab("review");
      }
    });
    listEl.appendChild(li);
  });
}
