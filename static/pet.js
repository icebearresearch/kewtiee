"use strict";
const { Pet, WIDTH, HEIGHT } = CompanionPet;
const $ = selector => document.querySelector(selector);
const bridge = window.desktopPet || null;
const desktop = !!bridge;
const hash = new URLSearchParams(location.hash.slice(1));
const token = hash.get("token") || sessionStorage.getItem("expedition-token") || "";
if (token) sessionStorage.setItem("expedition-token", token);
history.replaceState(null, "", location.pathname);
if (desktop) { document.documentElement.classList.add("desktop"); document.body.classList.add("desktop"); }
let content = {}, language = "en";
let engine, clips, selected, generation = 0, loading, bounds, drawBox = null, lastDrawing = null;
let lastTime, nativeX, nativeY, lastHit = null, savedBond = 0;
let activity, windows, lastTick = -1;
let nextHitRefresh = 0;
let lastPress = false, nativePose;
let menuOpen = false, bubbleTimer, stopped = false;
const canvas = $("#sprite"), ctx = canvas.getContext("2d", { willReadFrequently: true });
const t = key => content[language]?.[key] || `[${key}]`;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let chatOpen = false, overPet = false, overChat = false, chatHeld = false, dismissed = false;
let openTimer, hideTimer, webChat;
let dragOrigin, useHandle = false, aiming = false;

function positionWebChat() {
  if (!chatOpen || !webChat) return;
  const rect = $("#pet").getBoundingClientRect(), panel = webChat.panel;
  let left = rect.right - 28, top = rect.top + 151 - panel.offsetHeight;
  panel.dataset.side = "right";
  if (left + 290 > innerWidth - 16) {
    left = rect.left + 28 - panel.offsetWidth;
    panel.dataset.side = "left";
  }
  if (panel.dataset.side === "left" && rect.left + 28 - 290 < 16) {
    const above = rect.top > panel.offsetHeight + 12;
    panel.dataset.side = above ? "above" : "below";
    left = rect.left + (rect.width - panel.offsetWidth) / 2;
    top = above ? rect.top - panel.offsetHeight : rect.bottom;
  }
  panel.style.left = Math.max(8, Math.min(left, innerWidth - panel.offsetWidth - 8)) + "px";
  panel.style.top = Math.max(8, Math.min(top, innerHeight - panel.offsetHeight - 8)) + "px";
}
function hideChat() {
  clearTimeout(openTimer);
  clearTimeout(hideTimer);
  openTimer = hideTimer = null;
  dismissed = overPet;
  if (!chatOpen) return;
  chatHeld = overChat = chatOpen = false;
  if (engine) { engine.chatting = false; engine.setChatAction(null); }
  if (desktop) bridge.chat(null);
  else webChat.hide();
}
function showChat() {
  openTimer = null;
  if (!selected || !engine || menuOpen || activity?.open || engine.press || !overPet || dismissed ||
      ["fall", "drag", "hop", "recover", "land", "headpat", "pinch"].includes(engine.state)) return;
  chatOpen = engine.chatting = true;
  if (engine.state === "walk") engine.enter("idle");
  if (desktop) return bridge.chat(selected.id);
  if (!webChat) {
    webChat = createPetChat({ send: api, label: t, dismiss: hideChat, resize: positionWebChat,
      animatePet: (action, length) => engine?.setChatAction(action, length),
      float: (question, accent, rect) => floatQuestion({ question, accent, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }),
      hold: value => { chatHeld = value; scheduleChat(); } });
    webChat.panel.addEventListener("pointerenter", () => { overChat = true; scheduleChat(); });
    webChat.panel.addEventListener("pointerleave", () => { overChat = false; scheduleChat(); });
  }
  webChat.open(selected, language);
  positionWebChat();
}
function scheduleChat() {
  if (!overPet) {
    clearTimeout(openTimer);
    openTimer = null;
    dismissed = false;
  }
  if (chatOpen) {
    if (overPet || overChat || chatHeld) {
      clearTimeout(hideTimer);
      hideTimer = null;
    } else hideTimer ??= setTimeout(hideChat, 950);
  } else if (overPet && !dismissed && !menuOpen && !engine?.press) {
    openTimer ??= setTimeout(showChat, 380);
  }
}

