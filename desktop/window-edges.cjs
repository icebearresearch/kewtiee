"use strict";
const { spawn } = require("node:child_process");
const path = require("node:path");
const { createInterface } = require("node:readline");

// Keep the reader asleep between requests. No socket, global hooks, window
// titles or screenshots. Only the chosen edge crosses into the renderer.
function createReader(python, testOwner) {
  let child, pending, timeout;
  function finish(rows) {
    clearTimeout(timeout);
    const done = pending;
    pending = null;
    done?.(rows);
  }
  function close() {
    const old = child;
    child = null;
    finish(null);
    old?.kill();
  }
  function read(id) {
    if (pending) return Promise.resolve(null);
    if (!child) {
      const next = child = spawn(python, ["-I", "-S", "-u", path.join(__dirname, "window_edges.py"),
        String(process.pid), String(testOwner)], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
      const fail = () => { if (child === next) close(); };
      next.on("error", fail);
      next.on("exit", fail);
      next.stdin.on("error", fail);
      createInterface({input:next.stdout}).on("line", line => {
        if (child !== next) return;
        try { finish(JSON.parse(line)); } catch { fail(); }
      });
    }
    return new Promise(resolve => {
      pending = resolve;
      timeout = setTimeout(close, 1200);
      child.stdin.write(String(id) + "\n");
    });
  }
  return { read, close };
}

const SEAT = 210;

function chooseEdge(rows, query, screen, area) {
  const { mode, id, x, y, pointerY, fraction } = query;
  const options = [];
  for (const [key, left, top, right, spans] of rows) {
    for (const [start, end] of spans) {
      const physical = mode === "follow" ? left + fraction * (right - left) :
        mode === "hop" ? (start + end) / 2 : screen.dipToScreenPoint({x: Math.round(x), y: Math.round(y)}).x;
      const point = screen.screenToDipPoint({x: Math.round(physical), y: top});
      const display = screen.getDisplayNearestPoint(point);
      const bounds = area(display);
      const scale = display.scaleFactor;
      const low = Math.max(bounds.left + 110, point.x + (start - physical) / scale + 56);
      const high = Math.min(bounds.left + bounds.width - 110, point.x + (end - physical) / scale - 56);
      if (low > high || point.y < bounds.top + SEAT ||
          point.y > bounds.top + bounds.height - 50) continue;
      const cx = Math.round(Math.max(low, Math.min(high, point.x)));
      const dy = Math.min(Math.abs(point.y - y), Math.abs(point.y - pointerY));
      if (mode === "near" && (Math.abs(cx - x) > 44 || dy > 26)) continue;
      if (mode === "hop" && (key === id || x < bounds.left || x >= bounds.left + bounds.width ||
          y < bounds.top || y > bounds.top + bounds.height)) continue;
      const ratio = mode === "follow" ? fraction : (physical + (cx - point.x) * scale - left) / (right - left);
      const score = mode === "hop" ? Math.hypot(cx - x, point.y - y) : dy;
      options.push({id:key, x:cx - 110, y:point.y - SEAT, fraction:ratio, bounds, score});
    }
  }
  return options.sort((a, b) => a.score - b.score)[0] || null;
}
module.exports = { createReader, chooseEdge };
