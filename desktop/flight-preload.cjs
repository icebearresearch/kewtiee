const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("flightBridge", Object.freeze({
  onLaunch: callback => ipcRenderer.on("flight:start", (_event, data) => callback(data)),
  onPoint: callback => ipcRenderer.on("flight:point", (_event, point) => callback(point)),
  done: sequence => ipcRenderer.send("flight:done", sequence)
}));
