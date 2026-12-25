"use strict";
const { app, BrowserWindow, desktopCapturer, ipcMain, powerMonitor, screen, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const { WIDTH, HEIGHT, MAX_OVERHANG, clamp } = require("../static/pet-engine.js");
const { CompanionClock } = require("./companion.cjs");
const { createReader, chooseEdge } = require("./window-edges.cjs");
const { regionAt } = require("./region.cjs");
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = name => { const index = args.indexOf(name); return index < 0 ? null : args[index + 1]; };
const testing = flag("--test");
const manifestId = /^name:\s*([a-z][a-z0-9-]+)$/m.exec(fs.readFileSync(path.join(root, "plugin.yaml"), "utf8"))?.[1];
const home = option("--home");
const directory = option("--data-dir") || (home && manifestId ? path.join(home, "plugin-data", manifestId) : null);
if (!directory || !path.isAbsolute(directory)) { console.error("Pass an absolute --data-dir or --home path."); app.exit(2); }
else {
  const dataDirectory = path.resolve(directory);
  fs.mkdirSync(dataDirectory, { recursive: true });
  app.setPath("userData", path.join(dataDirectory, "desktop-runtime"));
  app.setPath("sessionData", path.join(dataDirectory, "desktop-runtime", "session"));
  if (!app.requestSingleInstanceLock()) app.quit();
  else run(dataDirectory).catch(error => { console.error(error.message); app.exit(1); });
}

async function run(dataDirectory) {
  let backend, petWindow, cursorTimer, localURL;
  let chatWindow, chatId, chatLoaded = false, chatHeight = 74, chatWidth = 312;
  let capturing = false, chatRevision = 0, queuedRegion = null;
  let flightWindow, flightReady, flightRect, flightSequence = 0, lastFlightCursor;
  let selectedVisible = false, interactive = false, chatHeld = false;
  let replacement, replaceTimer, replacementTimeout, wakeTimer;
  let pose = {}, gesture = false;
  const settingsFile = path.join(dataDirectory, "companion.json");
  let settings = { proactive: true, quiet: false };
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    settings = { proactive: saved.proactive !== false, quiet: saved.quiet === true };
  } catch (error) {
    if (error.code !== "ENOENT") settings.quiet = true;
  }
  const companion = new CompanionClock();
  let locked = false;
  const readiness = path.join(dataDirectory, "desktop-ready.json");
  const python = option("--python") || process.env.HERMES_PYTHON || "python";
  const testOwner = testing ? Number(option("--edge-test-pid")) : 0;
  const edges = process.platform === "win32" && (!testing || testOwner > 0)
    ? createReader(python, testOwner) : null;
  let seat = null;
  function area(display) {
    const r = display.workArea, screenRect = display.bounds;
    const bottom = screenRect.y + screenRect.height - (r.y + r.height);
    return { left: r.x, top: r.y, width: r.width, height: r.height,
      overhang: clamp(bottom, 0, MAX_OVERHANG) };
  }
  function ownedWindow(window) { return window && !window.isDestroyed(); }
  function validSender(event, win = petWindow) {
    return ownedWindow(win) && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url.startsWith(`${new URL(localURL).origin}/pet`);
  }
  function protect(window) {
    window.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url);
        if (["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password && parsed.origin !== new URL(localURL).origin && !testing) shell.openExternal(parsed.href);
      } catch { /* Invalid URLs never leave the application. */ }
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", event => event.preventDefault());
    window.webContents.on("will-attach-webview", event => event.preventDefault());
  }
  function chatSender(event) {
    return ownedWindow(chatWindow) && event.sender === chatWindow.webContents &&
      event.senderFrame === chatWindow.webContents.mainFrame &&
      event.senderFrame.url === new URL("/chat", localURL).href;
  }
  function positionChat() {
    if (!chatId || !ownedWindow(chatWindow) || !ownedWindow(petWindow)) return;
    const pet = petWindow.getBounds(), work = screen.getDisplayMatching(pet).workArea;
    const width = Math.min(chatWidth, work.width), height = Math.min(chatHeight, work.height);
    const right = work.x + work.width, bottom = work.y + work.height;
    // Reserve the full answer width even for the small thought bubble.
    let side = "right", x = pet.x + WIDTH - 44, y = pet.y + 163 - height;
    if (x + 322 > right) { x = pet.x + 44 - width; side = "left"; }
    if (side === "left" && pet.x + 44 - 322 < work.x) {
      x = pet.x + (WIDTH - width) / 2;
      side = pet.y >= work.y + height ? "above" : "below";
      y = side === "above" ? pet.y - height : pet.y + HEIGHT;
    }
    chatWindow.webContents.send("chat:side", side);
    chatWindow.setBounds({ x: Math.round(clamp(x, work.x, right - width)),
      y: Math.round(clamp(y, work.y, bottom - height)), width, height }, false);
  }
  async function fly(question, accent) {
    const sequence = ++flightSequence;
    const origin = chatWindow.getBounds(), work = screen.getDisplayMatching(origin).workArea;
    const width = Math.min(350, work.width), height = Math.min(550, work.height);
    const cx = origin.x + origin.width / 2, cy = origin.y + origin.height / 2;
    const x = Math.round(clamp(cx - width / 2, work.x, work.x + work.width - width));
    const y = Math.round(clamp(cy + 68 - height, work.y, work.y + work.height - height));
    if (!ownedWindow(flightWindow)) {
      flightWindow = new BrowserWindow({ x, y, width, height, frame: false, transparent: true,
        show: false, skipTaskbar: true, focusable: false, alwaysOnTop: true, resizable: false,
        movable: false, hasShadow: false, backgroundColor: "#00000000",
        webPreferences: { preload: path.join(__dirname, "flight-preload.cjs"), sandbox: true,
          contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
          ...(testing ? { offscreen: true } : {}) } });
      flightWindow.setIgnoreMouseEvents(true);
      protect(flightWindow);
      flightWindow.on("closed", () => { flightRect = flightWindow = null; });
      flightReady = flightWindow.loadURL(new URL("/flight", localURL).href);
    }
    await flightReady;
    if (sequence !== flightSequence || !ownedWindow(flightWindow)) return;
    flightRect = { x, y, width, height };
    lastFlightCursor = null;
    flightWindow.setBounds(flightRect, false);
    flightWindow.webContents.send("flight:start", { question, accent, x: cx - x, y: cy - y, sequence });
    if (!testing) flightWindow.showInactive();
  }
  function selectChat() {
    chatWindow.webContents.send("chat:select", chatId, queuedRegion);
    queuedRegion = null;
  }
  function toggleChat(id, region = null) {
    chatRevision++;
    if (!id || chatId !== id) chatHeld = false;
    chatId = id;
    queuedRegion = region;
    if (!id) {
      if (ownedWindow(chatWindow)) {
        chatWindow.hide();
        if (chatLoaded) chatWindow.webContents.send("chat:select", null);
      }
      return;
    }
    if (!ownedWindow(chatWindow)) {
      chatWindow = new BrowserWindow({ width: 326, height: chatHeight, frame: false, transparent: true,
        show: false, skipTaskbar: true, alwaysOnTop: true, resizable: false, movable: false, hasShadow: false,
        backgroundColor: "#00000000", autoHideMenuBar: true,
        webPreferences: { preload: path.join(__dirname, "chat-preload.cjs"), sandbox: true, contextIsolation: true,
          nodeIntegration: false, webSecurity: true, backgroundThrottling: false, ...(testing ? { offscreen: true } : {}) } });
      protect(chatWindow);
      chatWindow.on("closed", () => {
        queuedRegion = null;
        chatRevision++;
        chatWindow = null;
        chatLoaded = false;
        chatId = null;
        if (ownedWindow(petWindow)) petWindow.webContents.send("pet:chat-state", { dismiss: true });
      });
      chatWindow.webContents.on("did-finish-load", () => {
        chatLoaded = true;
        if (chatId) selectChat();
      });
      const url = new URL(localURL);
      url.pathname = "/chat";
      chatWindow.loadURL(url.href);
    } else if (chatLoaded) selectChat();
    positionChat();
  }
  function cleanup() {
    edges?.close();
    clearInterval(cursorTimer);
    if (backend && backend.exitCode === null) backend.kill();
    try { const current = JSON.parse(fs.readFileSync(readiness, "utf8")); if (current.pid === process.pid) fs.unlinkSync(readiness); } catch { /* An absent readiness file needs no cleanup. */ }
  }
  app.on("before-quit", cleanup);
  process.on("exit", () => { if (backend && backend.exitCode === null) backend.kill(); });
  app.on("window-all-closed", () => app.quit());
  app.on("second-instance", () => { if (ownedWindow(petWindow)) petWindow.webContents.send("pet:home"); });
  await app.whenReady();
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.on("will-download", event => event.preventDefault());
  backend = spawn(python, ["-m", "expedition.server", "--data-dir", dataDirectory], { cwd: root, windowsHide: true,
    env: { ...process.env, PYTHONUTF8: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  localURL = await new Promise((resolve, reject) => {
    let output = "", errorOutput = "";
    const timeout = setTimeout(() => reject(new Error("Local companion service did not start.")), 20000);
    backend.stdout.on("data", data => {
      output = (output + data.toString()).slice(-4096);
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[A-Za-z0-9_-]+/);
      if (match) { clearTimeout(timeout); resolve(match[0]); }
    });
    backend.stderr.on("data", data => { errorOutput = (errorOutput + data.toString()).slice(-1200); });
    backend.once("error", error => { clearTimeout(timeout); reject(error); });
    backend.once("exit", code => { clearTimeout(timeout); reject(new Error(`Local service exited (${code}): ${errorOutput}`)); if (ownedWindow(petWindow)) app.quit(); });
  });
  const initial = area(screen.getPrimaryDisplay());
  function createPetWindow(x, y) {
    const win = new BrowserWindow({ width: WIDTH, height: HEIGHT, x, y,
      transparent: true, frame: false, resizable: false, movable: false, skipTaskbar: true, alwaysOnTop: true,
      focusable: false, show: false, hasShadow: false, backgroundColor: "#00000000", autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false,
        sandbox: true, webSecurity: true, backgroundThrottling: false, ...(testing ? { offscreen: true } : {}) } });
    win.setAlwaysOnTop(true, "floating");
    win.setIgnoreMouseEvents(true);
    protect(win);
    win.once("closed", () => {
      if (win === petWindow) closeCompanion();
    });
    return win;
  }
  petWindow = createPetWindow(Math.round(initial.left + (initial.width - WIDTH) * .5), initial.top + initial.height - HEIGHT);
  const petURL = new URL(localURL); petURL.pathname = "/pet";
  ipcMain.handle("pet:init", event => {
    if (!validSender(event) && !(replacement && validSender(event, replacement))) throw new Error("Invalid sender");
    return { area: area(screen.getDisplayMatching(petWindow.getBounds())), settings, edges: !!edges };
  });
  ipcMain.handle("pet:edge", async (event, query) => {
    if (!validSender(event) || !edges || !query ||
        !["near","hop","follow"].includes(query.mode) ||
        ![query.x, query.y, query.pointerY, query.fraction].every(Number.isFinite) ||
        !Number.isSafeInteger(query.id) || query.fraction < 0 || query.fraction > 1) return null;
    // A locked desktop cannot report usable geometry. Keep the last seat
    // until the display is available instead of interpreting it as a close.
    if (locked) return undefined;
    const rows = await edges.read(query.mode === "follow" ? query.id : 0);
    if (locked) return undefined;
    if (!rows || !validSender(event)) return null;
    return chooseEdge(rows, query, screen, area);
  });
  ipcMain.on("pet:seat", (event, value) => {
    if (validSender(event)) seat = value;
  });
  ipcMain.handle("pet:settings", (event, value) => {
    if (!validSender(event) || typeof value?.quiet !== "boolean" ||
        typeof value.proactive !== "boolean") throw new Error("Invalid companion settings");
    const next = { proactive: value.proactive, quiet: value.quiet };
    fs.writeFileSync(settingsFile, JSON.stringify(next), { mode: 0o600 });
    companion.resetSession();
    settings = next;
    return settings;
  });
  ipcMain.handle("pet:check-in", (event, available) => {
    if (!validSender(event) || locked || settings.quiet || !settings.proactive) return;
    const idle = powerMonitor.getSystemIdleTime();
    return companion.sample(Date.now(), idle, available === true && selectedVisible &&
      !capturing && !gesture && !replacement && !replaceTimer && !chatId);
  });
  let aboveBar = false;
  function ensurePetLayer(overhang = aboveBar) {
    if (overhang === aboveBar && petWindow.isAlwaysOnTop()) return;
    aboveBar = overhang;
    petWindow.setAlwaysOnTop(true, aboveBar ? "pop-up-menu" : "floating");
  }
  ipcMain.on("pet:move", (event, value) => {
    if (!validSender(event) || !value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return;
    const display = area(screen.getDisplayNearestPoint({ x: Math.round(value.x + WIDTH / 2), y: Math.round(value.y + HEIGHT / 2) }));
    const x = Math.round(clamp(value.x, display.left, display.left + display.width - WIDTH));
    const floor = display.top + display.height - HEIGHT;
    const overhang = value.seated === true ? display.overhang : 0;
    pose = { seated: value.seated === true, sleeping: value.sleeping === true, manualSleep: value.manualSleep === true,
      placed: value.placed === true, paused: value.paused === true };
    const y = Math.round(clamp(value.y, display.top, floor + overhang));
    if (gesture || aboveBar !== (y > floor)) ensurePetLayer(y > floor);
    const current = petWindow.getBounds();
    if (current.x !== x || current.y !== y) {
      petWindow.setPosition(x, y, false);
      positionChat();
    }
  });
  let maskingPet = false;
  function syncMouseInput() {
    petWindow.setIgnoreMouseEvents(maskingPet || !interactive);
  }
  function cancelGesture() {
    gesture = false;
    if (ownedWindow(petWindow)) petWindow.webContents.send("pet:cancel-gesture");
  }
  function discardReplacement() {
    clearTimeout(replacementTimeout);
    if (ownedWindow(replacement)) replacement.destroy();
    replacement = null;
  }
  // On Windows an idle or resumed window can stop delivering clicks even
  // after its click-through flag has been cleared. Keep the original alive
  // until another native surface has loaded and drawn Yuki successfully.
  function queueReplacement(delay = 1250) {
    clearTimeout(replaceTimer);
    discardReplacement();
    replaceTimer = setTimeout(() => {
      replaceTimer = null;
      if (!ownedWindow(petWindow) || !selectedVisible) return;
      if (gesture || capturing) return queueReplacement();
      const { x, y } = petWindow.getBounds();
      const next = replacement = createPetWindow(x, y);
      replacementTimeout = setTimeout(discardReplacement, 20000);
      next.loadURL(petURL.href).catch(() => {
        if (next === replacement) discardReplacement();
      });
    }, delay);
  }
  function swapPet() {
    if (gesture || capturing) return queueReplacement();
    clearTimeout(replacementTimeout);
    const previous = petWindow;
    const { x, y } = previous.getBounds();
    petWindow = replacement;
    replacement = null;
    petWindow.setPosition(x, y, false);
    petWindow.setAlwaysOnTop(true, aboveBar ? "pop-up-menu" : "floating");
    petWindow.webContents.send("pet:restored", { ...pose, seat, settings, x, y, chatOpen: !!chatId, chatHeld });
    syncMouseInput();
    if (!testing) petWindow.showInactive();
    previous.destroy();
    positionChat();
  }
  function restoreInput() {
    if (!ownedWindow(petWindow)) return;
    cancelGesture();
    // Reapply even when the cursor hasn't crossed a hit boundary since sleep.
    syncMouseInput();
    petWindow.webContents.invalidate();
    clearTimeout(wakeTimer);
    // Display restoration can finish after resume. Use the latest hit, and
    // leave any new drag alone when the delayed refresh runs.
    wakeTimer = setTimeout(() => {
      if (ownedWindow(petWindow)) syncMouseInput();
    }, 1000);
  }
  let lastTick = Date.now();
  function lockPet() {
    locked = true;
    cancelGesture();
  }
  function resumePet() {
    locked = false;
    lastTick = Date.now();
    restoreInput();
    if (process.platform === "win32") queueReplacement();
  }
  function suspendPet() {
    locked = true;
    clearTimeout(replaceTimer);
    replaceTimer = null;
    discardReplacement();
    cancelGesture();
  }
  powerMonitor.on("suspend", suspendPet);
  powerMonitor.on("lock-screen", lockPet);
  powerMonitor.on("resume", resumePet);
  powerMonitor.on("unlock-screen", resumePet);
  function closeCompanion() {
    clearTimeout(replaceTimer);
    discardReplacement();
    clearTimeout(wakeTimer);
    powerMonitor.off("suspend", suspendPet);
    powerMonitor.off("lock-screen", lockPet);
    powerMonitor.off("resume", resumePet);
    powerMonitor.off("unlock-screen", resumePet);
    if (ownedWindow(chatWindow)) chatWindow.destroy();
    if (ownedWindow(flightWindow)) flightWindow.destroy();
  }
  let retryInputAfter = 0;
  ipcMain.on("pet:input-stalled", event => {
    if (process.platform !== "win32" || !validSender(event) || !selectedVisible ||
        !interactive || gesture || capturing || replacement || replaceTimer ||
        Date.now() < retryInputAfter) return;
    retryInputAfter = Date.now() + 30000;
    queueReplacement(0);
  });
  ipcMain.on("pet:hit", (event, value, pressed) => {
    if (!validSender(event) || typeof value !== "boolean") return;
    // Reassert stacking on pickup and release, even without a taskbar crossing.
    // Raise once without activating the window or interrupting pointer capture.
    if (gesture !== (pressed === true)) {
      ensurePetLayer();
      if (pressed === true && petWindow.isVisible()) petWindow.moveTop();
    }
    gesture = pressed === true;
    interactive = value;
    if (!maskingPet) syncMouseInput();
  });
  ipcMain.on("pet:visible", (event, value) => {
    if (replacement && validSender(event, replacement) && value === true) return swapPet();
    if (!validSender(event) || typeof value !== "boolean") return;
    selectedVisible = value;
    if (!testing && value) petWindow.showInactive();
    else if (!value) petWindow.hide();
  });
  ipcMain.on("pet:chat", (event, id) => {
    if (validSender(event) && (id === null || id === "yuki")) toggleChat(id);
  });
  async function captureScreen(point = null) {
    if (!ownedWindow(petWindow) || capturing) return null;
    const revision = chatRevision;
    let mask, captureTimer;
    capturing = true;
    try {
      const display = point ? screen.getDisplayNearestPoint(point) : screen.getDisplayMatching(petWindow.getBounds());
      const { width, height } = display.bounds;
      const scale = Math.min(display.scaleFactor, (point ? 3840 : 1920) / Math.max(width, height));
      if (point) {
        // Keep the native input surface alive while the selection is captured.
        maskingPet = true;
        syncMouseInput();
        mask = await petWindow.webContents.insertCSS("body { opacity: 0 !important }");
        // Allow the compositor to remove Yuki from the underlying text.
        await new Promise(resolve => setTimeout(resolve, 80));
        if (revision !== chatRevision || !ownedWindow(petWindow)) return null;
      }
      // Test fixtures never enumerate or capture actual desktop sources.
      const request = testing
        ? petWindow.webContents.capturePage().then(thumbnail => [{ display_id: "other" }, { display_id: String(display.id), thumbnail }])
        : desktopCapturer.getSources({ types: ["screen"],
            thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) } });
      // Focus hides the pet during capture. Discard late results and always
      // unmask it if the desktop compositor stops answering.
      const sources = point ? await Promise.race([request, new Promise(resolve => {
        captureTimer = setTimeout(() => resolve([]), 3000);
      })]) : await request;
      let image = sources.find(source => source.display_id === String(display.id))?.thumbnail;
      if (revision !== chatRevision || !image || image.isEmpty()) return null;
      let focus;
      if (point) {
        const region = regionAt(point, display.bounds, image.getSize());
        if (!region) return null;
        image = image.crop(region.rect);
        if (image.isEmpty()) return null;
        focus = region.focus;
      }
      for (const quality of [88, 72, 55]) {
        const jpeg = image.toJPEG(quality);
        if (jpeg.length && jpeg.length <= 1536 * 1024) return { jpeg: jpeg.toString("base64"), focus };
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(captureTimer);
      try {
        if (mask && ownedWindow(petWindow)) await petWindow.webContents.removeInsertedCSS(mask);
      } finally {
        capturing = maskingPet = false;
        // The cursor may have moved during capture, or stayed over Yuki without
        // generating another hit transition. Apply the latest hit in either case.
        if (point && ownedWindow(petWindow)) syncMouseInput();
      }
    }
  }
  ipcMain.handle("chat:capture", async event => {
    if (!chatSender(event) || !chatId || (!testing && !chatWindow.isVisible())) return null;
    return (await captureScreen())?.jpeg || null;
  });
  ipcMain.on("pet:inspect", async (event, point) => {
    if (!validSender(event) || !selectedVisible || !Number.isSafeInteger(point?.x) || !Number.isSafeInteger(point?.y)) return;
    const revision = chatRevision;
    const result = await captureScreen(point);
    if (revision === chatRevision && ownedWindow(petWindow) && selectedVisible)
      toggleChat("yuki", result || { failed: true });
  });
  ipcMain.on("chat:float", (event, question, accent) => {
    if (chatSender(event) && chatId && typeof question === "string" && question.length <= 800 &&
        typeof accent === "string" && /^#[0-9a-f]{6}$/i.test(accent)) fly(question, accent).catch(() => {});
  });
  ipcMain.on("flight:done", (event, sequence) => {
    if (ownedWindow(flightWindow) && event.sender === flightWindow.webContents && sequence === flightSequence) {
      flightRect = null;
      flightWindow.hide();
    }
  });
  ipcMain.on("chat:resize", (event, height, width) => {
    if (!chatSender(event) || !chatId || !Number.isFinite(height) || !Number.isFinite(width)) return;
    chatHeight = clamp(Math.ceil(height) + 24, 62, 420);
    chatWidth = clamp(Math.ceil(width) + 32, 100, 368);
    positionChat();
    if (!testing && !chatWindow.isVisible()) chatWindow.showInactive();
  });
  ipcMain.on("chat:animate", (event, action, length) => {
    if (chatSender(event) && chatId && ownedWindow(petWindow) && [null, "thinking", "speaking"].includes(action) &&
        Number.isInteger(length) && length >= 0 && length <= 3000)
      petWindow.webContents.send("pet:chat-state", { action, length });
  });
  ipcMain.on("chat:hold", (event, hold) => {
    if (chatSender(event) && chatId && ownedWindow(petWindow) && typeof hold === "boolean") {
      chatHeld = hold;
      petWindow.webContents.send("pet:chat-state", { hold });
    }
  });
  ipcMain.on("chat:dismiss", event => {
    if (chatSender(event) && ownedWindow(petWindow)) petWindow.webContents.send("pet:chat-state", { dismiss: true });
  });
  ipcMain.on("pet:quit", event => { if (validSender(event)) app.quit(); });
  await petWindow.loadURL(petURL.href);
  let lastPointer;
  if (!testing) cursorTimer = setInterval(() => {
    if (!ownedWindow(petWindow)) return;
    // Some Windows hibernations skip Electron's resume event.
    const now = Date.now();
    if (now - lastTick > 30000) resumePet();
    lastTick = now;
    const cursor = screen.getCursorScreenPoint(), window = petWindow.getBounds();
    if (flightRect && (lastFlightCursor?.x !== cursor.x || lastFlightCursor?.y !== cursor.y)) {
      const x = cursor.x - flightRect.x, y = cursor.y - flightRect.y;
      if (lastFlightCursor && x >= 0 && y >= 0 && x <= flightRect.width && y <= flightRect.height)
        flightWindow.webContents.send("flight:point", { x, y });
      lastFlightCursor = cursor;
    }
    const rect = chatId && ownedWindow(chatWindow) && chatWindow.isVisible() && chatWindow.getBounds();
    const overChat = !!rect && cursor.x >= rect.x && cursor.x < rect.x + rect.width &&
      cursor.y >= rect.y && cursor.y < rect.y + rect.height;
    // Keep sampling at full rate. An unchanged pointer outside both windows
    // only needs a periodic display refresh. Never skip hover or drag events.
    const inside = cursor.x >= window.x && cursor.x < window.x + window.width &&
      cursor.y >= window.y && cursor.y < window.y + window.height;
    if (!gesture && !inside && !overChat && lastPointer?.win === petWindow &&
        !lastPointer.inside && !lastPointer.overChat && cursor.x === lastPointer.x &&
        cursor.y === lastPointer.y && now - lastPointer.time < 500 && now >= lastPointer.time) return;
    lastPointer = { win: petWindow, x: cursor.x, y: cursor.y, inside, overChat, time: now };
    const displayArea = area(screen.getDisplayMatching(window));
    const cursorArea = gesture ? area(screen.getDisplayNearestPoint(cursor)) : displayArea;
    petWindow.webContents.send("pet:cursor", { cursor, window, overChat, area: displayArea, cursorArea });
  }, 16);
  fs.writeFileSync(readiness, JSON.stringify({ pid: process.pid, url: localURL, started_at: new Date().toISOString() }), { mode: 0o600 });
}
