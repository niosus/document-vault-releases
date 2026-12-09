/** Row-virtualized Vault card grid controller and fast-scroll DOM windowing. */

import { $ } from "./state.js";

export const VIRTUAL_MIN_DOCS = 48;
const DEFAULT_ROW_HEIGHT = 348;
const GRID_MIN_COL_WIDTH = 295;
const GRID_GAP = 16;
const OVERSCAN_ROWS = 3;
const SCROLL_CLASS_IDLE_MS = 140;

const vState = {
  active: false,
  docs: [],
  cols: 3,
  lastGridWidth: 0,
  gap: GRID_GAP,
  rowHeights: new Float64Array(0),
  mountedById: new Map(),
  startRow: 0,
  endRow: -1,
  startIdx: 0,
  endIdx: -1,
  createCard: null,
  syncCard: null,
  onNeedMore: null,
  scrollRafId: null,
  scrollIdleTimer: null,
  resizeObserver: null,
  initialized: false,
};

/** Compute CSS Grid column count matching `repeat(auto-fill, minmax(295px, 1fr))` with `gap`. */
export function computeGridColumns(gridWidth, minColWidth = GRID_MIN_COL_WIDTH, gap = GRID_GAP) {
  if (!gridWidth || gridWidth <= 0) return 1;
  return Math.max(1, Math.floor((gridWidth + gap) / (minColWidth + gap)));
}

/** Pure row-window calculation for a virtualized CSS grid. */
export function computeVirtualGridWindow({
  totalDocs,
  cols,
  rowHeights,
  gap = GRID_GAP,
  gridTop = 0,
  scrollY = 0,
  viewportHeight = 900,
  overscanRows = OVERSCAN_ROWS,
}) {
  const safeCols = Math.max(1, cols | 0);
  const totalRows = Math.ceil(totalDocs / safeCols);
  if (totalRows <= 0) {
    return {
      totalRows: 0,
      startRow: 0,
      endRow: -1,
      startIdx: 0,
      endIdx: -1,
      paddingTop: 0,
      paddingBottom: 0,
      totalHeight: 0,
    };
  }

  const relTop = scrollY - gridTop;
  const relBottom = relTop + Math.max(200, viewportHeight);

  let y = 0;
  let visStartRow = -1;
  let visEndRow = -1;
  let totalHeight = 0;

  for (let r = 0; r < totalRows; r += 1) {
    const h = rowHeights[r] > 0 ? rowHeights[r] : DEFAULT_ROW_HEIGHT;
    const rowTop = y;
    const rowBottom = rowTop + h;
    if (visStartRow === -1 && rowBottom > relTop) {
      visStartRow = r;
    }
    if (rowTop < relBottom) {
      visEndRow = r;
    }
    y = rowBottom + gap;
    totalHeight = rowBottom;
  }

  if (visStartRow === -1) {
    visStartRow = totalRows - 1;
    visEndRow = totalRows - 1;
  } else if (visEndRow === -1) {
    visStartRow = 0;
    visEndRow = 0;
  }

  const startRow = Math.max(0, visStartRow - overscanRows);
  const endRow = Math.min(totalRows - 1, visEndRow + overscanRows);

  let paddingTop = 0;
  for (let r = 0; r < startRow; r += 1) {
    paddingTop += (rowHeights[r] > 0 ? rowHeights[r] : DEFAULT_ROW_HEIGHT) + gap;
  }

  let paddingBottom = 0;
  for (let r = endRow + 1; r < totalRows; r += 1) {
    paddingBottom += (rowHeights[r] > 0 ? rowHeights[r] : DEFAULT_ROW_HEIGHT) + gap;
  }

  const startIdx = startRow * safeCols;
  const endIdx = Math.min(totalDocs - 1, (endRow + 1) * safeCols - 1);

  return {
    totalRows,
    startRow,
    endRow,
    startIdx,
    endIdx,
    paddingTop,
    paddingBottom,
    totalHeight,
  };
}

export function isVirtualGridActive() {
  return vState.active;
}

