"use strict";

// This is a view of the current profile. It cannot run a tool or approve a prompt.
function createActivity(api, label, onOpen, bridge) {
  const $ = s => document.querySelector(s);
  const pet = $("#pet"), panel = $("#activity"), list = $("#activity-list");
  const notice = $("#notice"), mute = $("#activity-mute");
  const final = phase => ["done", "error", "stopped"].includes(phase);
  const title = phase => label("activity" + phase[0].toUpperCase() + phase.slice(1));
  const seen = new Map();
  let tasks = [], current, detailId, lastList, nextPoll, stopped = false;
  let muted = localStorage.getItem("activityMuted") === "true";
  let animKey, firstTick, target, approach, moving, active, walked;
  const dismissed = new Set();
  const pending = [];
  let ready = false;
  const companion = createCompanion(bridge, label, onOpen, () => ready);
  const accent = createAccent($("#accent"));
  const reminders = createReminders(api, label, onOpen);
  function button(text, fn) {
    const el = document.createElement("button");
    el.textContent = text;
    el.onclick = fn;
    return el;
  }
  function paintList() {
    detailId = null;
    lastList = tasks.map(t => t.id + t.phase).join();
    list.replaceChildren();
    if (!tasks.length) list.textContent = label("activityEmpty");
    for (const task of tasks) {
      const entry = button(title(task.phase), () => show(task));
      entry.dataset.phase = task.phase;
      const time = document.createElement("small");
      time.textContent = Math.max(0, task.seconds) + "s";
      entry.append(time);
      list.append(entry);
    }
  }
  async function show(task) {
    detailId = task.id;
    const heading = document.createElement("strong"), info = document.createElement("small");
    const answer = document.createElement("p");
    heading.textContent = title(task.phase);
    info.textContent = Math.max(0, task.seconds) + "s · " + label("activityTools") + " " + task.tools;
    answer.textContent = label(task.phase === "waiting" ? "activityRespond" : "activityReview");
    list.replaceChildren(button("‹ " + label("activityBack"), paintList), heading, info, answer);
    list.scrollTop = 0;
    if (task.phase !== "done") return;
    try {
      const result = await api("pet/activity/detail", { task_id: task.id });
      if (detailId === task.id && result.answer) answer.textContent = result.answer;
    } catch { /* The session can be gone or no longer accessible. */ }
  }
  function open(task) {
    onOpen();
    panel.hidden = false;
    if (task) {
      dismissed.add(task.id);
      show(task);
    } else paintList();
    current = active = target = null;
    notice.hidden = true;
    pet.classList.remove("notifying");
  }
  $("#show-activity").onclick = () => open();
  $("#close-activity").setAttribute("aria-label", label("petClose"));
  $("#close-activity").onclick = () => {
    panel.hidden = true;
    detailId = null;
    list.replaceChildren();
  };
  notice.onclick = () => {
    if (!active) return;
    if (active.phase === "reminder") return reminders.open(active.id);
    if (!active.personal) return open(active);
    current = active = target = null;
    notice.hidden = true;
    pet.classList.remove("notifying");
  };
  const muteText = () => { mute.textContent = label(muted ? "activityUnmute" : "activityMute"); };
  muteText();
  mute.onclick = () => {
    muted = !muted;
    localStorage.setItem("activityMuted", String(muted));
    pending.length = 0;
    muteText();
  };
  function receive(rows) {
    tasks = rows;
    if (!panel.hidden) {
      if (!detailId && lastList !== tasks.map(t => t.id + t.phase).join()) paintList();
      else if (detailId) {
        const fresh = tasks.find(t => t.id === detailId);
        if (fresh && seen.get(fresh.id) !== fresh.phase) show(fresh);
      }
    }
    for (const task of tasks.slice().reverse()) {
      if (seen.get(task.id) === task.phase) continue;
      seen.set(task.id, task.phase);
      dismissed.delete(task.id);
      if (!muted && !companion.quiet && final(task.phase) && task.age < 15 && detailId !== task.id) {
        pending.push({ ...task, queued: performance.now() });
      }
    }
    for (const id of seen.keys()) if (!tasks.some(t => t.id === id)) {
      seen.delete(id);
      dismissed.delete(id);
    }
  }
  async function poll() {
    try {
      const version = reminders.version;
      const { tasks, reminders: due } = await api("pet/activity");
      if (!stopped) {
        receive(tasks);
        if (due) reminders.receive(due, version);
      }
    } catch { tasks = []; }
    if (!stopped) nextPoll = setTimeout(poll, tasks.some(t => !final(t.phase)) ? 400 : 800);
  }
  window.addEventListener("pagehide", () => { stopped = true; clearTimeout(nextPoll); });
  poll();

  function update(engine, blocked, dt) {
    const now = performance.now();
    const available = !blocked && panel.hidden && !companion.open && !reminders.visible && !companion.quiet && !engine.press && !engine.chatting &&
      engine.character === "yuki" && ["idle", "walk", "sit", "sleep"].includes(engine.state);
    const waiting = tasks.find(t => t.phase === "waiting" && !dismissed.has(t.id));
    if (pending.length && (companion.quiet || muted)) pending.length = 0;
    if (current && (now >= current.expires || companion.quiet || (muted && !current.personal) ||
        (current.personal && (!available || !companion.enabled || pending.length ||
          (!muted && tasks.some(t => !final(t.phase))))))) current = null;
    // Pausing over a notification must not move it out from under the pointer.
    if (current && active === current && pet.dataset.hover === "true")
      current.expires = Math.max(current.expires, now + 3000);
    const reminder = reminders.alert(available && (muted || !waiting), now, pet.dataset.hover === "true");
    if (reminder && current?.personal) current = null;
    if (available && !waiting && !current && !reminder) {
      while (pending.length && now - pending[0].queued > 60000) pending.shift();
      if (pending.length) current = { ...pending.shift(), expires: now + 9000 };
    }
    const task = !muted && (waiting || tasks.find(t => !final(t.phase) && !dismissed.has(t.id)));
    ready = available && !engine.manualSleep && !current && !task && !reminder &&
      !engine.chatAction && pet.dataset.hover !== "true" && !tasks.some(t => !final(t.phase));
    const item = companion.take();
    if (item && available && !reminder && !current && !task && (ready || item.demo)) {
      current = item;
      if (engine.state === "sleep" && !engine.manualSleep) {
        engine.enter("idle");
        engine.lastTouch = engine.clock;
      }
    }
    active = available && ((!muted && waiting) || reminder || current || task);
    engine.busy = !panel.hidden || companion.open || reminders.visible || !!active;
    const key = active ? active.id + active.phase : "";
    if (key !== animKey) {
      animKey = key;
      walked = 0;
      firstTick = null;
      moving = false;
      target = null;
      notice.hidden = !active;
      pet.classList.toggle("notifying", !!active);
      if (active) {
        if (engine.state === "walk") engine.enter("idle");
        notice.dataset.phase = active.phase;
        notice.classList.toggle("personal", !!active.personal);
        notice.querySelector("b").textContent = active.personal ? "×" : "›";
        notice.querySelector("span").textContent = active.text ||
          (active.phase === "done" && companion.enabled ? label("companionDone") : title(active.phase));
        if (active.personal) notice.setAttribute("aria-label", active.text + " · " + label("companionDismiss"));
        else notice.removeAttribute("aria-label");
        if ((active === current || active === waiting) && engine.cursor && engine.state === "idle" &&
            !engine.placed && !engine.paused && !engine.reducedMotion &&
            (!active.personal || (!active.demo && active.phase !== "night"))) {
          const dx = engine.cursor.x - engine.x - 110;
          if (Math.abs(dx) > 200) {
            const b = engine.bounds;
            approach = Math.sign(dx);
            const goal = engine.cursor.x - 110 - approach * 145;
            const destination = active.personal ? engine.x + CompanionPet.clamp(goal - engine.x, -260, 260) : goal;
            target = CompanionPet.clamp(destination, b.left, b.left + b.width - 220);
          }
        }
      }
    }
    if (target !== null && (!active || engine.reducedMotion || engine.paused ||
        engine.state !== "idle" || pet.dataset.hover === "true")) target = null;
    moving = target !== null;
    if (moving) {
      const speed = Math.max(engine.personality.speed, Math.min(220, Math.abs(target - engine.x) * 1.6));
      const step = speed * Math.min(dt, 80) / 1000;
      const distance = CompanionPet.clamp(target - engine.x, -step, step);
      engine.x += distance;
      walked += Math.abs(distance);
      if (current) current.expires = Math.max(current.expires, now + 5000);
      if (Math.abs(target - engine.x) < .5) target = null;
    }
  }
  const sheets = { search: "study", read: "study", code: "work", waiting: "work",
    done: "result", error: "result", thinking: "thinking", working: "thinking" };
  function pose(engine, snapshot, clockTick) {
    if (!active || moving || engine.reducedMotion || !companion.enabled || engine.press ||
        engine.chatting || !["idle", "sit", "sleep"].includes(snapshot.state)) accent(null);
    if (!active || engine.press || engine.chatting || !["idle", "sit", "sleep"].includes(snapshot.state)) return snapshot;
    const { tracks } = CompanionPet.Pet;
    if (moving) return { ...snapshot, chatPose: "walk", direction: approach,
      ...tracks.walk.at(Math.round(walked * 1000 / (engine.personality.speed * CompanionPet.Pet.frameMs))) };
    firstTick ??= clockTick;
    const tick = clockTick - firstTick;
    const phase = active.phase === "stopped" ? "error" : active.phase;
    const seated = snapshot.state === "sit";
    const track = phase === "reminder" ? tracks.welcome :
      seated && phase === "stretch" ? tracks.seatedStretch :
      seated && phase === "night" ? tracks.seatedNight :
      seated && phase === "done" ? tracks.seatedDone : tracks[phase] || tracks.thinking;
    if (!engine.reducedMotion && companion.enabled)
      accent(active.personal || phase === "done" || phase === "reminder" ? phase : null, tick);
    if ((active.personal || phase === "reminder" || final(active.phase)) && tick >= track.length) return snapshot;
    const sheet = phase === "reminder" ? "speaking" : active.personal ? (phase === "night" && !seated ? "affection" :
      phase === "stretch" ? "result" : "speaking") : sheets[phase] || "thinking";
    const chatPose = seated ? "sit-" + sheet : sheet;
    const sample = track.at(engine.reducedMotion ? Math.floor(track.length * .4) : tick);
    return { ...snapshot, chatPose, ...sample, blend: engine.reducedMotion ? 0 : sample.blend };
  }
  function hit(x, y) {
    return ((!panel.hidden || companion.open || reminders.visible) && x >= 5 && x <= 215 && y >= 4 && y <= 215) ||
      (!notice.hidden && x >= 16 && x <= 204 && y >= 1 && y <= 33);
  }
  return { update, pose, hit, configure: companion.configure, get open() { return !panel.hidden || companion.open || reminders.visible; } };
}
