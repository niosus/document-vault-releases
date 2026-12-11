/** Recursive cascading label hover tree popovers and animated subtag bar transitions. */

import { state } from "./state.js";
import { esc, getCategoryTone, prefersReducedMotion } from "./utils.js";

const subbarTimers = new WeakMap();
const POPOVER_CLOSE_DELAY_MS = 140;
const SUBMENU_SWITCH_DELAY_MS = 80;
const POPOVER_LEAVE_MS = 150;

export const PILL_CHEVRON_SVG =
  '<svg class="vtp-chevron-svg" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.5 4.25 6 7.75 9.5 4.25"></polyline></svg>';

export function buildPillChevronHtml() {
  return `<span class="vtp-chevron vtp-split-chev" aria-hidden="true">${PILL_CHEVRON_SVG}</span>`;
}

export function findLabelTreeNode(tree, targetPath) {
  const needle = String(targetPath || "").trim().toLowerCase();
  if (!needle || !Array.isArray(tree)) return null;
  for (const node of tree) {
    if (!node) continue;
    if (String(node.path || "").toLowerCase() === needle) return node;
    if (Array.isArray(node.children) && node.children.length) {
      const found = findLabelTreeNode(node.children, needle);
      if (found) return found;
    }
  }
  return null;
}

function clearSubbarTimer(el) {
  const pending = subbarTimers.get(el);
  if (!pending) return;
  if (pending.timer) clearTimeout(pending.timer);
  if (pending.rafId && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(pending.rafId);
  }
  subbarTimers.delete(el);
}

/** Smoothly animate revealing, updating, or collapsing #vault-subtag-bar using explicit height. */
export function animateSubtagBarTransition(subBar, hasContent, renderFn) {
  if (!subBar) return;
  clearSubbarTimer(subBar);
  const collapseShell =
    typeof document !== "undefined" && typeof document.getElementById === "function"
      ? document.getElementById("vault-subtag-collapse")
      : null;

  if (!hasContent) {
    if (collapseShell) {
      const currentHeight = collapseShell.getBoundingClientRect?.().height || 0;
      collapseShell.setAttribute("aria-hidden", "true");
      if (currentHeight > 0 && !prefersReducedMotion() && typeof requestAnimationFrame === "function" && collapseShell.style) {
        collapseShell.style.transition = "none";
        collapseShell.style.height = `${currentHeight}px`;
        collapseShell.style.overflow = "hidden";
        void collapseShell.offsetHeight;
        collapseShell.style.transition = "";
        const rafId = requestAnimationFrame(() => {
          collapseShell.classList.remove("is-open");
          collapseShell.style.height = "0px";
          const timer = setTimeout(() => {
            if (!collapseShell.classList.contains("is-open")) {
              subBar.innerHTML = "";
              collapseShell.style.height = "";
              collapseShell.style.overflow = "";
            }
            subbarTimers.delete(subBar);
          }, 290);
          subbarTimers.set(subBar, { timer, rafId: null });
        });
        subbarTimers.set(subBar, { timer: null, rafId });
      } else {
        collapseShell.classList.remove("is-open");
        if (collapseShell.style) {
          collapseShell.style.height = "";
          collapseShell.style.overflow = "";
        }
        subBar.innerHTML = "";
      }
      return;
    }
    subBar.classList.add("hidden");
    subBar.innerHTML = "";
    return;
  }

  subBar.classList.remove("hidden");
  const startHeight = collapseShell?.getBoundingClientRect?.().height || 0;
  const wasClosed = collapseShell ? !collapseShell.classList.contains("is-open") : true;
  if (collapseShell?.style && !prefersReducedMotion() && typeof requestAnimationFrame === "function") {
    collapseShell.style.transition = "none";
    collapseShell.style.height = "auto";
  }
  if (typeof renderFn === "function") renderFn();

  if (collapseShell) {
    collapseShell.setAttribute("aria-hidden", "false");
    const targetHeight = collapseShell.getBoundingClientRect?.().height || collapseShell.scrollHeight || 0;
    if (!prefersReducedMotion() && typeof requestAnimationFrame === "function" && collapseShell.style && (wasClosed || Math.abs(targetHeight - startHeight) > 1)) {
      collapseShell.style.height = `${startHeight}px`;
      collapseShell.style.overflow = "hidden";
      void collapseShell.offsetHeight;
      collapseShell.style.transition = "";
      const rafId = requestAnimationFrame(() => {
        collapseShell.classList.add("is-open");
        collapseShell.style.height = `${targetHeight}px`;
        const timer = setTimeout(() => {
          if (collapseShell.classList.contains("is-open")) {
            collapseShell.style.height = "";
            collapseShell.style.overflow = "";
          }
          subbarTimers.delete(subBar);
        }, 290);
        subbarTimers.set(subBar, { timer, rafId: null });
      });
      subbarTimers.set(subBar, { timer: null, rafId });
    } else {
      if (collapseShell.style) {
        collapseShell.style.transition = "";
        collapseShell.style.height = "";
        collapseShell.style.overflow = "";
      }
      collapseShell.classList.add("is-open");
    }
    if (!wasClosed && !prefersReducedMotion()) {
      subBar.classList.remove("is-updating");
      void subBar.offsetWidth;
      subBar.classList.add("is-updating");
      const fadeTimer = setTimeout(() => subBar.classList.remove("is-updating"), 190);
      const cur = subbarTimers.get(subBar);
      if (!cur) subbarTimers.set(subBar, { timer: fadeTimer, rafId: null });
    }
  }
}

