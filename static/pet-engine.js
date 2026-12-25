/* Shared interaction and motion model for the local playground and desktop overlay. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CompanionPet = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const WIDTH = 220, HEIGHT = 260;
  const FRAME_COUNT = 20;
  const CHAT_CYCLES = { thinking: 2000, speaking: 2000 };
  const CYCLES = { idle: 2000, walk: 2000, blink: 400, headpat: 2000, pinch: 2000,
    drag: 2000, fall: 520, land: 2800, sleep: 6000, affection: 2000,
    recover: 6400, sit: 2000 };
  const MAX_OVERHANG = 48;
  // Distance from the overlay's top to the seated eyes, including the toolbar.
  const EYE_LINE = { yuki: 132 };
  // Vertical travel in logical pixels at Yuki's five resting angles.
  // The gap between level and chin down is more than twice the others.
  const NOD_Y = [-15, -7, 0, 17, 23];
  const TURN_X = [-20, -10, 0, 10, 20];
  // A high drop has a short impact, then a much slower seated recovery.
  // The first four drawings take her from contact to sitting on the floor.
  const IMPACT_STOPS = [0, 2, 5, 10];
  const RECOVERY_STOPS = [
    ...IMPACT_STOPS,
    24, 38, 53, 70, 88,  // catch her breath, then tears well up
    115, 200, 232,       // one sleeve sweeps across both eyes, then lowers
    255, 278, 294, 310,  // lean forward and push up to her knees
    324, 342, 358, 369, 383
  ];
  const LANDING_STOPS = [0, 4, 8, 12, 17, 22, 28, 39, 45, 51,
    58, 65, 72, 80, 88, 99, 106, 114, 122, 130, 167];
  // Follow the drawn poses up to roughly half the original head lift, then
  // retrace them. Keep the faster breathing tempo independent of pose count.
  // Lift is the measured rise near the face and cuffs, in canvas pixels.
  const SLEEP = {
    yuki: { rise: [10, 11, 9, 8, 7], lift: [0, .5, 3.5, 5, 8.5], breaths: 2 },
  };
  // Each walking strip covers two steps at the displayed sprite size.
  const STRIDE = 116;
  const ONE_SHOT = new Set(["blink", "land", "fall", "headpat", "pinch", "affection"]);
  const PERSONALITIES = {
    yuki: { speed: STRIDE, idle: 6200, cuddle: CYCLES.headpat, sleep: 52000 },
  };
  const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
  // Pitch and yaw follow the eyes independently, retaining momentum on reversal.
  class HeadAxis {
    constructor(stops, continuous = false) {
      this.stops = stops;
      this.continuous = continuous;
      this.reset();
    }
    reset() {
      this.angle = this.target = this.position = this.speed = 0;
    }
    follow(gaze, dt) {
      const { stops } = this;
      if (this.continuous) {
        this.target = 2 * gaze;
      } else {
        const delta = 2 * gaze - this.target;
        if (Math.abs(delta) > .6) this.target += Math.sign(delta);
      }
      const index = Math.min(3, Math.floor(this.target + 2));
      const goal = stops[index] + (stops[index + 1] - stops[index]) * (this.target + 2 - index);
      // Small substeps keep acceleration consistent on slower displays.
      while (dt > 0) {
        const step = Math.min(dt, 8);
        const speed = clamp((goal - this.position) / 56, -.11, .11);
        this.speed += (speed - this.speed) * (1 - Math.exp(-step / 20));
        this.position = clamp(this.position + this.speed * step, stops[0], stops.at(-1));
        dt -= step;
      }
      if (Math.abs(goal - this.position) < .05 && Math.abs(this.speed) < .004) {
        this.position = goal;
        this.speed = 0;
      }
      const i = Math.max(1, stops.findIndex(y => y >= this.position));
      this.angle = i - 3 + (this.position - stops[i - 1]) / (stops[i] - stops[i - 1]);
    }
  }
  class Pet {
    constructor(character, bounds, random = Math.random) {
      if (!PERSONALITIES[character]) throw new Error("Unknown companion");
      this.character = character;
      this.personality = PERSONALITIES[character];
      this.random = random;
      this.bounds = { ...bounds };
      this.x = bounds.left + (bounds.width - WIDTH) * .5;
      this.y = this.floor;
      this.state = "idle";
      this.elapsed = 0;
      this.clock = 0;
      this.lastTouch = 0;
      this.nextAction = this.personality.idle;
      this.direction = 1;
      this.paused = false;
      this.chatting = false;
      this.chatAction = null;
      this.reducedMotion = false;
      this.press = null;
      this.lastStroke = null;
      this.strokeUntil = 0;
      this.strokeDistance = 0;
      this.reversals = 0;
      this.strokeDirection = 0;
      this.affection = 0;
      this.events = [];
      this.placed = false;
      this.dropStart = this.floor;
      this.gazeX = 0;
      this.gazeY = 0;
      this.pitch = new HeadAxis(NOD_Y, true);
      this.yaw = new HeadAxis(TURN_X, character === "yuki");
      this.cursor = null;
    }
    get floor() { return this.bounds.top + this.bounds.height - HEIGHT; }
    get dropThreshold() { return Math.max(96, (this.floor - this.bounds.top) / 2); }
    get displayY() {
      if (this.edge) return this.y;
      return this.state === "sit" ? this.floor + clamp(this.bounds.overhang || 0, 0, MAX_OVERHANG) : this.y;
    }
    get strideMs() { return STRIDE * 1000 / this.personality.speed; }
    get artTick() { return tickAt(this.clock); }
    setChatAction(action, length = 0) {
      if (!action) { this.chatAction = null; return; }
      if (this.character !== "yuki" || !this.chatting || this.press ||
          !Object.hasOwn(CHAT_CYCLES, action)) return;
      if (this.state === "sleep" || this.state === "walk") this.enter("idle");
      if (this.state === "sit") {
        this.gazeX = this.gazeY = 0;
        this.pitch.reset();
        this.yaw.reset();
      }
      this.lastTouch = this.clock;
      const cycle = CHAT_CYCLES[action];
      const repeats = action === "thinking" ? Infinity : clamp(Math.ceil(length / 110), 1, 3);
      this.chatAction = { action, start: this.clock, cycle, duration: cycle * repeats };
    }
    setBounds(bounds) {
      const grounded = !this.placed && this.state !== "drag" && this.y >= this.floor - 1;
      this.bounds = { ...bounds };
      this.x = clamp(this.x, bounds.left, bounds.left + bounds.width - WIDTH);
      this.y = grounded ? this.floor : clamp(this.y, bounds.top, this.floor);
    }
    enter(state, duration = 0) {
      if (this.edge && state === "idle") state = "sit";
      if (this.edge && !["sit", "hop", "headpat", "pinch", "affection"].includes(state)) this.edge = null;
      this.state = state;
      this.manualSleep = false;
      this.elapsed = 0;
      this.duration = duration;
    }
    react(kind) {
      this.lastTouch = this.clock;
      if (kind === "headpat") {
        this.affection = Math.min(100, this.affection + 4);
        this.events.push({ type: "headpat", character: this.character });
        this.enter("headpat", this.personality.cuddle);
      } else if (kind === "pinch") {
        this.events.push({ type: "pinch", character: this.character });
        this.enter("pinch", this.character === "yuki" ? CYCLES.pinch : 1400);
      } else if (kind === "affection") {
        this.events.push({ type: "affection", character: this.character });
        this.enter("affection", this.character === "yuki" ? CYCLES.affection : this.personality.cuddle);
      }
    }
    pointerMove(x, y, zone = null) {
      this.cursor = { x, y };
      if (this.press) {
        const distance = Math.hypot(x - this.press.x, y - this.press.y);
        if (this.state === "drag" || distance > 34 || (this.press.zone === "body" && distance > 7)) {
          if (this.state !== "drag") { this.placed = false; this.enter("drag"); this.events.push({ type: "pickup", character: this.character }); }
          this.x = clamp(x - this.press.offsetX, this.bounds.left, this.bounds.left + this.bounds.width - WIDTH);
          this.y = clamp(y - this.press.offsetY, this.bounds.top, this.floor);
          this.lastTouch = this.clock;
          return;
        }
        if (this.press.zone === "cheek" && (distance >= 4 || this.clock - this.press.time >= 250) && this.state !== "pinch") this.react("pinch");
      }
      if (zone !== "head" || ["drag", "fall", "pinch"].includes(this.state)) {
        this.lastStroke = null;
        this.strokeDistance = 0;
        this.reversals = 0;
        this.strokeDirection = 0;
        return;
      }
      if (this.lastStroke && this.clock - this.lastStroke.time < 700) {
        const dx = x - this.lastStroke.x;
        if (Math.abs(dx) > 2) {
          const direction = Math.sign(dx);
          if (this.strokeDirection && direction !== this.strokeDirection) this.reversals += 1;
          this.strokeDirection = direction;
          this.strokeDistance += Math.abs(dx);
          if (this.strokeDistance >= 45 && this.reversals >= 2 && this.state !== "headpat") {
            this.react("headpat");
            this.strokeDistance = 0;
            this.reversals = 0;
          } else if (this.state === "headpat") this.strokeUntil = this.clock + 400;
        }
      }
      this.lastStroke = { x, time: this.clock };
    }
    pointerDown(x, y, zone) {
      if (!zone) return;
      this.lastTouch = this.clock;
      this.press = { x, y, zone, time: this.clock, offsetX: x - this.x, offsetY: y - this.displayY };
      if (this.state === "sleep") this.enter("affection", this.character === "yuki" ? CYCLES.affection : 1300);
      else if (this.state === "walk") this.enter("idle");
    }
    pointerUp(cancelled = false, place = false) {
      if (!this.press) return;
      const press = this.press;
      this.press = null;
      this.lastTouch = this.clock;
      if (this.state === "drag") {
        this.drop(!cancelled && place);
      }
      else if (!cancelled && !["pinch", "fall"].includes(this.state) &&
          (this.state === "sit" || this.clock - press.time < 400)) this.react("affection");
    }
    drop(place = false) {
      this.edge = null;
      this.placed = place;
      this.dropStart = this.y;
      this.lastTouch = this.clock;
      const distance = this.floor - this.y;
      if (!place && distance > 1 && !this.reducedMotion) {
        const yuki = this.character === "yuki";
        const gravity = yuki ? 4400 * .7 ** 2 : 1250;
        const flight = Math.sqrt(2 * distance / gravity) * 1000;
        this.enter("fall", yuki ? flight : Math.max(360, flight));
      } else this.land();
    }
    setPaused(value) {
      this.paused = !!value;
      if (!this.press && this.state === "walk") this.enter("idle");
    }
    land(hard = false) {
      if (!this.placed) this.y = this.floor;
      const action = hard && !this.reducedMotion ? "recover" : "land";
      const settle = this.character === "yuki" && this.state === "fall" && !this.reducedMotion;
      this.enter(action, hard || settle ? CYCLES[action] : 550);
      this.events.push({ type: "land", character: this.character });
    }
    sit() {
      if (this.press) return;
      if (this.edge) return this.drop();
      this.lastTouch = this.clock;
      if (this.state === "sit") {
        this.enter("idle");
        this.nextAction = this.personality.idle;
        return;
      }
      this.placed = false;
      this.y = this.floor;
      this.gazeX = 0;
      this.gazeY = 0;
      this.pitch.reset();
      this.yaw.reset();
      this.enter("sit");
    }
    sleep(manual = false) {
      if (this.press) return;
      if (!this.placed) this.y = this.floor;
      this.enter("sleep");
      this.manualSleep = manual;
    }
    home() { this.edge = null; this.placed = false; this.press = null; this.y = this.floor; this.x = clamp(this.x, this.bounds.left, this.bounds.left + this.bounds.width - WIDTH); this.lastTouch = this.clock; this.enter("affection", this.character === "yuki" ? CYCLES.affection : 1200); }
    update(milliseconds) {
      const dt = clamp(milliseconds, 0, 80);
      this.clock += dt;
      if (this.chatAction && this.clock - this.chatAction.start >= this.chatAction.duration)
        this.chatAction = null;
      const holdingSmile = this.state === "headpat" && this.clock < this.strokeUntil &&
        this.elapsed >= this.duration * .55 && this.elapsed < this.duration * .75;
      if (!holdingSmile) this.elapsed += dt;
      if (this.press?.zone === "cheek" && this.state !== "drag" && this.state !== "pinch" && this.clock - this.press.time >= 250) this.react("pinch");
      if (this.state === "drag" || this.state === "sleep" || this.state === "hop") return this.snapshot();
      if (this.state === "fall") {
        const progress = Math.min(1, this.elapsed / this.duration);
        this.y = this.dropStart + (this.floor - this.dropStart) * progress ** 2;
        if (progress >= 1) this.land(this.floor - this.dropStart >= this.dropThreshold);
        return this.snapshot();
      }
      if (this.state === "sit") {
        // Sitting blocks autonomous actions until a gesture or command changes state.
        if (this.cursor && !this.reducedMotion && !this.chatAction) {
          const dx = this.cursor.x - (this.x + WIDTH / 2);
          const dy = this.cursor.y - (this.displayY + EYE_LINE[this.character]);
          const x = clamp(dx / (140 + Math.abs(dy) * .45), -1, 1);
          const y = clamp(dy / (94 + Math.abs(dx) * .32), -1, 1);
          const ease = 1 - Math.exp(-dt / (this.character === "yuki" ? 60 : 110));
          this.gazeX += (x - this.gazeX) * ease;
          this.gazeY += (y - this.gazeY) * ease;
          if (Math.abs(this.gazeX - x) < .001) this.gazeX = x;
          if (Math.abs(this.gazeY - y) < .001) this.gazeY = y;
          if (dt > 0) {
            this.pitch.follow(this.gazeY, dt);
            this.yaw.follow(this.gazeX, dt);
          }
        }
        return this.snapshot();
      }
      if (["headpat", "pinch", "affection", "land", "blink", "recover"].includes(this.state)) {
        if (this.elapsed >= this.duration && !this.press) { this.enter("idle"); this.nextAction = this.personality.idle; }
        return this.snapshot();
      }
      if (this.chatting || this.busy) return this.snapshot();
      if (!this.press && this.clock - this.lastTouch >= this.personality.sleep) { this.sleep(); return this.snapshot(); }
      if (this.reducedMotion && this.state === "walk") this.enter("idle");
      if (this.paused || this.placed || this.reducedMotion || this.press) return this.snapshot();
      if (this.state === "walk") {
        const left = this.bounds.left, span = this.bounds.width - WIDTH;
        if (span <= 0) { this.x = left; this.enter("idle"); return this.snapshot(); }
        // Reflect the remaining distance at an edge, including on narrow stages.
        const movingMs = dt - Math.max(0, this.elapsed - this.duration);
        const distance = this.personality.speed * movingMs / 1000;
        const offset = this.x - left;
        const phase = ((this.direction > 0 ? offset : 2 * span - offset) + distance) % (2 * span);
        this.direction = phase < span ? 1 : -1;
        this.x = left + (phase < span ? phase : 2 * span - phase);
        if (this.elapsed >= this.duration) { this.enter("idle"); this.nextAction = this.personality.idle; }
      } else if (this.elapsed >= this.nextAction) {
        const choice = this.random();
        if (choice < .22) { this.enter("blink", CYCLES.blink); }
        else if (choice < .52) this.sit();
        else {
          this.direction = this.random() > .5 ? 1 : -1;
          const strides = this.character === "yuki" ? (this.random() < .5 ? 2 : 4) :
            Math.round((3500 + this.random() * 5000) / this.strideMs);
          this.enter("walk", strides * this.strideMs);
        }
      }
      return this.snapshot();
    }
    snapshot() {
      if (this.state === "hop") return { state: "hop", x: this.x, y: this.y,
        direction: this.direction, placed: false, paused: this.paused };
      // A chat gesture changes only the drawing. Preserve the underlying
      // seat, position and pointer tracking when a reply ends.
      if (this.chatAction && this.chatting && (this.state === "sit" || this.state === "idle")) {
        const { action, start } = this.chatAction;
        const pose = this.reducedMotion ? { frame: action === "thinking" ? 7 : 5 } :
          tracks[action].at(this.artTick - tickAt(start));
        return { state: this.state, chatPose: (this.state === "sit" ? "sit-" : "") + action,
          ...pose, x: this.x, y: this.displayY, direction: this.direction, reduced: this.reducedMotion,
          placed: this.placed, paused: this.paused };
      }
      if (this.state === "sleep") {
        const { rise, lift, breaths } = SLEEP[this.character];
        const period = CYCLES.sleep / breaths;
        const t = this.reducedMotion ? 0 : this.elapsed % period;
        // Shorter inhale, longer release, with zero velocity at each turn.
        const inhale = period * .4;
        const phase = t < inhale ? t / inhale : (period - t) / (period - inhale);
        const mix = phase * phase * (3 - 2 * phase);
        return { state: this.state, frame: rise[0], rise, lift, mix, x: this.x, y: this.y,
          direction: this.direction, reduced: this.reducedMotion, placed: this.placed, paused: this.paused };
      }
      const track = this.character === "yuki" && !this.reducedMotion && tracks[this.state];
      if (track) {
        if (this.state === "fall" && this.duration) {
          const sample = this.artTick - tickAt(this.clock - this.elapsed);
          // The last airborne drawings already crouch. Join the outstretched
          // arms to the matching impact instead of bending the knees twice.
          const hard = this.floor - this.dropStart >= this.dropThreshold;
          const impact = hard ? 12 : 10;
          // Reserve at least half of even the shortest drop for the fall.
          const end = Math.max(2, Math.round(this.duration / FRAME_MS));
          const start = end - Math.min(Math.floor(end / 2), clamp(Math.round(end * .23), 6, 10));
          const position = Math.min(impact, sample * impact / start);
          const frame = Math.floor(position);
          const contact = sample >= start;
          const phase = Math.min(1, (sample - start) / (end - start));
          return { state: "fall", frame, sample, nextFrame: contact ? 0 : frame + 1,
            nextState: contact ? (hard ? "recover" : "land") : undefined,
            blend: contact ? phase * phase * (3 - 2 * phase) : position - frame,
            x: this.x, y: this.displayY, direction: this.direction,
            reduced: false, placed: this.placed, paused: this.paused };
        }
        const short = ONE_SHOT.has(this.state) && this.duration && this.duration !== CYCLES[this.state];
        const tick = short ? Math.round(this.elapsed * track.length / this.duration) :
          this.artTick - tickAt(this.clock - this.elapsed);
        return { state: this.state, ...track.at(tick), x: this.x, y: this.displayY,
          direction: this.direction, headPitch: 0, headYaw: 0, gazeX: 0, gazeY: 0,
          reduced: false, placed: this.placed, paused: this.paused };
      }
      const once = ONE_SHOT.has(this.state);
      const cycle = once ? this.duration || CYCLES[this.state] :
        this.state === "walk" ? this.strideMs : CYCLES[this.state];
      const steps = Math.floor(this.elapsed * FRAME_COUNT / cycle);
      let frame = once ? Math.min(FRAME_COUNT - 1, steps) : steps % FRAME_COUNT;
      let swing = 0;
      if (this.reducedMotion) frame = this.state === "sit" ? 2 : ["headpat", "pinch", "affection"].includes(this.state) ? 10 : 0;
      else if (this.state === "recover") {
        frame = tracks.recover.at(tickAt(this.elapsed)).frame;
      } else if (this.state === "sit") {
        const phase = ((this.artTick - tickAt(this.clock - this.elapsed)) % 120) / 30;
        const row = Math.floor(phase) % 4;
        const t = phase - Math.floor(phase);
        swing = t * t * (3 - 2 * t);
        frame = row * 5 + Math.round(2 + this.yaw.angle);
      }
      return { state: this.state, frame, swing, x: this.x, y: this.displayY,
        gazeX: this.state === "sit" && !this.reducedMotion ? this.gazeX : 0,
        gazeY: this.state === "sit" && !this.reducedMotion ? this.gazeY : 0,
        headPitch: this.state === "sit" && !this.reducedMotion ? this.pitch.angle : 0,
        headYaw: this.state === "sit" && !this.reducedMotion ? this.yaw.angle : 0,
        direction: this.direction,
        reduced: this.reducedMotion, placed: this.placed, paused: this.paused };
    }
    drainEvents() { return this.events.splice(0); }
  }
  // The twenty drawings in an atlas are key poses. Playback samples the
  // intervals between them at 60 Hz, independently of input and physics.
  const FRAME_MS = 1000 / 60;
  // Snap the start and display time to the same grid. Rounding their
  // difference instead can repeat or skip a sample at 75 or 144 Hz.
  // Round away floating-point noise at the boundary when adding 1000/60.
  function tickAt(ms) { return Math.floor((ms + .5) / FRAME_MS + 1e-6); }
  function timeline(length, keys, loop = true, stops = null) {
    const order = loop ? [...keys, keys[0]] : keys;
    const end = loop ? length : length - 1;
    const times = stops || order.map((_, i) => Math.round(i * end / (order.length - 1)));
    if (times.length !== order.length || times[0] !== 0 || times.at(-1) !== end ||
        times.some((t, i) => i && t <= times[i - 1])) throw new Error("Invalid motion timing");
    const samples = Array.from({ length }, (_, tick) => {
      const i = times.findLastIndex(t => t <= tick);
      const blend = i === times.length - 1 ? 0 : (tick - times[i]) / (times[i + 1] - times[i]);
      return { frame: order[i], nextFrame: order[i + 1] ?? order[i], blend, sample: tick };
    });
    return { length, at: tick => samples[loop ? tick % length : Math.min(length - 1, tick)] };
  }
  const keys = Array.from({length: FRAME_COUNT}, (_, i) => i);
  const first = keys.slice(0, 10), second = keys.slice(10);
  // Keep the two strides in phase with travel. The second has a small
  // variation in weight transfer without shifting either foot plant.
  const cycle = Math.round(CYCLES.walk / FRAME_MS);
  function walkCycle() {
    const stride = cycle / 2;
    const firstStride = timeline(stride, keys);
    const samples = Array.from({ length: cycle }, (_, tick) => {
      if (tick < stride) return firstStride.at(tick);
      const s = (tick - stride) / stride;
      const position = s * FRAME_COUNT + .32 * Math.sin(s * 2 * Math.PI);
      const frame = Math.floor(position);
      return { frame, nextFrame: (frame + 1) % FRAME_COUNT, blend: position - frame, sample: tick };
    });
    return { length: cycle, at: tick => samples[tick % cycle] };
  }
  // The stops describe the rhythm of the drawings, independent of frame rate.
  function timed(order, loop, stops, length = cycle) {
    const end = loop ? length : length - 1;
    return timeline(length, order, loop, stops.map(t => Math.round(t * end / stops.at(-1))));
  }
  function landingTrack(stops, duration) {
    const length = Math.round(duration / FRAME_MS);
    const poses = timeline(length, [...keys, FRAME_COUNT], false, stops);
    const start = stops.at(-2);
    return { length, at(tick) {
      if (tick < start) return poses.at(tick);
      const sample = Math.min(tick, length - 1);
      const t = (sample - start) / (length - 1 - start);
      return { frame: FRAME_COUNT - 1, nextState: "idle", nextFrame: 0, sample,
        blend: t * t * (3 - 2 * t) };
    } };
  }
  // Ease into each turn and ease out on a different beat. Fractional
  // turning points let the return stroke pass between the outbound poses.
  function gesture(stops) {
    const samples = Array.from({ length: cycle }, (_, tick) => {
      const i = Math.max(1, stops.findIndex(([when]) => tick <= when));
      const [start, from] = stops[i - 1], [end, to] = stops[i];
      const u = (tick - start) / (end - start);
      const position = from + (to - from) * u * u * (3 - 2 * u);
      const frame = Math.floor(position);
      return { frame, nextFrame: Math.ceil(position), blend: position - frame, sample: tick };
    });
    return { length: cycle, at: tick => samples[Math.min(tick, cycle - 1)] };
  }
  const tracks = {
    idle: timeline(cycle, keys),
    drag: timeline(cycle, keys),
    walk: walkCycle(),
    headpat: timeline(cycle, keys, false),
    pinch: timeline(cycle, keys, false),
    affection: timeline(cycle, keys, false),
    blink: timeline(Math.round(CYCLES.blink / FRAME_MS), keys, false),
    fall: timeline(Math.round(CYCLES.fall / FRAME_MS), keys, false),
    land: landingTrack(LANDING_STOPS, CYCLES.land),
    recover: landingTrack(RECOVERY_STOPS, CYCLES.recover),
    thinking: timed(keys, true, [0,4,8,13,18,24,29,34,38,42,46,48,50,52,55,60,65,69,73,76,80]),
    speaking: timeline(cycle, keys),
    search: timed(first, true, [0,7,13,19,26,35,44,51,58,65,72]),
    read: timed(second, true, [0,8,13,19,25,34,43,47,50,62,76]),
    code: timed(first, true, [0,10,19,22,25,34,43,52,55,58,68]),
    waiting: timed([10,11,12,13,14,15,16,15,14,15,16,17,18,19], true,
      [0,6,12,17,23,28,33,37,41,45,49,54,60,66,72]),
    done: timed(first, false, [0,10,15,18,21,27,37,46,54,63]),
    // Two seconds per check-in. Retrace neighboring drawings for a wave,
    // a long reach and a sleepy nod without skipping optical-flow pairs.
    welcome: gesture([[0,0],[28,6.6],[43,4.2],[119,19]]),
    stretch: gesture([[0,0],[44,5.3],[63,3.1],[119,9]]),
    seatedStretch: timed(first, false, [0,8,15,26,48,69,89,103,112,119]),
    night: timed(keys, false, [0,5,10,15,20,25,31,38,46,55,65,75,84,91,97,102,107,112,116,119]),
    seatedNight: timed(keys, false, [0,4,8,12,15,18,21,24,27,31,36,41,47,54,64,80,92,102,111,119]),
    seatedDone: timed(first, false, [0,8,14,20,23,31,38,41,51,63]),
    error: timed(second, false, [0,9,18,26,34,42,48,51,62,75])
  };
  Pet.tracks = tracks;
  Pet.frameMs = FRAME_MS;
  return { Pet, PERSONALITIES, WIDTH, HEIGHT, MAX_OVERHANG, FRAME_COUNT, CYCLES, CHAT_CYCLES, clamp };
});
