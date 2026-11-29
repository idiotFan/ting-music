import { songKey } from "./model.mjs";
import { animateArrival } from "./motion";
import type { Song } from "./library";

/**
 * Song list renderer with automatic virtual windowing for large libraries.
 *
 * - Lists up to VIRTUAL_THRESHOLD rows use incremental DOM diffing with fast
 *   string signatures, preserving exact DOM identity across clicks and updates.
 * - Lists above VIRTUAL_THRESHOLD switch transparently to virtual windowing on
 *   `.main-scroll`, keeping DOM size O(viewport) (~25–45 rows) even for 10,000+
 *   songs while preserving native scrollbar height and scroll restoration.
 */

export const VIRTUAL_THRESHOLD = 300;
const RETIRED_ROW_LIMIT = 200;
const DEFAULT_ROW_HEIGHT = 66;
const OVERSCAN = 10;

export type RowSyncState = {
  currentKey: string;
  selectedKey: string | undefined;
  selecting: boolean;
  selection: ReadonlySet<string>;
  favoriteKeys: ReadonlySet<string>;
  songName: (key: string) => string;
};

export type SongListRender = {
  songs: Song[];
  inQueue: boolean;
  inAlbum: boolean;
  marked: string;
  draggable: boolean;
  mobile: boolean;
  stagger: boolean;
  isDownloaded: (song: Song) => boolean;
  markup: (song: Song) => string;
  visibleHead: (rows: HTMLElement[]) => HTMLElement[];
  syncState: RowSyncState;
};

/** Fast O(1) visual fingerprint replacing JSON.stringify([song, ...]). */
export function rowSignature(
  song: Song,
  inQueue: boolean,
  inAlbum: boolean,
  marked: string,
  downloaded: boolean,
): string {
  const artistCount = song.artists ? song.artists.length : 0;
  return [
    songKey(song),
    song.name,
    song.artist,
    song.album,
    song.cover,
    song.duration,
    song.fee,
    song.missing ? 1 : 0,
    song.quality || "",
    artistCount,
    inQueue ? 1 : 0,
    inAlbum ? 1 : 0,
    marked,
    downloaded ? 1 : 0,
  ].join("\x1f");
}

function applyRowState(row: HTMLElement, key: string, state: RowSyncState) {
  const playing = !!state.currentKey && key === state.currentKey;
  const checked = state.selecting && state.selection.has(key);
  const selected = !state.selecting && key === state.selectedKey;
  row.classList.toggle("playing", playing);
  row.classList.toggle("selected", selected);
  row.classList.toggle("checked", checked);
  const title = row.querySelector(".song-title");
  if (title)
    title.setAttribute(
      "aria-pressed",
      String(state.selecting ? checked : selected),
    );
  const fav = row.querySelector<HTMLButtonElement>("[data-favorite]");
  if (fav) {
    const liked = state.favoriteKeys.has(key);
    fav.classList.toggle("is-favorite", liked);
    const label = `${liked ? "取消收藏" : "收藏"} ${state.songName(key)}`;
    if (fav.getAttribute("aria-label") !== label)
      fav.setAttribute("aria-label", label);
  }
}

