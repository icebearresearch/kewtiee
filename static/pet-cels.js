"use strict";

// Each source rectangle contains a complete, independently drawn character.
// Use one uniform zoom per strip to preserve crouches, steps and breathing.
const petArt = (() => {
  const { CYCLES, CHAT_CYCLES, FRAME_COUNT } = CompanionPet;
  // Match Yuki's crown and glasses to her standing drawings. The sleep
  // mask and measured lifts use the original 158px strip as a reference.
  const YUKI_SLEEP_SCALE = .86;
  // Per-sheet colour offsets calibrated against the idle drawings. Apply only
  // at texture load, with a soft boundary around the character's hair colours.
  const HAIR = {
    yuki: { fall: [2, 5, 4], land: [3, -1, -3], recover: [-24, -19, -5], sit: [-24, -19, -7],
      thinking: [-2, 0, 3], speaking: [0, 1, 3],
      study: [-1, 3, 6], work: [-5, -3, 3], result: [-6, -2, 2],
      "sit-study": [-11, -6, 2], "sit-work": [-9, -6, 2], "sit-result": [-19, -14, -5],
      "sit-thinking": [-26, -21, -9], "sit-speaking": [-32, -25, -12],
      "sit-up": [-7, -2, 10], "sit-rise": [-22, -18, -3],
      "sit-nod": [-10, -7, 3], "sit-dip": [-10, -7, 3], "sit-down": [-1, 1, 9] },
  };
  const unit = n => Math.max(0, Math.min(1, n));
  function hairWeight(r, g, b) {
    return unit((b - g + 1) / 9) * unit((b - r + 20) / 12);
  }
  function hairTexture(id, state, image, frames) {
    const offset = HAIR[id][state];
    if (!offset) return image;
    const texture = document.createElement("canvas");
    texture.width = image.width;
    texture.height = image.height;
    const paint = texture.getContext("2d", { willReadFrequently: true });
    paint.drawImage(image, 0, 0);
    for (const [x, y, w, h] of frames) {
      const top = paint.getImageData(x, y, w, Math.ceil(h * .56));
      const data = top.data;
      for (let row = 0; row < top.height; row++) {
        const fade = unit((.56 - row / h) / .22);
        for (let k = row * w * 4; k < (row + 1) * w * 4; k += 4) {
          if (!data[k + 3]) continue;
          const weight = fade * hairWeight(data[k], data[k + 1], data[k + 2]);
          data[k] += offset[0] * weight;
          data[k + 1] += offset[1] * weight;
          data[k + 2] += offset[2] * weight;
        }
      }
      paint.putImageData(top, x, y);
    }
    return texture;
  }
  let manifest;
  async function load(id) {
    const motion = id === "yuki" ? yukiMotion.load() : null;
    if (!manifest) {
      const response = await fetch("/cels.json");
      if (!response.ok) throw new Error("Missing cel index");
      manifest = await response.json();
    }
    async function loadStrip(state, name = state) {
      const frames = manifest[id]?.[name];
      if (frames?.length !== FRAME_COUNT) throw new Error("Incomplete animation " + id + "/" + name);
      const url = "/cels/" + id + "/" + name + ".png";
      // A colour-corrected desktop strip already has its own canvas. Release
      // its decoded source as soon as that canvas is ready.
      const temporary = window.desktopPet && HAIR[id][name];
      let image;
      if (temporary) {
        const response = await fetch(url);
        if (!response.ok) throw new Error("Missing animation " + name);
        image = await createImageBitmap(await response.blob());
      } else {
        image = new Image();
        image.src = url;
        await image.decode();
      }
      let height = 0, radius = 0;
      for (const [x, y, w, h, anchor, lx, ly, rx, ry] of frames) {
        if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > image.width || y + h > image.height ||
            !(anchor > 0 && anchor < w)) throw new Error("Invalid cel coordinates");
        if (state === "sit" && !(lx > 0 && lx < rx && rx < w && ly > 0 && ly < h && ry > 0 && ry < h)) {
          throw new Error("Invalid eye coordinates for " + id);
        }
        height = Math.max(height, h);
        radius = Math.max(radius, anchor, w - anchor);
      }
      const target = state.startsWith("sit-") ? 164 :
        { sleep: 158, drag: 177, fall: 189, sit: 164 }[state] || 194;
      const texture = hairTexture(id, name, image, frames);
      const sleepZoom = state === "sleep" && id === "yuki" ? YUKI_SLEEP_SCALE : 1;
      const scale = Math.min(target * sleepZoom / height, 108 / radius);
      const strip = { id, texture, frames, scale };
      if (temporary) image.close();
      else strip.image = image;
      return strip;
    }
    const states = Object.keys(CYCLES);
    if (id === "yuki") {
      for (const name of ["study", "work", "result"]) states.push(name, "sit-" + name);
      for (const action of Object.keys(CHAT_CYCLES)) states.push(action, "sit-" + action);
    }
    const clips = await Promise.all(states.map(async state => {
      const strip = await loadStrip(state);
      if (state === "sit") {
        const angles = { "-2": "sit-up", "-1": "sit-rise", 0.625: "sit-nod", 1: "sit-dip", 2: "sit-down" };
        strip.angles = Object.fromEntries(await Promise.all(Object.entries(angles).map(
          async ([angle, name]) => [angle, await loadStrip(state, name)])));
        strip.pitches = [0, ...Object.keys(strip.angles).map(Number)].sort((a, b) => a - b);
      }
      return [state, strip];
    }));
    await motion;
    return Object.fromEntries(clips);
  }
  function upperLayer(clip, boundary, fade = 12) {
    if (clip.upper) return clip.upper;
    const layer = document.createElement("canvas");
    layer.width = layer.height = 440;
    const paint = layer.getContext("2d");
    paint.scale(2, 2);
    const mask = paint.createLinearGradient(0, boundary, 0, boundary + fade);
    mask.addColorStop(0, "#000");
    mask.addColorStop(1, "transparent");
    clip.upper = { layer, paint, mask };
    return clip.upper;
  }
  function drawBreath(ctx, clip, rise, lift, mix) {
    // Blend below the folded arms so each wrist and sleeve stay together.
    const zoom = clip.id === "yuki" ? YUKI_SLEEP_SCALE : 1;
    const upper = upperLayer(clip, clip.id === "yuki" ? 214 - 57 * zoom : 166, 12 * zoom);
    const { paint } = upper;
    const { texture: image, frames, scale } = clip;
    const height = mix * lift.at(-1);
    const next = lift.findIndex(value => value >= height);
    const prev = next - 1;
    const blend = (height - lift[prev]) / (lift[next] - lift[prev]);
    // Register neighbouring drawings at the same height before blending.
    // Uneven gaps between drawings then take proportional amounts of time.
    paint.clearRect(0, 0, 220, 220);
    paint.globalCompositeOperation = "lighter";
    for (let i = prev; i <= next; i++) {
      const [x, y, w, h, anchor] = frames[rise[i]];
      paint.globalAlpha = i === prev ? 1 - blend : blend;
      const top = 214 - h * scale + (lift[i] - height) * zoom;
      paint.drawImage(image, x, y, w, h, 110 - anchor * scale, top, w * scale, h * scale);
    }
    compositeUpper(ctx, upper);
  }
  function compositeUpper(ctx, { layer, paint, mask }) {
    paint.globalAlpha = 1;
    paint.globalCompositeOperation = "destination-in";
    paint.fillStyle = mask;
    paint.fillRect(0, 0, 220, 220);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, 220, 220);
    ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(layer, 0, 0, 220, 220);
  }
  function drawCel(ctx, clip, frame, weight, dx = 0, dy = 0) {
    if (!weight) return;
    const [x, y, w, h, anchor] = clip.frames[frame], s = clip.scale;
    ctx.globalAlpha = weight;
    ctx.drawImage(clip.texture, x, y, w, h, 110 - anchor * s + dx, 214 - h * s + dy, w * s, h * s);
  }
  function eyePoints(clip, frame) {
    const [, , , h, anchor, lx, ly, rx, ry] = clip.frames[frame], s = clip.scale;
    return [110 + (lx - anchor) * s, 214 + (ly - h) * s, 110 + (rx - anchor) * s, 214 + (ry - h) * s];
  }
  const COLUMNS = [0, 1, 2, 3, 4];
  // The collar and braid always come from one centre drawing. Curve the
  // seam below the chin so a low bow can overlap the collar without moving
  // the shoulders. The boots run on their own clock below the skirt.
  function seatedLayers(base) {
    if (base.layers) return base.layers;
    function layer() {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 440;
      const paint = canvas.getContext("2d", { willReadFrequently: true });
      paint.scale(2, 2);
      return paint;
    }
    const body = layer(), head = layer(), mask = layer();
    for (let x = 0; x < 220; x++) {
      const t = unit((Math.abs(x - 108) - 17) / 20);
      const edge = 127 - 15 * t*t*(3 - 2*t);
      const fade = mask.createLinearGradient(0, edge-4, 0, edge+2);
      fade.addColorStop(0, "#000");
      fade.addColorStop(1, "transparent");
      mask.fillStyle = fade;
      mask.fillRect(x, 0, 1, 220);
    }
    drawCel(body, base, 7, 1);
    body.globalCompositeOperation = "destination-out";
    body.drawImage(mask.canvas, 0, 0, 220, 220);
    body.globalCompositeOperation = "destination-in";
    body.fillStyle = upperLayer(base, 170, 7).mask;
    body.fillRect(0, 0, 220, 220);
    base.layers = { body, head, mask };
    return base.layers;
  }
  function axisWeights(stops, value) {
    const hi = stops.findIndex(p => p >= value);
    if (hi < 0) return [[stops.length - 1, 1]];
    if (!hi || stops[hi] === value) return [[hi, 1]];
    const t = (value - stops[hi-1]) / (stops[hi] - stops[hi-1]);
    return [[hi-1, 1-t], [hi, t]];
  }
  function drawLegs(ctx, base, frame, swing, legsOnly) {
    const index = frame - frame % 5 + 2;
    // Cache the finished strip including the skirt seam, independent of gaze.
    const frames = yukiMotion.framesFor("legs");
    const key = index + ":" + swing;
    const strip = frames.get(key);
    if (strip) {
      if (!legsOnly) ctx.drawImage(base.layers.body.canvas, 0, 0, 220, 220);
      ctx.putImageData(strip, 0, 332);
      return;
    }
    ctx.save();
    // The leg motion field starts at row 332 on the 2x sprite. Preserve
    // everything above it when the head and eyes have settled.
    if (legsOnly) {
      ctx.beginPath();
      ctx.rect(0, 166, 220, 54);
      ctx.clip();
      ctx.clearRect(0, 166, 220, 54);
    }
    if (swing === 0) drawCel(ctx, base, index, 1);
    else yukiMotion.draw(ctx, base, "legs", index, (index + 5) % FRAME_COUNT, swing, 0);
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = base.upper.mask;
    ctx.fillRect(0, 0, 220, 220);
    ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(base.layers.body.canvas, 0, 0, 220, 220);
    ctx.restore();
    if (frames.size < 120) frames.set(key, ctx.getImageData(0, 332, 440, 108));
  }
  function drawYukiSeated(ctx, base, frame, swing, pitch, yaw, gazeX, gazeY) {
    const layers = seatedLayers(base);
    const { head, mask } = layers;
    drawLegs(ctx, base, frame, swing, false);
    if (layers.pitch !== pitch || layers.yaw !== yaw) {
      const faces = [], eyes = [0, 0, 0, 0];
      const rows = axisWeights(base.pitches, pitch), cols = axisWeights(COLUMNS, yaw + 2);
      // Split a diagonal cell into triangles to keep at most three source
      // outlines. Interpolate landmarks and texture motion with the same weights.
      for (const [row, v] of rows) {
        const clip = base.angles[base.pitches[row]] || base;
        for (const [col, h] of cols) {
          const sameSide = (row === rows[0][0]) === (col === cols[0][0]);
          const weight = sameSide ? Math.min(v,h) : Math.max(0, v+h-1);
          if (!weight) continue;
          const face = 5 + col;
          const points = eyePoints(clip, face);
          for (let i = 0; i < 4; i++) eyes[i] += weight * points[i];
          faces.push({ clip, face, weight, id: row*5 + col });
        }
      }
      head.clearRect(0, 0, 220, 220);
      head.globalCompositeOperation = "source-over";
      if (faces.length === 1) drawCel(head, faces[0].clip, faces[0].face, 1);
      else yukiMotion.head(head, faces);
      head.globalCompositeOperation = "destination-in";
      head.drawImage(mask.canvas, 0, 0, 220, 220);
      Object.assign(layers, { eyes, pitch, yaw });
    }
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(head.canvas, 0, 0, 220, 220);
    ctx.restore();
    drawEyes(ctx, base, gazeX, gazeY, layers.eyes, yaw + 2);
  }

  // Eye centres are measured on each seated drawing. The illustrated head
  // handles yaw and pitch. Both irises track the cursor within the eyelids.
  const EYES = {
    yuki: [6.1, 7.1, "#34405c", "#94cbec"],
  };
  function drawEyes(ctx, clip, gazeX, gazeY, eyes, col) {
    const { id, scale } = clip;
    const [width, ry, dark, light] = EYES[id];
    for (const side of [0, 1]) {
      const rx = width * (1 - .25 * unit(side === 0 ? 1 - col : col - 3));
      ctx.save();
      ctx.translate(eyes[2 * side], eyes[2 * side + 1]);
      ctx.scale(rx * scale, ry * scale);
      ctx.beginPath();
      ctx.ellipse(0, 0, 1.03, 1.02, 0, 0, Math.PI * 2);
      ctx.clip();
      const shadow = ctx.createLinearGradient(0, -1, 0, -.42);
      shadow.addColorStop(0, "#9d7971");
      shadow.addColorStop(1, "#fff5ec");
      ctx.fillStyle = shadow;
      ctx.fillRect(-1.1, -1.1, 2.2, 2.2);
      ctx.translate(.22 * gazeX, .40 * gazeY);
      const color = ctx.createLinearGradient(0, -.85, 0, .9);
      color.addColorStop(0, dark);
      color.addColorStop(.25, dark);
      color.addColorStop(1, light);
      function oval(x, y, w, h, fill) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      oval(0, 0, 1, 1.07, dark);
      oval(0, 0, .93, 1.02, color);
      oval(0, -.08, .4, .53, "#25192796");
      oval(-.33, -.36, .2, .17, "#fff");
      oval(.35, .45, .1, .09, "#fff9");
      ctx.translate(-.22 * gazeX, -.40 * gazeY);
      ctx.beginPath();
      ctx.moveTo(-1.1, -.45);
      ctx.quadraticCurveTo(0, -1.35 + Math.max(0, gazeY) * .44, 1.1, -.45);
      ctx.lineTo(1.1, -1.1);
      ctx.lineTo(-1.1, -1.1);
      ctx.fillStyle = "#382333ce";
      ctx.fill();
      ctx.restore();
    }
  }
  function draw(ctx, clips, { state, chatPose, frame, nextState, nextFrame = frame, blend = 0, direction, rise, lift, mix = 0, swing = 0,
      gazeX = 0, gazeY = 0, headPitch = 0, headYaw = frame % 5 - 2 }, legsOnly = false) {
    if (chatPose) { state = chatPose; nextState = undefined; }
    if (nextState && blend === 1) {
      state = nextState;
      frame = nextFrame;
      blend = 0;
      nextState = undefined;
    }
    const clip = clips[state];
    if (state === "sleep" && clip.id === "yuki") yukiMotion.framesFor("sleep");
    const { texture: image, frames, scale } = clip;
    const [sx, sy, sw, sh, anchor] = frames[frame];
    const target = nextState ? clips[nextState] : clip;
    const next = target.frames[nextFrame];
    const width = sw * scale * (1-blend) + next[2] * target.scale * blend;
    const height = sh * scale * (1-blend) + next[3] * target.scale * blend;
    const hops = [0, 0, 12, 25, 11];
    const jump = state === "result" ? (hops[frame] || 0)*(1-blend) + (hops[nextFrame] || 0)*blend : 0;
    const left = 110 - anchor * scale * (1-blend) - next[4] * target.scale * blend, y = 214 - height - jump;
    if (state === "sit") {
      if (legsOnly) drawLegs(ctx, clip, frame, swing, true);
      else drawYukiSeated(ctx, clip, frame, swing, headPitch, headYaw, gazeX, gazeY);
      return { x: left, y, width, height };
    }
    const mirror = state === "walk" && direction < 0;
    ctx.save();
    if (mirror) { ctx.translate(220, 0); ctx.scale(-1, 1); }
    if (state === "recover" && clip.id === "yuki" && frame >= 8 && frame <= 10)
      yukiMotion.wipe(ctx, clip, frame, blend);
    else if (blend > 0 && (nextState || nextFrame !== frame))
      yukiMotion.draw(ctx, clip, nextState ? state + "/" + nextState : state, frame, nextFrame, blend, jump, target, mirror);
    else ctx.drawImage(image, sx, sy, sw, sh, left, y, width, height);
    if (state === "sleep" && mix > 0) drawBreath(ctx, clips.sleep, rise, lift, mix);
    ctx.restore();
    return { x: mirror ? 220 - left - width : left, y, width, height };
  }
  return { load, draw };
})();