export function shouldVirtualizeGrid(grid, docs) {
  return Boolean(
    grid &&
      Array.isArray(docs) &&
      docs.length > VIRTUAL_MIN_DOCS &&
      typeof window !== "undefined" &&
      typeof grid.clientWidth === "number" &&
      grid.clientWidth > 0
  );
}

export function resetVirtualGrid(grid = $("#vault-list")) {
  vState.active = false;
  vState.docs = [];
  vState.rowHeights = new Float64Array(0);
  vState.mountedById.clear();
  vState.startRow = 0;
  vState.endRow = -1;
  vState.startIdx = 0;
  vState.endIdx = -1;
  if (grid && grid.style) {
    grid.style.paddingTop = "";
    grid.style.paddingBottom = "";
    grid.classList?.remove("is-scrolling");
  }
}

function readGridMetrics(grid) {
  let gap = GRID_GAP;
  if (typeof getComputedStyle === "function") {
    const parsedGap = parseFloat(getComputedStyle(grid).rowGap || "");
    if (Number.isFinite(parsedGap) && parsedGap >= 0) {
      gap = parsedGap;
    }
  }
  const cols = computeGridColumns(grid.clientWidth, GRID_MIN_COL_WIDTH, gap);
  const rect = typeof grid.getBoundingClientRect === "function" ? grid.getBoundingClientRect() : { top: 0 };
  const scrollY = typeof window.scrollY === "number" ? window.scrollY : 0;
  return {
    cols,
    gap,
    gridTop: rect.top + scrollY,
    scrollY,
    viewportHeight: window.innerHeight || 900,
  };
}

function applySpacers(grid, paddingTop, paddingBottom) {
  if (!grid || !grid.style) return;
  const topStr = paddingTop > 0 ? `${Math.round(paddingTop)}px` : "";
  const botStr = paddingBottom > 0 ? `${Math.round(paddingBottom)}px` : "";
  if (grid.style.paddingTop !== topStr) grid.style.paddingTop = topStr;
  if (grid.style.paddingBottom !== botStr) grid.style.paddingBottom = botStr;
}

function reconcileWindowDom(grid, startIdx, endIdx, { forceOrder = false } = {}) {
  const docs = vState.docs;
  const prevMounted = vState.mountedById;
  const nextIds = new Set();
  for (let i = startIdx; i <= endIdx; i += 1) {
    nextIds.add(Number(docs[i].id));
  }

  // Fast incremental path when scrolling sequentially without reordering
  const prevStart = vState.startIdx;
  const prevEnd = vState.endIdx;
  const overlaps = !forceOrder && prevEnd >= prevStart && !(endIdx < prevStart || startIdx > prevEnd);

  if (overlaps && startIdx === prevStart && endIdx === prevEnd) {
    return;
  }

  if (overlaps) {
    // 1. Remove cards that exited the window
    for (const [docId, el] of Array.from(prevMounted.entries())) {
      if (!nextIds.has(docId)) {
        el.remove();
        prevMounted.delete(docId);
      }
    }

    // 2. Prepend newly-entered head cards (scrolling up)
    if (startIdx < prevStart) {
      const headFrag = document.createDocumentFragment();
      const stop = Math.min(endIdx, prevStart - 1);
      for (let i = startIdx; i <= stop; i += 1) {
        const doc = docs[i];
        const id = Number(doc.id);
        let card = prevMounted.get(id);
        if (!card) {
          card = vState.createCard(doc);
          prevMounted.set(id, card);
        }
        headFrag.appendChild(card);
      }
      grid.insertBefore(headFrag, grid.firstChild || null);
    }

    // 3. Append newly-entered tail cards (scrolling down)
    if (endIdx > prevEnd) {
      const tailFrag = document.createDocumentFragment();
      const begin = Math.max(startIdx, prevEnd + 1);
      for (let i = begin; i <= endIdx; i += 1) {
        const doc = docs[i];
        const id = Number(doc.id);
        let card = prevMounted.get(id);
        if (!card) {
          card = vState.createCard(doc);
          prevMounted.set(id, card);
        }
        tailFrag.appendChild(card);
      }
      grid.appendChild(tailFrag);
    }
    return;
  }

  // Full jump or filter/sort replacement: reuse matching DOM nodes, discard rest
  const frag = document.createDocumentFragment();
  const nextMounted = new Map();
  for (let i = startIdx; i <= endIdx; i += 1) {
    const doc = docs[i];
    const id = Number(doc.id);
    let card = prevMounted.get(id);
    if (card) {
      vState.syncCard(card, doc);
    } else {
      card = vState.createCard(doc);
    }
    nextMounted.set(id, card);
    frag.appendChild(card);
  }
  vState.mountedById = nextMounted;
  grid.innerHTML = "";
  grid.appendChild(frag);
}

