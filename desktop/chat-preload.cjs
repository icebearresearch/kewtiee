const { contextBridge, ipcRenderer } = require("electron");

// Only a real click (including keyboard activation) on the monitor button
// grants a single capture, for the duration of that click.
let permitted = false;
window.addEventListener("click", event => {
  permitted = event.isTrusted && !!event.target.closest?.(".chat-screen:enabled");
  if (permitted) setTimeout(() => { permitted = false; }, 0);
}, true);

contextBridge.exposeInMainWorld("chatBridge", Object.freeze({
  capture: () => {
    if (!permitted) return null;
    permitted = false;
    return ipcRenderer.invoke("chat:capture");
  },
  onSelect: callback => ipcRenderer.on("chat:select", (_event, id, region) => callback(id, region)),
  resize: (height, width) => ipcRenderer.send("chat:resize", height, width),
  float: (question, accent) => ipcRenderer.send("chat:float", question, accent),
  onSide: callback => ipcRenderer.on("chat:side", (_event, side) => callback(side)),
  hold: active => ipcRenderer.send("chat:hold", active),
  animatePet: (action, length) => ipcRenderer.send("chat:animate", action, length),
  dismiss: () => ipcRenderer.send("chat:dismiss")
}));
