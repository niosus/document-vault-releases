/** Topbar pending-update pill and native Sparkle updater trigger. */

import { $ } from "./state.js";
import { api, toast } from "./utils.js";

/**
 * Sync the topbar `#app-update-badge` button with `/api/health`'s `update` payload.
 * @param {object|null|undefined} updateInfo
 */
export function renderAppUpdateBadge(updateInfo) {
  const badge = $("#app-update-badge");
  if (!badge) return;

  const available = Boolean(updateInfo && updateInfo.available && updateInfo.version);
  if (!available) {
    badge.classList.add("hidden");
    badge.textContent = "";
    delete badge.dataset.version;
    return;
  }

  const cleanVer = String(updateInfo.version).trim().replace(/^v/i, "");
  if (!cleanVer) {
    badge.classList.add("hidden");
    badge.textContent = "";
    delete badge.dataset.version;
    return;
  }

  badge.dataset.version = cleanVer;
  badge.textContent = `Update v${cleanVer}`;
  badge.title = `Document Vault v${cleanVer} is available — click to install`;
  badge.classList.remove("hidden");
}

/** Bind click handling on `#app-update-badge` to open the native macOS updater window. */
export function initAppUpdateListeners() {
  const badge = $("#app-update-badge");
  if (!badge) return;

  badge.addEventListener("click", async () => {
    if (badge.disabled) return;
    badge.disabled = true;
    try {
      await api("/api/app/check-for-updates", { method: "POST" });
    } catch (err) {
      toast((err && err.message) || "Could not open Document Vault updater.", "err");
    } finally {
      badge.disabled = false;
    }
  });
}
