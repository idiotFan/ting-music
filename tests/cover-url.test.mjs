import test from "node:test";
import assert from "node:assert/strict";
import { sizedCover } from "../src/cover-url.mjs";

test("sizes NetEase CDN covers without double-appending param", () => {
  assert.equal(
    sizedCover("https://p1.music.126.net/abc/123.jpg", 96),
    "https://p1.music.126.net/abc/123.jpg?param=96y96",
  );
  assert.equal(
    sizedCover("https://p2.music.126.net/abc/123.jpg?param=200y200", 96),
    "https://p2.music.126.net/abc/123.jpg?param=200y200",
  );
  assert.equal(
    sizedCover("https://p3.music.126.net/abc/123.jpg?foo=1", 300),
    "https://p3.music.126.net/abc/123.jpg?foo=1&param=300y300",
  );
});

test("sizes QQ CDN album covers to supported resolutions", () => {
  const raw = "https://y.gtimg.cn/music/photo_new/T002R300x300M000001abc.jpg";
  assert.equal(
    sizedCover(raw, 96),
    "https://y.gtimg.cn/music/photo_new/T002R150x150M000001abc.jpg",
  );
  assert.equal(
    sizedCover(raw, 300),
    "https://y.gtimg.cn/music/photo_new/T002R300x300M000001abc.jpg",
  );
  assert.equal(
    sizedCover(raw, 600),
    "https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg",
  );
});

test("leaves data, asset, blob, empty, and non-CDN URLs untouched", () => {
  for (const url of [
    "",
    "data:image/png;base64,abc",
    "blob:http://localhost/123",
    "asset://localhost/covers/1.jpg",
    "https://motion.test/cover-2.png",
  ]) {
    assert.equal(sizedCover(url, 96), url);
  }
});
