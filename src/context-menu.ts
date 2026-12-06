import { icon } from "./dom";
import { esc } from "./esc";
import { haptic } from "./native-feel";

export type MenuAnchor = { x: number; y: number } | HTMLElement;

export type ContextMenuItem =
  | { kind: "header"; label: string }
  | { kind: "separator" }
  | {
      kind: "action";
      id?: string;
      label: string;
      iconName?: string;
      danger?: boolean;
      checked?: boolean;
      attrs?: Record<string, string>;
      onSelect: () => void;
    }
  | {
      kind: "inline-group";
      caption?: string;
      items: {
        label: string;
        attrs?: Record<string, string>;
        onSelect: () => void;
      }[];
    };

let activeMenu: HTMLDivElement | null = null;
let activeTrigger: HTMLElement | null = null;
let suppressedTrigger: HTMLElement | null = null;
let suppressedUntil = 0;
let cleanupMenu: (() => void) | null = null;

function renderAttrs(attrs?: Record<string, string>): string {
  if (!attrs) return "";
  return Object.entries(attrs)
    .map(([k, v]) => ` ${k}="${esc(v)}"`)
    .join("");
}

/** Dismisses the currently open floating desktop context menu, if any. */
export function closeContextMenu(): void {
  cleanupMenu?.();
  cleanupMenu = null;
  if (activeMenu) {
    activeMenu.remove();
    activeMenu = null;
  }
  activeTrigger = null;
}

/**
 * Opens a compact, cursor- or button-anchored floating context menu on desktop
 * without any fullscreen backdrop, dimming, or modal focus lock.
 */
export function openContextMenu(
  anchor: MenuAnchor,
  items: ContextMenuItem[],
  ariaLabel = "快捷操作",
): void {
  if (
    anchor instanceof HTMLElement &&
    anchor === suppressedTrigger &&
    performance.now() < suppressedUntil
  ) {
    suppressedTrigger = null;
    return;
  }
  closeContextMenu();
  activeTrigger = anchor instanceof HTMLElement ? anchor : null;

  const menu = document.createElement("div");
  menu.id = "song-context-menu";
  menu.className = "native-context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", ariaLabel);

  const handlers = new Map<string, () => void>();
  let actionIndex = 0;

  const html = items
    .map((item) => {
      if (item.kind === "header") {
        return `<div class="ctx-header" role="presentation">${esc(item.label)}</div>`;
      }
      if (item.kind === "separator") {
        return `<div class="ctx-sep" role="separator"></div>`;
      }
      if (item.kind === "inline-group") {
        const pills = item.items
          .map((sub) => {
            const key = String(actionIndex++);
            handlers.set(key, sub.onSelect);
            return `<button type="button" class="ctx-pill" role="menuitem" data-ctx-action="${key}"${renderAttrs(sub.attrs)}>${esc(sub.label)}</button>`;
          })
          .join("");
        return `<div class="ctx-inline-wrap">${item.caption ? `<div class="ctx-caption">${esc(item.caption)}</div>` : ""}<div class="ctx-inline-row">${pills}</div></div>`;
      }
      const key = String(actionIndex++);
      handlers.set(key, item.onSelect);
      const idAttr = item.id ? ` id="${esc(item.id)}"` : "";
      const classes = [
        "ctx-item",
        item.danger ? "is-danger" : "",
        item.checked ? "is-checked" : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `<button type="button"${idAttr} class="${classes}" role="menuitem" data-ctx-action="${key}"${renderAttrs(item.attrs)}><span class="ctx-icon" aria-hidden="true">${item.iconName ? icon(item.iconName) : ""}</span><span class="ctx-label">${esc(item.label)}</span>${item.checked ? `<span class="ctx-check" aria-hidden="true">${icon("Check")}</span>` : ""}</button>`;
    })
    .join("");

  menu.innerHTML = html;
  document.body.append(menu);
  activeMenu = menu;

  // Position tightly beside the cursor (right-click) or trigger button (…),
  // automatically flipping away from viewport edges.
  const rect = menu.getBoundingClientRect();
  const pad = 10;
  let left: number;
  let top: number;
  let originX: "left" | "right" = "left";
  let originY: "top" | "bottom" = "top";

  if (anchor instanceof HTMLElement) {
    const box = anchor.getBoundingClientRect();
    left = box.right - rect.width;
    originX = "right";
    if (left < pad) {
      left = Math.min(box.left, window.innerWidth - rect.width - pad);
      originX = "left";
    }
    const below = box.bottom + 4;
    if (below + rect.height + pad <= window.innerHeight) {
      top = below;
      originY = "top";
    } else {
      top = Math.max(pad, box.top - rect.height - 4);
      originY = "bottom";
    }
  } else {
    const rightSpace = window.innerWidth - anchor.x - pad;
    if (rect.width + 2 <= rightSpace) {
      left = anchor.x + 2;
      originX = "left";
    } else {
      left = Math.max(pad, anchor.x - rect.width - 2);
      originX = "right";
    }
    const belowSpace = window.innerHeight - anchor.y - pad;
    if (rect.height + 2 <= belowSpace) {
      top = anchor.y + 2;
      originY = "top";
    } else {
      top = Math.max(pad, anchor.y - rect.height - 2);
      originY = "bottom";
    }
  }

  left = Math.max(pad, Math.min(left, window.innerWidth - rect.width - pad));
  top = Math.max(pad, Math.min(top, window.innerHeight - rect.height - pad));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  menu.style.transformOrigin = `${originY} ${originX}`;

  menu.addEventListener("click", (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>(
      "[data-ctx-action]",
    );
    if (!btn) return;
    const fn = handlers.get(btn.dataset.ctxAction || "");
    closeContextMenu();
    haptic("selection");
    fn?.();
  });

  // Suppress native browser contextmenu when right-clicking on the menu itself.
  menu.addEventListener("contextmenu", (e) => e.preventDefault());

  const openedAt = performance.now();
  const onPointerDown = (e: PointerEvent) => {
    const target = e.target as Node | null;
    if (target && menu.contains(target)) return;
    if (
      activeTrigger &&
      target instanceof Node &&
      activeTrigger.contains(target)
    ) {
      suppressedTrigger = activeTrigger;
      suppressedUntil = performance.now() + 250;
    }
    closeContextMenu();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const entries = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    if (!entries.length) return;
    const active = document.activeElement as HTMLButtonElement | null;
    const idx = active ? entries.indexOf(active) : -1;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      entries[(idx + 1 + entries.length) % entries.length].focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      entries[(idx - 1 + entries.length) % entries.length].focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      entries[0].focus();
    } else if (e.key === "End") {
      e.preventDefault();
      entries[entries.length - 1].focus();
    }
  };
  const onScroll = (e: Event) => {
    if (performance.now() - openedAt < 250) return;
    if (e.target instanceof Node && menu.contains(e.target)) return;
    closeContextMenu();
  };
  const onDismiss = () => closeContextMenu();

  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onDismiss);
  window.addEventListener("blur", onDismiss);

  cleanupMenu = () => {
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onDismiss);
    window.removeEventListener("blur", onDismiss);
  };
}