function measureAndAnchorRows(grid, metrics, win) {
  const { cols, gap, gridTop, scrollY } = metrics;
  const relTop = scrollY - gridTop;
  let runningY = win.paddingTop;
  let aboveDelta = 0;
  let anyChanged = false;

  for (let r = win.startRow; r <= win.endRow; r += 1) {
    const firstDoc = vState.docs[r * cols];
    const card = firstDoc ? vState.mountedById.get(Number(firstDoc.id)) : null;
    const prevH = vState.rowHeights[r] > 0 ? vState.rowHeights[r] : DEFAULT_ROW_HEIGHT;
    let measured = prevH;
    if (card && typeof card.offsetHeight === "number" && card.offsetHeight > 0) {
      measured = card.offsetHeight;
    }
    if (Math.abs(measured - prevH) > 0.5) {
      const delta = measured - prevH;
      vState.rowHeights[r] = measured;
      anyChanged = true;
      if (runningY + prevH <= relTop) {
        aboveDelta += delta;
      }
    }
    runningY += measured + gap;
  }

  if (anyChanged) {
    let nextPadTop = 0;
    for (let r = 0; r < win.startRow; r += 1) {
      nextPadTop += (vState.rowHeights[r] > 0 ? vState.rowHeights[r] : DEFAULT_ROW_HEIGHT) + gap;
    }
    let nextPadBot = 0;
    for (let r = win.endRow + 1; r < win.totalRows; r += 1) {
      nextPadBot += (vState.rowHeights[r] > 0 ? vState.rowHeights[r] : DEFAULT_ROW_HEIGHT) + gap;
    }
    applySpacers(grid, nextPadTop, nextPadBot);
    if (aboveDelta !== 0 && typeof window.scrollBy === "function") {
      window.scrollBy(0, aboveDelta);
    }
  }
}

export function updateVirtualGridWindow({ forceOrder = false } = {}) {
  if (!vState.active) return;
  const grid = $("#vault-list");
  if (!grid || !vState.docs.length) return;

  const metrics = readGridMetrics(grid);
  if (metrics.cols !== vState.cols) {
    vState.cols = metrics.cols;
    const totalRows = Math.ceil(vState.docs.length / metrics.cols);
    vState.rowHeights = new Float64Array(totalRows).fill(DEFAULT_ROW_HEIGHT);
    forceOrder = true;
  }
  vState.gap = metrics.gap;

  const win = computeVirtualGridWindow({
    totalDocs: vState.docs.length,
    cols: vState.cols,
    rowHeights: vState.rowHeights,
    gap: vState.gap,
    gridTop: metrics.gridTop,
    scrollY: metrics.scrollY,
    viewportHeight: metrics.viewportHeight,
    overscanRows: OVERSCAN_ROWS,
  });

  applySpacers(grid, win.paddingTop, win.paddingBottom);
  reconcileWindowDom(grid, win.startIdx, win.endIdx, { forceOrder });

  vState.startRow = win.startRow;
  vState.endRow = win.endRow;
  vState.startIdx = win.startIdx;
  vState.endIdx = win.endIdx;

  measureAndAnchorRows(grid, metrics, win);

  if (win.endRow >= win.totalRows - 4 && typeof vState.onNeedMore === "function") {
    vState.onNeedMore();
  }
}

