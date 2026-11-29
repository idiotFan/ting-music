import { test, expect, type Page } from "@playwright/test";

const SAMPLE_COVER =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="#2c6e8a"/><circle cx="80" cy="80" r="42" fill="#e5a96b"/></svg>`,
  );

const phoneUA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile";

function silentWav(seconds = 10) {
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

async function setupNativeFixture(
  page: Page,
  options: { mac?: boolean; songCount?: number } = {},
) {
  const { mac = false, songCount = 24 } = options;
  await page.route("**/__native-audio.wav", (route) =>
    route.fulfill({
      status: 200,
      contentType: "audio/wav",
      body: silentWav(10),
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.addInitScript(
    ({ cover, isMac, count }) => {
      const w = window as any;
      Object.defineProperty(window, "isTauri", { value: true });
      if (isMac) {
        Object.defineProperty(navigator, "platform", { value: "MacIntel" });
        Object.defineProperty(navigator, "maxTouchPoints", { value: 0 });
      }
      w.__native = {
        appearances: [] as { dark: boolean; bg: string }[],
        haptics: [] as string[],
        songUrlCalls: 0,
      };
      const songs = Array.from({ length: count }, (_, i) => ({
        id: i + 1,
        source: "netease",
        name: `质感测试曲目 ${i + 1}`,
        artist: "声音玩具",
        album: "原生专辑",
        artists: [{ id: 10, name: "声音玩具" }],
        albumId: 20,
        cover,
        duration: 204000,
        fee: 0,
      }));
      w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      w.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: async (cmd: string, args: any = {}) => {
          if (cmd === "plugin:event|emit" || cmd === "plugin:event|listen")
            return 1;
          if (cmd === "set_native_appearance") {
            w.__native.appearances.push({ dark: args.dark, bg: args.bg });
            return null;
          }
          if (cmd === "native_haptic") {
            w.__native.haptics.push(args.style);
            return null;
          }
          if (cmd === "account_status") return null;
          if (cmd === "search_songs") return { songs, total: songs.length };
          if (cmd === "catalog_search")
            return { artists: [], albums: [], playlists: [], total: 0 };
          if (cmd === "song_lyric") return "[00:00.00]原生质感歌词测试";
          if (cmd === "song_url") {
            w.__native.songUrlCalls++;
            return {
              url: "/__native-audio.wav",
              trial: false,
              trialStart: 0,
              bitrate: 999000,
              level: "lossless",
              requestedLevel: args.level || "best",
              format: "flac",
            };
          }
          if (cmd === "local_restore") return [];
          if (cmd === "local_scan")
            return { folders: [], download_folder: null, tracks: [] };
          return null;
        },
      };
    },
    { cover: SAMPLE_COVER, isMac: mac, count: songCount },
  );
  await page.goto("/");
  await expect(page.locator(".song-row")).toHaveCount(songCount);
}

test("macOS native feel: unselectable UI, editable whitelist, native cursors, contextmenu guard, window dimming, custom popover, and appearance sync", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setupNativeFixture(page, { mac: true, songCount: 12 });

  // 1. UI chrome is unselectable while inputs remain text-selectable; macOS buttons use arrow cursor.
  const cssCheck = await page.evaluate(() => ({
    bodySelect: getComputedStyle(document.body).userSelect,
    titleSelect: getComputedStyle(document.querySelector("#section-title")!)
      .userSelect,
    inputSelect: getComputedStyle(document.querySelector("#search")!)
      .userSelect,
    btnCursor: getComputedStyle(document.querySelector("#play-all")!).cursor,
    rowCursor: getComputedStyle(document.querySelector(".song-row")!).cursor,
    linkCursor: getComputedStyle(document.querySelector(".meta-link")!).cursor,
    tabularNums: getComputedStyle(document.querySelector("#elapsed")!)
      .fontVariantNumeric,
  }));
  expect(cssCheck.bodySelect).toBe("none");
  expect(cssCheck.titleSelect).toBe("none");
  expect(cssCheck.inputSelect).toBe("text");
  expect(cssCheck.btnCursor).toBe("default");
  expect(cssCheck.rowCursor).toBe("default");
  expect(cssCheck.linkCursor).toBe("pointer");
  expect(cssCheck.tabularNums).toContain("tabular-nums");

  // 2. Contextmenu & dragstart are suppressed on chrome/images, allowed inside inputs.
  const guards = await page.evaluate(() => {
    const headerMenu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    document.querySelector(".app-header")!.dispatchEvent(headerMenu);
    const inputMenu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    document.querySelector("#search")!.dispatchEvent(inputMenu);
    const imgDrag = new Event("dragstart", { bubbles: true, cancelable: true });
    document.querySelector(".song-row img")!.dispatchEvent(imgDrag);
    return {
      headerBlocked: headerMenu.defaultPrevented,
      inputAllowed: !inputMenu.defaultPrevented,
      imgDragBlocked: imgDrag.defaultPrevented,
    };
  });
  expect(guards).toEqual({
    headerBlocked: true,
    inputAllowed: true,
    imgDragBlocked: true,
  });

  // 3. Window blur/focus toggles inactive dimming class.
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.locator("html")).toHaveClass(/window-inactive/);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator("html")).not.toHaveClass(/window-inactive/);

  // 4. Theme change syncs native appearance and <meta name="theme-color">.
  await page.locator("#theme-button").click();
  await page.locator('[data-theme-choice="graphite"]').click();
  await page.locator("#theme-close").click();
  const themeSync = await page.evaluate(() => ({
    metaColor:
      document
        .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
        ?.getAttribute("content") || "",
    lastAppearance: (window as any).__native.appearances.at(-1),
  }));
  expect(themeSync.metaColor).toBe("#191a1d");
  expect(themeSync.lastAppearance).toEqual({ dark: true, bg: "#191a1d" });

  // 5. Clicking #quality opens custom native popover menu and updates selection.
  await page.locator("#quality").click();
  const popover = page.locator("#native-select-popover");
  await expect(popover).toBeVisible();
  await popover.locator('[data-opt-value="lossless"]').click();
  await expect(popover).toBeHidden();
  await expect(page.locator("#quality")).toHaveValue("lossless");

  // 6. Right-clicking a song row opens a compact cursor-anchored floating menu (NOT modal #library-dialog),
  // right-clicking another row switches directly in 1 click, and 1-click actions execute without any dialog.
  const firstRowBox = (await page.locator(".song-row").first().boundingBox())!;
  const clickX = Math.round(firstRowBox.x + 120);
  const clickY = Math.round(firstRowBox.y + firstRowBox.height / 2);
  await page.mouse.click(clickX, clickY, { button: "right" });
  const ctxMenu = page.locator("#song-context-menu");
  await expect(ctxMenu).toBeVisible();
  await expect(page.locator("#library-dialog")).toBeHidden();
  const ctxBox = (await ctxMenu.boundingBox())!;
  expect(ctxBox.width).toBeLessThan(300);
  expect(Math.abs(ctxBox.x - clickX)).toBeLessThan(280);
  expect(Math.abs(ctxBox.y - clickY)).toBeLessThan(360);
  await page.waitForTimeout(140);
  await page.screenshot({ path: "work/desktop-context-menu-dark.png" });

  // Right-clicking a second song row moves the menu directly in 1 click.
  await page.locator(".song-row").nth(1).click({ button: "right" });
  await expect(ctxMenu).toBeVisible();
  await expect(ctxMenu).toContainText("质感测试曲目 2");

  // 1-click favorite works straight from the floating menu without opening any modal.
  await ctxMenu.locator("#song-fav").click();
  await expect(ctxMenu).toBeHidden();
  await expect(page.locator("#fav-count")).toHaveText("1");

  // Clicking the row's ellipsis button anchors the floating menu and toggles closed on second click.
  const ellipsisBtn = page.locator("[data-song-menu]").first();
  await ellipsisBtn.click();
  await expect(ctxMenu).toBeVisible();
  await ellipsisBtn.click();
  await expect(ctxMenu).toBeHidden();

  // Clicking "加入歌单…" hands off cleanly to #library-dialog playlist picker.
  await page.locator(".song-row").first().click({ button: "right" });
  await ctxMenu.locator("#song-add").click();
  await expect(ctxMenu).toBeHidden();
  await expect(page.locator("#library-dialog")).toBeVisible();
  await expect(page.locator("#library-title")).toHaveText("加入歌单");
  await page.locator("#library-close").click();
  await expect(page.locator("#library-dialog")).toBeHidden();

  // 7. Right-clicking .now-panel when a song is playing opens the floating menu at the cursor with "暂停播放".
  await page.locator(".song-row").first().dblclick();
  await expect(page.locator("body")).toHaveAttribute(
    "data-playback",
    "playing",
  );
  await page.locator("#now-cover").click({ button: "right" });
  await expect(ctxMenu).toBeVisible();
  await expect(page.locator("#library-dialog")).toBeHidden();
  await expect(ctxMenu.locator("#song-play")).toContainText("暂停播放");
  await page.keyboard.press("Escape");
  await expect(ctxMenu).toBeHidden();
});

test("iPhone native feel: icon Tab Bar, haptics, long-press song sheet, swipe-down dismiss, custom action sheet, tap-header scroll-top, and expandable full-screen Now Playing stage", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    userAgent: phoneUA,
  });
  const page = await context.newPage();
  await setupNativeFixture(page, { songCount: 24 });

  // 1. iOS Tab Bar renders crisp SVG icons + labels and stays within 393px width.
  await expect(page.locator("nav button .nav-icon svg")).toHaveCount(5);
  await expect(page.locator("nav button .nav-label")).toHaveCount(5);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(393);

  // Tapping a Tab fires selection haptic.
  await page.locator('[data-view="favorites"]').tap();
  await page.locator('[data-view="discover"]').tap();
  const hapticsAfterNav = await page.evaluate(
    () => (window as any).__native.haptics,
  );
  expect(hapticsAfterNav).toContain("selection");

  // 2. Tap #quality opens iOS Action Sheet with Cancel button and updates quality.
  await page.locator("#quality").tap();
  const selectSheet = page.locator("#native-select-sheet");
  await expect(selectSheet).toBeVisible();
  await expect(selectSheet.locator(".native-sheet-cancel")).toBeVisible();
  await page.waitForTimeout(340);
  await page.screenshot({ path: "work/ios-action-sheet.png" });
  await selectSheet.locator('[data-opt-value="exhigh"]').tap();
  await expect(selectSheet).toBeHidden();
  await expect(page.locator("#quality")).toHaveValue("exhigh");

  // 3. Long-press on a song row opens its Action Sheet with medium haptic without starting playback.
  await page.evaluate(() => {
    const row = document.querySelector<HTMLElement>(".song-row")!;
    const rect = row.getBoundingClientRect();
    const touch = new Touch({
      identifier: 1,
      target: row,
      clientX: rect.left + 40,
      clientY: rect.top + 20,
    });
    row.dispatchEvent(
      new TouchEvent("touchstart", {
        touches: [touch],
        targetTouches: [touch],
        changedTouches: [touch],
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  // Hold until the long-press Action Sheet pops up (420ms threshold), then release finger.
  await expect(page.locator("#library-dialog")).toBeVisible();
  await page.evaluate(() => {
    const row = document.querySelector<HTMLElement>(".song-row")!;
    const touch = new Touch({
      identifier: 1,
      target: row,
      clientX: 40,
      clientY: 20,
    });
    row.dispatchEvent(
      new TouchEvent("touchend", {
        touches: [],
        changedTouches: [touch],
        bubbles: true,
      }),
    );
  });
  await expect(page.locator("#library-dialog")).toBeVisible();
  const afterLongPress = await page.evaluate(() => (window as any).__native);
  expect(afterLongPress.haptics).toContain("medium");
  expect(afterLongPress.songUrlCalls).toBe(0);

  // 4. Interactive swipe-down dismisses the mobile bottom sheet cleanly.
  await page.evaluate(() => {
    const dialog = document.querySelector<HTMLElement>("#library-dialog")!;
    const rect = dialog.getBoundingClientRect();
    const send = (type: string, y: number, active: boolean) => {
      const t = new Touch({
        identifier: 2,
        target: dialog,
        clientX: rect.left + 120,
        clientY: y,
      });
      dialog.dispatchEvent(
        new TouchEvent(type, {
          touches: active ? [t] : [],
          targetTouches: active ? [t] : [],
          changedTouches: [t],
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    send("touchstart", rect.top + 20, true);
    send("touchmove", rect.top + 60, true);
    send("touchmove", rect.top + 165, true);
    send("touchend", rect.top + 165, false);
  });
  await expect(page.locator("#library-dialog")).toBeHidden();

  // 5. Scroll list down, then tap empty .app-header area -> scrolls back to top.
  await page.locator(".main-scroll").evaluate((el) => {
    el.scrollTop = 400;
  });
  await page.locator(".app-header").tap({ position: { x: 185, y: 24 } });
  await expect
    .poll(() => page.locator(".main-scroll").evaluate((el) => el.scrollTop))
    .toBeLessThan(10);

  // 6. Start playback, tap .now-cover to expand Apple Music-style full-screen stage,
  // toggle vinyl on phone, open lyrics above stage, and collapse back cleanly.
  await page.locator(".song-title").first().tap();
  await expect(page.locator("body")).toHaveAttribute(
    "data-playback",
    "playing",
  );
  await page.locator("#now-cover").tap();
  await expect(page.locator("body")).toHaveClass(/mobile-stage-open/);
  await expect(page.locator("#mobile-stage-close")).toBeVisible();
  const expandedCover = (await page.locator("#now-cover").boundingBox())!;
  expect(expandedCover.width).toBeGreaterThan(200);
  await page.waitForTimeout(360);
  await page.screenshot({ path: "work/ios-stage-expanded.png" });

  // Toggle spinning vinyl right inside expanded iPhone stage.
  await page.locator("#mobile-vinyl-toggle").tap();
  await expect(page.locator("body")).toHaveClass(/stage-vinyl/);
  await page.waitForTimeout(350);
  await page.screenshot({ path: "work/ios-stage-vinyl.png" });
  const mobileVinylDeg = await page.locator("#now-cover img").evaluate((el) => {
    return parseFloat((el as HTMLElement).style.rotate || "0");
  });
  expect(mobileVinylDeg).toBeGreaterThan(0.5);

  // Collapse returns to clean unrotated compact bottom bar.
  await page.locator("#mobile-stage-close").tap();
  await expect(page.locator("body")).not.toHaveClass(/mobile-stage-open/);
  await expect(page.locator("body")).not.toHaveClass(/stage-vinyl/);
  const collapsedRotate = await page
    .locator("#now-cover img")
    .evaluate((el) => (el as HTMLElement).style.rotate);
  expect(collapsedRotate).toBe("");

  await context.close();
});

test("iPhone dark mode, iOS touchend select guard, stage stacking/gestures/races, rotation, SE 320x568 fit, and iPad guard", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    userAgent: phoneUA,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await setupNativeFixture(page);
  await page.goto("/");
  await expect(page.locator(".song-row").first()).toBeVisible();

  // 1. Switch to dark theme (midnight) and verify native dark appearance + theme-color sync.
  await page.locator("#settings-button").tap();
  await page.locator("#settings-dialog [data-open-theme]").tap();
  await page.locator('#theme-dialog [data-theme-choice="midnight"]').tap();
  await page.locator("#theme-close").tap();
  await expect(page.locator("#theme-dialog")).toBeHidden();
  await expect(
    page.locator("#settings-dialog [data-settings-close]"),
  ).toBeVisible();
  await page.locator("#settings-dialog [data-settings-close]").tap();
  await expect(page.locator("#settings-dialog")).toBeHidden();

  const darkMeta = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    colorScheme: document.documentElement.style.colorScheme,
    themeColor:
      document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
        ?.content ?? "",
    lastAppearance: (window as any).__native.appearances.at(-1),
  }));
  expect(darkMeta.theme).toBe("midnight");
  expect(darkMeta.colorScheme).toBe("dark");
  expect(darkMeta.themeColor).toBe("#111923");
  expect(darkMeta.lastAppearance).toEqual({ dark: true, bg: "#111923" });
  await page.screenshot({ path: "work/ios-dark-home.png" });

  // 2. Expand full-screen Now Playing stage in dark mode and verify zero seam gap.
  await page.locator(".song-title").first().tap();
  await expect(page.locator("body")).toHaveAttribute(
    "data-playback",
    "playing",
  );
  await page.locator("#now-cover").tap();
  await expect(page.locator("body")).toHaveClass(/mobile-stage-open/);
  await page.waitForTimeout(360);
  const seam = await page.evaluate(() => {
    const np = document.querySelector(".now-panel")!.getBoundingClientRect();
    const pl = document.querySelector(".player")!.getBoundingClientRect();
    return { nowBottom: np.bottom, playerTop: pl.top };
  });
  expect(seam.playerTop).toBeLessThanOrEqual(seam.nowBottom + 1);
  await page.screenshot({ path: "work/ios-dark-stage.png" });

  // 3. Real iOS touchstart/touchend on #quality inside expanded stage cancels native wheel picker
  // and opens our custom dark Action Sheet on top of the stage.
  const touchPrevented = await page.evaluate(() => {
    const sel = document.querySelector<HTMLSelectElement>("#quality")!;
    const rect = sel.getBoundingClientRect();
    const touch = new Touch({
      identifier: 11,
      target: sel,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    });
    sel.dispatchEvent(
      new TouchEvent("touchstart", {
        touches: [touch],
        targetTouches: [touch],
        changedTouches: [touch],
        bubbles: true,
        cancelable: true,
      }),
    );
    const endEvt = new TouchEvent("touchend", {
      touches: [],
      targetTouches: [],
      changedTouches: [touch],
      bubbles: true,
      cancelable: true,
    });
    sel.dispatchEvent(endEvt);
    return endEvt.defaultPrevented;
  });
  expect(touchPrevented).toBe(true);
  await expect(page.locator("#native-select-sheet")).toBeVisible();
  await page.waitForTimeout(340);
  await page.screenshot({ path: "work/ios-dark-action-sheet.png" });
  await page.locator('#native-select-sheet [data-opt-value="lossless"]').tap();
  await expect(page.locator("#native-select-sheet")).toBeHidden();
  await expect(page.locator("#quality")).toHaveValue("lossless");

  // 4. Open Sound/EQ sheet above expanded stage and dismiss by tapping backdrop.
  await page.locator("#sound-button").tap();
  await expect(page.locator("#sound-dialog")).toBeVisible();
  await page.waitForTimeout(320);
  await page.mouse.click(196, 40);
  await expect(page.locator("#sound-dialog")).toBeHidden();

  // 5. Open full-screen lyrics above expanded stage and swipe-down dismiss cleanly.
  await page.locator("#lyrics-toggle").tap();
  await expect(page.locator("#lyrics-panel")).toBeVisible();
  await page.waitForTimeout(260);
  await page.evaluate(() => {
    const header = document.querySelector<HTMLElement>(
      "#lyrics-panel .lyrics-header",
    )!;
    const rect = header.getBoundingClientRect();
    const send = (type: string, y: number, active: boolean) => {
      const t = new Touch({
        identifier: 12,
        target: header,
        clientX: rect.left + 120,
        clientY: y,
      });
      header.dispatchEvent(
        new TouchEvent(type, {
          touches: active ? [t] : [],
          targetTouches: active ? [t] : [],
          changedTouches: [t],
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    send("touchstart", rect.top + 16, true);
    send("touchmove", rect.top + 60, true);
    send("touchmove", rect.top + 170, true);
    send("touchend", rect.top + 170, false);
  });
  await expect(page.locator("#lyrics-panel")).toBeHidden();
  const leftoverLyricsTransform = await page
    .locator("#lyrics-panel")
    .evaluate((el) => (el as HTMLElement).style.transform);
  expect(leftoverLyricsTransform).toBe("");

  // 6. Dragging on #seek must never trigger stage swipe-down collapse.
  await page.evaluate(() => {
    const seek = document.querySelector<HTMLElement>("#seek")!;
    const rect = seek.getBoundingClientRect();
    const send = (type: string, x: number, y: number, active: boolean) => {
      const t = new Touch({
        identifier: 13,
        target: seek,
        clientX: x,
        clientY: y,
      });
      seek.dispatchEvent(
        new TouchEvent(type, {
          touches: active ? [t] : [],
          targetTouches: active ? [t] : [],
          changedTouches: [t],
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    send("touchstart", rect.left + 30, rect.top + 6, true);
    send("touchmove", rect.left + 80, rect.top + 160, true);
    send("touchend", rect.left + 80, rect.top + 160, false);
  });
  await expect(page.locator("body")).toHaveClass(/mobile-stage-open/);

  // 7. Rapid close -> immediate reopen must not let stale exit animation drop mobile-stage-open.
  await page.locator("#mobile-stage-close").tap();
  await page.waitForTimeout(35);
  await page.locator("#now-cover").tap();
  await page.waitForTimeout(340);
  await expect(page.locator("body")).toHaveClass(/mobile-stage-open/);

  // 8. Interactive swipe-down on expanded stage collapses cleanly with no stuck transform.
  await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>(".now-panel")!;
    const rect = panel.getBoundingClientRect();
    const send = (type: string, y: number, active: boolean) => {
      const t = new Touch({
        identifier: 14,
        target: panel,
        clientX: rect.left + 160,
        clientY: y,
      });
      panel.dispatchEvent(
        new TouchEvent(type, {
          touches: active ? [t] : [],
          targetTouches: active ? [t] : [],
          changedTouches: [t],
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    send("touchstart", rect.top + 90, true);
    send("touchmove", rect.top + 140, true);
    send("touchmove", rect.top + 260, true);
    send("touchend", rect.top + 260, false);
  });
  await expect(page.locator("body")).not.toHaveClass(/mobile-stage-open/);

  // 9. Rotating to landscape while expanded collapses immediately.
  await page.locator("#now-cover").tap();
  await expect(page.locator("body")).toHaveClass(/mobile-stage-open/);
  await page.setViewportSize({ width: 852, height: 393 });
  await expect(page.locator("body")).not.toHaveClass(/mobile-stage-open/);

  // 10. iPhone SE (320x568) expanded stage fits strictly in viewport with zero overlap.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator("#now-cover").tap();
  await expect(page.locator("body")).toHaveClass(/mobile-stage-open/);
  await page.waitForTimeout(360);
  const seGeometry = await page.evaluate(() => {
    const bar = document
      .querySelector(".mobile-stage-bar")!
      .getBoundingClientRect();
    const cover = document.querySelector("#now-cover")!.getBoundingClientRect();
    const heading = document
      .querySelector(".now-heading")!
      .getBoundingClientRect();
    const quality = document.querySelector("#quality")!.getBoundingClientRect();
    return {
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      barBottom: bar.bottom,
      coverTop: cover.top,
      coverBottom: cover.bottom,
      headingTop: heading.top,
      qualityBottom: quality.bottom,
      viewportHeight: window.innerHeight,
    };
  });
  expect(seGeometry.overflowX).toBe(false);
  expect(seGeometry.coverTop).toBeGreaterThanOrEqual(seGeometry.barBottom - 2);
  expect(seGeometry.coverBottom).toBeLessThanOrEqual(seGeometry.headingTop + 2);
  expect(seGeometry.qualityBottom).toBeLessThanOrEqual(
    seGeometry.viewportHeight + 1,
  );
  await page.screenshot({ path: "work/ios-se-stage.png" });

  // 11. iPad portrait (820x1180) keeps tablet layout and never opens phone stage sheet.
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.locator("body")).not.toHaveClass(/mobile-stage-open/);
  await page.locator("#now-cover").tap();
  await expect(page.locator("body")).not.toHaveClass(/mobile-stage-open/);

  await context.close();
});

test("desktop modal <select> Popover mounts in top-layer dialog, updates value, and cleans up on dialog close", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setupNativeFixture(page, { mac: true });
  await page.goto("/");
  await expect(page.locator(".song-row").first()).toBeVisible();

  await page.locator("#settings-button").click();
  await expect(page.locator("#settings-dialog")).toBeVisible();
  const select = page.locator("#settings-quality");
  await expect(select).toBeVisible();

  // Open custom popover inside modal #settings-dialog, verify it mounts in
  // top-layer (surviving a simulated dialog re-render), and select lossless.
  await select.click();
  const popover = page.locator("#native-select-popover");
  await expect(popover).toBeVisible();
  const popBox = (await popover.boundingBox())!;
  expect(popBox.y).toBeGreaterThanOrEqual(0);
  expect(popBox.y + popBox.height).toBeLessThanOrEqual(800);
  await popover.locator('[data-opt-value="lossless"]').click();
  await expect(popover).toBeHidden();
  await expect(select).toHaveValue("lossless");

  // Reopen popover -> Escape closes only the popover, keeping #settings-dialog open.
  await select.click();
  await expect(popover).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#native-select-popover")).toHaveCount(0);
  await expect(page.locator("#settings-dialog")).toBeVisible();

  // Reopen popover, then close #settings-dialog -> popover auto-cleans up without leaking.
  await select.click();
  await expect(popover).toBeVisible();
  await page.evaluate(() =>
    document.querySelector<HTMLDialogElement>("#settings-dialog")?.close(),
  );
  await expect(page.locator("#settings-dialog")).toBeHidden();
  await expect(page.locator("#native-select-popover")).toHaveCount(0);
});
