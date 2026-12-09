(() => {
  "use strict";

  const THEME_STORAGE_KEY = "dv_site_theme";
  const VALID_CURRENCIES = new Set(["USD", "EUR", "CHF"]);
  const EUR_REGION_CODES = new Set([
    "AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR",
    "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK",
  ]);
  const EUR_TZ_SET = new Set([
    "Europe/Berlin", "Europe/Paris", "Europe/Rome", "Europe/Madrid",
    "Europe/Amsterdam", "Europe/Vienna", "Europe/Brussels", "Europe/Dublin",
    "Europe/Lisbon", "Europe/Helsinki", "Europe/Athens", "Europe/Luxembourg",
    "Europe/Bratislava", "Europe/Ljubljana", "Europe/Tallinn", "Europe/Riga",
    "Europe/Vilnius", "Europe/Valletta", "Europe/Nicosia", "Europe/Zagreb",
  ]);
  const DEFAULT_RELEASES_URL = "https://github.com/niosus/document-vault-releases/releases";
  const DEFAULT_APPCAST_URL = "https://document-vault.app/appcast.xml";

  let currentPayload = null;
  let activeReleaseTab = "latest";
  let showPrereleases = false;
  let activeDemoVersion = "";

  function $(id) {
    return document.getElementById(id);
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return "";
    const mb = n / (1024 * 1024);
    if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
    return `${Math.round(mb)} MB`;
  }

  function formatDate(iso) {
    if (!iso) return "";
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  function clearEl(el) {
    if (!el) return;
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function createEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function appendTextNodeSafe(parent, text) {
    if (typeof document.createTextNode === "function") {
      parent.appendChild(document.createTextNode(text));
    } else {
      parent.appendChild(createEl("span", "", text));
    }
  }

  function appendInlineMarkdownSafe(parent, text) {
    const tokenRe = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
    let lastIndex = 0;
    let match;
    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > lastIndex) {
        appendTextNodeSafe(parent, text.slice(lastIndex, match.index));
      }
      if (match[1] !== undefined) {
        parent.appendChild(createEl("code", "", match[1]));
      } else if (match[2] !== undefined) {
        parent.appendChild(createEl("strong", "", match[2]));
      } else if (match[3] !== undefined) {
        parent.appendChild(createEl("em", "", match[3]));
      }
      lastIndex = tokenRe.lastIndex;
    }
    if (lastIndex < text.length) {
      appendTextNodeSafe(parent, text.slice(lastIndex));
    }
  }

  function renderNotesSafe(container, rawText) {
    clearEl(container);
    const text = String(rawText || "").trim();
    if (!text) {
      container.appendChild(createEl("p", "", "No release notes provided for this build."));
      return;
    }

    const lines = text.split(/\r?\n/);
    let currentList = null;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        currentList = null;
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        if (!currentList) {
          currentList = document.createElement("ul");
          container.appendChild(currentList);
        }
        const li = document.createElement("li");
        appendInlineMarkdownSafe(li, line.replace(/^[-*]\s+/, ""));
        currentList.appendChild(li);
      } else {
        currentList = null;
        const cleanHeading = line.replace(/^#{1,4}\s+/, "");
        const p = document.createElement("p");
        appendInlineMarkdownSafe(p, cleanHeading);
        if (/^#{1,4}\s+/.test(line)) {
          p.style.fontWeight = "700";
        }
        container.appendChild(p);
      }
    }
  }

  /* ---------- Theme Switcher ---------- */
  function resolveTheme(mode) {
    if (mode === "light" || mode === "dark") return mode;
    const prefersDark = Boolean(
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
    );
    return prefersDark ? "dark" : "light";
  }

  function applyTheme(mode, persist = true) {
    const validMode = mode === "light" || mode === "dark" ? mode : "auto";
    const resolved = resolveTheme(validMode);
    document.documentElement.dataset.themeMode = validMode;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;

    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, validMode);
      } catch {
        // ignore storage errors
      }
    }

    const map = {
      light: $("theme-light-btn"),
      dark: $("theme-dark-btn"),
      auto: $("theme-auto-btn"),
    };
    for (const [key, btn] of Object.entries(map)) {
      if (!btn) continue;
      const active = key === validMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }

    ["btn-buy-starter", "btn-buy-personal"].forEach((id) => {
      const btn = $(id);
      if (btn && btn.getAttribute("data-polar-checkout") !== null) {
        btn.setAttribute("data-polar-checkout-theme", resolved);
      }
    });

    const iframe = $("live-demo-iframe");
    if (iframe) {
      try {
        const ctrl = iframe.contentWindow && iframe.contentWindow.__dvDemoControl;
        if (ctrl && typeof ctrl.setTheme === "function") {
          ctrl.setTheme(resolved);
          updateWinThemeBtnLabel(iframe);
        }
      } catch {
        // ignore cross-origin or uninitialized iframe
      }
    }
  }

  function initThemeControls() {
    const initialMode = document.documentElement.dataset.themeMode || "auto";
    applyTheme(initialMode, false);

    const lightBtn = $("theme-light-btn");
    const darkBtn = $("theme-dark-btn");
    const autoBtn = $("theme-auto-btn");
    if (lightBtn) lightBtn.addEventListener("click", () => applyTheme("light"));
    if (darkBtn) darkBtn.addEventListener("click", () => applyTheme("dark"));
    if (autoBtn) autoBtn.addEventListener("click", () => applyTheme("auto"));

    if (window.matchMedia) {
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      const onChange = () => {
        if ((document.documentElement.dataset.themeMode || "auto") === "auto") {
          applyTheme("auto", false);
        }
      };
      if (typeof media.addEventListener === "function") {
        media.addEventListener("change", onChange);
      }
    }
  }

  /* ---------- Interactive Live App Showcase ---------- */
  function getIframeTheme(iframe) {
    try {
      const ctrl = iframe && iframe.contentWindow && iframe.contentWindow.__dvDemoControl;
      if (ctrl && typeof ctrl.getTheme === "function") {
        return ctrl.getTheme();
      }
      const doc = iframe && iframe.contentDocument;
      if (doc && doc.documentElement && doc.documentElement.dataset.theme) {
        return doc.documentElement.dataset.theme;
      }
    } catch {
      // ignore cross-origin restrictions if any
    }
    return document.documentElement.dataset.theme || "light";
  }

  function updateWinThemeBtnLabel(iframe) {
    const winThemeBtn = $("win-theme-btn");
    if (!winThemeBtn) return;
    const current = getIframeTheme(iframe);
    winThemeBtn.textContent = current === "dark" ? "Preview: Dark" : "Preview: Light";
  }

  function sanitizeVersion(raw) {
    const cleaned = String(raw || "").trim().replace(/^v/i, "");
    return /^[0-9A-Za-z][0-9A-Za-z._-]{0,31}$/.test(cleaned) ? cleaned : "";
  }

  function buildDemoIframeSrc(theme) {
    const resolved = theme === "dark" ? "dark" : "light";
    const base = `./demo/index.html?theme=${resolved}`;
    return activeDemoVersion ? `${base}&version=${encodeURIComponent(activeDemoVersion)}` : base;
  }

  function syncDemoVersion(version) {
    const clean = sanitizeVersion(version);
    if (!clean) return;
    activeDemoVersion = clean;
    const iframe = $("live-demo-iframe");
    if (!iframe) return;
    try {
      const ctrl = iframe.contentWindow && iframe.contentWindow.__dvDemoControl;
      if (ctrl && typeof ctrl.setVersion === "function") {
        ctrl.setVersion(clean);
      }
    } catch {
      // ignore cross-origin or uninitialized iframe
    }
  }

  function ensureDemoIframeLoaded() {
    const iframe = $("live-demo-iframe");
    if (!iframe) return;
    if (!iframe.getAttribute("src")) {
      const hostTheme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
      iframe.setAttribute("src", buildDemoIframeSrc(hostTheme));
      updateWinThemeBtnLabel(iframe);
    }
  }

  function initShowcase() {
    const iframe = $("live-demo-iframe");
    if (!iframe) return;

    updateWinThemeBtnLabel(iframe);

    iframe.addEventListener("load", () => {
      updateWinThemeBtnLabel(iframe);
      try {
        const ctrl = iframe.contentWindow && iframe.contentWindow.__dvDemoControl;
        if (ctrl && activeDemoVersion && typeof ctrl.setVersion === "function") {
          ctrl.setVersion(activeDemoVersion);
        }
      } catch {
        // ignore if inaccessible
      }
      // Keep the chrome label synced if the user toggles the app's own topbar theme buttons inside the iframe
      try {
        const doc = iframe.contentDocument;
        if (doc && doc.documentElement && typeof MutationObserver === "function") {
          const observer = new MutationObserver(() => updateWinThemeBtnLabel(iframe));
          observer.observe(doc.documentElement, {
            attributes: true,
            attributeFilter: ["data-theme"],
          });
        }
      } catch {
        // ignore if inaccessible
      }
    });

    const winThemeBtn = $("win-theme-btn");
    if (winThemeBtn) {
      winThemeBtn.addEventListener("click", () => {
        const current = getIframeTheme(iframe);
        const next = current === "dark" ? "light" : "dark";
        try {
          const ctrl = iframe.contentWindow && iframe.contentWindow.__dvDemoControl;
          if (ctrl && typeof ctrl.setTheme === "function") {
            ctrl.setTheme(next);
            updateWinThemeBtnLabel(iframe);
            return;
          }
        } catch {
          // fallback below
        }
        iframe.setAttribute("src", buildDemoIframeSrc(next));
      });
    }

    const winResetBtn = $("win-reset-btn");
    if (winResetBtn) {
      winResetBtn.addEventListener("click", () => {
        const current = getIframeTheme(iframe);
        try {
          const ctrl = iframe.contentWindow && iframe.contentWindow.__dvDemoControl;
          if (ctrl && typeof ctrl.reset === "function") {
            ctrl.reset();
            return;
          }
        } catch {
          // fallback below
        }
        iframe.setAttribute("src", buildDemoIframeSrc(current));
      });
    }
  }

  /* ---------- Gatekeeper Drawer ---------- */
  function initGatekeeperToggle() {
    const toggleBtn = $("gatekeeper-toggle");
    const body = $("gatekeeper-body");
    const chevron = $("gatekeeper-chevron");
    if (!toggleBtn || !body) return;
    toggleBtn.addEventListener("click", () => {
      const opening = body.classList.contains("hidden");
      body.classList.toggle("hidden", !opening);
      toggleBtn.setAttribute("aria-expanded", opening ? "true" : "false");
      if (chevron) chevron.textContent = opening ? "▴" : "▾";
    });
  }

  /* ---------- Releases & latest.json Rendering ---------- */
  function setDisabledButton(btnEl, labelEl, tagEl, text) {
    if (!btnEl) return;
    btnEl.classList.add("is-disabled");
    btnEl.setAttribute("aria-disabled", "true");
    btnEl.setAttribute("href", "#releases");
    btnEl.removeAttribute("download");
    if (labelEl) labelEl.textContent = text;
    if (tagEl) tagEl.classList.add("hidden");
  }

  function setActiveDownloadButton(btnEl, labelEl, tagEl, rel, { labelText, tagText }) {
    if (!btnEl || !rel || !rel.dmg_url) return;
    btnEl.classList.remove("hidden", "is-disabled");
    btnEl.setAttribute("aria-disabled", "false");
    btnEl.setAttribute("href", rel.dmg_url);
    if (labelEl) labelEl.textContent = labelText;
    if (tagEl) {
      if (tagText) {
        tagEl.textContent = tagText;
        tagEl.classList.remove("hidden");
      } else {
        tagEl.classList.add("hidden");
      }
    }
  }

  function preventDisabledClicks() {
    ["btn-primary-download", "btn-bottom-primary"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("click", (ev) => {
        if (el.getAttribute("aria-disabled") === "true") {
          ev.preventDefault();
          const target = $("releases");
          if (target && typeof target.scrollIntoView === "function") {
            target.scrollIntoView({ behavior: "smooth" });
          }
        }
      });
    });
  }

  function hasSignedStableRelease(payload) {
    const latest = payload && payload.latest;
    return Boolean(latest && latest.dmg_url && latest.signed !== false);
  }

  function hasAnyPrereleaseBuild(payload) {
    const prerelease = payload && payload.prerelease;
    const history = payload && Array.isArray(payload.history) ? payload.history : [];
    return Boolean(prerelease || history.some((item) => item && item.prerelease));
  }

  function extractNotesSummary(rawText) {
    const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^#{1,6}\s+/.test(line)) continue;
      if (/^(?:---+|\*\*\*+|___+)$/.test(line)) continue;
      const clean = line.replace(/^[-*•]\s+/, "").trim();
      if (!clean) continue;
      return clean.length > 200 ? `${clean.slice(0, 199).trimEnd()}…` : clean;
    }
    return "";
  }

  function buildMetaLine(latest, prerelease, { includePrerelease = true } = {}) {
    const metaEl = $("download-meta");
    if (!metaEl) return;
    clearEl(metaEl);

    const chips = [];
    if (latest) {
      const parts = [`Latest v${latest.version}`];
      const sz = formatBytes(latest.size_bytes);
      if (sz) parts.push(sz);
      const dt = formatDate(latest.published_at);
      if (dt) parts.push(dt);
      parts.push(latest.signed ? "Signed & Notarized" : "Unsigned");
      chips.push(parts.join(" · "));
    } else {
      chips.push("Signed stable release coming soon");
    }

    if (prerelease && includePrerelease) {
      const sz = formatBytes(prerelease.size_bytes);
      const label = sz
        ? `Preview v${prerelease.version} (${sz})`
        : `Preview v${prerelease.version}`;
      chips.push(label);
    }

    chips.forEach((text, idx) => {
      if (idx > 0) metaEl.appendChild(createEl("span", "meta-sep", "·"));
      metaEl.appendChild(createEl("span", "meta-chip", text));
    });
  }

  function renderReleaseDetail(rel, emptyMessage) {
    const body = $("release-tab-body");
    if (!body) return;
    clearEl(body);

    if (!rel) {
      const empty = createEl("div", "release-notes-box");
      empty.appendChild(createEl("p", "", emptyMessage));
      body.appendChild(empty);
      return;
    }

    const top = createEl("div", "release-detail-top");
    const titleWrap = createEl("div", "release-detail-title");
    titleWrap.appendChild(createEl("h3", "", rel.title || `Document Vault v${rel.version}`));

    const badge = createEl(
      "span",
      `status-badge ${rel.signed ? "status-signed" : "status-preview"}`,
      rel.signed ? "Signed & Notarized" : rel.prerelease ? "Unsigned Preview" : "Unsigned"
    );
    titleWrap.appendChild(badge);

    const metaParts = [];
    if (rel.version) metaParts.push(`v${rel.version}`);
    const sz = formatBytes(rel.size_bytes);
    if (sz) metaParts.push(sz);
    const dt = formatDate(rel.published_at);
    if (dt) metaParts.push(`Released ${dt}`);
    if (metaParts.length) {
      titleWrap.appendChild(createEl("span", "history-meta", metaParts.join(" · ")));
    }

    top.appendChild(titleWrap);

    if (rel.dmg_url) {
      const dlBtn = createEl(
        "a",
        `btn btn-sm ${rel.prerelease ? "btn-secondary" : "btn-primary"}`,
        `Download ${rel.dmg_name || `v${rel.version}.dmg`}`
      );
      dlBtn.setAttribute("href", rel.dmg_url);
      top.appendChild(dlBtn);
    }

    body.appendChild(top);

    const rawNotes = String(rel.notes || "").trim();
    if (rawNotes) {
      const summaryBar = createEl("div", "release-summary-bar");
      const summaryText = extractNotesSummary(rawNotes) || "Release highlights available.";
      const summaryEl = createEl("p", "release-summary-text");
      appendInlineMarkdownSafe(summaryEl, summaryText);
      summaryBar.appendChild(summaryEl);

      const toggleBtn = createEl("button", "btn btn-ghost btn-sm release-notes-toggle", "Release notes ▾");
      toggleBtn.setAttribute("type", "button");
      toggleBtn.setAttribute("aria-expanded", "false");
      summaryBar.appendChild(toggleBtn);
      body.appendChild(summaryBar);

      const notesBox = createEl("div", "release-notes-box hidden");
      renderNotesSafe(notesBox, rawNotes);
      body.appendChild(notesBox);

      toggleBtn.addEventListener("click", () => {
        const opening = notesBox.classList.contains("hidden");
        notesBox.classList.toggle("hidden", !opening);
        toggleBtn.setAttribute("aria-expanded", opening ? "true" : "false");
        toggleBtn.textContent = opening ? "Hide release notes ▴" : "Release notes ▾";
      });
    } else {
      body.appendChild(createEl("p", "release-empty-notes", "No release notes provided for this build."));
    }

    if (rel.signed === false) {
      body.appendChild(
        createEl(
          "p",
          "release-unsigned-note",
          "Unsigned preview build: on first launch, open System Settings → Privacy & Security and click Open Anyway."
        )
      );
    }
  }

  function renderReleaseHistory(history) {
    const body = $("release-tab-body");
    if (!body) return;
    clearEl(body);

    const data = currentPayload || {};
    const hasSignedStable = hasSignedStableRelease(data);
    const allItems = Array.isArray(history) ? history : [];
    const visibleHistory =
      hasSignedStable && !showPrereleases ? allItems.filter((item) => item && !item.prerelease) : allItems;

    if (visibleHistory.length === 0) {
      const empty = createEl("div", "release-notes-box");
      const msg =
        allItems.length > 0
          ? 'No stable releases found yet. Click "Show pre-releases" to inspect preview builds.'
          : "No published releases found yet.";
      empty.appendChild(createEl("p", "", msg));
      body.appendChild(empty);
      return;
    }

    const list = createEl("div", "history-list");
    for (const item of visibleHistory) {
      const entry = createEl("div", "history-entry");
      const row = createEl("div", "history-row");
      const main = createEl("div", "history-main");
      main.appendChild(createEl("strong", "", `v${item.version}`));
      main.appendChild(
        createEl(
          "span",
          `status-badge ${item.signed ? "status-signed" : "status-preview"}`,
          item.prerelease ? "Pre-release" : item.signed ? "Stable" : "Unsigned"
        )
      );
      const info = [formatDate(item.published_at), formatBytes(item.size_bytes)]
        .filter(Boolean)
        .join(" · ");
      if (info) main.appendChild(createEl("span", "history-meta", info));
      row.appendChild(main);

      const actions = createEl("div", "history-actions");
      const rawNotes = String(item.notes || "").trim();
      let notesBtn = null;
      if (rawNotes) {
        notesBtn = createEl("button", "btn btn-ghost btn-sm history-notes-toggle", "Release notes ▾");
        notesBtn.setAttribute("type", "button");
        notesBtn.setAttribute("aria-expanded", "false");
        actions.appendChild(notesBtn);
      }

      if (item.dmg_url) {
        const link = createEl("a", "btn btn-ghost btn-sm", "Download .dmg");
        link.setAttribute("href", item.dmg_url);
        actions.appendChild(link);
      }
      row.appendChild(actions);
      entry.appendChild(row);

      if (rawNotes && notesBtn) {
        const panel = createEl("div", "history-notes-panel hidden");
        const notesBox = createEl("div", "release-notes-box");
        renderNotesSafe(notesBox, rawNotes);
        panel.appendChild(notesBox);
        entry.appendChild(panel);

        notesBtn.addEventListener("click", () => {
          const opening = panel.classList.contains("hidden");
          panel.classList.toggle("hidden", !opening);
          notesBtn.setAttribute("aria-expanded", opening ? "true" : "false");
          notesBtn.textContent = opening ? "Hide notes ▴" : "Release notes ▾";
        });
      }

      list.appendChild(entry);
    }
    body.appendChild(list);
  }

  function syncPrereleaseControls() {
    const data = currentPayload || {};
    const hasSignedStable = hasSignedStableRelease(data);
    const hasAnyPrerelease = hasAnyPrereleaseBuild(data);
    const prerelease = data.prerelease || null;

    const toggleBtn = $("btn-toggle-prereleases");
    if (toggleBtn) {
      toggleBtn.classList.toggle("hidden", !(hasSignedStable && hasAnyPrerelease));
      toggleBtn.setAttribute("aria-pressed", showPrereleases ? "true" : "false");
      toggleBtn.textContent = showPrereleases ? "Hide pre-releases" : "Show pre-releases";
    }

    const preTabBtn = document.querySelector('[data-release-tab="prerelease"]');
    if (preTabBtn) {
      const showTab = Boolean(prerelease && (showPrereleases || !hasSignedStable));
      preTabBtn.classList.toggle("hidden", !showTab);
    }
  }

  function renderReleaseTab(tabKey) {
    const data = currentPayload || {};
    const hasSignedStable = hasSignedStableRelease(data);
    const nextTab = tabKey === "prerelease" && hasSignedStable && !showPrereleases ? "latest" : tabKey;
    activeReleaseTab = nextTab;

    document.querySelectorAll(".release-tab").forEach((btn) => {
      const active = btn.dataset.releaseTab === nextTab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });

    if (nextTab === "latest") {
      renderReleaseDetail(
        data.latest || null,
        "Stable signed & notarized release is coming soon. Switch to the Pre-release tab to try the latest preview build."
      );
    } else if (nextTab === "prerelease") {
      renderReleaseDetail(
        data.prerelease || null,
        "No active pre-release build is currently posted."
      );
    } else {
      renderReleaseHistory(data.history || []);
    }
  }

  function applyReleasePayload(payload) {
    currentPayload = payload || {};
    const latest = currentPayload.latest || null;
    const prerelease = currentPayload.prerelease || null;
    const hasSignedStable = hasSignedStableRelease(currentPayload);
    const hasAnyPrerelease = hasAnyPrereleaseBuild(currentPayload);
    showPrereleases = !hasSignedStable && hasAnyPrerelease;

    const releasesUrl = currentPayload.releases_url || DEFAULT_RELEASES_URL;
    const appcastUrl = currentPayload.appcast_url || DEFAULT_APPCAST_URL;
    ["all-releases-link", "footer-releases-link"].forEach((id) => {
      const el = $(id);
      if (el) el.setAttribute("href", releasesUrl);
    });
    ["appcast-link", "footer-appcast-link"].forEach((id) => {
      const el = $(id);
      if (el) el.setAttribute("href", appcastUrl);
    });

    // Primary download buttons (hero + bottom CTA)
    if (latest && latest.dmg_url) {
      const sizeStr = formatBytes(latest.size_bytes);
      setActiveDownloadButton(
        $("btn-primary-download"),
        $("btn-primary-label"),
        $("btn-primary-tag"),
        latest,
        {
          labelText: `Download v${latest.version} for macOS`,
          tagText: sizeStr || "macOS",
        }
      );
      setActiveDownloadButton(
        $("btn-bottom-primary"),
        $("btn-bottom-primary-label"),
        null,
        latest,
        {
          labelText: `Download v${latest.version} for macOS`,
          tagText: "",
        }
      );
    } else {
      setDisabledButton(
        $("btn-primary-download"),
        $("btn-primary-label"),
        $("btn-primary-tag"),
        "Stable Release Coming Soon"
      );
      setDisabledButton(
        $("btn-bottom-primary"),
        $("btn-bottom-primary-label"),
        null,
        "Stable Release Coming Soon"
      );
    }

    // Secondary Pre-release buttons: hidden in hero whenever a signed stable release exists
    const preBtn = $("btn-prerelease-download");
    const preBottomBtn = $("btn-bottom-prerelease");
    if (!hasSignedStable && prerelease && prerelease.dmg_url) {
      const sizeStr = formatBytes(prerelease.size_bytes);
      setActiveDownloadButton(
        preBtn,
        $("btn-prerelease-label"),
        $("btn-prerelease-tag"),
        prerelease,
        {
          labelText: `Pre-release v${prerelease.version}`,
          tagText: sizeStr ? `Preview · ${sizeStr}` : "Preview",
        }
      );
      setActiveDownloadButton(
        preBottomBtn,
        $("btn-bottom-prerelease-label"),
        null,
        prerelease,
        {
          labelText: `Try Pre-release v${prerelease.version}`,
          tagText: "",
        }
      );
    } else {
      if (preBtn) preBtn.classList.add("hidden");
      if (preBottomBtn) preBottomBtn.classList.add("hidden");
    }

    buildMetaLine(latest, prerelease, { includePrerelease: !hasSignedStable });

    // Only show hero Gatekeeper helper when no signed stable release is available and an unsigned build is offered
    const hasHeroUnsignedOffer =
      !hasSignedStable &&
      Boolean((latest && latest.signed === false) || (prerelease && prerelease.signed === false));
    const gatekeeper = $("gatekeeper-banner");
    if (gatekeeper) {
      gatekeeper.classList.toggle("hidden", !hasHeroUnsignedOffer);
    }

    const demoVersion = (latest && latest.version) || (prerelease && prerelease.version) || "";
    if (demoVersion) {
      syncDemoVersion(demoVersion);
    }
    ensureDemoIframeLoaded();

    syncPrereleaseControls();

    // Default tab: Latest if available, otherwise Pre-release if available
    const defaultTab = !latest && prerelease ? "prerelease" : "latest";
    renderReleaseTab(defaultTab);
  }

  async function fetchReleasesMetadata() {
    const primaryMeta = document.querySelector('meta[name="releases-json"]');
    const fallbackMeta = document.querySelector('meta[name="releases-json-fallback"]');
    const candidates = [
      window.DV_RELEASES_JSON_URL,
      primaryMeta ? primaryMeta.getAttribute("content") : "",
      fallbackMeta ? fallbackMeta.getAttribute("content") : "",
    ].filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);

    for (const url of candidates) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const json = await res.json();
        if (json && typeof json === "object") {
          applyReleasePayload(json);
          return;
        }
      } catch {
        // try next candidate
      }
    }

    applyReleasePayload({
      latest: null,
      prerelease: null,
      history: [],
      releases_url: DEFAULT_RELEASES_URL,
      appcast_url: DEFAULT_APPCAST_URL,
    });
    const status = $("download-status-text");
    if (status) {
      status.textContent = "Release feed unavailable right now — check All GitHub Releases below.";
    }
  }

  /* ---------- Pricing & Locale Currency Detection ---------- */
  function extractLocaleRegion(localeTag) {
    const raw = String(localeTag || "").trim();
    if (!raw) return "";
    try {
      if (typeof Intl !== "undefined" && typeof Intl.Locale === "function") {
        const parsed = new Intl.Locale(raw);
        if (parsed.region) return parsed.region.toUpperCase();
      }
    } catch {
      // ignore invalid locale tags
    }
    const base = raw.split(/[-_]u[-_]|@/i)[0];
    const parts = base.split(/[-_]/);
    for (let i = parts.length - 1; i >= 1; i -= 1) {
      if (/^[A-Za-z]{2}$/.test(parts[i])) return parts[i].toUpperCase();
    }
    return "";
  }

  function currencyForRegion(region) {
    if (region === "CH" || region === "LI") return "CHF";
    if (EUR_REGION_CODES.has(region)) return "EUR";
    return "";
  }

  function detectPreferredCurrency() {
    let resolvedLocale = "";
    let timeZone = "";
    try {
      if (typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function") {
        const resolved = Intl.DateTimeFormat().resolvedOptions() || {};
        resolvedLocale = String(resolved.locale || "");
        timeZone = String(resolved.timeZone || "");
      }
    } catch {
      // ignore Intl errors
    }

    const fromResolved = currencyForRegion(extractLocaleRegion(resolvedLocale));
    if (fromResolved) return fromResolved;

    let langs = [];
    try {
      const nav = typeof navigator !== "undefined" ? navigator : null;
      langs =
        nav && Array.isArray(nav.languages) && nav.languages.length
          ? nav.languages
          : nav && nav.language
            ? [nav.language]
            : [];
    } catch {
      // ignore navigator errors
    }

    if (langs.length) {
      const fromPrimary = currencyForRegion(extractLocaleRegion(langs[0]));
      if (fromPrimary) return fromPrimary;
    }

    if (timeZone === "Europe/Zurich" || timeZone === "Europe/Busingen" || timeZone === "Europe/Vaduz") {
      return "CHF";
    }
    if (EUR_TZ_SET.has(timeZone)) return "EUR";

    for (let i = 1; i < langs.length; i += 1) {
      const fromSecondary = currencyForRegion(extractLocaleRegion(langs[i]));
      if (fromSecondary) return fromSecondary;
    }

    return "USD";
  }

  function formatCurrencyAmount(currency, amount) {
    const n = Number(amount);
    if (!Number.isFinite(n)) return String(amount || "");
    if (currency === "CHF") return `CHF ${n}`;
    if (currency === "EUR") return `€${n}`;
    return `$${n}`;
  }

  function applyCurrency(currency) {
    const next = VALID_CURRENCIES.has(currency) ? currency : "USD";

    const priceSpecs = [
      ["price-free", 0],
      ["price-starter", 19],
      ["price-personal", 29],
    ];
    for (const [id, fallbackAmount] of priceSpecs) {
      const el = $(id);
      if (!el) continue;
      const amt = el.dataset && el.dataset.amount !== undefined ? el.dataset.amount : fallbackAmount;
      el.textContent = formatCurrencyAmount(next, amt);
    }
  }

  function configureCheckoutLinks() {
    const resolvedTheme = document.documentElement.dataset.theme || "light";
    const metaMap = [
      ["btn-buy-starter", "polar-checkout-starter", "Starter (1 Mac)"],
      ["btn-buy-personal", "polar-checkout-personal", "Personal (3 Macs)"],
    ];
    const noteEl = $("pricing-checkout-note");

    for (const [btnId, metaName, label] of metaMap) {
      const btn = $(btnId);
      if (!btn) continue;
      const meta = document.querySelector(`meta[name="${metaName}"]`);
      const url = meta ? String(meta.getAttribute("content") || "").trim() : "";
      if (url && /^https?:\/\//i.test(url)) {
        btn.setAttribute("href", url);
        const host = String(window.location.hostname || "").toLowerCase();
        const canEmbedPolar =
          window.location.protocol === "https:" &&
          (host === "document-vault.app" || host.endsWith(".document-vault.app"));
        if (canEmbedPolar) {
          btn.setAttribute("data-polar-checkout", "");
          btn.setAttribute("data-polar-checkout-theme", resolvedTheme);
        } else {
          btn.removeAttribute("data-polar-checkout");
          btn.removeAttribute("data-polar-checkout-theme");
        }
        btn.setAttribute("target", "_blank");
        btn.setAttribute("rel", "noopener");
      } else {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          if (noteEl) {
            noteEl.textContent = `${label} checkout URL is not configured yet. Set the "${metaName}" meta tag in site/index.html to your Polar.sh checkout link.`;
            noteEl.classList.remove("hidden");
          }
        });
      }
    }

    const contactBtn = $("btn-contact-business");
    const emailMeta = document.querySelector('meta[name="business-contact-email"]');
    const contactEmail = emailMeta ? String(emailMeta.getAttribute("content") || "").trim() : "";
    if (contactBtn && contactEmail) {
      contactBtn.setAttribute(
        "href",
        `mailto:${contactEmail}?subject=${encodeURIComponent("Document Vault Business License")}`
      );
    }
  }

  function initPricing() {
    applyCurrency(detectPreferredCurrency());
    configureCheckoutLinks();
  }

  function initReleaseTabs() {
    document.querySelectorAll(".release-tab").forEach((btn) => {
      btn.addEventListener("click", () => renderReleaseTab(btn.dataset.releaseTab || "latest"));
    });
    const toggleBtn = $("btn-toggle-prereleases");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        showPrereleases = !showPrereleases;
        syncPrereleaseControls();
        const nextTab = !showPrereleases && activeReleaseTab === "prerelease" ? "latest" : activeReleaseTab;
        renderReleaseTab(nextTab);
      });
    }
  }

  function boot() {
    initThemeControls();
    initPricing();
    initShowcase();
    initGatekeeperToggle();
    initReleaseTabs();
    preventDisabledClicks();
    fetchReleasesMetadata();
  }

  window.__dvSite = {
    applyCurrency,
    applyReleasePayload,
    applyTheme,
    detectPreferredCurrency,
    extractNotesSummary,
    formatBytes,
    formatCurrencyAmount,
    renderReleaseTab,
    syncDemoVersion,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
