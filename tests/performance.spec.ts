import { test, expect, type Page } from "@playwright/test";

const SAMPLE_COVER =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#2d6a8e"/><circle cx="64" cy="64" r="32" fill="#e6a96b"/></svg>`,
  );

const SAMPLE_LRC = [
  "[00:00.00]第一句歌词",
  "[00:02.00]第二句歌词",
  "[00:04.00]第三句歌词",
  "[00:06.00]第四句歌词",
].join("\n");

function silentWav(seconds = 12) {
  const rate = 8000;
  const wav = Buffer.alloc(44 + rate * seconds * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  return wav;
}

async function setupPerfFixture(
  page: Page,
  options: {
    songCount?: number;
    cdnCovers?: boolean;
    delayNativeMediaMs?: number;
    syncPlaylists?: unknown[];
    initialView?: string;
    seedFavorites?: number;
  } = {},
) {
  const {
    songCount = 24,
    cdnCovers = false,
    delayNativeMediaMs = 0,
    syncPlaylists,
    initialView,
    seedFavorites = 0,
  } = options;
  await page.route("**/__perf-audio.wav", (route) =>
    route.fulfill({
      status: 200,
      contentType: "audio/wav",
      body: silentWav(12),
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  if (cdnCovers) {
    await page.route(
      /^https:\/\/(p1\.music\.126\.net|y\.gtimg\.cn)\//,
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "image/svg+xml",
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#4682b4"/></svg>`,
        }),
    );
  }

  await page.addInitScript(
    ({
      cover,
      lyric,
      count,
      useCdn,
      delayNative,
      syncList,
      view,
      favCount,
    }) => {
      const w = window as any;
      Object.defineProperty(window, "isTauri", { value: true });
      w.__perf = {
        emitted: [] as string[],
        invoked: [] as string[],
        storageWrites: {} as Record<string, number>,
      };

      const origSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key: string, value: string) {
        w.__perf.storageWrites[key] = (w.__perf.storageWrites[key] || 0) + 1;
        return origSetItem.call(this, key, value);
      };

      if (favCount > 0) {
        const favs = Array.from({ length: favCount }, (_, i) => ({
          id: i + 1,
          source: i % 2 === 0 ? "netease" : "qq",
          name: `收藏长列表歌曲 ${String(i + 1).padStart(4, "0")}`,
          artist: i % 5 === 0 ? "ChiliChill" : `独立音乐人 ${i % 40}`,
          album: `专辑 ${Math.floor(i / 10) + 1}`,
          cover: useCdn
            ? i % 2 === 0
              ? `https://p1.music.126.net/hash-${i}/cover.jpg`
              : `https://y.gtimg.cn/music/photo_new/T002R300x300M000alb${i}.jpg`
            : cover,
          duration: 180000 + (i % 60) * 1000,
          fee: 0,
        }));
        origSetItem.call(localStorage, "ting.favorites", JSON.stringify(favs));
      }
      if (view) {
        origSetItem.call(
          localStorage,
          "ting.session",
          JSON.stringify({ v: 1, view, query: "ChiliChill", queue: [] }),
        );
      }

      const songs = Array.from({ length: count }, (_, i) => ({
        id: i + 1,
        source: i % 2 === 0 ? "netease" : "qq",
        name: `性能测试曲目 ${i + 1}`,
        artist: i % 2 === 0 ? "ChiliChill" : "声音玩具",
        album: `性能专辑 ${Math.floor(i / 4) + 1}`,
        cover: useCdn
          ? i % 2 === 0
            ? `https://p1.music.126.net/hash-${i}/cover.jpg`
            : `https://y.gtimg.cn/music/photo_new/T002R300x300M000alb${i}.jpg`
          : cover,
        duration: 210000,
        fee: 0,
      }));

      if (delayNative > 0) {
        Object.defineProperty(navigator, "mediaSession", {
          configurable: true,
          value: undefined,
        });
      }

      w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      w.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: async (cmd: string, args: any = {}) => {
          w.__perf.invoked.push(cmd);
          if (cmd === "plugin:event|emit") {
            w.__perf.emitted.push(args?.event || "");
            return 1;
          }
          if (cmd === "plugin:event|listen") return 1;
          if (cmd === "system_media_init") {
            if (delayNative > 0) {
              await new Promise((r) => setTimeout(r, delayNative));
            }
            return true;
          }
          if (cmd === "account_status") return null;
          if (cmd === "search_songs") return { songs, total: songs.length };
          if (cmd === "qq_search") return { songs: [], total: 0 };
          if (cmd === "catalog_search")
            return { artists: [], albums: [], playlists: [], total: 0 };
          if (cmd === "song_lyric" || cmd === "qq_lyric") return lyric;
          if (cmd === "song_url" || cmd === "qq_song_url") {
            return {
              url: "/__perf-audio.wav",
              trial: false,
              trialStart: 0,
              bitrate: 999000,
              level: "lossless",
              requestedLevel: "best",
              format: "flac",
            };
          }
          if (cmd === "sync_library") {
            return {
              device: "dev-perf-1",
              playlists: syncList ?? [],
              ack: [],
              connected: syncList !== undefined,
              folder: syncList !== undefined ? "Ting" : null,
              icloud: false,
              lastExchange: syncList !== undefined ? 1700000000 : null,
              pending: false,
              warning: null,
              provider: syncList !== undefined ? "webdav" : null,
              server: syncList !== undefined ? "dav.jianguoyun.com" : null,
              account: syncList !== undefined ? "me@example.com" : null,
            };
          }
          if (cmd === "local_restore") return [];
          if (cmd === "local_scan")
            return { folders: [], download_folder: null, tracks: [] };
          if (cmd === "tray_update") return null;
          return null;
        },
      };
    },
    {
      cover: SAMPLE_COVER,
      lyric: SAMPLE_LRC,
      count: songCount,
      useCdn: cdnCovers,
      delayNative: delayNativeMediaMs,
      syncList: syncPlaylists,
      view: initialView,
      favCount: seedFavorites,
    },
  );
}

