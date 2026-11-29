import { invoke, isTauri } from "@tauri-apps/api/core";
import { closeDialog } from "./motion";
import { mobileDevice } from "./platform";

export type HapticStyle =
  "selection" | "light" | "medium" | "success" | "warning";

let lastAppearance = "";

/** Synchronize native window chrome, background color, and iOS status bar style. */
export function syncNativeAppearance(dark: boolean, bg: string): void {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  if (meta && meta.content !== bg) meta.content = bg;
  if (!isTauri()) return;
  const key = `${dark ? 1 : 0}:${bg}`;
  if (key === lastAppearance) return;
  lastAppearance = key;
  void invoke("set_native_appearance", { dark, bg }).catch(() => {});
}

/** Fire-and-forget native tactile feedback (Taptic Engine on iOS, Force Touch detent on Mac). */
export function haptic(style: HapticStyle): void {
  if (!isTauri()) return;
  void invoke("native_haptic", { style }).catch(() => {});
}

function isEditable(node: EventTarget | null): boolean {
  if (!(node instanceof Element)) return false;
  return !!node.closest(
    'input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"], .selectable-text',
  );
}

type NativeFeelOptions = {
  onSongLongPress?: (key: string) => void;
  onCurrentSongMenu?: (pos: { x: number; y: number }) => void;
  onCloseLyrics?: () => void;
  isSelecting?: () => boolean;
};

/**
 * Removes residual web-browser behaviors (accidental text selection, image drag
 * ghosts, default WebView context menus) and layers genuine macOS/iOS app habits:
 * inactive window dimming, Taptic haptics, long-press song sheets, interactive
 * swipe-down-to-dismiss on bottom sheets and full-screen lyrics, and tap-header
 * scroll-to-top on phones.
 */
