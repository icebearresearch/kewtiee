"use strict";

function createPetChat({ send, hold, dismiss, label, resize, float, animatePet, capture }) {
  const panel = document.createElement("aside");
  panel.className = "pet-chat";
  panel.tabIndex = -1;
  panel.hidden = true;
  panel.innerHTML = `
    <form>
      <div class="chat-attachment" hidden>
        <canvas width="240" height="136"></canvas>
        <span class="chat-screen-error" role="alert" hidden></span>
        <button type="button" class="chat-remove">×</button>
      </div>
      <button class="chat-screen" type="button" hidden><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="2" y="3" width="16" height="11" rx="2"/><path d="M10 14v3M6 17h8"/></svg></button>
      <button class="chat-memory" type="button"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"><path d="M10 5Q6 2 1.8 4v12Q6 14 10 17Q14 14 18.2 16V4Q14 2 10 5v12"/></svg></button>
      <textarea rows="1" maxlength="800" required></textarea>
      <button class="chat-send" type="submit"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 14V2M2 8l6-6 6 6"/></svg></button>
    </form>
    <section class="memory-panel" hidden>
      <div class="memory-title"><strong data-label="chatMemory"></strong><button class="memory-back" type="button">×</button></div>
      <div class="memory-bond"><span data-label="petBond"></span><b></b><output></output></div>
      <details hidden><summary data-label="chatRecent"></summary>
        <input class="memory-search" type="search" maxlength="120" autocomplete="off">
        <div class="memory-list"></div>
        <button class="memory-more" type="button" data-label="chatMore" hidden></button>
      </details>
      <label><span data-label="chatNote"></span><textarea rows="3" maxlength="500"></textarea></label>
      <label class="memory-option"><input type="checkbox"><span data-label="chatRecall"></span></label>
      <label class="memory-option memory-sync"><input type="checkbox"><span data-label="chatSync"></span></label>
      <p class="memory-session" hidden></p>
      <p class="memory-info" data-label="chatPrivacy"></p>
      <p class="memory-info memory-share" data-label="chatSyncInfo" hidden></p>
      <p class="memory-warning" data-label="chatForget" hidden></p>
      <div class="memory-actions">
        <button class="memory-clear" type="button" data-label="chatClear"></button>
        <button class="memory-save" type="button" data-label="chatSave"></button>
      </div>
    </section>
    <div class="chat-thinking" role="status" hidden><i></i><i></i><i></i>
      <button class="chat-stop" type="button">■</button></div>
    <div class="chat-speech" hidden>
      <div class="chat-log" aria-live="polite"></div>
      <div class="chat-actions">
        <button class="chat-clear" type="button">↺</button>
        <button class="chat-retry" type="button">↻</button>
        <button class="chat-again" type="button">↩</button>
        <button class="chat-close" type="button">×</button>
      </div>
    </div>
    <div class="memory-error" role="alert" hidden></div>`;
  document.body.append(panel);
  const find = selector => panel.querySelector(selector);
  const log = find(".chat-log"), input = find("form textarea"), submit = find(".chat-send");
  const chats = new Map();
  const monitor = find(".chat-screen"), attachment = find(".chat-attachment");
  const canvas = find("canvas"), captureError = find(".chat-screen-error");
  monitor.hidden = !capture;
  let screenshot = null, focusPoint = null, captureRevision = 0;
  let current, language, linger;
  const memoryPanel = find(".memory-panel"), note = find(".memory-panel textarea");
  const recall = find(".memory-option input"), save = find(".memory-save"), clear = find(".memory-clear");
  const error = find(".memory-error"), book = find(".chat-memory");
  const sync = find(".memory-sync input"), session = find(".memory-session");
  const search = find(".memory-search"), more = find(".memory-more"), list = find(".memory-list");
  let searchTimer, searchRevision = 0, shown = 0;
  let memory, memoryRequest = 0;

  function stay() {
    const editing = document.activeElement === input && document.hasFocus();
    hold(!panel.hidden && (!!current?.pending || editing || monitor.disabled || !memoryPanel.hidden || !!linger));
  }
  function measure() {
    if (!panel.hidden) resize(panel.offsetHeight, panel.offsetWidth);
  }
  function fit() {
    input.style.height = "auto";
    input.style.height = Math.min(80, input.scrollHeight) + "px";
    submit.disabled = monitor.disabled || !captureError.hidden || !input.value.trim();
  }
  function discardScreen() {
    captureRevision++;
    screenshot = null;
    focusPoint = null;
    monitor.hidden = !capture;
    book.hidden = false;
    canvas.classList.remove("region");
    monitor.disabled = false;
    attachment.hidden = captureError.hidden = true;
    canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
  }
  find(".chat-remove").onclick = () => {
    discardScreen();
    fit();
    input.focus();
  };
  monitor.onclick = event => {
    if (!event.isTrusted || !capture || panel.hidden || current.pending || monitor.disabled) return;
    attachScreen();
  };
  async function attachScreen(region) {
    discardScreen();
    // Replacing a region with the entire display requires removing it first.
    book.hidden = true;
    monitor.hidden = !!region;
    const revision = captureRevision;
    monitor.disabled = true;
    fit();
    stay();
    let bitmap;
    try {
      const data = region ? region.jpeg : await capture();
      if (revision !== captureRevision) return;
      if (!data) throw new Error();
      const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
      bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      if (revision !== captureRevision) return;
      const scale = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height);
      const w = bitmap.width * scale, h = bitmap.height * scale;
      const context = canvas.getContext("2d");
      context.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      if (region) {
        focusPoint = region.focus;
        canvas.classList.add("region");
        // The target ring is drawn only on the local preview.
        const x = (canvas.width - w) / 2 + w * focusPoint[0] / 1000;
        const y = (canvas.height - h) / 2 + h * focusPoint[1] / 1000;
        context.beginPath();
        context.arc(x, y, 8, 0, Math.PI * 2);
        context.strokeStyle = "#fff";
        context.lineWidth = 4;
        context.stroke();
        context.strokeStyle = "#007880";
        context.lineWidth = 2;
        context.stroke();
      }
      screenshot = data;
      canvas.hidden = false;
    } catch {
      if (revision !== captureRevision) return;
      canvas.hidden = true;
      captureError.textContent = label("chatScreenFailed");
      captureError.hidden = false;
    } finally {
      bitmap?.close();
      if (revision === captureRevision) {
        attachment.hidden = monitor.disabled = false;
        fit();
        input.focus();
        stay();
      }
    }
  }
  function screenMode(mode, replyLength = 0) {
    clearTimeout(linger);
    linger = null;
    panel.dataset.mode = mode;
    error.hidden = true;
    memoryPanel.hidden = mode !== "memory";
    if (memoryPanel.hidden) releaseMemory();
    animatePet(mode === "thinking" ? "thinking" : replyLength ? "speaking" : null, replyLength);
    find("form").hidden = mode !== "input";
    find(".chat-thinking").hidden = mode !== "thinking";
    find(".chat-speech").hidden = mode !== "speech";
    if (mode === "input") {
      log.replaceChildren();
      input.value = current.draft;
      fit();
    }
    if (mode === "thinking") find(".chat-stop").disabled = !!current.stopping;
    if (mode === "speech") {
      const duration = Math.max(18000, Math.min(90000, log.textContent.length * 70));
      linger = setTimeout(() => { linger = null; stay(); }, duration);
    }
    measure();
    stay();
  }
  function speak(turn) {
    current.unread = false;
    const bubble = document.createElement("div");
    bubble.className = turn.error ? "chat-error" : "chat-answer";
    bubble.textContent = turn.error ? label(turn.error) : turn.reply;
    (turn.sources || []).forEach((source, index) => {
      const link = document.createElement("a");
      const url = new URL(source.url);
      if (!["https:", "http:"].includes(url.protocol)) return;
      link.href = url.href;
      link.textContent = "[" + (index + 1) + "] " + source.title + " ↗";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      bubble.append(link);
    });
    log.replaceChildren(bubble);
    find(".chat-retry").hidden = !turn.error;
    screenMode("speech", turn.reply?.length || 0);
    log.scrollTop = 0;
  }
  async function ask(question) {
    if (!question || current.pending || monitor.disabled || !captureError.hidden) return;
    const chat = current;
    const history = screenshot ? [] : chat.turns.map(({ question, reply }) => ({ question, reply }));
    const turn = { question, withScreen: !!screenshot };
    const payload = { character_id: chat.id, language, message: question, history };
    if (screenshot) payload.screen = screenshot;
    else payload.conversation = chat.conversation;
    if (focusPoint) payload.focus = focusPoint;
    discardScreen();
    const start = performance.now();
    chat.pending = crypto.randomUUID();
    chat.latest = turn;
    chat.draft = input.value = "";
    float(question, chat.color, panel.getBoundingClientRect());
    panel.focus({ preventScroll: true });
    screenMode("thinking");
    try {
      const result = await send("pet/chat", { request_id: chat.pending, ...payload });
      if (result.error) turn.error = result.error;
      else {
        turn.reply = result.reply;
        turn.sources = result.sources;
        if (!turn.withScreen) chat.shared = !!result.synced;
        if (result.sharedHistory) chat.turns = [];
        else if (!turn.withScreen) chat.turns.push(turn);
        if (chat.turns.length > 12) chat.turns.shift();
      }
    } catch { turn.error = "requestError"; }
    if (!turn.error) await new Promise(resolve => setTimeout(resolve, Math.max(0, 1100 - (performance.now() - start))));
    chat.pending = null;
    chat.stopping = false;
    chat.unread = true;
    if (chat === current && !panel.hidden) speak(turn);
  }
  input.oninput = () => { current.draft = input.value; fit(); };
  input.onkeydown = event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      if (!screenshot || event.isTrusted) ask(input.value.trim());
    }
  };
  find("form").onsubmit = event => {
    event.preventDefault();
    if (!screenshot || event.isTrusted) ask(input.value.trim());
  };
  find(".chat-stop").onclick = async () => {
    const chat = current;
    if (!chat.pending || chat.stopping) return;
    chat.stopping = find(".chat-stop").disabled = true;
    try { await send("pet/chat/stop", { request_id: chat.pending }); }
    catch { chat.stopping = false; if (chat === current) find(".chat-stop").disabled = false; }
  };
  function resetChat(chat) {
    chat.turns = [];
    chat.conversation = crypto.randomUUID();
    chat.latest = null;
    chat.unread = false;
  }
  function releaseMemory() {
    clearTimeout(searchTimer);
    searchRevision++;
    if (!memory) return;
    memory = null;
    note.value = "";
    find(".memory-list").replaceChildren();
  }
  function backToChat() {
    memoryRequest++;
    screenMode("input");
    input.focus();
  }
  function memoryError(key = "chatMemoryError") {
    error.textContent = label(key);
    error.hidden = false;
    measure();
  }
  function memoryBusy(busy) {
    for (const el of [note, recall, save, clear]) el.disabled = busy;
    sync.disabled = busy || !!memory?.synced;
  }
  function syncOptions() {
    find(".memory-sync").hidden = !memory.syncAvailable || !recall.checked;
    find(".memory-share").hidden = memory.synced ? recall.checked : !(recall.checked && sync.checked);
    find(".memory-info").hidden = memory.synced;
    find(".memory-warning").hidden = memory.synced || recall.checked || !memory.turns.length;
    find(".memory-sync span").textContent = label(memory.synced && !memory.syncError ? "chatSynced" : "chatSync");
    session.hidden = !memory.synced;
    session.textContent = memory.syncError ? label("chatSyncError") :
      memory.session ? "hermes --resume " + memory.session : label("chatSyncPending");
    clear.textContent = label(memory.synced ? "chatStart" : "chatClear");
  }
  function showMemory(data) {
    memory = data;
    current.shared = data.synced;
    note.value = data.note;
    recall.checked = data.enabled;
    sync.checked = data.synced;
    syncOptions();
    const hearts = Math.floor(data.affection / 20);
    find(".memory-bond b").textContent = "♥".repeat(hearts) + "♡".repeat(5 - hearts);
    find(".memory-bond output").textContent = data.affection + "%";
    const recent = find("details");
    recent.open = false;
    recent.hidden = !data.turns.length;
    search.value = "";
    search.placeholder = label("chatHistorySearch");
    search.setAttribute("aria-label", search.placeholder);
    renderTurns(data, false);
    clear.hidden = !data.syncError && !data.turns.length && !current.turns.length;
    memoryBusy(false);
  }
  function renderTurns(data, append) {
    if (!append) { list.replaceChildren(); shown = 0; }
    shown += data.turns.length;
    more.hidden = !data.more;
    more.disabled = false;
    if (!shown) list.textContent = label("chatEmpty");
    for (const turn of data.turns.slice().reverse()) {
      const question = document.createElement("strong"), reply = document.createElement("p");
      question.textContent = turn.question;
      reply.textContent = turn.reply;
      list.append(question, reply);
    }
  }
  async function loadTurns(append, revision) {
    if (!memory || revision !== searchRevision) return;
    try {
      const page = await send("pet/memory", { character_id: current.id, offset: append ? shown : 0, query: search.value });
      if (!memory || revision !== searchRevision) return;
      if (page.syncError) return memoryError("chatSyncError");
      if (page.revision !== memory.revision) return memoryError("memoryChanged");
      renderTurns(page, append);
    } catch { if (revision === searchRevision) memoryError(); }
    finally { if (revision === searchRevision) more.disabled = false; }
  }
  search.oninput = () => {
    clearTimeout(searchTimer);
    more.disabled = true;
    searchTimer = setTimeout(loadTurns, 220, false, ++searchRevision);
  };
  more.onclick = () => { more.disabled = true; loadTurns(true, ++searchRevision); };
  book.onclick = async () => {
    if (current.pending || monitor.disabled || screenshot) return;
    const request = ++memoryRequest;
    book.disabled = true;
    try {
      const data = await send("pet/memory", { character_id: current.id });
      if (request !== memoryRequest || current.pending || monitor.disabled || screenshot) return;
      showMemory(data);
      screenMode("memory");
      memoryPanel.scrollTop = 0;
      find(".memory-back").focus({ preventScroll: true });
    } catch { if (request === memoryRequest) memoryError(); }
    finally { book.disabled = false; }
  };
  find(".memory-back").onclick = backToChat;
  find(".memory-panel details").ontoggle = event => {
    const recent = event.currentTarget;
    if (recent.open) memoryPanel.scrollTop = recent.offsetTop - 6;
  };
  sync.onchange = recall.onchange = syncOptions;
  save.onclick = async () => {
    const chat = current, request = ++memoryRequest;
    const enabled = recall.checked, previous = memory.enabled;
    memoryBusy(true);
    try {
      const result = await send("pet/memory/save", { character_id: chat.id, note: note.value,
        enabled, sync: enabled && sync.checked, revision: memory.revision });
      if (result.saved && previous !== enabled) resetChat(chat);
      if (request !== memoryRequest) return;
      if (result.saved) backToChat();
      else memoryError(result.error);
    } catch { if (request === memoryRequest) memoryError(); }
    finally { if (request === memoryRequest) memoryBusy(false); }
  };
  async function clearChat() {
    const chat = current, request = ++memoryRequest;
    memoryBusy(true);
    find(".chat-clear").disabled = true;
    try {
      const result = await send("pet/memory/clear", { character_id: chat.id, revision: memory?.revision });
      if (!result.cleared) {
        if (request === memoryRequest) memoryError(result.error);
        return;
      }
      resetChat(chat);
      if (request !== memoryRequest) return;
      if (memory && (memory.note !== note.value.trim() || memory.enabled !== recall.checked)) {
        // Keep edits in the open notebook while clearing saved exchanges.
        memory.turns = [];
        memory.session = null;
        memory.syncError = false;
        searchRevision++;
        syncOptions();
        memory.revision = result.revision;
        find(".memory-list").replaceChildren();
        find("details").hidden = clear.hidden = find(".memory-warning").hidden = true;
      } else backToChat();
    } catch { if (request === memoryRequest) memoryError(); }
    finally {
      find(".chat-clear").disabled = false;
      if (request === memoryRequest) memoryBusy(false);
    }
  }
  for (const button of [clear, find(".chat-clear")]) {
    const normal = button.textContent;
    const reset = () => {
      delete button.dataset.confirm;
      if (error.textContent === label("chatSyncReset")) error.hidden = true;
      button.textContent = button === clear ? label(memory?.synced ? "chatStart" : "chatClear") : normal;
    };
    button.onclick = () => {
      if (button.dataset.confirm) {
        reset();
        return clearChat();
      }
      button.dataset.confirm = "true";
      if (memory?.synced || (button !== clear && current.shared)) memoryError("chatSyncReset");
      button.textContent = label("chatMemoryConfirm");
    };
    button.onblur = reset;
  }
  find(".chat-again").onclick = () => { screenMode("input"); input.focus(); };
  find(".chat-retry").onclick = () => {
    if (!current.latest.withScreen) return ask(current.latest.question);
    current.draft = current.latest.question;
    screenMode("input");
    monitor.focus();
  };
  find(".chat-close").onclick = dismiss;
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing && !memoryPanel.hidden) {
      event.preventDefault();
      return backToChat();
    }
    if (event.key === "Escape" && !event.isComposing) { event.preventDefault(); dismiss(); }
  });
  panel.addEventListener("focusin", stay);
  panel.addEventListener("focusout", () => setTimeout(stay));
  window.addEventListener("focus", stay);
  window.addEventListener("blur", stay);
  new ResizeObserver(measure).observe(panel);
  return {
    panel,
    open(character, lang, region) {
      memoryRequest++;
      discardScreen();
      language = lang;
      if (!chats.has(character.id)) chats.set(character.id, {
        id: character.id, color: character.color, turns: [], draft: "", conversation: crypto.randomUUID()
      });
      current = chats.get(character.id);
      panel.style.setProperty("--chat-accent", character.color);
      panel.style.setProperty("--chat-wash", character.wash);
      panel.setAttribute("aria-label", character.name);
      for (const [name, key] of Object.entries({ send: "chatSend", stop: "cancel", close: "petClose",
        screen: "chatScreen", remove: "chatRemoveScreen", memory: "chatMemory",
        clear: "chatClear", again: "chatReply", retry: "retry", thinking: "chatThinking" })) {
        const node = find(".chat-" + name);
        node.title = label(key);
        node.setAttribute("aria-label", label(key));
      }
      input.placeholder = label("chatMessage");
      for (const el of memoryPanel.querySelectorAll("[data-label]")) el.textContent = label(el.dataset.label);
      note.placeholder = label("chatNoteHint");
      find(".memory-back").setAttribute("aria-label", label("petClose"));
      input.setAttribute("aria-label", input.placeholder);
      panel.hidden = false;
      if (current.pending) screenMode("thinking");
      else if (region) {
        current.unread = false;
        screenMode("input");
        linger = setTimeout(() => { linger = null; stay(); }, 20000);
        attachScreen(region);
      } else if (current.unread) speak(current.latest);
      else screenMode("input");
    },
    hide() {
      memoryRequest++;
      releaseMemory();
      discardScreen();
      clearTimeout(linger);
      linger = null;
      if (panel.contains(document.activeElement)) document.activeElement.blur();
      panel.hidden = true;
      stay();
    }
  };
}

if (window.chatBridge) {
  const native = window.chatBridge;
  native.onSide(side => { document.body.dataset.side = side; });
  const auth = new URLSearchParams(location.hash.slice(1)).get("token") || sessionStorage.getItem("chat-token");
  sessionStorage.setItem("chat-token", auth);
  history.replaceState(null, "", location.pathname);
  const send = async (route, body) => {
    const response = await fetch("/api/" + route, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + auth, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!response.ok) throw new Error("requestError");
    return response.json();
  };
  const ready = Promise.all([fetch("/content.json").then(r => r.json()), send("state")]);
  let chat, language, revision = 0;
  native.onSelect(async (id, region) => {
    const request = ++revision;
    if (!id) { chat?.hide(); return; }
    const [copy, state] = await ready;
    if (request !== revision) return;
    language = "en";
    document.documentElement.lang = language;
    chat ??= createPetChat({ send, hold: native.hold, dismiss: native.dismiss, resize: native.resize, float: native.float,
      animatePet: native.animatePet, capture: native.capture,
      label: key => copy[language]?.[key] || "[" + key + "]" });
    const character = state.companions.find(c => c.id === id);
    if (character) chat.open(character, language, region);
  });
}
