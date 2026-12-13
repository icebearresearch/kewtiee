const { contextBridge, ipcRenderer } = require("electron");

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
  move: (x, y, seated = false, sleeping = false, placed = false, paused = false) =>
    ipcRenderer.send("pet:move", { x, y, seated, sleeping, placed, paused }),
  hit: (active, pressed = false) => ipcRenderer.send("pet:hit", active, pressed),
  onRestored: callback => ipcRenderer.on("pet:restored", (_event, state) => callback(state)),
  visible: active => ipcRenderer.send("pet:visible", active),
  chat: id => ipcRenderer.send("pet:chat", id),
  onChat: callback => ipcRenderer.on("pet:chat-state", (_event, data) => callback(data)),
  quit: () => ipcRenderer.send("pet:quit"),
  onCursor: callback => ipcRenderer.on("pet:cursor", (_event, data) => callback(data)),
  onCancelGesture: callback => ipcRenderer.on("pet:cancel-gesture", () => {
    start = drop = null;
    callback();
  }),
  onHome: callback => ipcRenderer.on("pet:home", () => callback())
}));
