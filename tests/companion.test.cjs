"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { CompanionClock } = require("../desktop/companion.cjs");
const { Pet } = require("../static/pet-engine.js");

function session(hour = 10) {
  const clock = new CompanionClock();
  let now = new Date(2026, 11, 15, hour).getTime();
  clock.sample(now, 0, true);
  return {
    clock,
    step(idle = 0, ready = true, gap = 5000) {
      now += gap;
      return clock.sample(now, idle, ready);
    },
    minutes(n) {
      const events = [];
      for (let i = 0; i < n * 12; i++) {
        const kind = this.step();
        if (kind) events.push(kind);
      }
      return events;
    }
  };
}

test("welcome waits for input and an opening, then respects the cooldown", () => {
  const s = session();
  assert.equal(s.step(600), undefined);
  assert.equal(s.step(0, false), undefined);
  assert.equal(s.step(), "welcome");
  assert.equal(s.step(0, true, 11 * 60000), undefined);
  assert.deepEqual(s.minutes(20), []);
  assert.equal(s.step(0, true, 11 * 60000), "welcome");
});

test("no stale greetings after chat or turning off quiet mode", () => {
  const s = session();
  s.step(605);
  for (let i = 0; i < 11; i++) assert.equal(s.step(0, false), undefined);
  assert.equal(s.step(), undefined);
  s.clock.resetSession();
  assert.equal(s.step(0, true, 40 * 60000), undefined);
});

test("only active time counts and a five-minute break resets the timer", () => {
  const s = session();
  assert.deepEqual(s.minutes(119), []);
  s.step(300);
  assert.equal(s.step(), undefined);
  assert.deepEqual(s.minutes(119), []);
  assert.deepEqual(s.minutes(1), ["stretch"]);
});

test("late reminder is once per night across midnight", () => {
  const s = session(23);
  assert.deepEqual(s.minutes(14), []);
  assert.deepEqual(s.minutes(1), ["night"]);
  assert.deepEqual(s.minutes(65), []);
});

test("manual sleep is distinct from an automatic nap", () => {
  const yuki = new Pet("yuki", { left: 0, top: 0, width: 1280, height: 720 });
  yuki.sleep(true);
  assert.equal(yuki.manualSleep, true);
  yuki.sit();
  assert.equal(yuki.manualSleep, false);
  yuki.sleep();
  assert.equal(yuki.manualSleep, false);
});

test("all check-ins advance 120 interpolated samples in two seconds", () => {
  for (const name of ["welcome", "stretch", "night", "seatedStretch", "seatedNight"]) {
    const track = Pet.tracks[name];
    assert.equal(track.length, 120);
    assert.equal(Math.round(Pet.frameMs * track.length), 2000);
    for (let i = 0; i < track.length; i++) {
      const sample = track.at(i);
      assert.equal(sample.sample, i);
      assert.ok(Math.abs(sample.nextFrame - sample.frame) <= 1);
    }
  }
});
