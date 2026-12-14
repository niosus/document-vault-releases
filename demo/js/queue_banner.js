/**
 * Activity banner visibility: a permanent topbar "Activity" pill toggles the
 * top-right banner, which closes when the user interacts with anything else
 * on the page and stays just below the topbar (or snaps to the viewport top
 * once the topbar has scrolled away).
 */

import { $, state } from "./state.js";

const HIDE_ANIMATION_MS = 220;
const BANNER_GAP_PX = 12;
let hideTimer = null;
let topRaf = null;

function clearHideTimer() {
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

const IN_PROGRESS_STATUSES = new Set(["pending", "waiting_for_model", "rendering", "loading", "thinking", "classifying"]);
const OUTCOME_BUCKETS = {
  filed: "done", reclassified: "done", unchanged: "done", resolved: "done",
  queued: "review",
  cancelled: "stopped",
  error: "failed",
  skipped: "skipped", license_required: "skipped",
};

/** Count queue items by outcome. Pure so it can be unit-tested without a DOM. */
export function summarizeQueue(queue) {
  const counts = { inProgress: 0, done: 0, review: 0, stopped: 0, failed: 0, skipped: 0 };
  (queue || []).forEach((item) => {
    if (IN_PROGRESS_STATUSES.has(item.status)) counts.inProgress += 1;
    else counts[OUTCOME_BUCKETS[item.status] || "done"] += 1;
  });
  return counts;
}

/** Banner subtitle for a finished batch, e.g. "1 done · 11 stopped". */
export function queueOutcomeText(counts) {
  const parts = [
    [counts.done, "done"],
    [counts.review, "to review"],
    [counts.stopped, "stopped"],
    [counts.failed, "failed"],
    [counts.skipped, "skipped"],
  ].filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`);
  return parts.join(" · ") || "Nothing processed";
}

/**
 * Pill label and dot tone. While working it shows queue position; once the
 * batch is finished it reports the most important outcome rather than a
 * raw "processed" count (so a mostly-stopped batch does not read as "12/12").
 */
export function activityPillStatus({ isBusy, hasWaitingForModel, queueLength = 0, counts = null }) {
  const c = counts || summarizeQueue([]);
  if (isBusy) {
    if (!queueLength) return { label: "Activity · working", tone: "" };
    const finished = queueLength - c.inProgress;
    return { label: `Activity · ${Math.min(finished + 1, queueLength)}/${queueLength}`, tone: "" };
  }
  if (hasWaitingForModel) return { label: "Activity · waiting", tone: "warn" };
  if (!queueLength) return { label: "Activity", tone: "" };
  if (c.failed) return { label: `Activity · ${c.failed} failed`, tone: "danger" };
  if (c.stopped) return { label: `Activity · ${c.stopped} stopped`, tone: "danger" };
  if (c.review) return { label: `Activity · ${c.review} to review`, tone: "warn" };
  if (c.skipped && !c.done) return { label: `Activity · ${c.skipped} skipped`, tone: "warn" };
  return { label: `Activity · ${c.done} done`, tone: "ok" };
}

/** Banner top offset: just below the topbar, or the viewport top once it scrolls away. */
export function bannerTopPx(topbarBottom) {
  return Math.max(BANNER_GAP_PX, Math.round(topbarBottom) + BANNER_GAP_PX);
}

export function updateBannerPosition() {
  const topbar = $(".topbar");
  if (typeof topbar?.getBoundingClientRect !== "function") return;
  $("#watcher-live-banner").style.top = `${bannerTopPx(topbar.getBoundingClientRect().bottom)}px`;
}

function scheduleBannerPosition() {
  if (topRaf !== null) return;
  topRaf = requestAnimationFrame(() => {
    topRaf = null;
    updateBannerPosition();
  });
}

function renderOpenState() {
  const open = Boolean(state.activityBannerOpen);
  const pill = $("#activity-pill");
  pill.classList.toggle("is-open", open);
  pill.setAttribute("aria-expanded", open ? "true" : "false");
  pill.title = open ? "Hide activity" : "Show activity";
}

/**
 * Apply the latest watcher state. `active` is true while there is a busy scan
 * or a non-empty queue; a new batch becoming active opens the banner.
 */
export function syncQueueBanner({ active, busy, label, tone = "" }) {
  const banner = $("#watcher-live-banner");
  if (active && !state.activityQueueWasActive) state.activityBannerOpen = true;
  state.activityQueueWasActive = Boolean(active);

  $("#activity-pill-text").textContent = label || "Activity";
  const pill = $("#activity-pill");
  pill.classList.toggle("is-busy", Boolean(busy));
  ["ok", "warn", "danger"].forEach((t) => pill.classList.toggle(`tone-${t}`, !busy && tone === t));
  banner.classList.toggle("is-idle", !active);

  if (state.activityBannerOpen) {
    banner.classList.remove("hidden", "notif-hiding");
  } else if (hideTimer === null) {
    // Leave a running hide animation alone; otherwise make sure it stays hidden.
    banner.classList.add("hidden");
  }
  renderOpenState();
}

export function openQueueBanner() {
  clearHideTimer();
  state.activityBannerOpen = true;
  updateBannerPosition();
  $("#watcher-live-banner").classList.remove("hidden", "notif-hiding");
  renderOpenState();
}

export function closeQueueBanner() {
  const banner = $("#watcher-live-banner");
  if (!state.activityBannerOpen) return;
  state.activityBannerOpen = false;
  renderOpenState();
  if (banner.classList.contains("hidden")) return;
  banner.classList.add("notif-hiding");
  clearHideTimer();
  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (state.activityBannerOpen) return;
    banner.classList.add("hidden");
    banner.classList.remove("notif-hiding");
  }, HIDE_ANIMATION_MS);
}

export function toggleQueueBanner() {
  if (state.activityBannerOpen) closeQueueBanner();
  else openQueueBanner();
}

export function initQueueBannerListeners() {
  $("#activity-pill").addEventListener("click", toggleQueueBanner);
  $("#banner-view-all-btn").addEventListener("click", () => {
    closeQueueBanner();
    $('.tab[data-tab="review"]')?.click();
  });
  // Capture phase so it still fires when other handlers stop propagation.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!state.activityBannerOpen) return;
      const target = e.target;
      if ($("#watcher-live-banner").contains(target) || $("#activity-pill").contains(target)) return;
      closeQueueBanner();
    },
    true,
  );
  window.addEventListener("scroll", scheduleBannerPosition, { passive: true });
  window.addEventListener("resize", scheduleBannerPosition);
  // The topbar wraps to more rows on narrow windows and as its pills change width.
  if (typeof ResizeObserver === "function" && $(".topbar")) {
    new ResizeObserver(scheduleBannerPosition).observe($(".topbar"));
  }
  updateBannerPosition();
}
