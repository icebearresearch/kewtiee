"use strict";

// Window coordinates are in Electron logical pixels. The hands rest at
// sprite row 170, below a 40-pixel toolbar. Never move the host window.
function createWindowSeat(bridge, setArea) {
  const { clamp, Pet } = CompanionPet;
  const marker = document.querySelector("#edge-guide");
  const hopButton = document.querySelector("#hop");
  const sprite = document.querySelector("#sprite");
  let pending, preview, nextCheck = 0, lastSeat, releaseToken, offset = 0;
  let grip = 0, lean = 0, impact = 0, impulse = 0, speedX = 0;
  let lastPosition, lastTime, noticeTimer;
  hopButton.hidden = false;

  function showPreview(edge, pet) {
    preview = edge;
    marker.hidden = !edge;
    if (edge) marker.style.top = clamp(edge.y + 210 - pet.y, 42, 254) + "px";
  }
  function query(pet, mode) {
    const cursor = pet.cursor;
    const request = { mode, id: pet.edge?.id || 0, x: pet.x + 110, y: pet.displayY + 210,
      fraction: pet.edge?.fraction ?? .5, pointerY: cursor?.y ?? pet.y + 210 };
    const result = bridge.edge(request).catch(() => null);
    pending = result;
    result.finally(() => { if (pending === result) pending = null; });
    return result;
  }
  function attach(pet, edge, jump) {
    releaseToken = null;
    const start = { x: pet.x, y: pet.displayY };
    pet.press = null;
    pet.placed = false;
    pet.lastTouch = pet.clock;
    pet.edge = edge;
    setArea(edge.bounds);
    pet.pitch.reset();
    pet.yaw.reset();
    pet.gazeX = pet.gazeY = 0;
    grip = lean = impulse = speedX = 0;
    lastPosition = null;
    nextCheck = 0;
    const settling = !jump && !edge.side && pet.state === "drag" &&
      Math.hypot(edge.x - start.x, edge.y - start.y) > 2;
    if ((jump || settling) && !pet.reducedMotion) {
      const distance = Math.hypot(edge.x - start.x, edge.y - start.y);
      edge.flight = { ...start, settling, startTick: pet.artTick,
        height: settling ? 0 : Math.min(126, 48 + distance * .13) };
      pet.enter("hop", settling ? 230 : clamp(410 + distance * .45, 480, 950));
    } else {
      pet.enter("sit");
      pet.x = edge.x;
      pet.y = edge.y;
      impact = pet.clock;
    }
  }
  async function hop(pet) {
    if (pet.press || pet.state === "hop") return;
    const token = releaseToken = {};
    if (pending) await pending;
    const edge = await query(pet, "hop");
    if (releaseToken !== token || pet.press) return;
    releaseToken = null;
    if (edge) return attach(pet, edge, true);
    const hint = document.querySelector("#edge-hint");
    hint.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { hint.hidden = true; }, 2600);
  }
  function drop(pet, event) {
    const b = pet.bounds;
    const side = event.screenX <= b.left + 14 ? -1 :
      event.screenX >= b.left + b.width - 14 ? 1 : 0;
    const edge = preview;
    showPreview(null, pet);
    pet.press = null;
    if (side && !pet.reducedMotion) {
      attach(pet, { id:0, side, bounds:b, x:side < 0 ? b.left : b.left+b.width-220, y:pet.y }, false);
      return;
    }
    if (edge && Math.abs(edge.x - pet.x) <= 48 &&
        Math.min(Math.abs(edge.y - pet.y), Math.abs(edge.y+210-event.screenY)) <= 26) {
      attach(pet, edge, false);
      return;
    }
    // A fast flick may land before the first preview. Hold the carried pose
    // for a bounded time and ignore any answer after another interaction.
    const token = releaseToken = {};
    const finish = target => {
      if (releaseToken !== token) return;
      releaseToken = null;
      if (pet.state !== "drag" || pet.press) return;
      if (target) attach(pet, target, false);
      else pet.drop();
    };
    const timeout = setTimeout(() => finish(null), 180);
    (async () => {
      if (pending) await pending;
      if (releaseToken !== token) return;
      const target = await query(pet, "near");
      clearTimeout(timeout);
      finish(target);
    })();
  }
  function follow(pet, edge, update) {
    if (pet.edge !== edge || pet.press || update === undefined) return;
    if (!update) {
      pet.drop();
      return;
    }
    const now = performance.now();
    const dt = clamp(now - lastTime, 12, 100);
    if (lastPosition) {
      const dx = update.x - lastPosition.x, dy = update.y - lastPosition.y;
      impulse = clamp((Math.hypot(dx, dy) / dt - .17) * 1.4, 0, 1);
      speedX = clamp(dx / dt, -1, 1);
    }
    lastPosition = update;
    lastTime = now;
    Object.assign(edge, update);
    setArea(edge.bounds);
  }
  function step(pet, dt, aiming) {
    const now = performance.now(), edge = pet.edge;
    if (lastSeat !== edge) {
      lastSeat = edge;
      bridge.seat(edge?.id ? { id:edge.id, fraction:edge.fraction } : null);
    }
    const dragging = pet.state === "drag" && pet.press && !aiming;
    if (!dragging && preview) showPreview(null, pet);
    if (!pending && !releaseToken && now >= nextCheck) {
      if (dragging) {
        const press = pet.press;
        nextCheck = now + 45;
        query(pet, "near").then(hit => {
          if (pet.press === press && pet.state === "drag") showPreview(hit, pet);
        });
      } else if (edge?.id && !pet.press) {
        nextCheck = now + 14;
        query(pet, "follow").then(hit => follow(pet, edge, hit));
      }
    }
    if (!edge || pet.press) return;
    if (edge.side && (pet.elapsed >= 2000 || pet.reducedMotion)) return pet.drop();
    if (pet.state === "hop") {
      const t = clamp(pet.elapsed / pet.duration, 0, 1);
      if (t < 1 && !pet.reducedMotion) {
        const from = edge.flight;
        const travel = t*t*(3-2*t);
        pet.x = from.x + (edge.x - from.x)*travel;
        const vertical = from.settling ? travel : t;
        pet.y = clamp(from.y + (edge.y - from.y)*vertical - 4*from.height*t*(1-t), pet.bounds.top, pet.floor);
        return;
      }
      pet.enter("sit");
      impact = pet.clock;
    }
    pet.x = edge.x;
    pet.y = edge.y;
    grip += (impulse - grip) * (1 - Math.exp(-dt / (impulse > grip ? 55 : 220)));
    lean += (speedX - lean) * (1 - Math.exp(-dt / 110));
    if (grip < .002) grip = 0;
    if (Math.abs(lean) < .002) lean = 0;
  }
  function pose(pet, frame) {
    const edge = pet.edge;
    let shift = 0;
    if (edge?.side && !pet.reducedMotion) {
      // Retreat behind the screen edge, peek out, then come back into view.
      const t = clamp(pet.elapsed/2000, 0, 1);
      const ease = u => .5 - .5*Math.cos(Math.PI*clamp(u,0,1));
      shift = edge.side * (128*ease(t/.21) - 46*ease((t-.21)/.23) +
        16*ease((t-.5)/.15) - 98*ease((t-.68)/.32));
    }
    if (shift !== offset) {
      offset = shift;
      sprite.style.transform = offset ? "translateX(" + offset + "px)" : "";
    }
    if (!edge || frame.chatPose) return frame;
    if (frame.state === "hop") {
      const sample = pet.artTick - edge.flight.startTick;
      const t = clamp(sample * Pet.frameMs / pet.duration, 0, 1);
      const position = edge.flight.settling ? 7 + 2*t : 9*t;
      return { ...frame, chatPose:"fall", frame:Math.floor(position), nextFrame:Math.ceil(position),
        blend:position % 1, sample };
    }
    if (["affection","headpat","pinch"].includes(frame.state)) {
      const t = clamp(pet.elapsed/pet.duration, 0, 1);
      const position = pet.reducedMotion ? 15 : 19 * t;
      return { ...frame, chatPose:"sit-speaking", frame:Math.floor(position),
        nextFrame:Math.ceil(position), blend:position % 1 };
    }
    if (frame.state !== "sit" || pet.reducedMotion) return frame;
    const age = (pet.clock - impact) / 1000;
    const bounce = age < .55 ? Math.exp(-7*age)*Math.sin(16*age) : 0;
    let yaw = frame.headYaw - lean*.7;
    let pitch = frame.headPitch + bounce*1.5 + grip*.8;
    let gazeX = frame.gazeX;
    if (edge.side) {
      const t = clamp(pet.elapsed/2000, 0, 1);
      const look = Math.sin(Math.PI*t);
      const nod = Math.sin(3*Math.PI*t)*look;
      yaw = -edge.side*(1.65*look + .28*nod);
      pitch = pitch*(1-look) + .48*nod;
      gazeX = -edge.side * Math.sin(Math.PI*Math.min(1, t*1.15));
    }
    return { ...frame, headPitch:clamp(pitch,-2,2), headYaw:clamp(yaw,-2,2), grip, gazeX };
  }
  return { hop, drop, step, pose, attach, cancel() { releaseToken = null; showPreview(null); },
    get offset() { return offset; } };
}

// Curl the fingertips around the edge as the window accelerates. Keep the
// wrists anchored at the ends of the original seated sleeves.
function drawGrip(ctx, amount) {
  ctx.save();
  ctx.globalAlpha = Math.min(1, amount*2);
  ctx.lineCap = "round";
  for (const side of [-1,1]) {
    for (let i=0; i<3; i++) {
      const x = 110 + side*(32 + 2.35*i);
      ctx.beginPath();
      ctx.moveTo(x, 168);
      ctx.quadraticCurveTo(x + side*1.2, 170, x + side*.3, 169 + amount*(5-i*.6));
      ctx.lineWidth = 3.1;
      ctx.strokeStyle = "#754b4c";
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffddbd";
      ctx.stroke();
    }
  }
  ctx.restore();
}