test("stage eliminates expensive GPU blur filters, backdrop-filter scrolls, lyric reflow, and idle rAF loops", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await setupPerfFixture(page, { songCount: 30 });
  await page.goto("/");
  await expect(page.locator(".song-row")).toHaveCount(30);

  // Start playing and open lyrics panel.
  await page.locator(".song-row").first().dblclick();
  await expect(page.locator("body")).toHaveAttribute(
    "data-playback",
    "playing",
  );
  await page.locator("#lyrics-toggle").click();
  await expect(page.locator("#lyrics-panel")).toBeVisible();

  // Verify no blur() CSS filter on ambient orbs or bloom, and no backdrop-filter on sticky header or selection bar.
  const styles = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    main.classList.add("main-scrolled");
    const orbs = [...document.querySelectorAll(".ambient-orb")].map(
      (el) => getComputedStyle(el).filter,
    );
    const bloom = getComputedStyle(
      document.querySelector(".now-cover-bloom")!,
    ).filter;
    const sectionTop = getComputedStyle(
      document.querySelector("main > .section-top")!,
    ).backdropFilter;
    const selBar = getComputedStyle(
      document.querySelector("#selection-bar")!,
    ).backdropFilter;
    const lyricLines = [...document.querySelectorAll("#lyrics p[data-line]")];
    const normalWeight = lyricLines[1]
      ? getComputedStyle(lyricLines[1]).fontWeight
      : "";
    const currentLine = document.querySelector("#lyrics p[data-line].current");
    const currentWeight = currentLine
      ? getComputedStyle(currentLine).fontWeight
      : "";
    return {
      orbs,
      bloom,
      sectionTop,
      selBar,
      normalWeight,
      currentWeight,
    };
  });
  for (const filter of styles.orbs) {
    expect(filter).toBe("none");
  }
  expect(styles.bloom).toBe("none");
  expect(styles.sectionTop).toBe("none");
  expect(styles.selBar).toBe("none");
  if (styles.normalWeight && styles.currentWeight) {
    expect(styles.currentWeight).toBe(styles.normalWeight);
  }

  // Turn off ambient lighting while playing in square cover mode: rAF loop must become completely idle.
  await page.locator("#theme-button").click();
  await page.locator("#theme-ambient").uncheck();
  await page.locator("#theme-close").click();
  await expect(page.locator("html")).toHaveAttribute("data-ambient", "off");
  await page.waitForTimeout(150);

  const rafCount = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const orig = window.requestAnimationFrame.bind(window);
        let calls = 0;
        window.requestAnimationFrame = (cb: FrameRequestCallback) => {
          calls++;
          return orig(cb);
        };
        setTimeout(() => {
          window.requestAnimationFrame = orig;
          resolve(calls);
        }, 350);
      }),
  );
  expect(rafCount).toBe(0);

  // Verify no player-state IPC is emitted while mini player is closed.
  await page.waitForTimeout(850);
  const playerStateEmits = await page.evaluate(
    () =>
      (window as any).__perf.emitted.filter(
        (ev: string) => ev === "player-state",
      ).length,
  );
  expect(playerStateEmits).toBe(0);
});