export function syncPillChevron(btn, hasChildren) {
  if (!btn || !btn.classList) return;
  if (btn.classList.contains("has-children") === hasChildren) return;
  btn.classList.toggle("has-children", hasChildren);
  const existing = btn.querySelector?.(".vtp-chevron");
  if (hasChildren && !existing && typeof document !== "undefined") {
    const chev = document.createElement("span");
    chev.className = "vtp-chevron vtp-split-chev";
    chev.setAttribute("aria-hidden", "true");
    chev.innerHTML = PILL_CHEVRON_SVG;
    if (btn.firstChild && typeof btn.insertBefore === "function") btn.insertBefore(chev, btn.firstChild);
    else btn.appendChild(chev);
  } else if (!hasChildren && existing && typeof existing.remove === "function") {
    existing.remove();
  }
}

/** Render hierarchical sub-label pills into #vault-subtag-bar with animated height/opacity reveal. */
export function renderSubtagHierarchy(subBar, facets, selectedCat) {
  if (!subBar) return;
  const target = String(selectedCat || "");
  if (!target) {
    animateSubtagBarTransition(subBar, false);
    return;
  }
  const parts = target.split("/").filter(Boolean);
  const rootName = parts[0];
  const tree = Array.isArray(facets?.label_tree) ? facets.label_tree : [];
  const rootNode = findLabelTreeNode(tree, rootName);

  if (!rootNode || !Array.isArray(rootNode.children) || !rootNode.children.length) {
    animateSubtagBarTransition(subBar, false);
    return;
  }

  const levels = [rootNode.children];
  let curNode = rootNode;
  for (let idx = 1; idx < parts.length; idx += 1) {
    const nextPath = parts.slice(0, idx + 1).join("/");
    curNode = findLabelTreeNode(curNode.children, nextPath);
    if (!curNode || !Array.isArray(curNode.children) || !curNode.children.length) break;
    levels.push(curNode.children);
  }

  const targetLower = target.toLowerCase();
  animateSubtagBarTransition(subBar, true, () => {
    subBar.innerHTML = `<span class="vault-subtag-label">${esc(rootName)}:</span>`;
    const makeSubPill = (label, path, count, hasChildren = false) => {
      const btn = document.createElement("button");
      const pathLower = String(path || "").toLowerCase();
      const isActive = pathLower === targetLower;
      const isAncestor = Boolean(path.includes("/") && !isActive && targetLower.startsWith(`${pathLower}/`));
      btn.type = "button";
      btn.dataset.category = path;
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      btn.className = [
        "vault-tag-pill",
        "vault-subtag-pill",
        getCategoryTone(path),
        hasChildren ? "has-children" : "",
        isActive ? "active" : "",
        isAncestor ? "is-ancestor" : "",
      ].filter(Boolean).join(" ");
      btn.innerHTML =
        (hasChildren ? buildPillChevronHtml() : "") +
        `<span class="vtp-label">${esc(label)}</span>` +
        `<span class="vtp-count">${count}</span>`;
      return btn;
    };
    subBar.appendChild(makeSubPill(`All ${rootName}`, rootNode.path, rootNode.count ?? 0, false));
    levels.forEach((nodes, levelIdx) => {
      if (levelIdx > 0) {
        const sep = document.createElement("span");
        sep.className = "vault-subtag-sep";
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "›";
        subBar.appendChild(sep);
      }
      nodes.forEach((node) => {
        const hasChildren = Array.isArray(node.children) && node.children.length > 0;
        subBar.appendChild(makeSubPill(node.name, node.path, node.count ?? 0, hasChildren));
      });
    });
  });
}

