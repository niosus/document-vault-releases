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

  let currentPayload = null;
  let activeReleaseTab = "latest";
  let showPrereleases = false;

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

    if (typeof window.CustomEvent === "function" && typeof document.dispatchEvent === "function") {
      document.dispatchEvent(new CustomEvent("dv-site-theme", { detail: { theme: resolved } }));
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

  /* ---------- Feature Showreel ---------- */
  // Keyframes captured from the real app by scripts/capture_showreel.py; see site/assets/showreel/showreel.json.
  const REEL_BASE = "./assets/showreel/";
  const REEL_CURSOR_MS = 700;
  const REEL_CAMERA_MS = 1100; // keep in step with the .reel-camera transition in styles.css
  const REEL_LOOP_PAUSE_MS = 1200;
  const REEL_MAX_ZOOM = 2;
  const REEL_CAMERA_BASE = 2; // matches .reel-camera 200% width/height in styles.css
  const REEL_FOCUS_FILL = 0.86; // of the view's width
  const REEL_FOCUS_FILL_H = 0.7; // of its height: the rest leaves room for the note under the focus
  const REEL_FOCUS_CENTRE_Y = 44; // focus sits a little above the middle, note below it
  const REEL_NOTE_ROOM = 15; // percent of the view's height a note needs above or below the focus
  const REEL_NOTE_DROP = 7.5; // how far (percent of height) the note's text sits from the arrow's tip
  const REEL_NOTE_REACH = 4.5; // how far (percent of width) the text starts to the side of the tip
  const REEL_FOCUS_PAD_Y = 3.5; // percent of the frame's height the recorder pads focus boxes by (FOCUS_PAD)
  const REEL_NOTE_DRAW_MS = 520; // keep in step with the .reel-note-arrow transition in styles.css
  const REEL_SUBTITLE_BELOW = 560; // px: narrower windows show the caption as a subtitle under the clip
  const REEL_TYPE_MS = 58; // per character while a field is being "typed"
  const REEL_TYPE_REST_MS = 420; // caret blinks at the end of the text before the result appears
  const REEL_CURSOR_SVG =
    '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">' +
    '<path d="M5 2.5 19.5 11l-6.4 1.7L9.8 19z" fill="#111827" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>' +
    "</svg>";
  let reelManifestPromise = null;

  function loadReelManifest() {
    if (!reelManifestPromise) {
      reelManifestPromise =
        typeof fetch === "function"
          ? fetch(`${REEL_BASE}showreel.json`, { cache: "no-cache" })
              .then((res) => (res.ok ? res.json() : null))
              .catch(() => null)
          : Promise.resolve(null);
    }
    return reelManifestPromise;
  }

  function reelTheme(scene) {
    const wanted = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const themes = scene && Array.isArray(scene.themes) && scene.themes.length ? scene.themes : ["light"];
    return themes.includes(wanted) ? wanted : themes[0];
  }

  function reelFrameUrl(sceneId, scene, frame) {
    const rev = scene && scene.rev ? `?r=${encodeURIComponent(scene.rev)}` : "";
    return `${REEL_BASE}${encodeURIComponent(sceneId)}/${reelTheme(scene)}/${encodeURIComponent(frame.file)}${rev}`;
  }

  // Where the camera sits for a frame: zoom so the focus box fills most of the view, centred on it but never
  // past the frame's edges. Returns the CSS transform parts, in percent of the frame.
  function reelCamera(focus) {
    const box = focus || null;
    const w = box ? Number(box.w) : 0;
    const h = box ? Number(box.h) : 0;
    if (!box || !(w > 0) || !(h > 0)) return { scale: 1, x: 0, y: 0 };
    const scale = Math.min(REEL_MAX_ZOOM, Math.max(1, Math.min((REEL_FOCUS_FILL * 100) / w, (REEL_FOCUS_FILL_H * 100) / h)));
    const place = (start, size, at) => {
      const centre = Number(start) + size / 2;
      return Math.min(0, Math.max(100 - 100 * scale, at - scale * centre));
    };
    const round = (n) => Math.round(n * 100) / 100;
    return { scale: round(scale), x: round(place(box.x, w, 50)), y: round(place(box.y, h, REEL_FOCUS_CENTRE_Y)) };
  }

  // Where a frame's note goes once the camera has settled, in percent of the view: an arrow whose ``tip``
  // sits just under (or over) the middle of ``point`` (the element the caption talks about; without one,
  // what the focus box frames, inside its padding) and whose ``tail`` is where the text starts, a
  // little to the side with more room (``dir`` 1 = text runs right, -1 = left). With no room either side
  // the text sits along the bottom edge with no arrow.
  function reelNote(cam, focus, point) {
    const box = focus || null;
    const bottomEdge = { place: "bottom", tip: null, tail: { x: 50, y: 95 }, dir: 0 };
    if (!box || !(Number(box.w) > 0) || !(Number(box.h) > 0)) return bottomEdge;
    const s = Number(cam.scale) || 1;
    const left = Number(cam.x) + Number(box.x) * s;
    const right = left + Number(box.w) * s;
    const top = Number(cam.y) + Number(box.y) * s;
    const bottom = top + Number(box.h) * s;
    const round = (n) => Math.round(n * 100) / 100;
    const at = point && Number(point.w) > 0 && Number(point.h) > 0 ? point : null;
    const midOf = (l, r) => Math.min(90, Math.max(10, (Math.max(0, l) + Math.min(100, r)) / 2));
    const mid = at
      ? midOf(Number(cam.x) + Number(at.x) * s, Number(cam.x) + (Number(at.x) + Number(at.w)) * s)
      : midOf(left, right);
    const dir = mid <= 50 ? 1 : -1;
    const note = (place, tipY, sign) => ({
      place,
      tip: { x: round(mid), y: round(tipY) },
      tail: { x: round(mid + dir * REEL_NOTE_REACH), y: round(tipY + sign * REEL_NOTE_DROP) },
      dir,
    });
    // Point at the element itself, not the padding the recorder adds around it (never past the box's middle).
    const inset = Math.min(REEL_FOCUS_PAD_Y * s - 1, (Number(box.h) * s) / 2 - 1);
    const under = at ? Number(cam.y) + (Number(at.y) + Number(at.h)) * s + 1 : bottom - inset;
    const over = at ? Number(cam.y) + Number(at.y) * s - 1 : top + inset;
    if (100 - under >= REEL_NOTE_ROOM) return note("below", under, 1);
    if (over >= REEL_NOTE_ROOM) return note("above", over, -1);
    return bottomEdge;
  }

  // How long a frame with a caption stays up: the camera settles, the arrow draws, then time to read it
  // (a relaxed pace, so nobody has to rush) before the clip moves on. A caption carried over from the
  // previous frame (a field being typed into) has been read already.
  function reelHoldMs(frame, previous) {
    const base = Math.max(600, Number(frame && frame.hold_ms) || 1500);
    const text = (frame && frame.caption) || "";
    if (!text || (previous && previous.caption === text)) return base;
    const read = 1200 + text.length * 50;
    return Math.max(base, Math.round(REEL_CAMERA_MS * 0.75 + REEL_NOTE_DRAW_MS + read));
  }

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function themePosters() {
    const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    document.querySelectorAll(".reel-poster").forEach((img) => {
      const src = img.getAttribute("src") || "";
      const next = src.replace(/\/(light|dark)\//, `/${theme}/`);
      if (next !== src) img.setAttribute("src", next);
    });
  }

  function createReel(el, manifest, { onFrame, onStateChange } = {}) {
    const scenes = (manifest && manifest.scenes) || {};
    const canvas = createEl("div", "reel-canvas");
    const camera = createEl("div", "reel-camera");
    const layers = [createEl("img", "reel-frame"), createEl("img", "reel-frame")];
    layers.forEach((img) => {
      img.alt = "";
      img.decoding = "async";
      camera.appendChild(img);
    });
    // Typing: a crop of the typed text sits over the field and widens a character at a time behind a caret.
    const typing = createEl("img", "reel-typing");
    typing.alt = "";
    typing.decoding = "async";
    camera.appendChild(typing);
    const caret = createEl("span", "reel-caret");
    camera.appendChild(caret);
    const cursor = createEl("div", "reel-cursor");
    cursor.innerHTML = REEL_CURSOR_SVG;
    cursor.appendChild(createEl("span", "reel-ripple"));
    camera.appendChild(cursor);
    canvas.appendChild(camera);
    // The caption: an arrow drawn toward what it talks about, and the words at its tail. Narrow windows
    // show the words as a subtitle under the clip instead.
    const note = createEl("div", "reel-note");
    note.setAttribute("aria-hidden", "true");
    const SVG_NS = "http://www.w3.org/2000/svg";
    const arrow = document.createElementNS(SVG_NS, "svg");
    arrow.setAttribute("class", "reel-note-arrow");
    arrow.setAttribute("preserveAspectRatio", "none");
    const strokes = ["halo", "line"].map((kind) => {
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", `reel-note-${kind}`);
      const shaft = document.createElementNS(SVG_NS, "path");
      shaft.setAttribute("class", "reel-note-shaft");
      shaft.setAttribute("pathLength", "1");
      const head = document.createElementNS(SVG_NS, "path");
      head.setAttribute("class", "reel-note-head");
      g.appendChild(shaft);
      g.appendChild(head);
      arrow.appendChild(g);
      return { shaft, head };
    });
    note.appendChild(arrow);
    const noteText = createEl("p", "reel-note-text");
    note.appendChild(noteText);
    canvas.appendChild(note);
    const subtitle = createEl("p", "reel-subtitle");
    subtitle.setAttribute("aria-live", "off");
    const dots = createEl("div", "reel-dots");
    canvas.appendChild(dots);
    el.appendChild(canvas);
    el.appendChild(subtitle);

    const reduced = prefersReducedMotion();
    let sceneId = "";
    let scene = null;
    let index = 0;
    let front = 0;
    let playing = false;
    let visible = false;
    let userPaused = false;
    let token = 0;
    let timers = [];

    const frames = () => (scene && Array.isArray(scene.frames) ? scene.frames : []);

    function clearTimers() {
      timers.forEach((t) => clearTimeout(t));
      timers = [];
    }

    function later(fn, ms) {
      timers.push(setTimeout(fn, Math.max(0, ms)));
    }

    function renderDots() {
      clearEl(dots);
      const list = frames();
      dots.classList.toggle("hidden", list.length < 2);
      list.forEach((_, i) => {
        const dot = createEl("button", "reel-dot");
        dot.type = "button";
        dot.setAttribute("aria-label", `Show step ${i + 1} of ${list.length}`);
        dot.addEventListener("click", () => {
          index = i;
          if (playing) start();
          else showFrame(i);
        });
        dots.appendChild(dot);
      });
    }

    function markDots(i) {
      Array.from(dots.children).forEach((dot, n) => dot.classList.toggle("is-active", n === i));
    }

    let noteTimer = null;
    let noteShown = { text: "", spot: null };

    const subtitles = () => (canvas.clientWidth || 0) > 0 && canvas.clientWidth < REEL_SUBTITLE_BELOW;

    // Shrink-wrap a wrapped `.reel-note-text` pill to its widest rendered line while keeping `text-wrap: balance`.
    function fitNoteTextWidth(noteEl) {
      noteEl.style.width = "";
      if (
        typeof document.createRange !== "function" ||
        !noteEl.firstChild ||
        !(noteEl.offsetWidth > 0) ||
        typeof window.getComputedStyle !== "function"
      ) {
        return;
      }
      const measure = () => {
        const range = document.createRange();
        range.selectNodeContents(noteEl);
        const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
        if (!rects.length) return { lines: 0, maxWidth: 0 };
        const rows = [];
        let maxWidth = 0;
        for (const r of rects) {
          if (r.width > maxWidth) maxWidth = r.width;
          if (!rows.some((top) => Math.abs(top - r.top) <= 2)) rows.push(r.top);
        }
        return { lines: rows.length, maxWidth };
      };
      const initial = measure();
      if (initial.lines < 2) return;
      const boxRect = noteEl.getBoundingClientRect();
      const scaleX = boxRect.width > 0 && noteEl.offsetWidth > 0 ? boxRect.width / noteEl.offsetWidth : 1;
      const cs = window.getComputedStyle(noteEl);
      const padAndBorderX =
        (parseFloat(cs.paddingLeft) || 0) +
        (parseFloat(cs.paddingRight) || 0) +
        (parseFloat(cs.borderLeftWidth) || 0) +
        (parseFloat(cs.borderRightWidth) || 0);
      const naturalWidth = noteEl.offsetWidth;
      let candidate = Math.ceil(initial.maxWidth / scaleX + padAndBorderX + 2);
      if (candidate >= naturalWidth - 2) return;
      noteEl.style.width = `${candidate}px`;
      let after = measure();
      while (after.lines > initial.lines && candidate + 4 < naturalWidth) {
        candidate += 4;
        noteEl.style.width = `${candidate}px`;
        after = measure();
      }
      if (after.lines > initial.lines) {
        noteEl.style.width = "";
      }
    }

    // Draw the note for ``spot`` in pixels of the canvas as it is now.
    function drawNote(spot) {
      const W = canvas.clientWidth || 1;
      const H = canvas.clientHeight || 1;
      note.dataset.place = spot.place;
      note.dataset.dir = spot.dir > 0 ? "right" : spot.dir < 0 ? "left" : "centre";
      const gap = 6; // px between the arrow's tail and the first letter
      noteText.style.top = `${spot.tail.y}%`;
      noteText.style.left = spot.dir < 0 ? "" : spot.dir > 0 ? `calc(${spot.tail.x}% + ${gap}px)` : "50%";
      noteText.style.right = spot.dir < 0 ? `calc(${100 - spot.tail.x}% + ${gap}px)` : "";
      // As wide as the free space on its side allows (one line for most captions), never past the edge.
      const room = spot.dir > 0 ? 100 - spot.tail.x : spot.dir < 0 ? spot.tail.x : 100;
      noteText.style.maxWidth = `calc(${Math.min(64, room - 2.5)}% - ${gap}px)`;
      fitNoteTextWidth(noteText);
      arrow.setAttribute("viewBox", `0 0 ${W} ${H}`);
      if (!spot.tip) {
        strokes.forEach(({ shaft, head }) => {
          shaft.setAttribute("d", "");
          head.setAttribute("d", "");
        });
        return;
      }
      const tx = (spot.tail.x / 100) * W;
      const ty = (spot.tail.y / 100) * H;
      const px = (spot.tip.x / 100) * W;
      const py = (spot.tip.y / 100) * H;
      // Leave the text sideways, then bend into the target: a quarter curve with its corner at (tip x, tail y).
      const shaftD = `M ${tx.toFixed(1)} ${ty.toFixed(1)} Q ${px.toFixed(1)} ${ty.toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)}`;
      const up = py < ty ? -1 : 1; // the tip points up into a focus above the text, down into one below it
      const size = 7;
      const headD = `M ${(px - size).toFixed(1)} ${(py - up * size).toFixed(1)} L ${px.toFixed(1)} ${py.toFixed(1)} L ${(px + size).toFixed(1)} ${(py - up * size).toFixed(1)}`;
      strokes.forEach(({ shaft, head }) => {
        shaft.setAttribute("d", shaftD);
        head.setAttribute("d", headD);
      });
    }

    function hideNote() {
      clearTimeout(noteTimer);
      note.classList.remove("is-visible");
      subtitle.classList.remove("is-visible");
      noteShown = { text: "", spot: null };
    }

    function aim(frame) {
      const cam = reelCamera(frame && frame.focus);
      const cssScale = Math.round((cam.scale / REEL_CAMERA_BASE) * 10000) / 10000;
      const cssX = Math.round((cam.x / REEL_CAMERA_BASE) * 1000) / 1000;
      const cssY = Math.round((cam.y / REEL_CAMERA_BASE) * 1000) / 1000;
      camera.style.transform = `translate(${cssX}%, ${cssY}%) scale(${cssScale})`;
      camera.style.setProperty("--reel-zoom", String(cam.scale));
      camera.style.setProperty("--reel-scale", String(cssScale));
      const text = (frame && frame.caption) || "";
      const spot = reelNote(cam, frame && frame.focus, frame && frame.point);
      if (text && noteShown.text === text && JSON.stringify(noteShown.spot) === JSON.stringify(spot)) return;
      const wasShowing = noteShown.text !== "";
      hideNote();
      if (!text) return;
      noteShown = { text, spot };
      // The arrow draws itself toward what the caption talks about once the camera has arrived there.
      const show = () => {
        const narrow = subtitles();
        el.classList.toggle("reel--subtitles", narrow);
        if (narrow) {
          subtitle.textContent = text;
          subtitle.classList.add("is-visible");
          return;
        }
        noteText.textContent = text;
        drawNote(spot);
        void note.offsetWidth; // restart the drawing
        note.classList.add("is-visible");
      };
      if (reduced) show();
      else noteTimer = setTimeout(show, wasShowing ? REEL_CAMERA_MS : Math.round(REEL_CAMERA_MS * 0.75));
    }

    // Keep the arrow on target, and switch between note and subtitle, when the window changes size.
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(() => {
        const narrow = subtitles();
        if (narrow !== el.classList.contains("reel--subtitles")) {
          el.classList.toggle("reel--subtitles", narrow);
          if (noteShown.text) {
            const { text, spot } = noteShown;
            hideNote();
            noteShown = { text, spot };
            (narrow ? subtitle : noteText).textContent = text;
            if (!narrow) drawNote(spot);
            (narrow ? subtitle : note).classList.add("is-visible");
          }
        } else if (!narrow && noteShown.spot && note.classList.contains("is-visible")) {
          drawNote(noteShown.spot);
        }
      }).observe(canvas);
    }

    function clearTyping() {
      typing.classList.remove("is-active");
      typing.style.clipPath = "";
      caret.classList.remove("is-active", "is-typing");
    }

    // Reveal ``frame.typed.file`` (a crop of the typed text) over its box one character at a time.
    function typeInto(frame, done) {
      const box = frame.typed || {};
      const x = Number(box.x) || 0;
      const y = Number(box.y) || 0;
      const w = Number(box.w) || 0;
      const h = Number(box.h) || 0;
      const chars = Math.max(1, Math.round(Number(box.chars) || 1));
      const myToken = token;
      const show = (n) => {
        typing.style.clipPath = `inset(0 ${100 - (100 * n) / chars}% 0 0)`;
        caret.style.left = `${x + (w * n) / chars}%`;
      };
      const src = reelFrameUrl(sceneId, scene, { file: box.file });
      const ready =
        typing.getAttribute("src") === src && typing.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              typing.onload = () => resolve();
              typing.onerror = () => resolve();
              typing.setAttribute("src", src);
            });
      ready.then(() => {
        if (myToken !== token) return;
        cursor.classList.remove("is-visible", "is-pressing");
        caret.classList.toggle("is-dark", reelTheme(scene) === "dark");
        typing.style.left = `${x}%`;
        typing.style.top = `${y}%`;
        typing.style.width = `${w}%`;
        typing.style.height = `${h}%`;
        caret.style.top = `${y + h * 0.2}%`;
        caret.style.height = `${h * 0.6}%`;
        show(0);
        typing.classList.add("is-active");
        caret.classList.add("is-active", "is-typing");
        let n = 0;
        const step = () => {
          if (myToken !== token) return;
          n += 1;
          show(n);
          if (n < chars) {
            later(step, REEL_TYPE_MS + (n % 3) * 14); // a little unevenness reads as a person typing
          } else {
            caret.classList.remove("is-typing");
            later(done, REEL_TYPE_REST_MS);
          }
        };
        later(step, REEL_TYPE_MS);
      });
    }

    function hideCursor() {
      cursor.classList.remove("is-visible", "is-pressing");
      cursor.style.left = "64%";
      cursor.style.top = "74%";
    }

    function showFrame(i) {
      const frame = frames()[i];
      if (!frame) return Promise.resolve(false);
      const myToken = token;
      const back = layers[1 - front];
      const src = reelFrameUrl(sceneId, scene, frame);
      const ready =
        back.getAttribute("src") === src && back.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              back.onload = () => resolve();
              back.onerror = () => resolve();
              back.setAttribute("src", src);
            });
      return ready.then(() => {
        if (myToken !== token) return false;
        back.classList.add("is-front");
        layers[front].classList.remove("is-front");
        front = 1 - front;
        // A typed-in field stays on top until the crossfade underneath has caught up with it.
        if (typing.classList.contains("is-active")) setTimeout(() => myToken === token && clearTyping(), 500);
        aim(frame);
        el.classList.add("is-loaded");
        markDots(i);
        if (typeof onFrame === "function") onFrame(sceneId, i, frames().length);
        const next = frames()[i + 1];
        if (next) new Image().src = reelFrameUrl(sceneId, scene, next);
        if (frame.typed && frame.typed.file) new Image().src = reelFrameUrl(sceneId, scene, { file: frame.typed.file });
        return true;
      });
    }

    function runFrame(i) {
      const myToken = token;
      showFrame(i).then((shown) => {
        if (!shown || myToken !== token || !playing) return;
        const list = frames();
        const frame = list[i];
        const hold = reelHoldMs(frame, list[i - 1]);
        const target = frame.target;
        if (i === 0) hideCursor();
        if (target) {
          // Let the camera settle before the cursor sets off.
          const moveAt = Math.min(Math.max(REEL_CAMERA_MS * 0.8, hold * 0.3), hold - REEL_CURSOR_MS - 350);
          later(() => {
            cursor.classList.add("is-visible");
            cursor.classList.toggle("is-text", frame.action === "type");
            cursor.style.left = `${Number(target.x) + Number(target.w) / 2}%`;
            cursor.style.top = `${Number(target.y) + Number(target.h) / 2}%`;
          }, moveAt);
          later(() => {
            cursor.classList.remove("is-pressing");
            void cursor.offsetWidth; // restart the ripple animation
            cursor.classList.add("is-pressing");
          }, Math.max(moveAt + REEL_CURSOR_MS, hold - 320));
        } else if (i > 0) {
          later(() => cursor.classList.remove("is-visible"), hold * 0.5);
        }
        const last = i + 1 >= list.length;
        const advance = () => {
          index = last ? 0 : i + 1;
          runFrame(index);
        };
        if (frame.typed && frame.typed.file && !last) later(() => typeInto(frame, advance), hold);
        else later(advance, last ? hold + REEL_LOOP_PAUSE_MS : hold);
      });
    }

    function start() {
      clearTimers();
      clearTyping();
      token += 1;
      if (!scene) return;
      if (index === 0) hideCursor();
      runFrame(index);
    }

    function notifyState() {
      if (typeof onStateChange === "function") onStateChange({ paused: userPaused, sceneId });
    }

    function sync() {
      const shouldPlay = Boolean(scene) && visible && !reduced && !userPaused && document.visibilityState !== "hidden";
      if (shouldPlay === playing) return;
      playing = shouldPlay;
      if (playing) start();
      else {
        clearTimers();
        token += 1;
      }
    }

    function setScene(nextId) {
      if (nextId === sceneId) return;
      if (!scenes[nextId]) return;
      clearTimers();
      clearTyping();
      token += 1;
      userPaused = false;
      sceneId = nextId;
      scene = scenes[nextId];
      el.dataset.reel = nextId;
      index = reduced ? Math.max(0, frames().length - 1) : 0;
      renderDots();
      hideCursor();
      if (playing) start();
      else {
        sync();
        if (!playing) showFrame(index);
      }
      notifyState();
    }

    function restart() {
      index = 0;
      userPaused = false;
      sync();
      if (playing) start();
      else showFrame(0);
      notifyState();
    }

    function setPaused(paused) {
      const next = Boolean(paused);
      if (next === userPaused) return;
      userPaused = next;
      sync();
      notifyState();
    }

    function togglePause() {
      setPaused(!userPaused);
    }

    function refreshTheme() {
      if (playing) start();
      else {
        token += 1;
        showFrame(index);
      }
    }

    if (typeof IntersectionObserver === "function") {
      new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            visible = entry.isIntersecting && entry.intersectionRatio >= 0.35;
          });
          sync();
        },
        { threshold: [0, 0.35, 0.6] }
      ).observe(el);
    } else {
      visible = true;
    }
    document.addEventListener("visibilitychange", sync);
    document.addEventListener("dv-site-theme", refreshTheme);

    setScene(el.dataset.reel || Object.keys(scenes)[0] || "");
    sync();
    return {
      setScene,
      restart,
      setPaused,
      togglePause,
      get paused() { return userPaused; },
      get sceneId() { return sceneId; },
    };
  }

  function bindReelControls(controller, appWindowEl) {
    if (!controller || !appWindowEl) return () => {};
    const pauseBtn = appWindowEl.querySelector('[data-reel-action="pause"]');
    const replayBtn = appWindowEl.querySelector('[data-reel-action="replay"]');
    const reduced = prefersReducedMotion();
    const updateUi = () => {
      if (!pauseBtn) return;
      if (reduced) {
        pauseBtn.classList.add("hidden");
        return;
      }
      const paused = Boolean(controller.paused);
      pauseBtn.textContent = paused ? "Play" : "Pause";
      pauseBtn.setAttribute("aria-pressed", paused ? "true" : "false");
      pauseBtn.setAttribute("title", paused ? "Resume clip" : "Pause clip");
    };
    if (pauseBtn) {
      pauseBtn.addEventListener("click", () => {
        controller.togglePause();
        updateUi();
      });
    }
    if (replayBtn) {
      replayBtn.addEventListener("click", () => {
        controller.restart();
        updateUi();
      });
    }
    updateUi();
    return updateUi;
  }

  function initTourSteps(manifest) {
    const stageEl = $("tour-reel");
    const steps = Array.from(document.querySelectorAll(".tour-step[data-reel]"));
    if (!stageEl || !steps.length) return;
    const titleEl = $("tour-stage-title");

    const setProgress = (sceneId, i, total) => {
      const step = steps.find((s) => s.dataset.reel === sceneId);
      const bar = step && step.querySelector(".tour-step-progress span");
      if (bar) bar.style.width = `${Math.round(((i + 1) / Math.max(1, total)) * 100)}%`;
    };
    let syncTourControls = () => {};
    const stage = createReel(stageEl, manifest, {
      onFrame: setProgress,
      onStateChange: () => syncTourControls(),
    });
    syncTourControls = bindReelControls(stage, stageEl.closest(".app-window"));

    const activate = (step) => {
      steps.forEach((s) => s.classList.toggle("is-active", s === step));
      stage.setScene(step.dataset.reel);
      if (titleEl) {
        const kicker = step.querySelector(".tour-step-kicker");
        const label = kicker ? kicker.textContent.replace(/^\s*\d+\s*/, "").trim() : "";
        titleEl.textContent = label ? `Document Vault · ${label}` : "Document Vault";
      }
    };
    activate(steps[0]);

    if (typeof IntersectionObserver === "function") {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) activate(entry.target);
          });
        },
        { rootMargin: "-45% 0px -45% 0px" }
      );
      steps.forEach((step) => observer.observe(step));
    }
    steps.forEach((step) => {
      const text = step.querySelector(".tour-step-text");
      if (text) text.addEventListener("click", () => step.scrollIntoView({ behavior: "smooth", block: "center" }));
    });
  }

  // Features page: highlight the chapter being read in the side index.
  function initFeatureIndex() {
    const nav = document.querySelector(".features-index");
    const links = Array.from(document.querySelectorAll(".features-index a[href^='#']"));
    const chapters = Array.from(document.querySelectorAll(".feature-chapter[id]"));
    if (!links.length || !chapters.length || typeof IntersectionObserver !== "function") return;
    const mark = (id) => {
      let activeLink = null;
      links.forEach((a) => {
        const match = a.getAttribute("href") === `#${id}`;
        a.classList.toggle("is-active", match);
        if (match) activeLink = a;
      });
      if (activeLink && nav && nav.scrollWidth > nav.clientWidth + 4 && typeof nav.scrollTo === "function") {
        const targetLeft = Math.max(0, activeLink.offsetLeft - (nav.clientWidth - activeLink.offsetWidth) / 2);
        nav.scrollTo({ left: targetLeft, behavior: "smooth" });
      }
    };
    mark(chapters[0].id);
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) mark(entry.target.id);
        });
      },
      { rootMargin: "-40% 0px -55% 0px" }
    );
    chapters.forEach((chapter) => observer.observe(chapter));
  }

  function initShowreel() {
    themePosters();
    document.addEventListener("dv-site-theme", themePosters);
    loadReelManifest().then((manifest) => {
      if (!manifest || !manifest.scenes) return; // keep the static posters
      const hero = $("hero-reel");
      if (hero) {
        let syncHeroControls = () => {};
        const heroReel = createReel(hero, manifest, { onStateChange: () => syncHeroControls() });
        syncHeroControls = bindReelControls(heroReel, hero.closest(".app-window"));
      }
      // Compact tour clips (phones) and the features page chapters each play on their own.
      document
        .querySelectorAll(".reel[data-reel]:not(#hero-reel):not(#tour-reel)")
        .forEach((el) => {
          let syncControls = () => {};
          const ctrl = createReel(el, manifest, { onStateChange: () => syncControls() });
          syncControls = bindReelControls(ctrl, el.closest(".app-window"));
        });
      initTourSteps(manifest);
    });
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
    ["btn-primary-download", "btn-tour-download", "btn-bottom-primary"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("click", (ev) => {
        if (el.getAttribute("aria-disabled") === "true") {
          ev.preventDefault();
          const target = $("releases");
          if (target && typeof target.scrollIntoView === "function") {
            target.scrollIntoView({ behavior: "smooth" });
          } else {
            window.location.href = "./#releases"; // the features page has no releases section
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
    if (!latest) {
      chips.push("Stable release coming soon");
    } else if (!latest.signed) {
      chips.push("Unsigned");
    }

    if (prerelease && includePrerelease) {
      const sz = formatBytes(prerelease.size_bytes);
      const label = sz
        ? `Preview v${prerelease.version} (${sz})`
        : `Preview v${prerelease.version}`;
      chips.push(label);
    }

    metaEl.classList.toggle("hidden", chips.length === 0);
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

    if (!rel.signed) {
      titleWrap.appendChild(
        createEl("span", "status-badge status-preview", rel.prerelease ? "Unsigned Preview" : "Unsigned")
      );
    } else if (rel.prerelease) {
      titleWrap.appendChild(createEl("span", "status-badge status-preview", "Preview"));
    }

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
      const historyBadgeLabel = !item.signed
        ? item.prerelease
          ? "Unsigned Preview"
          : "Unsigned"
        : item.prerelease
          ? "Pre-release"
          : "Stable";
      main.appendChild(
        createEl(
          "span",
          `status-badge ${item.signed ? "status-signed" : "status-preview"}`,
          historyBadgeLabel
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
        "Stable release is coming soon. Switch to the Pre-release tab to try the latest preview build."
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
    ["all-releases-link", "footer-releases-link"].forEach((id) => {
      const el = $(id);
      if (el) el.setAttribute("href", releasesUrl);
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
      setActiveDownloadButton($("btn-tour-download"), $("btn-tour-label"), $("btn-tour-tag"), latest, {
        labelText: `Download v${latest.version} for macOS`,
        tagText: sizeStr || "macOS",
      });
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
      setDisabledButton($("btn-tour-download"), $("btn-tour-label"), $("btn-tour-tag"), "Stable Release Coming Soon");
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

  function initFaqAccordion() {
    document.querySelectorAll(".faq-item").forEach((item) => {
      const summary = item.querySelector("summary");
      const answer = item.querySelector(".faq-answer");
      if (!summary || !answer) return;
      let animTimer = null;
      let onDone = null;

      const finish = () => {
        if (animTimer) {
          clearTimeout(animTimer);
          animTimer = null;
        }
        if (onDone) {
          answer.removeEventListener("transitionend", onDone);
          onDone = null;
        }
      };

      summary.addEventListener("click", (e) => {
        if (prefersReducedMotion()) return;
        e.preventDefault();
        finish();
        const isClosing = item.classList.contains("is-closing");
        const shouldOpen = !item.open || isClosing;

        if (shouldOpen) {
          const startH = isClosing ? answer.getBoundingClientRect().height : 0;
          item.classList.remove("is-closing");
          item.open = true;
          answer.style.transition = "none";
          answer.style.height = "auto";
          const targetH = answer.scrollHeight;
          answer.style.height = `${startH}px`;
          answer.style.opacity = startH > 0 ? "1" : "0";
          void answer.offsetHeight;
          answer.style.transition = "height 0.26s cubic-bezier(0.25, 0.8, 0.25, 1), opacity 0.22s ease";
          answer.style.height = `${targetH}px`;
          answer.style.opacity = "1";
          const clear = () => {
            finish();
            answer.style.height = "";
            answer.style.opacity = "";
            answer.style.transition = "";
          };
          onDone = (ev) => {
            if (ev.target === answer && ev.propertyName === "height") clear();
          };
          answer.addEventListener("transitionend", onDone);
          animTimer = setTimeout(clear, 320);
        } else {
          const startH = answer.getBoundingClientRect().height || answer.scrollHeight;
          item.classList.add("is-closing");
          answer.style.transition = "none";
          answer.style.height = `${startH}px`;
          answer.style.opacity = "1";
          void answer.offsetHeight;
          answer.style.transition = "height 0.24s cubic-bezier(0.25, 0.8, 0.25, 1), opacity 0.18s ease";
          answer.style.height = "0px";
          answer.style.opacity = "0";
          const clear = () => {
            finish();
            item.open = false;
            item.classList.remove("is-closing");
            answer.style.height = "";
            answer.style.opacity = "";
            answer.style.transition = "";
          };
          onDone = (ev) => {
            if (ev.target === answer && ev.propertyName === "height") clear();
          };
          answer.addEventListener("transitionend", onDone);
          animTimer = setTimeout(clear, 320);
        }
      });
    });
  }

  function boot() {
    initThemeControls();
    initPricing();
    initShowreel();
    initFeatureIndex();
    initFaqAccordion();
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
    reelCamera,
    reelNote,
    reelHoldMs,
    reelFrameUrl,
    reelTheme,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