export function setupNativeFeel(opts: NativeFeelOptions = {}): void {
  const root = document.documentElement;
  if (isTauri()) root.classList.add("native-app");

  // 1. Prevent accidental web image/link/text dragging outside draggable queue rows.
  document.addEventListener("dragstart", (e) => {
    const target = e.target as Element | null;
    if (!target) return;
    if (target.closest('.song-row[draggable="true"]')) return;
    if (isEditable(target)) return;
    e.preventDefault();
  });

  // 2. Suppress default WebView context menu ("Reload / Inspect / Copy Image")
  // everywhere except editable text inputs; allow right-clicking the desktop stage
  // to open the current track's floating context menu at the cursor.
  document.addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented) return;
    if (isEditable(e.target)) return;
    if (
      !mobileDevice &&
      opts.onCurrentSongMenu &&
      e.target instanceof Element &&
      e.target.closest(".now-panel") &&
      !e.target.closest("button, input, select")
    ) {
      e.preventDefault();
      opts.onCurrentSongMenu({ x: e.clientX, y: e.clientY });
      return;
    }
    if (isTauri()) e.preventDefault();
  });

  // 3. macOS / desktop native inactive window dimming when window loses focus.
  if (isTauri() && !mobileDevice) {
    const setInactive = (inactive: boolean) =>
      root.classList.toggle("window-inactive", inactive);
    window.addEventListener("blur", () => setInactive(true));
    window.addEventListener("focus", () => setInactive(false));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) setInactive(true);
    });
  }

  // 4. Subtle tactile haptics on core controls (especially impactful on iPhone).
  document.addEventListener(
    "click",
    (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(
          "nav button[data-view], .segmented button, [data-playlist-filter], [data-theme-choice], .settings-nav-btn, [data-settings-jump]",
        )
      ) {
        haptic("selection");
        return;
      }
      if (
        target.closest(
          "#toggle, #previous, #next, #repeat, #now-fav, [data-favorite], #stage-vinyl-toggle, #stage-theater-toggle",
        )
      ) {
        haptic("light");
      }
    },
    { passive: true },
  );
  document.addEventListener(
    "change",
    (e) => {
      const target = e.target;
      if (target instanceof HTMLInputElement && target.type === "checkbox") {
        haptic("selection");
      }
    },
    { passive: true },
  );

  if (!mobileDevice) return;

  // 5. iOS classic tap-top-bar to smoothly scroll active list to top.
  const header = document.querySelector<HTMLElement>(".app-header");
  if (header) {
    header.addEventListener("click", (e) => {
      const target = e.target;
      if (
        !(target instanceof Element) ||
        target.closest("button, a, input, select")
      )
        return;
      const scroller = document.querySelector<HTMLElement>(".main-scroll");
      if (scroller && scroller.scrollTop > 4) {
        haptic("selection");
        scroller.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  }

  // 6. iOS Long-Press on any song row opens its Action Sheet with haptic feedback.
  if (opts.onSongLongPress) {
    let pressTimer = 0;
    let pressRow: HTMLElement | null = null;
    let pressKey = "";
    let startX = 0;
    let startY = 0;
    let longPressed = false;
    let suppressClickUntil = 0;

    const cancelPress = () => {
      clearTimeout(pressTimer);
      pressTimer = 0;
      if (pressRow) {
        pressRow.classList.remove("long-pressing");
        pressRow = null;
      }
      pressKey = "";
    };

    document.addEventListener(
      "touchstart",
      (e) => {
        // Any fresh touch begins a brand-new gesture; never swallow its click.
        suppressClickUntil = 0;
        longPressed = false;
        cancelPress();
        if (e.touches.length !== 1 || opts.isSelecting?.()) return;
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (target.closest(".row-actions, button:not(.song-title), a")) return;
        const row = target.closest<HTMLElement>(".song-row[data-song]");
        if (!row || !row.dataset.song) return;
        const touch = e.touches[0];
        startX = touch.clientX;
        startY = touch.clientY;
        pressRow = row;
        pressKey = row.dataset.song;
        pressTimer = window.setTimeout(() => {
          pressTimer = 0;
          if (!pressRow || !pressKey) return;
          const key = pressKey;
          longPressed = true;
          pressRow.classList.add("long-pressing");
          haptic("medium");
          suppressClickUntil = performance.now() + 600;
          opts.onSongLongPress?.(key);
          window.setTimeout(() => cancelPress(), 180);
        }, 420);
      },
      { passive: true },
    );
    document.addEventListener(
      "touchmove",
      (e) => {
        if (!pressTimer || !e.touches.length) return;
        const touch = e.touches[0];
        if (
          Math.abs(touch.clientX - startX) > 10 ||
          Math.abs(touch.clientY - startY) > 10
        ) {
          cancelPress();
        }
      },
      { passive: true },
    );
    const finishPress = () => {
      if (longPressed) {
        suppressClickUntil = performance.now() + 400;
        longPressed = false;
      }
      cancelPress();
    };
    document.addEventListener("touchend", finishPress, { passive: true });
    document.addEventListener("touchcancel", finishPress, { passive: true });
    document.addEventListener(
      "click",
      (e) => {
        if (performance.now() < suppressClickUntil) {
          suppressClickUntil = 0;
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true,
    );
  }

  // 7. iOS Interactive Swipe-Down-to-Dismiss + Backdrop Tap on Mobile Bottom Sheets.
  setupSheetDragDismiss();

  // 8. iOS Interactive Swipe-Down on Full-Screen Lyrics Sheet Header.
  if (opts.onCloseLyrics) {
    setupLyricsSwipeDismiss(opts.onCloseLyrics);
  }
}

function isBottomSheet(dialog: HTMLDialogElement): boolean {
  return (
    dialog.open &&
    dialog.dataset.presentation !== "page" &&
    dialog.id !== "settings-dialog"
  );
}

function setupSheetDragDismiss(): void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let activeDialog: HTMLDialogElement | null = null;
  let dragging = false;
  let startY = 0;
  let startX = 0;
  let startTime = 0;
  let lastDy = 0;

  // Backdrop click outside the bottom sheet dismisses it like iOS UISheetPresentationController.
  document.addEventListener("click", (e) => {
    if (!(e.target instanceof HTMLDialogElement)) return;
    const dialog = e.target;
    if (!isBottomSheet(dialog)) return;
    const rect = dialog.getBoundingClientRect();
    const outside =
      e.clientY < rect.top ||
      e.clientY > rect.bottom ||
      e.clientX < rect.left ||
      e.clientX > rect.right;
    if (outside) {
      haptic("selection");
      closeDialog(dialog);
    }
  });

  document.addEventListener(
    "touchstart",
    (e) => {
      activeDialog = null;
      dragging = false;
      lastDy = 0;
      if (e.touches.length !== 1) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('input[type="range"], select')) return;
      const dialog = target.closest<HTMLDialogElement>("dialog[open]");
      if (!dialog || !isBottomSheet(dialog)) return;
      // Only start pull-to-dismiss when the sheet itself and any inner list are scrolled to top.
      if (dialog.scrollTop > 1) return;
      const innerScroll = target.closest<HTMLElement>(
        "#playlist-targets, #match-results, #downloads-list",
      );
      if (innerScroll && innerScroll.scrollTop > 1) return;
      const touch = e.touches[0];
      activeDialog = dialog;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = performance.now();
    },
    { passive: true },
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (!activeDialog || !e.touches.length) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (!dragging) {
        if (dy < -8 || Math.abs(dx) > Math.abs(dy) * 1.2) {
          activeDialog = null;
          return;
        }
        if (dy > 10) {
          dragging = true;
          activeDialog.classList.add("sheet-dragging");
        } else {
          return;
        }
      }
      e.preventDefault();
      lastDy = Math.max(0, dy);
      if (!reduced.matches) {
        activeDialog.style.transform = `translate3d(0, ${lastDy}px, 0)`;
      }
    },
    { passive: false },
  );

  const settle = (commit: boolean) => {
    const dialog = activeDialog;
    activeDialog = null;
    if (!dialog) return;
    dialog.classList.remove("sheet-dragging");
    if (!dragging) return;
    dragging = false;
    const elapsed = Math.max(1, performance.now() - startTime);
    const velocity = lastDy / elapsed;
    const shouldClose = commit && (lastDy > 90 || velocity > 0.55);
    if (shouldClose) {
      haptic("light");
      closeDialog(dialog);
      dialog.style.removeProperty("transform");
    } else {
      dialog.classList.add("sheet-settling");
      dialog.style.removeProperty("transform");
      window.setTimeout(() => dialog.classList.remove("sheet-settling"), 260);
    }
    lastDy = 0;
  };

  document.addEventListener("touchend", () => settle(true), { passive: true });
  document.addEventListener("touchcancel", () => settle(false), {
    passive: true,
  });
}

function setupLyricsSwipeDismiss(closeLyrics: () => void): void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let tracking = false;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let lastDy = 0;

  document.addEventListener(
    "touchstart",
    (e) => {
      tracking = false;
      dragging = false;
      lastDy = 0;
      if (e.touches.length !== 1) return;
      const panel = document.querySelector<HTMLElement>("#lyrics-panel");
      if (!panel || panel.hidden) return;
      const target = e.target;
      if (!(target instanceof Element) || !panel.contains(target)) return;
      const inHeader = !!target.closest(".lyrics-header");
      const lyricsBox = panel.querySelector<HTMLElement>("#lyrics");
      if (!inHeader && (!lyricsBox || lyricsBox.scrollTop > 1)) return;
      const touch = e.touches[0];
      tracking = true;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = performance.now();
    },
    { passive: true },
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (!tracking || !e.touches.length) return;
      const panel = document.querySelector<HTMLElement>("#lyrics-panel");
      if (!panel || panel.hidden) {
        tracking = false;
        return;
      }
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (!dragging) {
        if (dy < -8 || Math.abs(dx) > Math.abs(dy) * 1.2) {
          tracking = false;
          return;
        }
        if (dy > 12) {
          dragging = true;
          panel.classList.add("sheet-dragging");
        } else {
          return;
        }
      }
      e.preventDefault();
      lastDy = Math.max(0, dy);
      if (!reduced.matches) {
        panel.style.transform = `translate3d(0, ${lastDy}px, 0)`;
      }
    },
    { passive: false },
  );

  const settle = (commit: boolean) => {
    if (!tracking) return;
    tracking = false;
    const panel = document.querySelector<HTMLElement>("#lyrics-panel");
    if (!panel) return;
    panel.classList.remove("sheet-dragging");
    if (!dragging) return;
    dragging = false;
    const elapsed = Math.max(1, performance.now() - startTime);
    const velocity = lastDy / elapsed;
    if (commit && (lastDy > 96 || velocity > 0.55)) {
      haptic("light");
      // Keep dragged transform intact so setOpen(false) animates seamlessly from
      // the finger release point and clears inline styles in its own cleanup.
      closeLyrics();
    } else {
      panel.classList.add("sheet-settling");
      panel.style.removeProperty("transform");
      window.setTimeout(() => panel.classList.remove("sheet-settling"), 260);
    }
    lastDy = 0;
  };

  document.addEventListener("touchend", () => settle(true), { passive: true });
  document.addEventListener("touchcancel", () => settle(false), {
    passive: true,
  });
}
