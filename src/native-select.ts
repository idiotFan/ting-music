import { icon } from "./dom";
import { esc } from "./esc";
import { openDialog, closeDialog } from "./motion";
import { haptic } from "./native-feel";
import { mobileDevice } from "./platform";

/**
 * Replaces browser-native `<select>` popups on user pointer interaction with a
 * native-styled macOS popover menu (desktop) or iOS Action Sheet (mobile).
 *
 * The underlying `<select>` stays visible and interactive in the DOM so form
 * accessibility, keyboard control, and programmatic value changes work natively.
 */
export function setupNativeSelects(): void {
  let popover: HTMLDialogElement | null = null;
  let sheet: HTMLDialogElement | null = null;
  let activeSelect: HTMLSelectElement | null = null;
  let cleanupListeners: (() => void) | null = null;

  function resolveLiveSelect(select: HTMLSelectElement): HTMLSelectElement {
    if (select.isConnected) return select;
    if (select.id) {
      const fresh = document.getElementById(select.id);
      if (fresh instanceof HTMLSelectElement) return fresh;
    }
    return select;
  }

  function dismissPopover() {
    cleanupListeners?.();
    cleanupListeners = null;
    if (popover) {
      const node = popover;
      popover = null;
      if (node.open) node.close();
      node.remove();
    }
    activeSelect = null;
  }

  function applyChoice(select: HTMLSelectElement, value: string) {
    const live = resolveLiveSelect(select);
    if (live.value !== value) {
      live.value = value;
      live.dispatchEvent(new Event("input", { bubbles: true }));
      live.dispatchEvent(new Event("change", { bubbles: true }));
    }
    haptic("selection");
  }

  function openMobileSheet(select: HTMLSelectElement) {
    if (sheet?.open) return;
    if (!sheet) {
      sheet = document.createElement("dialog");
      sheet.id = "native-select-sheet";
      sheet.className = "native-select-sheet";
      document.body.append(sheet);
    }
    const title = select.getAttribute("aria-label") || "选择选项";
    const options = Array.from(select.options);
    sheet.innerHTML = `<div class="native-sheet-group"><div class="native-sheet-title">${esc(title)}</div>${options
      .map((opt) => {
        const current = opt.value === select.value;
        return `<button type="button" class="native-sheet-option${current ? " is-current" : ""}" role="option" aria-selected="${current}" data-opt-value="${esc(opt.value)}"${opt.disabled ? " disabled" : ""}><span>${esc(opt.textContent || "")}</span>${current ? `<span class="native-opt-check" aria-hidden="true">${icon("Check")}</span>` : ""}</button>`;
      })
      .join(
        "",
      )}</div><button type="button" class="native-sheet-cancel">取消</button>`;

    const currentSheet = sheet;
    currentSheet.onclick = (e) => {
      const target = e.target as Element;
      const optBtn = target.closest<HTMLButtonElement>("[data-opt-value]");
      if (optBtn) {
        applyChoice(select, optBtn.dataset.optValue ?? "");
        closeDialog(currentSheet);
        return;
      }
      if (target.closest(".native-sheet-cancel")) {
        haptic("selection");
        closeDialog(currentSheet);
      }
    };
    haptic("selection");
    openDialog(currentSheet);
  }

  function openDesktopPopover(select: HTMLSelectElement) {
    if (popover && activeSelect === select) {
      dismissPopover();
      return;
    }
    dismissPopover();
    activeSelect = select;

    const hostDialog = select.closest<HTMLDialogElement>("dialog[open]");
    const anchor = select.getBoundingClientRect();

    // Using a modal <dialog> mounted on document.body keeps the menu in the
    // browser top layer above any open modal dialog (never inert, never clipped
    // by overflow:hidden, and never wiped by hostDialog.innerHTML redraws).
    const menu = document.createElement("dialog");
    menu.id = "native-select-popover";
    menu.className = "native-select-popover";
    menu.setAttribute("role", "listbox");
    menu.setAttribute(
      "aria-label",
      select.getAttribute("aria-label") || "选项",
    );

    const options = Array.from(select.options);
    menu.innerHTML = options
      .map((opt) => {
        const current = opt.value === select.value;
        return `<button type="button" class="native-pop-option${current ? " is-current" : ""}" role="option" aria-selected="${current}" data-opt-value="${esc(opt.value)}"${opt.disabled ? " disabled" : ""}><span class="native-opt-check" aria-hidden="true">${current ? icon("Check") : ""}</span><span>${esc(opt.textContent || "")}</span></button>`;
      })
      .join("");

    document.body.append(menu);
    menu.showModal();
    popover = menu;

    const menuRect = menu.getBoundingClientRect();
    const pad = 10;
    const spaceBelow = window.innerHeight - anchor.bottom - pad;
    const placeAbove =
      spaceBelow < menuRect.height && anchor.top > menuRect.height + pad;
    const top = placeAbove
      ? Math.max(pad, anchor.top - menuRect.height - 6)
      : Math.min(window.innerHeight - menuRect.height - pad, anchor.bottom + 6);
    const left = Math.max(
      pad,
      Math.min(anchor.left, window.innerWidth - menuRect.width - pad),
    );
    menu.style.top = `${Math.round(top)}px`;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.minWidth = `${Math.max(132, Math.round(anchor.width))}px`;

    menu.addEventListener("click", (e) => {
      const btn = (e.target as Element).closest<HTMLButtonElement>(
        "[data-opt-value]",
      );
      if (btn) {
        applyChoice(select, btn.dataset.optValue ?? "");
        dismissPopover();
        resolveLiveSelect(select).focus({ preventScroll: true });
        return;
      }
      if (e.target === menu) {
        const rect = menu.getBoundingClientRect();
        const outside =
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom;
        if (outside) dismissPopover();
      }
    });

    menu.addEventListener("cancel", (e) => {
      e.preventDefault();
      dismissPopover();
      resolveLiveSelect(select).focus({ preventScroll: true });
    });

    const openedAt = performance.now();
    const onOutside = (e: PointerEvent) => {
      const rect = menu.getBoundingClientRect();
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (!inside) dismissPopover();
    };
    const onKey = (e: KeyboardEvent) => {
      const items = Array.from(
        menu.querySelectorAll<HTMLButtonElement>(
          "[data-opt-value]:not(:disabled)",
        ),
      );
      if (!items.length) return;
      const focused = document.activeElement as HTMLButtonElement | null;
      const idx = items.indexOf(focused!);
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismissPopover();
        resolveLiveSelect(select).focus({ preventScroll: true });
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        items[(idx + 1 + items.length) % items.length].focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length].focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1].focus();
      }
    };
    const onDismiss = () => dismissPopover();
    const onScroll = (e: Event) => {
      if (performance.now() - openedAt < 100) return;
      if (e.target instanceof Node && menu.contains(e.target)) return;
      dismissPopover();
    };

    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("scroll", onScroll, true);
    hostDialog?.addEventListener("close", onDismiss);
    cleanupListeners = () => {
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("scroll", onScroll, true);
      hostDialog?.removeEventListener("close", onDismiss);
    };

    const currentBtn =
      menu.querySelector<HTMLButtonElement>(".native-pop-option.is-current") ??
      menu.querySelector<HTMLButtonElement>(".native-pop-option");
    currentBtn?.focus({ preventScroll: true });
  }

  // Intercept pointer presses on <select> so browsers never open the jarring OS
  // dropdown; programmatic .selectOption() / value assignment remains untouched.
  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    const target = e.target;
    if (!(target instanceof HTMLSelectElement) || target.disabled) return;
    if (target.dataset.nativeSelect === "off") return;
    e.preventDefault();
    if (mobileDevice) openMobileSheet(target);
    else openDesktopPopover(target);
  });

  if (mobileDevice) {
    // On iOS WKWebView, tapping a <select> can open the system wheel picker at
    // touchend unless preventDefault() cancels the touch gesture before focus.
    let touchSelect: HTMLSelectElement | null = null;
    let touchStartX = 0;
    let touchStartY = 0;
    document.addEventListener(
      "touchstart",
      (e) => {
        touchSelect = null;
        if (e.touches.length !== 1) return;
        const target = e.target;
        if (!(target instanceof HTMLSelectElement) || target.disabled) return;
        if (target.dataset.nativeSelect === "off") return;
        touchSelect = target;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      },
      { passive: true },
    );
    document.addEventListener(
      "touchend",
      (e) => {
        const select = touchSelect;
        touchSelect = null;
        if (!select || !e.changedTouches.length) return;
        const t = e.changedTouches[0];
        if (
          Math.abs(t.clientX - touchStartX) > 10 ||
          Math.abs(t.clientY - touchStartY) > 10
        )
          return;
        e.preventDefault();
        select.blur();
        openMobileSheet(select);
      },
      { passive: false },
    );
    document.addEventListener(
      "touchcancel",
      () => {
        touchSelect = null;
      },
      { passive: true },
    );
    document.addEventListener("click", (e) => {
      const target = e.target;
      if (!(target instanceof HTMLSelectElement) || target.disabled) return;
      if (target.dataset.nativeSelect === "off") return;
      e.preventDefault();
      openMobileSheet(target);
    });
  }
}
