"use strict";

const MINUTE = 60000;
// Sample only the duration since the last OS input. No keystrokes, window
// titles or screen contents are involved. Keep this clock across pet redraws.
class CompanionClock {
  constructor() {
    this.next = 0;
    this.night = "";
    this.resetSession();
  }

  resetSession() {
    this.last = null;
    this.active = 0;
    this.away = 0;
    this.returnUntil = 0;
  }

  sample(now, idleSeconds, available) {
    const gap = this.last === null ? 0 : Math.max(0, now - this.last);
    this.last = now;
    const idle = Math.max(0, idleSeconds * 1000);
    // Include a system sleep even if Windows skipped the suspend callback.
    if (gap > 30000) this.away += gap;
    this.away = Math.max(this.away, idle);
    if (this.away >= 5 * MINUTE) this.active = 0;
    if (idle >= 30000) return;
    if (this.away >= 10 * MINUTE) this.returnUntil = now + 45000;
    else if (this.away < 30000 && gap <= 30000) this.active += gap;
    this.away = 0;
    if (!available || now < this.next) return;

    const date = new Date(now);
    const hour = date.getHours();
    let kind;
    if (now < this.returnUntil) {
      kind = "welcome";
      this.returnUntil = 0;
    } else if (this.active >= 120 * MINUTE) {
      kind = "stretch";
      this.active = 0;
    } else if ((hour >= 23 || hour < 5) && this.active >= 15 * MINUTE) {
      if (hour < 5) date.setDate(date.getDate() - 1);
      if (this.night === date.toDateString()) return;
      this.night = date.toDateString();
      kind = "night";
    }
    if (kind) this.next = now + 30 * MINUTE;
    return kind;
  }
}

module.exports = { CompanionClock };
