import { MOTION, animateContent, openDialog, closeDialog } from "./motion";
import { songKey, uniqueSongs, formatTime } from "./model.mjs";
import { songArtists } from "./catalog-model.mjs";
import { changes, type Batch } from "./library-sync-model";
import { mobileDevice } from "./platform";
import {
  openContextMenu,
  type ContextMenuItem,
  type MenuAnchor,
} from "./context-menu";
import {
  isLocalSong,
  localMembers,
  setLocalMembers,
  dropLocalMembers,
  removeLocal,
} from "./local-library";
export type Source = "netease" | "qq";
export type Song = {
  source?: Source;
  mid?: string;
  id: number;
  name: string;
  artist: string;
  album: string;
  cover: string;
  duration: number;
  fee: number;
  localUrl?: string;
  /** A file imported on this machine; see local-library.ts. */
  localPath?: string;
  coverPath?: string;
  missing?: boolean;
  /** Credited artists and the album, as the platform identifies them. */
  artists?: { id: number; mid?: string; name: string }[];
  albumId?: number;
  albumMid?: string;
  /** Best tier the catalog lists for this track: "hires" | "lossless". */
  quality?: string;
  /** For a downloaded file: the platform track it came from. */
  origin?: { source: Source; id: number };
  /** Loudness correction in dB (ReplayGain, or the platform's own figure). */
  gain?: number;
};
export type Playlist = {
  source?: Source;
  internal?: boolean;
  dirid?: number;
  id: number;
  name: string;
  cover: string;
  trackCount: number;
  creator: string;
  owned: boolean;
};
type SavedPlaylist = Playlist & { songs: Song[] };
type Page = { songs: Song[]; total: number; nextOffset: number };
export const playlistLabel = (p: Playlist) =>
  p.internal ? "本机 · 混合来源" : p.source === "qq" ? "QQ音乐" : "网易云";
export const playlistKey = (p: Playlist) =>
  p.internal ? `internal:${p.id}` : songKey(p);
const validSong = (s: Song) =>
  s &&
  Number.isSafeInteger(s.id) &&
  s.id > 0 &&
  !s.localUrl &&
  (!s.source || ["qq", "netease"].includes(s.source)) &&
  ["name", "artist", "album", "cover"].every(
    (k) => typeof s[k as keyof Song] === "string",
  );
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
const envelope = read<{
  version?: number;
  playlists?: unknown;
  pending?: Batch[];
  device?: string;
  favoritesMigrated?: boolean;
} | null>("ting.library-sync.v1", null);
let syncEnabled =
  envelope?.version === 1 &&
  Array.isArray(envelope.playlists) &&
  Array.isArray(envelope.pending);
// A reserved shared collection uses the same per-song Rust merge/tombstones as
// playlists. It is hidden from playlist management and excluded from new IDs.
const FAVORITES_ID = Number.MAX_SAFE_INTEGER;
let favoritesMigrated = syncEnabled && envelope?.favoritesMigrated === true;
let backendDevice: string | undefined = syncEnabled
  ? envelope?.device
  : undefined;
let pending: Batch[] = syncEnabled ? envelope!.pending! : [];
const saved = syncEnabled
  ? envelope!.playlists
  : read<unknown>("ting.playlists", []);
let internal: SavedPlaylist[] = Array.isArray(saved)
  ? saved
      .filter(
        (p) =>
          p &&
          p.internal === true &&
          Number.isSafeInteger(p.id) &&
          p.id > 0 &&
          typeof p.name === "string" &&
          typeof p.creator === "string" &&
          Array.isArray(p.songs),
      )
      .map((p) => ({
        ...p,
        owned: true,
        songs: uniqueSongs(p.songs.filter(validSong)),
      }))
  : [];
function persist(
  next: SavedPlaylist[],
  outbox: Batch[],
  device = backendDevice,
  migrated = favoritesMigrated,
) {
  localStorage.setItem(
    "ting.library-sync.v1",
    JSON.stringify({
      version: 1,
      playlists: next,
      pending: outbox,
      device,
      favoritesMigrated: migrated,
    }),
  );
}
function commit(next: SavedPlaylist[]) {
  // The visible library and its outbox are one atomic localStorage value.
  if (syncEnabled) {
    const edits = changes(internal, next);
    const outbox = edits.length
      ? [...pending, { id: crypto.randomUUID(), changes: edits }]
      : pending;
    persist(next, outbox);
    pending = outbox;
  } else localStorage.setItem("ting.playlists", JSON.stringify(next));
  internal = next;
  window.dispatchEvent(new Event("ting:library-change"));
}
function favoriteCollection(songs: Song[]): SavedPlaylist {
  return {
    id: FAVORITES_ID,
    internal: true,
    name: "收藏",
    songs,
    creator: "本机",
    owned: true,
    cover: "",
    trackCount: songs.length,
  };
}
export function favoriteSongs(): Song[] {
  const online = favoritesMigrated
    ? [...(internal.find((p) => p.id === FAVORITES_ID)?.songs || [])]
    : (() => {
        const legacy = read<unknown>("ting.favorites", []);
        return Array.isArray(legacy)
          ? uniqueSongs(legacy.filter(validSong))
          : [];
      })();
  // Local files sit after the synced favorites; they never leave this machine.
  return [...online, ...localMembers(FAVORITES_ID)];
}
export function startSyncLibrary() {
  if (syncEnabled && favoritesMigrated) return;
  const songs = favoriteSongs();
  const existing = internal.find((p) => p.id === FAVORITES_ID);
  if (existing && existing.name !== "收藏")
    throw new Error("收藏同步标识与已有歌单冲突，已保留本机数据");
  const next = songs.length
    ? [
        ...internal.filter((p) => p.id !== FAVORITES_ID),
        favoriteCollection(uniqueSongs([...(existing?.songs || []), ...songs])),
      ]
    : internal;
  const edits = changes(syncEnabled ? internal : [], next);
  const outbox = edits.length
    ? [...pending, { id: crypto.randomUUID(), changes: edits }]
    : pending;
  // Migration flag, legacy favorites, and outbox must commit together. Keep the
  // old favorites key untouched as backup; never import it again after removal.
  persist(next, outbox, backendDevice, true);
  internal = next;
  pending = outbox;
  favoritesMigrated = syncEnabled = true;
}
export function setFavoriteSongs(songs: Song[]) {
  setLocalMembers(FAVORITES_ID, songs.filter(isLocalSong));
  startSyncLibrary();
  commit([
    ...internal.filter((p) => p.id !== FAVORITES_ID),
    favoriteCollection(uniqueSongs(songs.filter(validSong))),
  ]);
}
/** Every playlist kept on this machine (favorites included), for a backup. */
export function exportLibrary() {
  return {
    playlists: internal.map((p) => ({ ...p, songs: [...p.songs] })),
    favorites: favoriteSongs().filter(validSong),
  };
}
/**
 * Merges a backup's playlists into this library: unknown playlists are added,
 * playlists this machine already has gain the songs they are missing. Nothing
 * is removed. Goes through the same outbox as any edit, so iCloud sync sees it.
 */