/** Bind recursive cascading hover flyout menus to #vault-tag-bar and #vault-subtag-bar. */
export function bindVaultTagHoverTree({ tagBar, subBar, getTree, getSelectedCategory, onSelectCategory }) {
  if (!tagBar || typeof document === "undefined" || !document.body || typeof document.body.appendChild !== "function") {
    return { closeAll: () => {}, update: () => {} };
  }
  if (tagBar._vaultHoverTreeController) {
    tagBar._vaultHoverTreeController.update({ subBar, getTree, getSelectedCategory, onSelectCategory });
    return tagBar._vaultHoverTreeController;
  }

  let cfg = { subBar, getTree, getSelectedCategory, onSelectCategory };
  let openStack = [];
  let activeAnchorPill = null;
  let closeTimer = null;
  let submenuTimer = null;
  const boundBars = new WeakSet();

  const cancelClose = () => {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  };

  const cancelSubmenuIntent = () => {
    if (submenuTimer) {
      clearTimeout(submenuTimer);
      submenuTimer = null;
    }
  };

  const closeFromLevel = (startLevel, { immediate = false } = {}) => {
    const kept = [];
    const removed = [];
    openStack.forEach((entry) => {
      if (entry.level >= startLevel) removed.push(entry);
      else kept.push(entry);
    });
    openStack = kept;

    removed.forEach((entry) => {
      if (entry.anchorEl?.classList) {
        entry.anchorEl.classList.remove("is-submenu-open");
      }
      if (immediate || prefersReducedMotion()) {
        entry.popoverEl.remove();
        return;
      }
      entry.popoverEl.classList.remove("is-open");
      entry.popoverEl.classList.add("is-closing");
      setTimeout(() => entry.popoverEl.remove(), POPOVER_LEAVE_MS);
    });
  };

  const closeAll = ({ immediate = false } = {}) => {
    cancelClose();
    cancelSubmenuIntent();
    if (activeAnchorPill?.classList) {
      activeAnchorPill.classList.remove("is-submenu-open");
    }
    activeAnchorPill = null;
    closeFromLevel(1, { immediate });
  };

  const scheduleClose = (delayMs = POPOVER_CLOSE_DELAY_MS) => {
    cancelClose();
    closeTimer = setTimeout(() => closeAll({ immediate: false }), delayMs);
  };

  const positionPopover = (popoverEl, anchorEl, level) => {
    const vw = window.innerWidth || document.documentElement?.clientWidth || 1200;
    const vh = window.innerHeight || document.documentElement?.clientHeight || 800;
    const margin = 8;
    const anchorRect = anchorEl.getBoundingClientRect();

    popoverEl.style.left = "0px";
    popoverEl.style.top = "0px";
    document.body.appendChild(popoverEl);

    const popRect = popoverEl.getBoundingClientRect();
    const popW = popRect.width || 210;
    const popH = popRect.height || 180;

    if (level === 1) {
      const left = Math.max(margin, Math.min(anchorRect.left, vw - popW - margin));
      let top = anchorRect.bottom + 6;
      let placement = "bottom";
      if (top + popH > vh - margin && anchorRect.top - popH - 6 >= margin) {
        top = anchorRect.top - popH - 6;
        placement = "top";
      }
      popoverEl.dataset.placement = placement;
      popoverEl.style.left = `${Math.round(left)}px`;
      popoverEl.style.top = `${Math.round(top)}px`;
      return;
    }

    let left = anchorRect.right + 6;
    let side = "right";
    if (left + popW > vw - margin) {
      if (anchorRect.left - popW - 6 >= margin) {
        left = anchorRect.left - popW - 6;
        side = "left";
      } else {
        left = Math.max(margin, vw - popW - margin);
      }
    }
    const top = Math.max(margin, Math.min(anchorRect.top - 5, vh - popH - margin));
    popoverEl.dataset.side = side;
    popoverEl.style.left = `${Math.round(left)}px`;
    popoverEl.style.top = `${Math.round(top)}px`;
  };

  const openLevel = (level, anchorEl, node) => {
    if (!node || !Array.isArray(node.children) || !node.children.length) return;
    closeFromLevel(level, { immediate: true });

    const popoverEl = document.createElement("div");
    popoverEl.className = "vault-tree-popover";
    popoverEl.setAttribute("role", "menu");
    popoverEl.dataset.level = String(level);
    popoverEl.setAttribute("aria-label", `${node.name} sublabels`);

    const activeCat = String(
      typeof cfg.getSelectedCategory === "function" ? cfg.getSelectedCategory() : (state.vaultCategory || "")
    );
    const activeLower = activeCat.toLowerCase();

    node.children.forEach((child) => {
      const childPath = String(child.path || "");
      const childLower = childPath.toLowerCase();
      const isActive = Boolean(activeLower && childLower === activeLower);
      const isAncestor = Boolean(activeLower && !isActive && activeLower.startsWith(`${childLower}/`));
      const hasChildren = Array.isArray(child.children) && child.children.length > 0;

      const itemBtn = document.createElement("button");
      itemBtn.type = "button";
      itemBtn.setAttribute("role", "menuitem");
      itemBtn.setAttribute("aria-haspopup", hasChildren ? "menu" : "false");
      itemBtn.dataset.category = childPath;
      itemBtn.className = [
        "vault-tree-item",
        hasChildren ? "has-children" : "",
        isActive ? "is-active" : "",
        isAncestor ? "is-ancestor" : "",
      ].filter(Boolean).join(" ");
      itemBtn.innerHTML =
        `<span class="vault-tree-dot ${getCategoryTone(childPath)}" aria-hidden="true"></span>` +
        `<span class="vault-tree-name">${esc(child.name)}</span>` +
        `<span class="vault-tree-count">${Number(child.count ?? 0)}</span>` +
        (hasChildren ? `<span class="vault-tree-arrow" aria-hidden="true">▸</span>` : "");

      itemBtn.addEventListener("mouseenter", () => {
        cancelClose();
        cancelSubmenuIntent();
        const existingDeeper = openStack.find((e) => e.level === level + 1);
        if (hasChildren) {
          if (existingDeeper && existingDeeper.parentPath.toLowerCase() === childLower) return;
          if (existingDeeper) {
            submenuTimer = setTimeout(() => openLevel(level + 1, itemBtn, child), SUBMENU_SWITCH_DELAY_MS);
          } else {
            openLevel(level + 1, itemBtn, child);
          }
        } else if (existingDeeper) {
          submenuTimer = setTimeout(() => closeFromLevel(level + 1, { immediate: false }), SUBMENU_SWITCH_DELAY_MS);
        }
      });

      itemBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const prev = state.vaultCategory;
        closeAll({ immediate: true });
        state.vaultCategory = childPath;
        if (typeof cfg.onSelectCategory === "function") {
          cfg.onSelectCategory(childPath, prev);
        }
      });

      popoverEl.appendChild(itemBtn);
    });

    if (anchorEl?.classList) anchorEl.classList.add("is-submenu-open");
    positionPopover(popoverEl, anchorEl, level);

    popoverEl.addEventListener("mouseenter", () => {
      cancelClose();
      cancelSubmenuIntent();
    });
    popoverEl.addEventListener("mouseleave", (ev) => {
      const next = ev.relatedTarget;
      if (next?.closest?.(".vault-tree-popover")) return;
      if (activeAnchorPill && next?.closest?.(".vault-tag-pill.has-children") === activeAnchorPill) return;
      scheduleClose(POPOVER_CLOSE_DELAY_MS);
    });

    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
      popoverEl.classList.add("is-open");
    } else {
      void popoverEl.offsetWidth;
      requestAnimationFrame(() => popoverEl.classList.add("is-open"));
    }

    openStack.push({ level, popoverEl, anchorEl, parentPath: node.path });
  };

  const attachBar = (barEl) => {
    if (!barEl || boundBars.has(barEl)) return;
    boundBars.add(barEl);

    barEl.addEventListener("mouseover", (e) => {
      const pill = e.target?.closest?.(".vault-tag-pill");
      if (!pill) return;
      if (!pill.classList.contains("has-children")) {
        if (openStack.length > 0 && !closeTimer) scheduleClose(POPOVER_CLOSE_DELAY_MS);
        return;
      }
      cancelClose();
      cancelSubmenuIntent();
      if (pill === activeAnchorPill && openStack.length > 0) return;

      const catPath = pill.dataset.category || "";
      const tree = typeof cfg.getTree === "function" ? cfg.getTree() : [];
      const node = findLabelTreeNode(tree, catPath);
      if (!node || !Array.isArray(node.children) || !node.children.length) return;

      if (activeAnchorPill?.classList) activeAnchorPill.classList.remove("is-submenu-open");
      activeAnchorPill = pill;
      openLevel(1, pill, node);
    });

    barEl.addEventListener("mouseout", (e) => {
      const pill = e.target?.closest?.(".vault-tag-pill.has-children");
      if (!pill) return;
      const related = e.relatedTarget;
      if (related?.closest) {
        if (related.closest(".vault-tag-pill.has-children") === pill) return;
        if (related.closest(".vault-tree-popover")) return;
      }
      scheduleClose(POPOVER_CLOSE_DELAY_MS);
    });

    barEl.addEventListener("click", (e) => {
      if (e.target?.closest?.(".vault-tag-pill")) {
        closeAll({ immediate: true });
      }
    });
  };

  attachBar(tagBar);
  attachBar(subBar);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openStack.length > 0) {
      closeAll({ immediate: true });
    }
  });
  document.addEventListener("pointerdown", (e) => {
    if (!openStack.length) return;
    if (e.target?.closest?.(".vault-tree-popover, #vault-tag-bar, #vault-subtag-bar")) return;
    closeAll({ immediate: false });
  });
  document.addEventListener("click", (e) => {
    if (openStack.length && e.target?.closest?.(".tab")) {
      closeAll({ immediate: true });
    }
  });
  if (typeof window.addEventListener === "function") {
    window.addEventListener("scroll", (e) => {
      if (!openStack.length) return;
      if (e.target?.closest?.(".vault-tree-popover")) return;
      closeAll({ immediate: true });
    }, { passive: true, capture: true });
    window.addEventListener("resize", () => {
      if (openStack.length) closeAll({ immediate: true });
    });
    window.addEventListener("blur", () => {
      if (openStack.length) closeAll({ immediate: true });
    });
  }

  const controller = {
    closeAll,
    update(nextCfg) {
      cfg = { ...cfg, ...nextCfg };
      attachBar(cfg.subBar);
    },
  };
  tagBar._vaultHoverTreeController = controller;
  return controller;
}