export function createSongList(container: HTMLElement, scroller: HTMLElement) {
  const mounted = new Map<string, HTMLElement>();
  const retired = new Map<string, HTMLElement>();

  let lastRender: SongListRender | undefined;
  let virtualActive = false;
  let rowHeight = DEFAULT_ROW_HEIGHT;
  let winStart = -1;
  let winEnd = -1;
  let scrollFrame = 0;

  function containerTopInScroller(): number {
    if (!container.isConnected) return 0;
    const scrollerRect = scroller.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    return Math.max(
      0,
      containerRect.top - scrollerRect.top + scroller.scrollTop,
    );
  }

  function computeRange(total: number): [number, number] {
    const viewHeight = scroller.clientHeight || window.innerHeight || 720;
    const topOffset = containerTopInScroller();
    const relScroll = Math.max(0, scroller.scrollTop - topOffset);
    const firstVisible = Math.floor(relScroll / rowHeight);
    const visibleCount = Math.max(1, Math.ceil(viewHeight / rowHeight));
    const start = Math.max(0, firstVisible - OVERSCAN);
    const end = Math.min(total, firstVisible + visibleCount + OVERSCAN);
    return [start, end];
  }

  function measureRowHeight() {
    const rows = container.querySelectorAll<HTMLElement>(".song-row");
    if (!rows.length) return;
    const h =
      rows.length >= 2
        ? rows[1].offsetTop - rows[0].offsetTop
        : rows[0].offsetHeight;
    if (h >= 44 && h <= 140 && Math.abs(h - rowHeight) >= 1) {
      rowHeight = h;
    }
  }

  function mountSlice(
    opts: SongListRender,
    slice: Song[],
    stagger: boolean,
  ): void {
    container
      .querySelectorAll(".empty-state,.skeleton")
      .forEach((n) => n.remove());
    delete container.dataset.state;

    const wanted = new Set<string>();
    for (let i = 0; i < slice.length; i++) wanted.add(songKey(slice[i]));

    if (retired.size > RETIRED_ROW_LIMIT) retired.clear();
    mounted.forEach((row, id) => {
      if (wanted.has(id)) return;
      row.remove();
      mounted.delete(id);
      if (retired.size < RETIRED_ROW_LIMIT) retired.set(id, row);
    });

    const fresh: HTMLElement[] = [];
    let cursor = container.firstElementChild;
    for (let i = 0; i < slice.length; i++) {
      const song = slice[i];
      const key = songKey(song);
      let row = mounted.get(key);
      if (!row) {
        row = retired.get(key);
        if (row) {
          retired.delete(key);
          fresh.push(row);
        }
      }
      const signature = rowSignature(
        song,
        opts.inQueue,
        opts.inAlbum,
        opts.marked,
        opts.isDownloaded(song),
      );
      if (!row || row.dataset.signature !== signature) {
        const next = document.createElement("div");
        next.className = song.missing ? "song-row missing" : "song-row";
        next.dataset.song = key;
        next.dataset.signature = signature;
        next.tabIndex = 0;
        next.setAttribute("role", "group");
        next.setAttribute("aria-label", song.name);
        next.title = opts.mobile ? "轻点播放" : "单击选中，双击播放；回车播放";
        next.innerHTML = opts.markup(song);
        if (!row) fresh.push(next);
        else if (row.isConnected) {
          if (cursor === row) cursor = next;
          row.replaceWith(next);
        } else {
          const at = fresh.indexOf(row);
          if (at >= 0) fresh[at] = next;
        }
        row = next;
      }
      row.draggable = opts.draggable;
      mounted.set(key, row);
      if (cursor === row) cursor = row.nextElementSibling;
      else container.insertBefore(row, cursor);
      applyRowState(row, key, opts.syncState);
    }

    if (stagger && fresh.length) animateArrival(opts.visibleHead(fresh));
  }

  function applyVirtualSpacers(start: number, end: number, total: number) {
    container.dataset.virtual = "1";
    container.style.paddingTop = `${start * rowHeight}px`;
    container.style.paddingBottom = `${Math.max(0, total - end) * rowHeight}px`;
  }

  function clearVirtualSpacers() {
    if (container.dataset.virtual) delete container.dataset.virtual;
    if (container.style.paddingTop) container.style.paddingTop = "";
    if (container.style.paddingBottom) container.style.paddingBottom = "";
  }

  function render(opts: SongListRender) {
    lastRender = opts;
    const total = opts.songs.length;
    if (total > VIRTUAL_THRESHOLD) {
      virtualActive = true;
      const [start, end] = computeRange(total);
      winStart = start;
      winEnd = end;
      applyVirtualSpacers(start, end, total);
      mountSlice(opts, opts.songs.slice(start, end), opts.stagger);
      const prevHeight = rowHeight;
      measureRowHeight();
      if (rowHeight !== prevHeight) {
        const [ns, ne] = computeRange(total);
        winStart = ns;
        winEnd = ne;
        applyVirtualSpacers(ns, ne, total);
        mountSlice(opts, opts.songs.slice(ns, ne), false);
      }
    } else {
      virtualActive = false;
      winStart = -1;
      winEnd = -1;
      clearVirtualSpacers();
      mountSlice(opts, opts.songs, opts.stagger);
    }
  }

  function refreshWindow(force = false) {
    if (!virtualActive || !lastRender || container.hidden) return;
    const total = lastRender.songs.length;
    if (total <= VIRTUAL_THRESHOLD) return;
    const [start, end] = computeRange(total);
    if (!force && start === winStart && end === winEnd) return;
    winStart = start;
    winEnd = end;
    applyVirtualSpacers(start, end, total);
    mountSlice(lastRender, lastRender.songs.slice(start, end), false);
  }

  function scheduleWindowRefresh() {
    if (!virtualActive || scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      refreshWindow(false);
    });
  }

  scroller.addEventListener("scroll", scheduleWindowRefresh, { passive: true });
  new ResizeObserver(() => {
    if (!virtualActive) return;
    measureRowHeight();
    refreshWindow(true);
  }).observe(scroller);

  function syncAll(state: RowSyncState) {
    if (lastRender) lastRender = { ...lastRender, syncState: state };
    mounted.forEach((row, key) => applyRowState(row, key, state));
  }

  function syncKeys(keys: Iterable<string>, state: RowSyncState) {
    if (lastRender) lastRender = { ...lastRender, syncState: state };
    for (const key of keys) {
      if (!key) continue;
      const row = mounted.get(key);
      if (row) applyRowState(row, key, state);
    }
  }

  function clear() {
    virtualActive = false;
    lastRender = undefined;
    winStart = -1;
    winEnd = -1;
    clearVirtualSpacers();
    mounted.clear();
  }

  function clearRetired() {
    retired.clear();
  }

  return {
    render,
    refreshWindow,
    syncAll,
    syncKeys,
    getRow: (key: string) => mounted.get(key),
    clear,
    clearRetired,
    isVirtual: () => virtualActive,
  };
}