export function importLibrary(data: {
  playlists?: unknown;
  favorites?: unknown;
}) {
  const incoming = (Array.isArray(data.playlists) ? data.playlists : [])
    .filter(
      (p) =>
        p &&
        p.internal === true &&
        Number.isSafeInteger(p.id) &&
        p.id > 0 &&
        typeof p.name === "string" &&
        Array.isArray(p.songs),
    )
    .map((p) => ({
      ...p,
      owned: true,
      creator: "本机",
      name: String(p.name).slice(0, 60),
      songs: uniqueSongs(p.songs.filter(validSong)),
    })) as SavedPlaylist[];
  const favorites = Array.isArray(data.favorites)
    ? uniqueSongs((data.favorites as Song[]).filter(validSong))
    : [];
  startSyncLibrary();
  const next = internal.map((p) => ({ ...p, songs: [...p.songs] }));
  let added = 0,
    songs = 0;
  const merge = (target: SavedPlaylist, extra: Song[]) => {
    const before = target.songs.length;
    target.songs = uniqueSongs([...target.songs, ...extra]);
    target.trackCount = target.songs.length;
    songs += target.songs.length - before;
  };
  for (const p of incoming) {
    const mine = next.find((x) => x.id === p.id);
    if (mine) merge(mine, p.songs);
    else {
      next.push({ ...p, trackCount: p.songs.length });
      if (p.id !== FAVORITES_ID) added++;
      songs += p.songs.length;
    }
  }
  if (favorites.length) {
    let fav = next.find((x) => x.id === FAVORITES_ID);
    if (!fav) {
      fav = favoriteCollection([]);
      next.push(fav);
    }
    merge(fav, favorites);
  }
  commit(next);
  return { playlists: added, songs };
}
export function syncDevice(): string | undefined {
  return backendDevice;
}
export function pendingLibraryChanges(): Batch[] {
  return [...pending];
}
function sameSongMeta(a: Song, b: Song): boolean {
  return (
    a.id === b.id &&
    (a.source || "netease") === (b.source || "netease") &&
    a.name === b.name &&
    a.artist === b.artist &&
    a.album === b.album &&
    a.cover === b.cover &&
    a.duration === b.duration &&
    a.fee === b.fee &&
    a.mid === b.mid &&
    a.albumId === b.albumId &&
    a.albumMid === b.albumMid &&
    a.quality === b.quality &&
    a.gain === b.gain
  );
}
function samePlaylists(a: SavedPlaylist[], b: SavedPlaylist[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i],
      y = b[i];
    if (
      x.id !== y.id ||
      x.name !== y.name ||
      x.cover !== y.cover ||
      x.trackCount !== y.trackCount ||
      x.songs.length !== y.songs.length
    )
      return false;
    for (let j = 0; j < x.songs.length; j++) {
      if (!sameSongMeta(x.songs[j], y.songs[j])) return false;
    }
  }
  return true;
}
export function acceptSyncLibrary(
  playlists: SavedPlaylist[],
  ack: string[],
  device: string,
): boolean {
  if (
    !Array.isArray(playlists) ||
    !playlists.every(
      (p) =>
        p.internal === true &&
        Number.isSafeInteger(p.id) &&
        p.id > 0 &&
        typeof p.name === "string" &&
        Array.isArray(p.songs) &&
        p.songs.every(validSong),
    )
  )
    throw new Error("同步歌单数据无效");
  const confirmed = new Set(ack);
  const remaining = pending.filter((b) => !confirmed.has(b.id));
  // An edit made while IPC was in flight must be acknowledged in a later pass
  // before replacing the UI snapshot with the merged native state.
  const next = remaining.length ? internal : playlists;
  const changed = !samePlaylists(next, internal);
  const outboxChanged = remaining.length !== pending.length;
  if (changed || outboxChanged || device !== backendDevice) {
    persist(next, remaining, device);
  }
  backendDevice = device;
  pending = remaining;
  internal = next;
  return changed;
}
function newPlaylistId(): number {
  const random = crypto.getRandomValues(new Uint32Array(2));
  let id = (random[0] & 0x1fffff) * 0x100000000 + random[1];
  if (!id) id = 1;
  while (id === FAVORITES_ID || internal.some((p) => p.id === id))
    id = id >= FAVORITES_ID - 1 ? 1 : id + 1;
  return id;
}
/** A platform playlist copied into a local, freely editable one. */
export function copyToInternal(name: string, songs: Song[]): Playlist {
  const kept = uniqueSongs(songs.filter(validSong));
  if (!kept.length) throw new Error("歌单里没有可复制的歌曲");
  const playlist: SavedPlaylist = {
    internal: true,
    id: newPlaylistId(),
    name: name.slice(0, 60) || "复制的歌单",
    cover: "",
    creator: "本机",
    owned: true,
    trackCount: kept.length,
    songs: kept,
  };
  commit([...internal, playlist]);
  const { songs: _songs, ...listed } = playlist;
  return { ...listed, cover: kept[0]?.cover || "" };
}
// Cover choices for playlists kept on this machine: the first song's cover
// (default), a 2×2 grid of the first four, or a picture of the user's own.
// Kept per device, outside the synced library.
type CoverChoice = { mode: "first" | "grid" | "image"; image?: string };
const COVERS = "ting.playlist-covers";
let covers: Record<string, CoverChoice> = read(COVERS, {});
export function coverChoice(id: number): CoverChoice {
  const c = covers[String(id)];
  return c && ["first", "grid", "image"].includes(c.mode)
    ? c
    : { mode: "first" };
}
export function setCoverChoice(id: number, choice: CoverChoice) {
  const next = { ...covers };
  if (choice.mode === "first") delete next[String(id)];
  else next[String(id)] = choice;
  // Written first, applied after: a full disk leaves the old cover showing.
  try {
    localStorage.setItem(COVERS, JSON.stringify(next));
  } catch {
    throw new Error("本机存储空间不足，封面未保存");
  }
  covers = next;
  // Covers are this device's own; the synced library does not change.
  window.dispatchEvent(new Event("ting:covers"));
}
/** What a playlist card shows: one picture, or up to four for a grid. */
export function playlistArt(p: Playlist): string[] {
  if (!p.internal) return p.cover ? [p.cover] : [];
  const choice = coverChoice(p.id);
  if (choice.mode === "image" && choice.image) return [choice.image];
  const found = internal.find((x) => x.id === p.id);
  const pictures = [
    ...new Set(
      [...(found?.songs || []), ...localMembers(p.id)]
        .map((s) => s.cover)
        .filter(Boolean),
    ),
  ];
  return choice.mode === "grid" && pictures.length >= 4
    ? pictures.slice(0, 4)
    : pictures.slice(0, 1);
}
/** A picked image, squared and shrunk so it stays small in storage. */
export function shrinkImage(file: File, size = 320): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const side = Math.min(image.width, image.height);
      canvas
        .getContext("2d")!
        .drawImage(
          image,
          (image.width - side) / 2,
          (image.height - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size,
        );
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("无法读取这张图片"));
    };
    image.src = url;
  });
}
export function internalPlaylists(): Playlist[] {
  return internal
    .filter((p) => p.id !== FAVORITES_ID)
    .map(({ songs, ...p }) => {
      const locals = localMembers(p.id);
      return {
        ...p,
        trackCount: songs.length + locals.length,
        cover: songs[0]?.cover || locals[0]?.cover || "",
      };
    });
}
export function internalSongs(p: Playlist): Song[] {
  const found = internal.find((x) => x.id === p.id);
  if (!found) throw new Error("本机歌单已不存在");
  return [...found.songs, ...localMembers(p.id)];
}
function updateInternal(
  p: Playlist,
  update: (x: SavedPlaylist) => SavedPlaylist,
) {
  if (!internal.some((x) => x.id === p.id)) throw new Error("本机歌单已不存在");
  commit(internal.map((x) => (x.id === p.id ? update(x) : x)));
}
type Recent = { account: string; at: number; playlist: Playlist };
const recentData = read<unknown>("ting.playlist-recent", []);
let recents: Recent[] = Array.isArray(recentData)
  ? recentData.filter(
      (r) =>
        r &&
        typeof r.account === "string" &&
        Number.isFinite(r.at) &&
        r.playlist &&
        Number.isSafeInteger(r.playlist.id) &&
        typeof r.playlist.name === "string" &&
        typeof r.playlist.creator === "string" &&
        typeof r.playlist.cover === "string" &&
        (!r.playlist.source || ["qq", "netease"].includes(r.playlist.source)),
    )
  : [];
