import test from "node:test";
import assert from "node:assert/strict";
import { PlaybackQueue } from "../src/playback-queue.mjs";
import { songKey } from "../src/model.mjs";
const songs = [1, 2, 3, 4].map((id) => ({ id, name: String(id) }));

test("removal excludes a track from backward and forward history without re-enqueueing", () => {
  const state = new PlaybackQueue(songs);
  for (const song of songs.slice(0, 3)) state.start(song);
  state.remove("netease:2");
  const back = state.next(-1, "sequence");
  assert.equal(back.song.id, 1);
  state.start(back.song, back);
  assert.equal(state.next(1, "sequence").song.id, 3);
  assert.deepEqual(
    state.songs.map((s) => s.id),
    [1, 3, 4],
  );
});

test("removed current item keeps a stable successor through additional removals", () => {
  const state = new PlaybackQueue(songs);
  state.start(songs[1]);
  state.remove("netease:2");
  state.remove("netease:1");
  assert.equal(state.next(1, "sequence", true).song.id, 3);
  state.remove("netease:3");
  assert.equal(state.next(1, "sequence", true).song.id, 4);
  state.remove("netease:4");
  assert.equal(state.next(1, "shuffle", true), undefined);
});

test("list loop wraps from last item back to first, even when removing last playing item", () => {
  const state = new PlaybackQueue(songs);
  state.start(songs[3]);
  assert.equal(state.next(1, "sequence", true).song.id, 1);
  state.remove("netease:4");
  assert.equal(state.next(1, "sequence", true).song.id, 1);
  assert.equal(state.next(1, "sequence").song.id, 1);
});

test("shuffle never revives removed current track or leaks songs from replaced queue", () => {
  const state = new PlaybackQueue(songs);
  state.start(songs[0]);
  state.remove("netease:1");
  const visited = new Set();
  for (let i = 0; i < 3; i++) {
    const next = state.next(1, "shuffle", true);
    assert.notEqual(next.song.id, 1);
    visited.add(next.song.id);
    state.start(next.song, next);
  }
  assert.equal(visited.size, 3);
  const qq = { id: 1, source: "qq" };
  state.replace([qq]);
  state.start(qq);
  for (let i = 0; i < 3; i++) {
    const next = state.next(1, "shuffle", true);
    assert.equal(songKey(next.song), "qq:1");
    state.start(next.song, next);
  }
});

test("peek promises exactly what next delivers, in order and in shuffle", () => {
  const state = new PlaybackQueue(songs);
  state.start(songs[0]);
  assert.equal(state.peek(1, "sequence", true).song.id, 2);
  assert.equal(state.historyIndex, 0);
  for (let i = 0; i < 6; i++) {
    const promised = state.peek(1, "shuffle", true);
    const next = state.next(1, "shuffle", true);
    assert.equal(promised.song.id, next.song.id);
    state.start(next.song, next);
  }
});

test("play next goes straight after the current song, even after going back", () => {
  const state = new PlaybackQueue(songs);
  state.start(songs[0]);
  state.start(songs[1]);
  const back = state.next(-1, "sequence");
  state.start(back.song, back);
  state.playNext([songs[3]]);
  assert.deepEqual(
    state.songs.map((s) => s.id),
    [1, 4, 2, 3],
  );
  assert.equal(state.next(1, "sequence").song.id, 4);
  const shuffled = new PlaybackQueue(songs);
  shuffled.start(songs[0]);
  shuffled.playNext([songs[2]]);
  assert.equal(shuffled.next(1, "shuffle").song.id, 3);
});

test("move reorders and clear keeps only the playing song", () => {
  const state = new PlaybackQueue(songs);
  state.start(songs[1]);
  state.move("netease:4", 0);
  assert.deepEqual(
    state.songs.map((s) => s.id),
    [4, 1, 2, 3],
  );
  state.move("netease:4", 99);
  assert.deepEqual(
    state.songs.map((s) => s.id),
    [1, 2, 3, 4],
  );
  state.clear();
  assert.deepEqual(
    state.songs.map((s) => s.id),
    [2],
  );
  assert.equal(state.next(1, "sequence", true).song.id, 2);
  state.remove("netease:2");
  assert.equal(state.next(1, "sequence", true), undefined);
});

test("appending paged songs mixes them into an active shuffle bag without breaking peek", () => {
  const state = new PlaybackQueue(songs.slice(0, 2));
  state.start(songs[0]);
  const promised = state.peek(1, "shuffle", true);
  assert.equal(promised.song.id, 2);
  state.append(songs.slice(2));
  // First draw still honours what peek() promised for prefetching.
  const first = state.next(1, "shuffle", true);
  assert.equal(first.song.id, 2);
  state.start(first.song, first);
  // Remaining draws in this cycle include the appended tracks.
  const seen = new Set([1, 2]);
  for (let i = 0; i < 2; i++) {
    const next = state.next(1, "shuffle", true);
    seen.add(next.song.id);
    state.start(next.song, next);
  }
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4]);
});