export function renderVirtualGrid(docs, { createCard, syncCard, onNeedMore, reset = false } = {}) {
  const grid = $("#vault-list");
  if (!shouldVirtualizeGrid(grid, docs)) {
    resetVirtualGrid(grid);
    return false;
  }

  const metrics = readGridMetrics(grid);
  const nextTotalRows = Math.ceil(docs.length / metrics.cols);
  const colsChanged = metrics.cols !== vState.cols;

  if (!vState.active || reset || colsChanged) {
    const existingMap = new Map();
    Array.from(grid.children).forEach((el) => {
      if (el.classList?.contains("vault-item") && el.dataset?.docId) {
        existingMap.set(Number(el.dataset.docId), el);
      }
    });
    vState.mountedById = existingMap;
    vState.rowHeights = new Float64Array(nextTotalRows).fill(DEFAULT_ROW_HEIGHT);
    vState.startRow = 0;
    vState.endRow = -1;
    vState.startIdx = 0;
    vState.endIdx = -1;
  } else if (nextTotalRows !== vState.rowHeights.length) {
    const nextHeights = new Float64Array(nextTotalRows).fill(DEFAULT_ROW_HEIGHT);
    nextHeights.set(vState.rowHeights.subarray(0, Math.min(vState.rowHeights.length, nextTotalRows)));
    vState.rowHeights = nextHeights;
  }

  vState.active = true;
  vState.docs = docs;
  vState.cols = metrics.cols;
  vState.lastGridWidth = grid.clientWidth || 0;
  vState.gap = metrics.gap;
  if (createCard) vState.createCard = createCard;
  if (syncCard) vState.syncCard = syncCard;
  if (onNeedMore !== undefined) vState.onNeedMore = onNeedMore;

  updateVirtualGridWindow({ forceOrder: reset || colsChanged });
  return true;
}

export function scrollToVirtualDocIndex(docIndex) {
  if (!vState.active || docIndex < 0 || docIndex >= vState.docs.length) return false;
  const grid = $("#vault-list");
  if (!grid) return false;
  const metrics = readGridMetrics(grid);
  const row = Math.floor(docIndex / Math.max(1, vState.cols));
  let offsetY = 0;
  for (let r = 0; r < row; r += 1) {
    offsetY += (vState.rowHeights[r] > 0 ? vState.rowHeights[r] : DEFAULT_ROW_HEIGHT) + vState.gap;
  }
  const targetScrollY = Math.max(0, metrics.gridTop + offsetY - Math.round((metrics.viewportHeight || 800) * 0.35));
  if (typeof window.scrollTo === "function") {
    window.scrollTo(0, targetScrollY);
  }
  updateVirtualGridWindow({ forceOrder: false });
  return true;
}

function markGridScrolling() {
  const grid = $("#vault-list");
  if (!grid) return;
  if (!grid.classList.contains("is-scrolling")) {
    grid.classList.add("is-scrolling");
  }
  clearTimeout(vState.scrollIdleTimer);
  vState.scrollIdleTimer = setTimeout(() => {
    grid.classList.remove("is-scrolling");
    vState.scrollIdleTimer = null;
  }, SCROLL_CLASS_IDLE_MS);
}

export function initVaultVirtualScroll() {
  if (vState.initialized || typeof window === "undefined") return;
  vState.initialized = true;

  if (typeof window.addEventListener === "function") {
    window.addEventListener(
      "scroll",
      () => {
        const vaultTab = $("#tab-vault");
        if (!vaultTab || !vaultTab.classList.contains("active")) return;
        markGridScrolling();
        if (!vState.active) return;
        if (vState.scrollRafId !== null) return;
        const schedule = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
        vState.scrollRafId = schedule(() => {
          vState.scrollRafId = null;
          updateVirtualGridWindow({ forceOrder: false });
        });
      },
      { passive: true }
    );
  }

  const grid = $("#vault-list");
  if (typeof ResizeObserver === "function" && grid) {
    vState.resizeObserver = new ResizeObserver(() => {
      if (!vState.active) return;
      const nextWidth = grid.clientWidth || 0;
      if (nextWidth <= 0 || nextWidth === vState.lastGridWidth) return;
      vState.lastGridWidth = nextWidth;
      if (vState.scrollRafId !== null) return;
      const schedule = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
      vState.scrollRafId = schedule(() => {
        vState.scrollRafId = null;
        updateVirtualGridWindow({ forceOrder: false });
      });
    });
    vState.resizeObserver.observe(grid);
  }
}
