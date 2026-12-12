/* Shared interaction and motion model for the local playground and desktop overlay. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CompanionPet = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const WIDTH = 220, HEIGHT = 260;
  const FRAME_COUNT = 20;
  const CHAT_CYCLES = { thinking: 3200, speaking: 2000 };
  const CYCLES = { idle: 2400, walk: 1000, blink: 400, headpat: 1250, pinch: 900,
    drag: 1100, fall: 520, land: 560, sleep: 6000, affection: 1500,
    recover: 4800, sit: 2400 };
  const MAX_OVERHANG = 48;
  // Distance from the overlay's top to the seated eyes, including the toolbar.
  const EYE_LINE = { yuki: 132 };
  // Vertical travel in logical pixels at Yuki's five resting angles.
  // The gap between level and chin down is more than twice the others.
  const NOD_Y = [-15, -7, 0, 17, 23];
  const TURN_X = [-20, -10, 0, 10, 20];
  // Land quickly, pause on the watery eyes, then get back up slowly.
  const RECOVERY_STARTS = [0, 80, 160, 260, 390, 560, 820, 1120, 1540, 1940,
    2270, 2560, 2830, 3100, 3380, 3650, 3900, 4150, 4400, 4620];
  // Follow the drawn poses up to roughly half the original head lift, then
  // retrace them. Keep the faster breathing tempo independent of pose count.
  // Lift is the measured rise near the face and cuffs, in canvas pixels.
  const SLEEP = {
    yuki: { rise: [10, 11, 9, 8, 7], lift: [0, .5, 3.5, 5, 8.5], breaths: 2 },
  };
  // Each walking strip covers two steps at the displayed sprite size.
  const STRIDE = 116;
  // Percent of the stride at which each drawing starts. Yuki has several
  // close drawings of the same extended leg just before the loop closes.
  const WALK_STARTS = {
    yuki: [0, 4, 8, 14, 20, 26, 32, 38, 44, 50, 56, 62, 68, 74, 80, 85, 88, 91, 94, 97]
  };
  const ONE_SHOT = new Set(["blink", "land", "fall", "headpat", "pinch", "affection"]);
  const PERSONALITIES = {
    yuki: { speed: 100, idle: 6200, cuddle: 3400, sleep: 52000 },
  };
  const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
  // Pitch and yaw follow the eyes independently, retaining momentum on reversal.
  class HeadAxis {
    constructor(stops) {
      this.stops = stops;
      this.reset();
    }
    reset() {
      this.angle = this.target = this.position = this.speed = 0;
    }
    follow(gaze, dt) {
      const { stops } = this;
      // Hysteresis keeps the head still when the pointer hovers at a boundary.
      const delta = 2 * gaze - this.target;
      if (Math.abs(delta) > .6) this.target += Math.sign(delta);
      const goal = stops[2 + this.target];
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
      this.pitch = new HeadAxis(NOD_Y);
      this.yaw = new HeadAxis(TURN_X);
      this.cursor = null;
    }
    get floor() { return this.bounds.top + this.bounds.height - HEIGHT; }
    get dropThreshold() { return Math.max(96, (this.floor - this.bounds.top) / 2); }
    get displayY() {
      return this.state === "sit" ? this.floor + clamp(this.bounds.overhang || 0, 0, MAX_OVERHANG) : this.y;
    }
    get strideMs() { return STRIDE * 1000 / this.personality.speed; }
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
      const repeats = action === "thinking" ? Infinity : clamp(Math.ceil(length / 75), 1, 3);
      this.chatAction = { action, start: this.clock, cycle, duration: cycle * repeats };
    }
    setBounds(bounds) {
      const grounded = !this.placed && this.state !== "drag" && this.y >= this.floor - 1;
      this.bounds = { ...bounds };
      this.x = clamp(this.x, bounds.left, bounds.left + bounds.width - WIDTH);
      this.y = grounded ? this.floor : clamp(this.y, bounds.top, this.floor);
    }
    enter(state, duration = 0) {
      this.state = state;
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
        this.enter("pinch", 1400);
      } else if (kind === "affection") {
        this.events.push({ type: "affection", character: this.character });
        this.enter("affection", this.personality.cuddle);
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
      if (this.state === "sleep") this.enter("affection", 1300);
      else if (this.state === "walk") this.enter("idle");
    }
    pointerUp(cancelled = false, place = false) {
      if (!this.press) return;
      const press = this.press;
      this.press = null;
      this.lastTouch = this.clock;
      if (this.state === "drag") {
        this.placed = !cancelled && place;
        this.dropStart = this.y;
        const distance = this.floor - this.y;
        if (!this.placed && distance > 1 && !this.reducedMotion) {
          this.enter("fall", Math.max(360, Math.sqrt(2 * distance / 1250) * 1000));
        } else this.land();
      }
      else if (!cancelled && !["pinch", "fall"].includes(this.state) &&
          (this.state === "sit" || this.clock - press.time < 400)) this.react("affection");
    }
    setPaused(value) {
      this.paused = !!value;
      if (!this.press && this.state === "walk") this.enter("idle");
    }
    land(hard = false) {
      if (!this.placed) this.y = this.floor;
      const action = hard && !this.reducedMotion ? "recover" : "land";
      this.enter(action, CYCLES[action]);
      this.events.push({ type: "land", character: this.character });
    }
    sit() {
      if (this.press) return;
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
    sleep() { if (!this.press) { if (!this.placed) this.y = this.floor; this.enter("sleep"); } }
    home() { this.placed = false; this.press = null; this.y = this.floor; this.x = clamp(this.x, this.bounds.left, this.bounds.left + this.bounds.width - WIDTH); this.lastTouch = this.clock; this.enter("affection", 1200); }
    update(milliseconds) {
      const dt = clamp(milliseconds, 0, 80);
      this.clock += dt;
      if (this.chatAction && this.clock - this.chatAction.start >= this.chatAction.duration)
        this.chatAction = null;
      const holdingSmile = this.state === "headpat" && this.clock < this.strokeUntil &&
        this.elapsed >= this.duration * .55 && this.elapsed < this.duration * .75;
      if (!holdingSmile) this.elapsed += dt;
      if (this.press?.zone === "cheek" && this.state !== "drag" && this.state !== "pinch" && this.clock - this.press.time >= 250) this.react("pinch");
      if (this.state === "drag" || this.state === "sleep") return this.snapshot();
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
          const ease = 1 - Math.exp(-dt / 110);
          this.gazeX += (x - this.gazeX) * ease;
          this.gazeY += (y - this.gazeY) * ease;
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
      if (this.chatting) return this.snapshot();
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
          const strides = Math.round((3500 + this.random() * 5000) / this.strideMs);
          this.enter("walk", strides * this.strideMs);
        }
      }
      return this.snapshot();
    }
    snapshot() {
      // A chat gesture changes only the drawing. Preserve the underlying
      // seat, position and pointer tracking when a reply ends.
      if (this.chatAction && this.chatting && (this.state === "sit" || this.state === "idle")) {
        const { action, start, cycle } = this.chatAction;
        const elapsed = this.clock - start;
        const frame = this.reducedMotion ? (action === "thinking" ? 7 : 5) :
          Math.floor((elapsed % cycle) * FRAME_COUNT / cycle);
        return { state: this.state, chatPose: (this.state === "sit" ? "sit-" : "") + action,
          frame, x: this.x, y: this.displayY, direction: this.direction, reduced: this.reducedMotion,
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
      const once = ONE_SHOT.has(this.state);
      const cycle = once ? this.duration || CYCLES[this.state] :
        this.state === "walk" ? this.strideMs : CYCLES[this.state];
      const steps = Math.floor(this.elapsed * FRAME_COUNT / cycle);
      let frame = once ? Math.min(FRAME_COUNT - 1, steps) : steps % FRAME_COUNT;
      let swing = 0;
      if (this.reducedMotion) frame = this.state === "sit" ? 2 : ["headpat", "pinch", "affection"].includes(this.state) ? 10 : 0;
      else if (this.state === "recover") {
        frame = RECOVERY_STARTS.findLastIndex(start => start <= this.elapsed);
      } else if (this.state === "sit") {
        const phase = this.elapsed * 4 / CYCLES.sit;
        const row = Math.floor(phase) % 4;
        const t = phase - Math.floor(phase);
        swing = Math.round(24 * t * t * (3 - 2 * t)) / 24;
        frame = row * 5 + Math.round(2 + this.yaw.angle);
      } else if (this.state === "walk" && WALK_STARTS[this.character]) {
        const percent = (this.elapsed % cycle) * 100 / cycle;
        frame = WALK_STARTS[this.character].findLastIndex(start => start <= percent);
      }
      return { state: this.state, frame, swing, x: this.x, y: this.displayY,
        gazeX: this.state === "sit" && !this.reducedMotion ? Math.round(this.gazeX * 32) / 32 : 0,
        gazeY: this.state === "sit" && !this.reducedMotion ? Math.round(this.gazeY * 32) / 32 : 0,
        headPitch: this.state === "sit" && !this.reducedMotion ? this.pitch.angle : 0,
        headYaw: this.state === "sit" && !this.reducedMotion ? this.yaw.angle : 0,
        direction: this.direction,
        reduced: this.reducedMotion, placed: this.placed, paused: this.paused };
    }
    drainEvents() { return this.events.splice(0); }
  }
  return { Pet, PERSONALITIES, WIDTH, HEIGHT, MAX_OVERHANG, FRAME_COUNT, CYCLES, CHAT_CYCLES, clamp };
});
