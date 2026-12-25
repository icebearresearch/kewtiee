const { contextBridge, ipcRenderer } = require("electron");

// On Windows the polled cursor can still drive chat and head pats while
// the transparent window has stopped receiving actual mouse events.
let watching = false, previousCursor, missedMoves = 0, checkTimer;
let lastInput = performance.now();
function resetProbe() {
  previousCursor = null;
  missedMoves = 0;
  clearTimeout(checkTimer);
  checkTimer = null;
}
function nativeInput(event) {
  if (!event.isTrusted) return;
  lastInput = performance.now();
  resetProbe();
}
function checkInput({ cursor, overChat }) {
  if (!watching || overChat || start || performance.now() - lastInput < 120) {
    if (previousCursor) resetProbe();
    return;
  }
  const last = previousCursor;
  previousCursor = cursor;
  // A stationary mouse over a moving pet need not send pointer events.
  if (!last || (cursor.x === last.x && cursor.y === last.y)) return;
  if (++missedMoves < 3 || checkTimer) return;
  // Let Chromium deliver coalesced events before declaring input lost.
  checkTimer = setTimeout(() => {
    resetProbe();
    ipcRenderer.send("pet:input-stalled");
  }, 420);
}
if (process.platform === "win32") {
  for (const name of ["pointermove", "pointerdown", "pointerup", "pointercancel"])
    window.addEventListener(name, nativeInput, true);
}

// Bind a one-use selection to a physical drag. Page scripts cannot specify
// coordinates or turn normal movement, clicks or cancellation into captures.
let start, drop;
window.addEventListener("pointerdown", e => {
  start = null;
  if (!e.isTrusted || e.button !== 0 || !e.isPrimary) return;
  const handle = e.target.closest?.("#inspect");
  if (handle || e.target.id === "sprite")
    start = { id: e.pointerId, handle: !!handle, x: e.screenX, y: e.screenY };
}, true);
window.addEventListener("pointercancel", () => { start = null; }, true);
window.addEventListener("pointerup", e => {
  const press = start;
  start = drop = null;
  if (!e.isTrusted || !press || press.id !== e.pointerId || e.button !== 0 ||
      !(press.handle || (e.ctrlKey && !e.shiftKey)) ||
      Math.hypot(e.screenX - press.x, e.screenY - press.y) <= 7) return;
  drop = { x: Math.round(e.screenX), y: Math.round(e.screenY) };
  setTimeout(() => { drop = null; }, 0);
}, true);

contextBridge.exposeInMainWorld("desktopPet", Object.freeze({
  inspect: () => {
    if (!drop) return false;
    ipcRenderer.send("pet:inspect", drop);
    drop = null;
    return true;
  },
  init: () => ipcRenderer.invoke("pet:init"),
  edge: query => ipcRenderer.invoke("pet:edge", query),
  seat: value => ipcRenderer.send("pet:seat", value),
  saveSettings: value => ipcRenderer.invoke("pet:settings", value),
  checkIn: available => ipcRenderer.invoke("pet:check-in", available),
  move: (x, y, seated = false, sleeping = false, placed = false, paused = false, manualSleep = false) =>
    ipcRenderer.send("pet:move", { x, y, seated, sleeping, placed, paused, manualSleep }),
  hit: (active, pressed = false) => {
    watching = process.platform === "win32" && active && !pressed;
    if (!watching) resetProbe();
    ipcRenderer.send("pet:hit", active, pressed);
  },
  onRestored: callback => ipcRenderer.on("pet:restored", (_event, state) => callback(state)),
  visible: active => ipcRenderer.send("pet:visible", active),
  chat: id => ipcRenderer.send("pet:chat", id),
  onChat: callback => ipcRenderer.on("pet:chat-state", (_event, data) => callback(data)),
  quit: () => ipcRenderer.send("pet:quit"),
  onCursor: callback => ipcRenderer.on("pet:cursor", (_event, data) => {
    callback(data);
    if (watching) checkInput(data);
  }),
  onCancelGesture: callback => ipcRenderer.on("pet:cancel-gesture", () => {
    start = drop = null;
    resetProbe();
    callback();
  }),
  onHome: callback => ipcRenderer.on("pet:home", () => callback())
}));