test("virtualized 3000-track list bounds DOM nodes, scrolls smoothly, and supports filter/favorite/selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1360, height: 820 });
  await setupPerfFixture(page, {
    songCount: 10,
    cdnCovers: true,
    initialView: "favorites",
    seedFavorites: 3000,
  });
  await page.goto("/");

  // Restoring favorites skips default cold-start search_songs network call.
  await expect(page.locator("#section-title")).toContainText("收藏");
  await expect(page.locator("#songs")).toHaveAttribute("data-virtual", "1");
  const coldStartSearches = await page.evaluate(
    () =>
      (window as any).__perf.invoked.filter(
        (cmd: string) => cmd === "search_songs",
      ).length,
  );
  expect(coldStartSearches).toBe(0);

  // Mounted row count stays tightly bounded well under 60 for a 3,000-track list.
  const topMounted = await page.locator(".song-row").count();
  expect(topMounted).toBeGreaterThan(5);
  expect(topMounted).toBeLessThan(60);

  // Verify row thumbnails use sized CDN URLs (96x96 for NetEase, 150x150 for QQ).
  const coverSrcs = await page
    .locator(".song-row img")
    .evaluateAll((imgs) => imgs.map((i) => i.getAttribute("src") || ""));
  expect(coverSrcs.some((s) => s.includes("?param=96y96"))).toBe(true);
  expect(coverSrcs.some((s) => s.includes("T002R150x150M000"))).toBe(true);

  // Scroll to middle and bottom: mounted rows remain bounded and bottom items render accurately.
  await page.locator(".main-scroll").evaluate((el) => {
    el.scrollTop = Math.floor(el.scrollHeight * 0.5);
    el.dispatchEvent(new Event("scroll"));
  });
  await page.waitForTimeout(120);
  const midMounted = await page.locator(".song-row").count();
  expect(midMounted).toBeGreaterThan(5);
  expect(midMounted).toBeLessThan(60);

  await page.locator(".main-scroll").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    el.dispatchEvent(new Event("scroll"));
  });
  await page.waitForTimeout(120);
  await expect(page.locator(".song-row .song-title").last()).toContainText(
    "收藏长列表歌曲 3000",
  );
  const bottomMounted = await page.locator(".song-row").count();
  expect(bottomMounted).toBeLessThan(60);

  // Filter narrows 3,000 tracks cleanly and exits virtualization when filtered count <= 300.
  await page.locator("#list-filter").fill("收藏长列表歌曲 2999");
  await expect(page.locator(".song-row")).toHaveCount(1);
  await expect(page.locator(".song-row .song-title")).toContainText(
    "收藏长列表歌曲 2999",
  );
  await page.locator("#list-filter").fill("");
  await expect(page.locator("#songs")).toHaveAttribute("data-virtual", "1");

  // Multi-select toggling updates only targeted rows without blowing up DOM count.
  await page.locator("#select-mode").click();
  await page.locator(".song-row").first().click();
  await expect(page.locator(".song-row.checked")).toHaveCount(1);
  expect(await page.locator(".song-row").count()).toBeLessThan(60);
});

test("startup mounts immediately without waiting on slow native media backend and skips redundant sync writes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await setupPerfFixture(page, {
    songCount: 12,
    delayNativeMediaMs: 450,
    syncPlaylists: [],
  });

  const t0 = Date.now();
  await page.goto("/");
  await expect(page.locator(".brand")).toBeVisible();
  const mountMs = Date.now() - t0;
  expect(mountMs).toBeLessThan(3000);
  await expect(page.locator(".song-row")).toHaveCount(12);

  // Wait for initial sync_library to settle, then trigger an explicit sync returning
  // the exact same playlists/device and verify zero extra localStorage writes occur.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as any).__perf.invoked.filter(
              (cmd: string) => cmd === "sync_library",
            ).length,
        ),
      { timeout: 3000 },
    )
    .toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(100);
  const before = await page.evaluate(() => ({
    syncs: (window as any).__perf.invoked.filter(
      (cmd: string) => cmd === "sync_library",
    ).length,
    writes: (window as any).__perf.storageWrites["ting.library-sync.v1"] || 0,
  }));

  await page.locator("#sync-button").click();
  await expect(page.locator("#sync-now")).toBeVisible();
  await page.locator("#sync-now").click();
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as any).__perf.invoked.filter(
              (cmd: string) => cmd === "sync_library",
            ).length,
        ),
      { timeout: 3000 },
    )
    .toBeGreaterThan(before.syncs);
  await page.waitForTimeout(100);
  const after = await page.evaluate(
    () => (window as any).__perf.storageWrites["ting.library-sync.v1"] || 0,
  );
  expect(after).toBe(before.writes);
});