export function rememberPlaylist(p: Playlist, account: string) {
  if (!p.internal && !account) return;
  const {
    id,
    name,
    source,
    internal,
    dirid,
    cover,
    trackCount,
    creator,
    owned,
  } = p;
  const item = {
    account: p.internal ? "local" : account,
    at: Date.now(),
    playlist: {
      id,
      name,
      source,
      internal,
      dirid,
      cover,
      trackCount,
      creator,
      owned,
    },
  };
  const next = [
    item,
    ...recents.filter(
      (r) =>
        !(
          r.account === item.account &&
          playlistKey(r.playlist) === playlistKey(p)
        ),
    ),
  ].slice(0, 100);
  localStorage.setItem("ting.playlist-recent", JSON.stringify(next));
  recents = next;
}
export function recentPlaylists(
  available: Playlist[],
  account: (source: Source) => string,
): Playlist[] {
  const known = new Map(available.map((p) => [playlistKey(p), p]));
  return recents
    .filter((r) =>
      r.playlist.internal
        ? known.has(playlistKey(r.playlist))
        : !!account(r.playlist.source || "netease") &&
          account(r.playlist.source || "netease") === r.account,
    )
    .sort((a, b) => b.at - a.at)
    .map((r) => known.get(playlistKey(r.playlist)) || r.playlist);
}
export function sortPlaylists(
  items: Playlist[],
  account: (source: Source) => string,
): Playlist[] {
  const ranks = new Map(
    recents
      .filter(
        (r) =>
          r.playlist.internal ||
          r.account === account(r.playlist.source || "netease"),
      )
      .map((r) => [playlistKey(r.playlist), r.at]),
  );
  return [...items].sort(
    (a, b) =>
      (ranks.get(playlistKey(b)) || 0) - (ranks.get(playlistKey(a)) || 0),
  );
}
function orderKey(p: Playlist, account: string) {
  return `ting.playlist-order:${account}:${playlistKey(p)}`;
}
export function localOrder(p: Playlist, account: string): string[] {
  const v = read<unknown>(orderKey(p, account), []);
  return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
}
export function applyOrder(songs: Song[], order: string[]): Song[] {
  const ranks = new Map(order.map((id, i) => [id, i]));
  return [...songs].sort(
    (a, b) =>
      (ranks.get(songKey(a)) ?? Infinity) - (ranks.get(songKey(b)) ?? Infinity),
  );
}
function move(songs: Song[], song: Song, action: string): Song[] {
  const next = [...songs],
    from = next.findIndex((s) => songKey(s) === songKey(song));
  if (from < 0) throw new Error("歌曲已不在歌单中，请刷新");
  const to =
    action === "top"
      ? 0
      : action === "bottom"
        ? next.length - 1
        : action === "up"
          ? Math.max(0, from - 1)
          : Math.min(next.length - 1, from + 1);
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
export { esc } from "./esc";
import { esc } from "./esc";
type Options = {
  cloud: <T>(
    command: string,
    args?: Record<string, unknown>,
    source?: Source,
  ) => Promise<T>;
  sources: () => Source[];
  account: (source: Source) => string;
  changed: (p?: Playlist) => Promise<void>;
  toast: (message: string) => void;
  selected: () => Playlist | undefined;
  /** Puts a song straight after the playing one. */
  playNext?: (song: Song) => void;
  /** Starts playing (or toggles pause on) the target song immediately. */
  playNow?: (song: Song) => void;
  /** Whether the target song is currently actively playing. */
  isPlayingSong?: (song: Song) => boolean;
  /** Appends a song to the end of the playback queue. */
  enqueue?: (song: Song) => void;
  /** Checks / toggles local favorite state for a song. */
  isFavorite?: (song: Song) => boolean;
  toggleFavorite?: (song: Song) => void;
  /** Removes a song from the playback queue when browsing the queue view. */
  inQueue?: () => boolean;
  removeFromQueue?: (song: Song) => void;
  /** Queues a song for download (desktop and phones, not the browser). */
  download?: (song: Song) => void;
  /** Opens the artist (by credit index) or album page of a song. */
  browse?: (song: Song, target: { artist: number } | "album") => void;
};
export function setupLibrary(o: Options) {
  const dialog = document.createElement("dialog");
  dialog.id = "library-dialog";
  dialog.setAttribute("aria-labelledby", "library-title");
  document.body.append(dialog);
  let generation = 0,
    working = false;
  const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
    dialog.querySelector<T>(selector)!;
  const close = () => {
    if (!working) {
      generation++;
      closeDialog(dialog);
    }
  };
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
  function screen(title: string, body: string) {
    generation++;
    working = false;
    const changingScreen = dialog.open && dialog.dataset.motion !== "closing";
    dialog.innerHTML = `<button class="dialog-close icon-button" id="library-close" aria-label="关闭歌单操作">×</button><div id="library-screen"><h2 id="library-title" tabindex="-1">${esc(title)}</h2>${body}<p id="library-error" role="alert" hidden></p></div>`;
    q("#library-close").onclick = close;
    openDialog(dialog);
    if (changingScreen) {
      // Every step of the wizard goes deeper, never back, so the new screen
      // always comes from the right; the dialog itself owns the vertical axis.
      animateContent(q("#library-screen"), {
        axis: "x",
        direction: 1,
        distance: MOTION.dLateral,
        duration: MOTION.t3,
        from: 0,
        easing: MOTION.move,
      });
      q("#library-title").focus({ preventScroll: true });
    }
  }
  function error(e: unknown) {
    q("#library-error").hidden = false;
    q("#library-error").textContent = String(e);
    animateContent(q("#library-error"), { distance: 3, duration: 160 });
  }
  async function write(fn: () => Promise<void>, message: string, p?: Playlist) {
    if (working) return;
    working = true;
    generation++;
    q("#library-error").hidden = true;
    const buttons = [...dialog.querySelectorAll<HTMLButtonElement>("button")];
    const states = buttons.map((b) => b.disabled);
    buttons.forEach((b) => (b.disabled = true));
    const status = document.createElement("p");
    status.className = "summary";
    status.textContent = "正在保存…";
    dialog.append(status);
    try {
      await fn();
      working = false;
      close();
      o.toast(message);
      await o.changed(p);
    } catch (e) {
      working = false;
      status.remove();
      buttons.forEach((b, i) => (b.disabled = states[i]));
      error(e);
    }
  }
  /** Runs an instant playlist mutation (e.g. reorder from desktop context menu) without opening a modal. */
  async function runDirect(
    fn: () => Promise<void>,
    message: string,
    p?: Playlist,
  ) {
    if (working) return;
    working = true;
    try {
      await fn();
      working = false;
      o.toast(message);
      await o.changed(p);
    } catch (e) {
      working = false;
      o.toast(e instanceof Error ? e.message : String(e));
    }
  }
  async function allTracks(p: Playlist) {
    const songs: Song[] = [];
    let offset = 0,
      total = Infinity;
    while (offset < total) {
      const page = await o.cloud<Page>(
        "playlist_tracks",
        { id: p.id, dirid: p.dirid, offset },
        p.source,
      );
      songs.push(...page.songs);
      total = page.total;
      if (page.nextOffset <= offset && page.nextOffset < total)
        throw new Error("歌单未完整加载，未保存排序，请重试");
      offset = page.nextOffset;
    }
    return uniqueSongs(songs) as Song[];
  }
  async function edit(p: Playlist, song: Song, action: string) {
    if (!p.owned) throw new Error("只能修改自己创建的歌单");
    if (p.internal) {
      if (isLocalSong(song)) {
        // Local files keep their own order after the synced songs.
        if (!internal.some((x) => x.id === p.id))
          throw new Error("本机歌单已不存在");
        const current = localMembers(p.id);
        setLocalMembers(
          p.id,
          action === "add"
            ? uniqueSongs([...current, song])
            : action === "remove"
              ? current.filter((s) => songKey(s) !== songKey(song))
              : move(current, song, action),
        );
        window.dispatchEvent(new Event("ting:library-change"));
        return;
      }
      updateInternal(p, (x) => ({
        ...x,
        songs:
          action === "add"
            ? uniqueSongs([...x.songs, song])
            : action === "remove"
              ? x.songs.filter((s) => songKey(s) !== songKey(song))
              : move(x.songs, song, action),
      }));
      return;
    }
    if (p.source === "qq" && !["add", "remove"].includes(action)) {
      const account = o.account("qq");
      if (!account) throw new Error("请先登录 QQ 音乐");
      const songs = applyOrder(await allTracks(p), localOrder(p, account));
      if (account !== o.account("qq"))
        throw new Error("账号已变化，请重新操作");
      localStorage.setItem(
        orderKey(p, account),
        JSON.stringify(move(songs, song, action).map(songKey)),
      );
      return;
    }
    if ((song.source || "netease") !== (p.source || "netease"))
      throw new Error("请先选择目标平台的歌曲版本");
    await o.cloud(
      "playlist_edit",
      { id: p.id, dirid: p.dirid, trackId: song.id, action },
      p.source,
    );
  }
  function create(song?: Song) {
    screen(
      "新建本机歌单",
      `<p class="summary">可混合收纳网易云和 QQ 歌曲。歌单离线保存在本机，可通过 iCloud 同步。在线歌曲仍需联网播放。</p><form id="playlist-name-form"><label for="playlist-name">歌单名称</label><input id="playlist-name" maxlength="60" required placeholder="给歌单起个名字"/><button class="primary" type="submit">${song ? "创建并加入" : "创建歌单"}</button></form>`,
    );
    q<HTMLFormElement>("#playlist-name-form").onsubmit = (e) => {
      e.preventDefault();
      const name = q<HTMLInputElement>("#playlist-name").value.trim();
      if (!name) return;
      void write(
        async () => {
          const id = newPlaylistId();
          commit([
            ...internal,
            {
              internal: true,
              id,
              name,
              cover: "",
              creator: "本机",
              owned: true,
              trackCount: song ? 1 : 0,
              songs: song && !isLocalSong(song) ? [song] : [],
            },
          ]);
          if (song && isLocalSong(song)) setLocalMembers(id, [song]);
        },
        song ? "已创建歌单并加入歌曲" : "已创建本机歌单",
      );
    };
    q("#playlist-name").focus();
  }
  function add(song: Song, p: Playlist) {
    void write(() => edit(p, song, "add"), `已加入「${p.name}」`, p);
  }
  async function matching(song: Song, p: Playlist) {
    const source = p.source || "netease";
    let candidates: Song[] = [],
      offset = 0,
      total = 0,
      chosen: Song | undefined;
    screen(
      `在${playlistLabel(p)}选择对应版本`,
      `<p class="summary">原曲：${esc(song.name)} · ${esc(song.artist)}<br>${esc(song.album)} · ${formatTime(song.duration / 1000)}<br>请核对歌手、专辑和时长，确认后加入「${esc(p.name)}」。</p><form id="match-form"><input id="match-query" aria-label="匹配歌曲关键词" maxlength="100" value="${esc(`${song.name} ${song.artist}`)}"/><button class="outline">搜索</button></form><div id="match-results"></div><button id="match-more" class="quiet" hidden>更多结果</button><button id="match-confirm" class="primary" disabled>确认版本并加入</button>`,
    );
    const token = generation;
    let request = 0;
    async function search(append = false) {
      const term = q<HTMLInputElement>("#match-query").value.trim();
      if (!term) return;
      const serial = ++request;
      q("#library-error").hidden = true;
      if (!append) {
        offset = 0;
        candidates = [];
        chosen = undefined;
        q<HTMLButtonElement>("#match-confirm").disabled = true;
        const results = q("#match-results");
        results.setAttribute("aria-busy", "true");
        // Keep the old results in place while looking up a replacement. Disable
        // them immediately so an old platform ID can never be confirmed.
        results
          .querySelectorAll<HTMLButtonElement>("button")
          .forEach((button) => {
            button.disabled = true;
          });
        if (!results.childElementCount) results.textContent = "正在查找…";
      }
      q<HTMLButtonElement>("#match-more").disabled = true;
      try {
        const data = await o.cloud<{ songs: Song[]; total: number }>(
          "search_songs",
          { query: term, offset },
          source,
        );
        if (token !== generation || serial !== request) return;
        candidates = uniqueSongs([
          ...candidates,
          ...data.songs.map((s) => ({ ...s, source })),
        ]);
        offset += data.songs.length;
        total = data.total;
        q("#match-results").innerHTML = candidates.length
          ? candidates
              .map(
                (s, i) =>
                  `<button class="match-choice" data-candidate="${i}" aria-pressed="false"><strong>${esc(s.name)}</strong><span>${esc(s.artist)} · ${formatTime(s.duration / 1000)}</span><small>${esc(s.album)}</small></button>`,
              )
              .join("")
          : '<p class="summary">未找到对应歌曲。可修改关键词，或保留在本机混合歌单中。</p>';
        q("#match-results").removeAttribute("aria-busy");
        animateContent(q("#match-results"), { distance: 5 });
        chosen = undefined;
        q<HTMLButtonElement>("#match-confirm").disabled = true;
        q("#match-more").hidden = offset >= total || !data.songs.length;
        q<HTMLButtonElement>("#match-more").disabled = false;
        dialog.querySelectorAll<HTMLButtonElement>("[data-candidate]").forEach(
          (button) =>
            (button.onclick = () => {
              chosen = candidates[Number(button.dataset.candidate)];
              dialog
                .querySelectorAll("[data-candidate]")
                .forEach((b) =>
                  b.setAttribute("aria-pressed", String(b === button)),
                );
              q<HTMLButtonElement>("#match-confirm").disabled = false;
            }),
        );
      } catch (e) {
        if (token === generation && serial === request) {
          q("#match-results").removeAttribute("aria-busy");
          error(e);
          q<HTMLButtonElement>("#match-more").disabled = false;
        }
      }
    }
    q<HTMLFormElement>("#match-form").onsubmit = (e) => {
      e.preventDefault();
      void search();
    };
    q("#match-more").onclick = () => void search(true);
    q("#match-confirm").onclick = () => {
      if (chosen) add(chosen, p);
    };
    void search();
  }
  async function choose(song: Song) {
    screen(
      "加入歌单",
      `<p class="summary">${esc(song.name)} · ${esc(song.artist)}<br>${isLocalSong(song) ? "本地音乐只能加入本机歌单。" : "跨平台加入时会先让你确认对应歌曲版本。"}</p><button id="create-and-add" class="outline">＋ 新建本机歌单并加入</button><div class="target-filters" role="group" aria-label="目标歌单平台"><button data-target-filter="netease">网易云</button><button data-target-filter="qq">QQ音乐</button><button data-target-filter="internal">本机</button></div><div id="playlist-targets"></div><p id="target-status" class="summary">正在读取你的歌单…</p>`,
    );
    q("#create-and-add").onclick = () => create(song);
    const token = generation;
    const targets: Playlist[] = [...internalPlaylists()];
    const errors: string[] = [];
    // A file on this machine can only live in a playlist kept on this machine.
    const localOnly = isLocalSong(song);
    let targetSource: string = localOnly
      ? "internal"
      : song.source || "netease";
    if (localOnly) q(".target-filters").hidden = true;
    function render(animate = false) {
      dialog
        .querySelectorAll<HTMLElement>("[data-target-filter]")
        .forEach((b) =>
          b.setAttribute(
            "aria-pressed",
            String(b.dataset.targetFilter === targetSource),
          ),
        );
      const markup = targets
        .map((p, i) => ({ p, i }))
        .filter(({ p }) =>
          targetSource === "internal"
            ? p.internal
            : !p.internal && (p.source || "netease") === targetSource,
        )
        .map(
          ({ p, i }) =>
            `<button class="playlist-target" data-target="${i}"><strong>${esc(p.name)}</strong><span>${playlistLabel(p)}</span></button>`,
        )
        .join("");
      const list = q("#playlist-targets");
      if (list.innerHTML === markup) return;
      list.innerHTML = markup;
      if (animate) animateContent(list, { distance: 5 });
      dialog.querySelectorAll<HTMLButtonElement>("[data-target]").forEach(
        (b) =>
          (b.onclick = () => {
            const p = targets[Number(b.dataset.target)];
            if (
              !p.internal &&
              (p.source || "netease") !== (song.source || "netease")
            )
              void matching(song, p);
            else add(song, p);
          }),
      );
    }
    dialog.querySelectorAll<HTMLButtonElement>("[data-target-filter]").forEach(
      (b) =>
        (b.onclick = () => {
          if (targetSource === b.dataset.targetFilter) return;
          targetSource = b.dataset.targetFilter!;
          render(true);
        }),
    );
    render();
    await Promise.all(
      o.sources().map(async (source) => {
        let offset = 0,
          more = true;
        const account = o.account(source);
        try {
          while (more) {
            const data = await o.cloud<{
              playlists: Playlist[];
              more: boolean;
              nextOffset?: number;
            }>("my_playlists", { offset }, source);
            if (token !== generation || account !== o.account(source)) return;
            targets.push(
              ...data.playlists
                .filter((p) => p.owned)
                .map((p) => ({ ...p, source })),
            );
            render();
            more = data.more;
            const next = data.nextOffset ?? offset + data.playlists.length;
            if (next <= offset && more)
              throw new Error("歌单未完整返回，请稍后重试");
            offset = next;
          }
        } catch (e) {
          errors.push(String(e));
        }
      }),
    );
    if (token !== generation) return;
    q("#target-status").textContent = errors.length
      ? errors.join("；")
      : targets.length
        ? "仅显示自己创建的歌单。"
        : "暂无可编辑歌单，可新建本机歌单或先登录账号。";
  }
  function confirmForget(song: Song, p: Playlist | undefined) {
    screen(
      "移除本地音乐",
      `<p class="summary">将「${esc(song.name)}」从本地音乐库和所有本机歌单中移除。文件本身不会被删除。</p><button id="confirm-forget" class="primary">确认移除</button>`,
    );
    q("#confirm-forget").onclick = () =>
      void write(
        async () => {
          removeLocal(songKey(song));
          window.dispatchEvent(new Event("ting:library-change"));
        },
        "已从本地音乐库移除",
        p,
      );
  }
  function confirmRemove(song: Song, p: Playlist) {
    screen(
      "移除歌曲",
      `<p class="summary">将「${esc(song.name)}」从「${esc(p.name)}」移除${p.internal ? "" : "，同步到" + playlistLabel(p)}。当前播放队列不变。</p><button id="confirm-remove" class="primary">确认移除</button>`,
    );
    q("#confirm-remove").onclick = () =>
      void write(() => edit(p, song, "remove"), "已从歌单移除", p);
  }
  function songMenu(song: Song, anchor?: MenuAnchor) {
    const p = o.selected();
    const editable = !!p?.owned;
    const sourceText = isLocalSong(song)
      ? "本地音乐"
      : song.source === "qq"
        ? "QQ音乐"
        : "网易云";

    // Desktop: compact native floating context menu anchored right at the
    // mouse cursor (right-click) or trigger button (…), never a dimmed modal.
    if (!mobileDevice) {
      const items: ContextMenuItem[] = [
        { kind: "header", label: `${song.name} · ${sourceText}` },
      ];
      if (o.playNow && !song.missing) {
        const playingThis = !!o.isPlayingSong?.(song);
        items.push({
          kind: "action",
          id: "song-play",
          label: playingThis ? "暂停播放" : "立即播放",
          iconName: playingThis ? "Pause" : "Play",
          onSelect: () => o.playNow?.(song),
        });
      }
      if (o.playNext && !song.missing) {
        items.push({
          kind: "action",
          id: "song-next",
          label: "下一首播放",
          iconName: "ListStart",
          onSelect: () => o.playNext?.(song),
        });
      }
      if (o.enqueue && !song.missing && !o.inQueue?.()) {
        items.push({
          kind: "action",
          id: "song-enqueue",
          label: "加入播放队列",
          iconName: "ListPlus",
          onSelect: () => o.enqueue?.(song),
        });
      }
      if (o.toggleFavorite) {
        const fav = !!o.isFavorite?.(song);
        items.push({
          kind: "action",
          id: "song-fav",
          label: fav ? "取消收藏" : "收藏",
          iconName: "Heart",
          checked: fav,
          onSelect: () => o.toggleFavorite?.(song),
        });
      }

      items.push({ kind: "separator" });
      items.push({
        kind: "action",
        id: "song-add",
        label: "加入歌单…",
        iconName: "Library",
        onSelect: () => void choose(song),
      });
      if (o.download && !isLocalSong(song) && !song.localUrl) {
        items.push({
          kind: "action",
          id: "song-download",
          label: "下载到本机",
          iconName: "Download",
          onSelect: () => o.download?.(song),
        });
      }

      if (o.browse && !song.localUrl?.startsWith("blob:")) {
        const artists = songArtists(song).slice(0, 3);
        if (artists.length || song.album) {
          items.push({ kind: "separator" });
          artists.forEach((a, i) => {
            items.push({
              kind: "action",
              label: `歌手 · ${a.name}`,
              iconName: "UserRound",
              attrs: { "data-browse": String(i) },
              onSelect: () => o.browse?.(song, { artist: i }),
            });
          });
          if (song.album) {
            items.push({
              kind: "action",
              label: `专辑 · ${song.album}`,
              iconName: "Disc3",
              attrs: { "data-browse": "album" },
              onSelect: () => o.browse?.(song, "album"),
            });
          }
        }
      }

      const hasManage =
        editable ||
        (!!o.inQueue?.() && !!o.removeFromQueue) ||
        isLocalSong(song);
      if (hasManage) {
        items.push({ kind: "separator" });
        if (editable) {
          const orderNote =
            p!.source === "qq" && !p!.internal
              ? "调整顺序 · 仅本机"
              : p!.internal
                ? "调整顺序 · 本机歌单"
                : "调整顺序 · 同步网易云";
          const moveMsg =
            p!.source === "qq" && !p!.internal
              ? "已保存本机顺序"
              : "已调整歌单顺序";
          items.push({
            kind: "inline-group",
            caption: orderNote,
            items: [
              ["up", "上移"],
              ["down", "下移"],
              ["top", "置顶"],
              ["bottom", "置底"],
            ].map(([action, label]) => ({
              label,
              attrs: { "data-move": action },
              onSelect: () =>
                void runDirect(() => edit(p!, song, action), moveMsg, p),
            })),
          });
          items.push({
            kind: "action",
            id: "song-remove",
            label: "从此歌单移除…",
            iconName: "Trash2",
            danger: true,
            onSelect: () => confirmRemove(song, p!),
          });
        }
        if (o.inQueue?.() && o.removeFromQueue) {
          items.push({
            kind: "action",
            id: "song-queue-remove",
            label: "从队列移除",
            iconName: "Trash2",
            danger: true,
            onSelect: () => o.removeFromQueue?.(song),
          });
        }
        if (isLocalSong(song)) {
          items.push({
            kind: "action",
            id: "song-forget",
            label: "从本地音乐库移除…",
            iconName: "Trash2",
            danger: true,
            onSelect: () => confirmForget(song, p),
          });
        }
      }

      openContextMenu(
        anchor ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 },
        items,
        `${song.name} 快捷操作`,
      );
      return;
    }

    // Mobile: native iOS bottom Action Sheet with swipe-down dismissal.
    screen(
      song.name,
      `<p class="summary">${esc(song.artist)} · ${sourceText}</p><div class="library-actions"><button id="song-add" class="outline">加入歌单…</button>${o.playNext && !song.missing ? '<button id="song-next" class="outline">下一首播放</button>' : ""}${o.download && !isLocalSong(song) && !song.localUrl ? '<button id="song-download" class="outline">下载到本机</button>' : ""}${
        o.browse && !song.localUrl?.startsWith("blob:")
          ? `<div class="browse-actions">${songArtists(song)
              .map((a) => a.name)
              .slice(0, 4)
              .map(
                (name, i) =>
                  `<button class="outline" data-browse="${i}">歌手 · ${esc(name)}</button>`,
              )
              .join(
                "",
              )}${song.album ? `<button class="outline" data-browse="album">专辑 · ${esc(song.album)}</button>` : ""}</div>`
          : ""
      }${isLocalSong(song) ? '<button id="song-forget" class="outline">从本地音乐库移除…</button>' : ""}${
        editable
          ? `<button id="song-remove" class="outline">从此歌单移除…</button><p class="summary">调整顺序${p!.source === "qq" && !p!.internal ? " · 仅本机，重开后保留" : p!.internal ? " · 保存在本机" : " · 同步到网易云"}</p><div class="move-actions">${[
              ["up", "上移"],
              ["down", "下移"],
              ["top", "置顶"],
              ["bottom", "置底"],
            ]
              .map(
                ([action, label]) =>
                  `<button class="outline" data-move="${action}">${label}</button>`,
              )
              .join("")}</div>`
          : ""
      }</div>`,
    );
    q("#song-add").onclick = () => void choose(song);
    dialog
      .querySelector<HTMLButtonElement>("#song-next")
      ?.addEventListener("click", () => {
        close();
        o.playNext?.(song);
      });
    dialog
      .querySelector<HTMLButtonElement>("#song-download")
      ?.addEventListener("click", () => {
        close();
        o.download?.(song);
      });
    dialog.querySelectorAll<HTMLButtonElement>("[data-browse]").forEach(
      (b) =>
        (b.onclick = () => {
          const target = b.dataset.browse!;
          close();
          o.browse?.(
            song,
            target === "album" ? "album" : { artist: Number(target) },
          );
        }),
    );
    if (isLocalSong(song))
      q("#song-forget").onclick = () => confirmForget(song, p);
    if (editable) {
      q("#song-remove").onclick = () => confirmRemove(song, p!);
      dialog
        .querySelectorAll<HTMLButtonElement>("[data-move]")
        .forEach(
          (b) =>
            (b.onclick = () =>
              void write(
                () => edit(p!, song, b.dataset.move!),
                p!.source === "qq" && !p!.internal
                  ? "已保存本机顺序"
                  : "已调整歌单顺序",
                p,
              )),
        );
    }
  }
  function manage(p: Playlist) {
    screen(
      "管理歌单",
      `<p class="summary">${esc(p.name)} · ${playlistLabel(p)}<br>歌曲的加入、移除、排序可从每首歌右侧的“…”操作。</p>${
        p.internal
          ? `<form id="rename-form"><label for="playlist-name">歌单名称</label><input id="playlist-name" maxlength="60" value="${esc(p.name)}" required/><button class="outline">保存名称</button></form><div class="cover-choice"><span>封面</span><div class="chip-grid" role="group" aria-label="歌单封面">${[
              ["first", "第一首"],
              ["grid", "四宫格"],
              ["image", "选择图片…"],
            ]
              .map(
                ([mode, label]) =>
                  `<button data-cover="${mode}" aria-pressed="${coverChoice(p.id).mode === mode}">${label}</button>`,
              )
              .join(
                "",
              )}</div><input id="cover-file" type="file" accept="image/*" hidden/></div><button id="delete-playlist" class="quiet">删除本机歌单…</button>`
          : p.source === "qq"
            ? '<p class="summary">增删歌曲同步到 QQ；排序只保存在本机。</p><button id="reset-order" class="outline">恢复 QQ 原始顺序</button>'
            : '<p class="summary">增删歌曲和排序同步到网易云。</p>'
      }`,
    );
    if (p.internal) {
      const file = q<HTMLInputElement>("#cover-file");
      dialog.querySelectorAll<HTMLButtonElement>("[data-cover]").forEach(
        (b) =>
          (b.onclick = () => {
            const mode = b.dataset.cover as CoverChoice["mode"];
            if (mode === "image") return file.click();
            try {
              setCoverChoice(p.id, { mode });
            } catch (e) {
              return o.toast(e instanceof Error ? e.message : String(e));
            }
            dialog
              .querySelectorAll("[data-cover]")
              .forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
            if (mode === "grid" && playlistArt(p).length < 4)
              o.toast("歌单里有 4 首带封面的歌曲后显示四宫格");
          }),
      );
      file.onchange = async () => {
        const picked = file.files?.[0];
        if (!picked) return;
        try {
          setCoverChoice(p.id, {
            mode: "image",
            image: await shrinkImage(picked),
          });
          dialog
            .querySelectorAll("[data-cover]")
            .forEach((x) =>
              x.setAttribute(
                "aria-pressed",
                String(x.getAttribute("data-cover") === "image"),
              ),
            );
          o.toast("已更换歌单封面");
        } catch (e) {
          o.toast(e instanceof Error ? e.message : String(e));
        }
      };
      q<HTMLFormElement>("#rename-form").onsubmit = (e) => {
        e.preventDefault();
        const name = q<HTMLInputElement>("#playlist-name").value.trim();
        if (name)
          void write(
            async () => updateInternal(p, (x) => ({ ...x, name })),
            "已更新名称",
            p,
          );
      };
      q("#delete-playlist").onclick = () => {
        screen(
          "删除本机歌单",
          `<p class="summary">确定删除「${esc(p.name)}」？只删除本机歌单，平台歌曲不受影响。</p><button id="confirm-delete" class="primary">确认删除歌单</button>`,
        );
        q("#confirm-delete").onclick = () =>
          void write(
            async () => {
              commit(internal.filter((x) => x.id !== p.id));
              dropLocalMembers(p.id);
              if (coverChoice(p.id).mode !== "first")
                setCoverChoice(p.id, { mode: "first" });
            },
            "已删除本机歌单",
            p,
          );
      };
    } else if (p.source === "qq") {
      q("#reset-order").onclick = () =>
        void write(
          async () => localStorage.removeItem(orderKey(p, o.account("qq"))),
          "已恢复 QQ 原始顺序",
          p,
        );
    }
  }
  /** Adds many songs at once; returns how many a platform playlist refused. */
  async function addMany(songs: Song[], p: Playlist) {
    if (p.internal) {
      const online = songs.filter((s) => !isLocalSong(s) && validSong(s));
      const files = songs.filter(isLocalSong);
      if (online.length)
        updateInternal(p, (x) => ({
          ...x,
          songs: uniqueSongs([...x.songs, ...online]),
        }));
      if (files.length)
        setLocalMembers(p.id, uniqueSongs([...localMembers(p.id), ...files]));
      window.dispatchEvent(new Event("ting:library-change"));
      return 0;
    }
    // A platform playlist takes only that platform's songs; versions on the
    // other platform need the per-song matching the single-song flow offers.
    const same = songs.filter(
      (s) =>
        !isLocalSong(s) &&
        !s.localUrl &&
        (s.source || "netease") === (p.source || "netease"),
    );
    for (const song of same) await edit(p, song, "add");
    return songs.length - same.length;
  }
  /** "加入歌单" for a multi-selection. */
  async function chooseMany(songs: Song[]) {
    const hasLocal = songs.some(isLocalSong);
    screen(
      `把 ${songs.length} 首加入歌单`,
      `<p class="summary">${hasLocal ? "本地音乐只能加入本机歌单；" : ""}加入网易云或 QQ 歌单时，只加入该平台的歌曲。</p><div class="target-filters" role="group" aria-label="目标歌单平台"><button data-target-filter="internal">本机</button><button data-target-filter="netease">网易云</button><button data-target-filter="qq">QQ音乐</button></div><div id="playlist-targets"></div><p id="target-status" class="summary">正在读取你的歌单…</p>`,
    );
    const token = generation;
    const targets: Playlist[] = [...internalPlaylists()];
    let targetSource = "internal";
    function render() {
      dialog
        .querySelectorAll<HTMLElement>("[data-target-filter]")
        .forEach((b) =>
          b.setAttribute(
            "aria-pressed",
            String(b.dataset.targetFilter === targetSource),
          ),
        );
      q("#playlist-targets").innerHTML = targets
        .map((p, i) => ({ p, i }))
        .filter(({ p }) =>
          targetSource === "internal"
            ? p.internal
            : !p.internal && (p.source || "netease") === targetSource,
        )
        .map(
          ({ p, i }) =>
            `<button class="playlist-target" data-target="${i}"><strong>${esc(p.name)}</strong><span>${playlistLabel(p)}</span></button>`,
        )
        .join("");
      dialog.querySelectorAll<HTMLButtonElement>("[data-target]").forEach(
        (b) =>
          (b.onclick = () => {
            const p = targets[Number(b.dataset.target)];
            let skipped = 0;
            void write(
              async () => {
                skipped = await addMany(songs, p);
              },
              `已加入「${p.name}」`,
              p,
            ).then(() => {
              if (skipped)
                o.toast(
                  `已加入「${p.name}」，${skipped} 首来自其他平台或本机的歌曲未加入`,
                );
            });
          }),
      );
    }
    dialog.querySelectorAll<HTMLButtonElement>("[data-target-filter]").forEach(
      (b) =>
        (b.onclick = () => {
          targetSource = b.dataset.targetFilter!;
          render();
        }),
    );
    render();
    const errors: string[] = [];
    await Promise.all(
      o.sources().map(async (source) => {
        try {
          let offset = 0,
            more = true;
          while (more) {
            const data = await o.cloud<{
              playlists: Playlist[];
              more: boolean;
              nextOffset?: number;
            }>("my_playlists", { offset }, source);
            if (token !== generation) return;
            targets.push(
              ...data.playlists
                .filter((p) => p.owned)
                .map((p) => ({ ...p, source })),
            );
            render();
            more = data.more;
            const next = data.nextOffset ?? offset + data.playlists.length;
            if (next <= offset && more) break;
            offset = next;
          }
        } catch (e) {
          errors.push(String(e));
        }
      }),
    );
    if (token !== generation) return;
    q("#target-status").textContent = errors.length
      ? errors.join("；")
      : "仅显示自己创建的歌单。";
  }
  return { create: () => create(), songMenu, manage, chooseMany };
}
