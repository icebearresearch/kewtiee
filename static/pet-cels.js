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
    if (!manifest) {
      const response = await fetch("/cels.json");
      if (!response.ok) throw new Error("Missing cel index");
      manifest = await response.json();
    }
    async function loadStrip(state, name = state) {
      const frames = manifest[id]?.[name];
      if (frames?.length !== FRAME_COUNT) throw new Error("Incomplete animation " + id + "/" + name);
      const image = new Image();
      image.src = "/cels/" + id + "/" + name + ".png";
      await image.decode();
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
      const strip = { id, image, texture, frames, scale };
      if (state === "sit") {
        strip.faceStart = 5;
        // Measure the centre of the hair silhouette once for each viewing direction.
        const ctx = texture.getContext("2d");
        strip.crowns = frames.map(([x, y, w, h, anchor]) => {
          const row = ctx.getImageData(x, y + Math.round(h * .2), w, 1).data;
          let left = 0, right = w - 1;
          while (left < right && row[left * 4 + 3] < 128) left++;
          while (right > left && row[right * 4 + 3] < 128) right--;
          return ((left + right) / 2 - anchor) * scale;
        });
      }
      return strip;
    }
    const states = Object.keys(CYCLES);
    if (id === "yuki") {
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
    const { image, frames, scale } = clip;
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
  function neighbours(stops, value) {
    const hi = stops.findIndex(p => p >= value);
    if (hi <= 0 || stops[hi] === value) {
      return [{ index: stops.at(hi), travel: 1, opacity: 1 }];
    }
    const from = stops[hi - 1], to = stops[hi];
    const t = (value - from) / (to - from);
    // Keep line work crisp by limiting how long both outlines are visible.
    const mix = t ** 3 / (t ** 3 + (1 - t) ** 3);
    return [{ index: from, travel: 1 - t, opacity: 1 - mix }, { index: to, travel: t, opacity: mix }];
  }
  function drawSeatedPose(ctx, base, frame, swing, pitch, yaw, gazeX, gazeY) {
    const columns = neighbours(COLUMNS, yaw + 2);
    const rowStart = frame - frame % 5;
    const eyes = [0, 0, 0, 0], poses = [];
    let crown = 0;
    // On a diagonal the gaze can fall between two rows of angles and two
    // columns. Interpolate the four eye landmarks before drawing any irises.
    for (const vertical of neighbours(base.pitches, pitch)) {
      const clip = base.angles[vertical.index] || base;
      for (const horizontal of columns) {
        const col = horizontal.index, face = clip.faceStart + col;
        const points = eyePoints(clip, face);
        const [dx, dy] = clip.registration?.[col] || [0, 0];
        points[0] += dx;
        points[2] += dx;
        points[1] += dy;
        points[3] += dy;
        const travel = vertical.travel * horizontal.travel;
        crown += (clip.crowns[face] + dx) * travel;
        for (let i = 0; i < 4; i++) eyes[i] += points[i] * travel;
        poses.push({ clip, col, face, points, dx, dy, weight: vertical.opacity * horizontal.opacity });
      }
    }
    const upper = upperLayer(base, 169), { paint } = upper;
    // Follow the chin on a deep bow, keeping the collar out of the face.
    const neck = 119;
    const neckline = paint.createLinearGradient(0, neck, 0, neck + 20);
    neckline.addColorStop(0, "#000");
    neckline.addColorStop(1, "transparent");
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    paint.clearRect(0, 0, 220, 220);
    paint.globalCompositeOperation = "lighter";
    // Keep the shoulders facing forward while the head turns and legs swing.
    for (const { clip: view, col, weight } of poses) {
      const clip = view.headOnly ? base : view;
      drawCel(ctx, clip, rowStart + col, weight * (1 - swing));
      drawCel(ctx, clip, (rowStart + col + 5) % FRAME_COUNT, weight * swing);
      drawCel(paint, clip, 7, weight);
    }
    compositeUpper(ctx, upper);
    paint.clearRect(0, 0, 220, 220);
    paint.globalCompositeOperation = "lighter";
    for (const { clip, face, weight, dy } of poses) {
      drawCel(paint, clip, face, weight, crown - clip.crowns[face], dy);
    }
    compositeUpper(ctx, { ...upper, mask: neckline });
    if (poses.length > 1) {
      // Register the drawings between the eyes. Feather the
      // overlap into the hair and collar so the crown and shoulders stay put.
      const x = (eyes[0] + eyes[2]) / 2, y = (eyes[1] + eyes[3]) / 2;
      const mask = paint.createRadialGradient(x, y, 17, x, y, 33);
      mask.addColorStop(0, "#000");
      mask.addColorStop(1, "transparent");
      paint.clearRect(0, 0, 220, 220);
      paint.globalCompositeOperation = "lighter";
      for (const { clip, face, points, weight, dx, dy } of poses) {
        drawCel(paint, clip, face, weight,
          dx + x - (points[0] + points[2]) / 2, dy + y - (points[1] + points[3]) / 2);
      }
      compositeUpper(ctx, { ...upper, mask });
    }
    ctx.restore();
    drawEyes(ctx, base, gazeX, gazeY, eyes, yaw + 2);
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
  function draw(ctx, clips, { state, chatPose, frame, direction, rise, lift, mix = 0, swing = 0,
      gazeX = 0, gazeY = 0, headPitch = 0, headYaw = frame % 5 - 2 }) {
    if (chatPose) state = chatPose;
    const clip = clips[state];
    const { texture: image, frames, scale } = clip;
    const [sx, sy, sw, sh, anchor] = frames[frame];
    const width = sw * scale, height = sh * scale;
    const left = 110 - anchor * scale, y = 214 - height;
    if (state === "sit") {
      drawSeatedPose(ctx, clip, frame, swing, headPitch, headYaw, gazeX, gazeY);
      return { x: left, y, width, height };
    }
    const mirror = state === "walk" && direction < 0;
    ctx.save();
    if (mirror) { ctx.translate(220, 0); ctx.scale(-1, 1); }
    ctx.drawImage(image, sx, sy, sw, sh, left, y, width, height);
    if (state === "sleep" && mix > 0) drawBreath(ctx, clips.sleep, rise, lift, mix);
    ctx.restore();
    return { x: mirror ? 220 - left - width : left, y, width, height };
  }
  return { load, draw };
})();
