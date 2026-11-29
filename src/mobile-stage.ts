import { icon } from "./dom";
import { MOTION } from "./motion";
import { haptic } from "./native-feel";
import { mobileDevice } from "./platform";

type MobileStageOptions = {
  hasSong: () => boolean;
  onToggleVinyl: () => void;
  isVinyl: () => boolean;
  onStateChange?: (open: boolean) => void;
};

/**
 * Apple Music–style expandable Full-Screen Now Playing Sheet on phones.
 *
 * Reuses the live `.now-panel` and `.player` DOM so every transport button,
 * scrubber, cover, quality selector, and favorite button stays in one place.
 * Collapsed mode keeps the compact bottom dock untouched; tapping the cover
 * or title expands smoothly to a full-screen stage with interactive swipe-down
 * dismissal.
 */
export function setupMobileStage(opts: MobileStageOptions) {
  if (!mobileDevice) {
    return {
      isOpen: () => false,
      open: () => {},
      close: () => {},
      syncVinylButton: () => {},
    };
  }

  const nowPanel = document.querySelector<HTMLElement>(".now-panel")!;
  const player = document.querySelector<HTMLElement>(".player")!;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Inject top grabber + header controls inside `.now-panel` (visible only when expanded).
  const stageBar = document.createElement("div");
  stageBar.className = "mobile-stage-bar";
  stageBar.innerHTML = `<button type="button" id="mobile-stage-close" class="icon-button" aria-label="收起播放页">${icon("ChevronDown")}</button><span class="mobile-stage-grabber" aria-hidden="true"></span><button type="button" id="mobile-vinyl-toggle" class="icon-button" aria-label="切换黑胶唱片模式" aria-pressed="false">${icon("Disc3")}</button>`;
  nowPanel.prepend(stageBar);

  const closeBtn = stageBar.querySelector<HTMLButtonElement>(
    "#mobile-stage-close",
  )!;
  const vinylBtn = stageBar.querySelector<HTMLButtonElement>(
    "#mobile-vinyl-toggle",
  )!;

  let open = false;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let lastDy = 0;
  let stageToken = 0;
  let activeAnims: Animation[] = [];

  // Scope full-screen expandable sheet strictly to portrait phones (tablets >=700px
  // already display the dedicated side-by-side playback stage).
  const isPortraitPhone = () =>
    window.innerWidth < 700 &&
    window.innerHeight >= 500 &&
    !document.documentElement.classList.contains("keyboard-open");

  function cancelActiveAnims() {
    for (const anim of activeAnims) anim.cancel();
    activeAnims = [];
  }

  function syncVinylButton() {
    const active = opts.isVinyl();
    vinylBtn.setAttribute("aria-pressed", String(active));
    vinylBtn.classList.toggle("active", active);
  }

  function setStageTransform(dy: number) {
    const t = dy > 0 ? `translate3d(0, ${dy}px, 0)` : "";
    nowPanel.style.transform = t;
    player.style.transform = t;
  }

  function openStage() {
    if (open || !isPortraitPhone() || !opts.hasSong()) return;
    const token = ++stageToken;
    cancelActiveAnims();
    setStageTransform(0);
    open = true;
    syncVinylButton();
    document.body.classList.add("mobile-stage-open");
    haptic("light");
    if (!reduced.matches) {
      activeAnims = [nowPanel, player].map((el) =>
        el.animate(
          [
            { transform: "translate3d(0, 100%, 0)" },
            { transform: "translate3d(0, 0, 0)" },
          ],
          { duration: MOTION.t4, easing: MOTION.move },
        ),
      );
      Promise.all(activeAnims.map((a) => a.finished.catch(() => {}))).then(
        () => {
          if (token === stageToken) activeAnims = [];
        },
      );
    }
    opts.onStateChange?.(true);
  }

  function closeStage(immediate = false) {
    if (!open) return;
    const token = ++stageToken;
    open = false;
    cancelActiveAnims();
    if (!immediate) haptic("light");
    if (immediate || reduced.matches) {
      setStageTransform(0);
      lastDy = 0;
      document.body.classList.remove("mobile-stage-open");
      opts.onStateChange?.(false);
      return;
    }
    const startOffset = lastDy > 0 ? lastDy : 0;
    lastDy = 0;
    setStageTransform(0);
    const anims = [nowPanel, player].map((el) =>
      el.animate(
        [
          { transform: `translate3d(0, ${startOffset}px, 0)` },
          { transform: "translate3d(0, 100%, 0)" },
        ],
        { duration: MOTION.t2, easing: MOTION.exit, fill: "forwards" },
      ),
    );
    activeAnims = anims;
    Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(() => {
      if (token !== stageToken) return;
      activeAnims = [];
      document.body.classList.remove("mobile-stage-open");
      for (const a of anims) a.cancel();
      opts.onStateChange?.(false);
    });
  }

  // Expand when tapping artwork or title area on the collapsed compact bar.
  nowPanel.addEventListener("click", (e) => {
    if (open) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest("button, a, input, select")) return;
    if (target.closest(".now-cover, .now-heading")) {
      openStage();
    }
  });

  closeBtn.addEventListener("click", () => closeStage());
  vinylBtn.addEventListener("click", () => {
    opts.onToggleVinyl();
    syncVinylButton();
  });

  // Immediately collapse if rotated into landscape, resized to tablet, or keyboard opens.
  const handleViewportChange = () => {
    if (open && !isPortraitPhone()) closeStage(true);
  };
  window.addEventListener("resize", handleViewportChange);
  window.visualViewport?.addEventListener("resize", handleViewportChange);

  // Interactive swipe-down anywhere on the expanded stage (except range sliders).
  const onTouchStart = (e: TouchEvent) => {
    if (!open || e.touches.length !== 1) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest('input[type="range"], select')) return;
    if (document.querySelector("dialog[open]")) return;
    const lyricsPanel = document.querySelector<HTMLElement>("#lyrics-panel");
    if (lyricsPanel && !lyricsPanel.hidden) return;
    const touch = e.touches[0];
    startX = touch.clientX;
    startY = touch.clientY;
    startTime = performance.now();
    lastDy = 0;
    dragging = false;
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!open || !startTime || !e.touches.length) return;
    const touch = e.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (!dragging) {
      if (dy < -8 || Math.abs(dx) > Math.abs(dy) * 1.2) {
        startTime = 0;
        return;
      }
      if (dy > 12) {
        dragging = true;
        nowPanel.classList.add("sheet-dragging");
        player.classList.add("sheet-dragging");
      } else {
        return;
      }
    }
    e.preventDefault();
    lastDy = Math.max(0, dy);
    if (!reduced.matches) setStageTransform(lastDy);
  };

  const onTouchEnd = (commit: boolean) => () => {
    if (!startTime) return;
    const elapsed = Math.max(1, performance.now() - startTime);
    startTime = 0;
    nowPanel.classList.remove("sheet-dragging");
    player.classList.remove("sheet-dragging");
    if (!dragging) return;
    dragging = false;
    const velocity = lastDy / elapsed;
    if (commit && (lastDy > 96 || velocity > 0.55)) {
      closeStage();
    } else {
      nowPanel.classList.add("sheet-settling");
      player.classList.add("sheet-settling");
      setStageTransform(0);
      window.setTimeout(() => {
        nowPanel.classList.remove("sheet-settling");
        player.classList.remove("sheet-settling");
      }, 260);
    }
    lastDy = 0;
  };

  for (const el of [nowPanel, player]) {
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd(true), { passive: true });
    el.addEventListener("touchcancel", onTouchEnd(false), { passive: true });
  }

  return {
    isOpen: () => open,
    open: openStage,
    close: closeStage,
    syncVinylButton,
  };
}