async function api(route, data) {
  const response = await fetch(`/api/${route}`, { method: data ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, ...(data ? { "Content-Type": "application/json" } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
  if (!response.ok) throw new Error("[requestError]");
  return response.json();
}
function stageBounds() {
  const overhang = $("#ground").offsetHeight;
  return { left: 0, top: 0, width: $("#stage").clientWidth, height: $("#stage").clientHeight - overhang, overhang };
}
function setBounds(value) {
  if (!value || ![value.left, value.top, value.width, value.height].every(Number.isFinite)) return;
  if (JSON.stringify(bounds) === JSON.stringify(value)) return;
  bounds = value;
  if (engine) engine.setBounds(bounds);
}
async function select(character) {
  if (character && character.id === loading) return;
  if (!character && selected === null && !loading) return;
  const request = ++generation;
  loading = null;
  if (character && character.id === selected?.id) return;
  hideChat();
  if (!character) {
    selected = null; engine = null; clips = null;
    $("#pet").hidden = true; $("#empty").hidden = false; bridge?.visible(false);
    return;
  }
  loading = character.id;
  let drawings;
  try { drawings = await petArt.load(character.id); }
  finally { if (request === generation) loading = null; }
  if (request !== generation || engine?.press) return;
  const previous = engine;
  selected = character; clips = drawings; lastDrawing = null;
  engine = new Pet(character.id, bounds || stageBounds());
  engine.reducedMotion = reduced.matches;
  if (previous) { engine.x = previous.x; engine.placed = previous.placed; engine.y = previous.placed ? previous.y : engine.floor; engine.setPaused(previous.paused); engine.setBounds(bounds || stageBounds()); }
  $("#pet-name").textContent = character.name;
  canvas.setAttribute("aria-label", character.name);
  $("#empty").hidden = true; $("#pet").hidden = false;
  toggleMenu(false);
  draw(engine.snapshot());
  bridge?.visible(true);
  const pet = await api(`pet?character_id=${character.id}`);
  if (selected?.id === character.id) { savedBond = pet.affection; updateBond(); }
}
function updateBond() { $("#bond").textContent = "♥".repeat(Math.min(5, Math.floor(savedBond / 20))) + "♡".repeat(5 - Math.min(5, Math.floor(savedBond / 20))); }
function draw(snapshot) {
  const prev = lastDrawing;
  const samePose = prev && (prev.chatPose || prev.state) === (snapshot.chatPose || snapshot.state) &&
    prev.grip === snapshot.grip &&
    prev.direction === snapshot.direction && prev.gazeX === snapshot.gazeX && prev.gazeY === snapshot.gazeY &&
    prev.headPitch === snapshot.headPitch && prev.headYaw === snapshot.headYaw;
  if (samePose && prev.frame === snapshot.frame && prev.nextFrame === snapshot.nextFrame &&
      prev.nextState === snapshot.nextState && prev.blend === snapshot.blend &&
      prev.mix === snapshot.mix && prev.swing === snapshot.swing) return;
  const legsOnly = samePose && snapshot.state === "sit" && !snapshot.chatPose &&
    snapshot.headYaw !== undefined && clips.sit.id === "yuki";
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  if (!legsOnly) ctx.clearRect(0, 0, 220, 220);
  drawBox = petArt.draw(ctx, clips, snapshot, legsOnly);
  if (snapshot.grip && !legsOnly) drawGrip(ctx, snapshot.grip);
  lastDrawing = snapshot;
}
function zoneAt(localX, localY) {
  if (!engine || !drawBox) return null;
  const x = localX - (windows?.offset || 0), y = localY - 40;
  if (x < 0 || x >= 220 || y < 0 || y >= 220) return null;
  if (ctx.getImageData(Math.floor(x * 2), Math.floor(y * 2), 1, 1).data[3] < 124) return null;
  const nx = (x - drawBox.x) / drawBox.width, ny = (y - drawBox.y) / drawBox.height;
  if (ny < .25) return "head";
  if (ny >= .25 && ny < .42 && ((nx > .22 && nx < .44) || (nx > .56 && nx < .78))) return "cheek";
  return "body";
}
function localPoint(event) {
  const rect = $("#pet").getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}
function receivePointer(x, y, localX, localY, buttons) {
  if (!engine) return;
  const overActivity = activity?.hit(localX, localY);
  const zone = overActivity ? null : zoneAt(localX, localY);
  engine.pointerMove(x, y, zone);
  if (aiming && engine.state === "drag") {
    $("#pet").classList.add("aiming");
    $("#pet").style.setProperty("--aim-x", (x - engine.x) + "px");
    $("#pet").style.setProperty("--aim-y", (y - engine.y) + "px");
  }
  const data = $("#pet").dataset;
  const pointerZone = engine.state === "sleep" && zone === "cheek" ? "body" : zone || "";
  if (data.zone !== pointerZone) data.zone = pointerZone;
  const inToolbar = localY >= 8 && localY <= ($("#notice").hidden ? 40 : 61) && localX >= 15 && localX <= 205;
  const inMenu = menuOpen && localX >= 50 && localX <= 215 && localY >= 38 && localY <= 222;
  // Feet can overlap the taskbar. Let clicks there reach the user's apps.
  const onBar = desktop && (engine.edge?.id && engine.state !== "hop" ? localY >= 210 && !inMenu :
    engine.state === "sit" && y >= bounds.top + bounds.height);
  const hovering = !!engine.press || (!onBar && (!!zone || inToolbar || inMenu || overActivity));
  overPet = !onBar && !engine.press && !menuOpen && !activity?.open && !overActivity && (!!zone || (chatOpen && inToolbar));
  scheduleChat();
  if (data.hover !== String(hovering)) data.hover = String(hovering);
  // Native click-through can change while the pet naps without a system resume.
  // Retry only over the pet or its controls, never during a captured drag.
  if (desktop && (hovering !== lastHit || !!engine.press !== lastPress ||
      (hovering && !engine.press && performance.now() >= nextHitRefresh))) {
    lastHit = hovering;
    lastPress = !!engine.press;
    nextHitRefresh = performance.now() + 350;
    bridge.hit(hovering, lastPress);
  }
}
function setAim(value) {
  aiming = value;
  $("#pet").classList.toggle("aiming", value && engine?.state === "drag");
}
function grabPet(event) {
  if (event.button !== 0 || !event.isPrimary || !engine || engine.press) return;
  useHandle = desktop && event.currentTarget.id === "inspect";
  const point = localPoint(event), zone = useHandle ? "body" : zoneAt(point.x, point.y);
  if (!zone) return;
  hideChat();
  if (menuOpen) toggleMenu(false);
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  windows?.cancel();
  dragOrigin = { pointerId: event.pointerId, x: engine.x, y: engine.y, bounds, edge: engine.edge,
    placed: engine.placed, seated: engine.state === "sit" || !!engine.edge };
  setAim(desktop && (useHandle || (event.ctrlKey && !event.shiftKey)));
  engine.pointerDown(engine.x + point.x, engine.displayY + point.y, zone);
  if (desktop) {
    lastHit = lastPress = true;
    bridge.hit(true, true);
  }
}
canvas.addEventListener("pointerdown", grabPet);
if (desktop) $("#inspect").addEventListener("pointerdown", grabPet);
document.addEventListener("pointermove", event => {
  if (!engine) return;
  if (desktop && engine.press) setAim(useHandle || (event.ctrlKey && !event.shiftKey));
  const point = localPoint(event);
  if (!desktop) {
    const rect = $("#stage").getBoundingClientRect();
    receivePointer(event.clientX - rect.left, event.clientY - rect.top, point.x, point.y, event.buttons);
  }
});
function restoreDragOrigin() {
  engine.press = null;
  engine.placed = dragOrigin.placed;
  engine.edge = dragOrigin.edge;
  engine.enter(dragOrigin.seated ? "sit" : "idle");
  setBounds(dragOrigin.bounds);
  engine.x = dragOrigin.x;
  engine.y = engine.placed || engine.edge ? dragOrigin.y : engine.floor;
  engine.lastTouch = engine.clock;
  nativeX = Math.round(engine.x);
  nativeY = Math.round(engine.displayY);
  bridge.move(nativeX, nativeY, engine.state === "sit", false, engine.placed, engine.paused);
}
function endPress() {
  if (desktop && lastPress) {
    lastPress = false;
    bridge.hit(lastHit === true, false);
  }
}
function release(event) {
  const cancelled = event.type === "pointercancel";
  if (engine?.press && !cancelled && desktop) {
    engine.pointerMove(event.screenX, event.screenY);
  }
  const inspect = desktop && engine?.press && engine.state === "drag" && !cancelled && bridge.inspect();
  if (inspect || (engine?.press && (useHandle || (cancelled && aiming)))) {
    restoreDragOrigin();
    if (inspect) {
      clearTimeout(hideTimer);
      hideTimer = null;
      chatHeld = chatOpen = engine.chatting = true;
    }
  } else if (windows && engine?.press && engine.state === "drag" &&
      !cancelled && !event.shiftKey && !event.ctrlKey && !aiming) {
    windows.drop(engine, event);
  } else engine?.pointerUp(cancelled, event.shiftKey);
  endPress();
  useHandle = false;
  setAim(false);
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("lostpointercapture", () => {
  if (engine?.press) {
    if (aiming) restoreDragOrigin();
    else engine.pointerUp(true);
  }
  endPress();
  useHandle = false;
  setAim(false);
});
canvas.addEventListener("keydown", event => {
  if (!engine) return;
  if (event.key === " " || event.key === "Enter") { event.preventDefault(); engine.react("headpat"); }
  if (event.key === "Escape") { engine.home(); toggleMenu(false); }
});
function toggleMenu(value = !menuOpen) {
  if (value) hideChat();
  menuOpen = value; $("#menu").hidden = !value;
  $("#pet").classList.toggle("menu-open", value); $("#menu-toggle").setAttribute("aria-expanded", String(value));
  if (value && engine?.state === "walk") engine.enter("idle");
}
canvas.addEventListener("contextmenu", event => { event.preventDefault(); toggleMenu(); });
$("#hop").onclick = () => { toggleMenu(false); if (engine) windows?.hop(engine); };
$("#menu-toggle").addEventListener("click", () => toggleMenu());
$("#pause").addEventListener("click", () => { if (engine) { engine.setPaused(!engine.paused); $("#pause").textContent = t(engine.paused ? "petResume" : "petPause"); } toggleMenu(false); });
$("#sleep").addEventListener("click", () => { engine?.sleep(true); toggleMenu(false); });
$("#sit").addEventListener("click", () => { engine?.sit(); toggleMenu(false); });
$("#home").addEventListener("click", () => { engine?.home(); toggleMenu(false); });
if (desktop) {
  $("#quit").hidden = false;
  $("#quit").addEventListener("click", () => bridge.quit());
}
async function interaction(event) {
  const line = content.petLines?.[event.character]?.[event.type];
  if (line) { $("#bubble").textContent = line; $("#bubble").hidden = false; clearTimeout(bubbleTimer); bubbleTimer = setTimeout(() => { $("#bubble").hidden = true; }, 2300); }
  if (["headpat", "affection", "land"].includes(event.type) && engine.state !== "recover" && !reduced.matches) {
    for (let i = 0; i < 3; i++) { const heart = document.createElement("span"); heart.className = "particle"; heart.textContent = "♥"; $("#effects").append(heart); setTimeout(() => heart.remove(), 1800); }
  }
  try { const result = await api("pet/event", { character_id: event.character, event: event.type, event_id: crypto.randomUUID() }); if (selected?.id === event.character) { savedBond = result.affection; updateBond(); } }
  catch { $("#connection").hidden = false; }
}
// Chromium rounds rAF timestamps. Near a 60 Hz boundary that can produce
// a double step followed by a repeated drawing. Remember the aligned time
// so the next delta includes the remainder, without accumulating drift.
function frameDelta(time) {
  const elapsed = lastTime === undefined ? 0 : time - lastTime;
  if (Math.abs(elapsed - Pet.frameMs) < .5) {
    lastTime += Pet.frameMs;
    return Pet.frameMs;
  }
  lastTime = time;
  return elapsed;
}
function animate(time) {
  if (stopped) return;
  const dt = frameDelta(time);
  if (engine && clips) {
    windows?.step(engine, Math.max(0, Math.min(dt, 80)), aiming);
    activity.update(engine, menuOpen || aiming || !$("#bubble").hidden, dt);
    const snapshot = engine.update(menuOpen ? 0 : dt);
    const pet = $("#pet");
    if (pet.dataset.state !== snapshot.state || pet.dataset.windowSeat !== String(!!engine.edge)) {
      pet.dataset.state = snapshot.state;
      pet.dataset.windowSeat = String(!!engine.edge);
      $("#sit").textContent = t(engine.edge ? "edgeLeave" : snapshot.state === "sit" ? "petStand" : "petSit");
    }
    // Keep drag and native window motion at display rate. Sample artwork
    // on a fixed timeline so refresh-rate rounding never slows the animation.
    const tick = engine.artTick;
    if (lastTick !== tick || pet.dataset.drawnState !== snapshot.state) {
      lastTick = tick;
      const activityFrame = activity.pose(engine, snapshot, tick);
      const visual = windows ? windows.pose(engine, activityFrame) : activityFrame;
      if (pet.dataset.drawnState !== snapshot.state) pet.dataset.drawnState = snapshot.state;
      if (pet.dataset.chatPose !== (snapshot.chatPose || "")) pet.dataset.chatPose = snapshot.chatPose || "";
      pet.dataset.frame = String(visual.sample ?? visual.frame);
      draw(visual);
    }
    if (pet.dataset.placed !== String(snapshot.placed)) pet.dataset.placed = String(snapshot.placed);
    if (!desktop) {
      $("#pet").style.transform = `translate3d(${snapshot.x}px, ${snapshot.y}px, 0)`;
    } else {
      const x = Math.round(snapshot.x), y = Math.round(snapshot.y);
      const seated = snapshot.state === "sit", sleeping = snapshot.state === "sleep";
      const pose = [seated, sleeping, snapshot.placed, snapshot.paused, !!engine.manualSleep].join("/");
      if (x !== nativeX || y !== nativeY || pose !== nativePose) {
        bridge.move(x, y, seated, sleeping, snapshot.placed, snapshot.paused, !!engine.manualSleep);
        nativePose = pose;
        nativeX = x; nativeY = y;
      }
    }
    engine.drainEvents().forEach(interaction);
    let zzz = $(".sleep-mark");
    const sleeping = snapshot.state === "sleep" && !engine.busy;
    if (sleeping && !zzz) { zzz = document.createElement("span"); zzz.className = "sleep-mark"; zzz.textContent = "z Z"; $("#effects").append(zzz); }
    else if (!sleeping && zzz) zzz.remove();
  }
  requestAnimationFrame(animate);
}
async function refresh() {
  const state = await api("state");
  if (!engine?.press) await select(state.selected);
  $("#connection").hidden = true;
}
window.addEventListener("resize", () => { if (!desktop) { setBounds(stageBounds()); positionWebChat(); } });
if (!desktop) {
  document.addEventListener("pointerleave", () => { overPet = overChat = false; scheduleChat(); });
  window.addEventListener("scroll", positionWebChat);
}
window.addEventListener("pagehide", () => { stopped = true; });
reduced.addEventListener("change", () => { if (engine) engine.reducedMotion = reduced.matches; });
(async () => {
  try {
    content = await (await fetch("/content.json")).json();
    activity = createActivity(api, t, () => { hideChat(); toggleMenu(false); }, bridge);
    document.title = content.brand?.name || "kewtiee";
    document.querySelectorAll("[data-copy]").forEach(node => { node.textContent = t(node.dataset.copy); });
    $("#menu-toggle").title = t("petMenu"); $("#menu-toggle").setAttribute("aria-label", t("petMenu")); $("#bond").setAttribute("aria-label", t("petBond"));
    if (desktop) {
      $("#inspect").hidden = false;
      $("#inspect").title = t("petInspect");
      $("#inspect").setAttribute("aria-label", t("petInspect"));
      const initial = await bridge.init(); setBounds(initial.area);
      if (initial.edges) windows = createWindowSeat(bridge, setBounds);
      activity.configure(initial.settings);
      bridge.onRestored(state => {
        engine.x = state.x;
        engine.placed = state.placed;
        engine.y = state.placed ? state.y : engine.floor;
        engine.setBounds(bounds);
        engine.setPaused(state.paused);
        $("#pause").textContent = t(state.paused ? "petResume" : "petPause");
        if (state.seat && windows) windows.attach(engine, { ...state.seat, x: state.x, y: state.y, bounds }, false);
        else if (state.seated) engine.sit();
        else if (state.sleeping) engine.sleep(state.manualSleep);
        activity.configure(state.settings);
        chatOpen = engine.chatting = state.chatOpen;
        chatHeld = state.chatHeld;
        lastHit = nativePose = null;
        draw(engine.snapshot());
      });
      bridge.onChat(data => {
        if (data.dismiss) hideChat();
        else if ("action" in data) engine?.setChatAction(data.action, data.length);
        else { chatHeld = data.hold; scheduleChat(); }
      });
      bridge.onCursor(data => {
        if (!engine) return;
        overChat = !!data.overChat;
        if (!engine.edge) setBounds(engine.state === "drag" ? data.cursorArea : data.area);
        receivePointer(data.cursor.x, data.cursor.y, data.cursor.x - data.window.x, data.cursor.y - data.window.y);
      });
      bridge.onCancelGesture(() => {
        lastHit = null;
        lastPress = false;
        if (engine?.press && dragOrigin) restoreDragOrigin();
        useHandle = false;
        setAim(false);
        if (dragOrigin && canvas.hasPointerCapture(dragOrigin.pointerId)) {
          canvas.releasePointerCapture(dragOrigin.pointerId);
        }
        dragOrigin = null;
      });
      bridge.onHome(() => engine?.home());
    } else setBounds(stageBounds());
    await refresh();
    requestAnimationFrame(animate);
    setInterval(() => refresh().catch(() => { $("#connection").hidden = false; }), 1800);
  } catch { $("#connection").hidden = false; }
})();
