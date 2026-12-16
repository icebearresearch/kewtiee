"use strict";

function createReminders(api, label, onOpen) {
  const panel = $("#reminders"), list = $("#reminder-list"), toggle = $("#show-reminders");
  const status = $("#reminder-status");
  const seen = new Set();
  let due = [], current, revision = 0, saving = false, nextRefresh = 0;
  const stamp = item => item.id + "/" + item.due;
  function receive(rows) {
    due = rows.filter(row => row.ready);
    const keys = new Set(due.map(stamp));
    for (const key of seen) if (!keys.has(key)) seen.delete(key);
    if (current && !keys.has(current.id)) current = null;
    toggle.textContent = label("reminderTitle") + (due.length ? " (" + due.length + ")" : "");
  }

  function render(rows, selected) {
    list.replaceChildren();
    status.textContent = rows.length ? "" : label("reminderEmpty");
    if (selected) rows.sort((a, b) => Number(stamp(b) === selected) - Number(stamp(a) === selected));
    for (const item of rows) {
      const card = document.createElement("article");
      const time = document.createElement("small"), name = document.createElement("div");
      card.classList.toggle("due", item.ready);
      time.textContent = (item.ready ? label("reminderDue") + " · " : "") + item.local;
      name.textContent = item.title;
      card.append(time, name);
      for (const action of item.ready ? ["done", "snooze"] : ["cancel"]) {
        const button = document.createElement("button");
        button.textContent = label({done:"reminderDone", snooze:"reminderSnooze", cancel:"reminderCancel"}[action]);
        button.onclick = () => change(item.id, action);
        card.append(button);
      }
      list.append(card);
    }
  }
  async function refresh(selected) {
    const request = ++revision;
    nextRefresh = Date.now() + 10000;
    try {
      const { reminders } = await api("pet/reminders");
      if (request !== revision || panel.hidden) return;
      receive(reminders);
      render(reminders, selected);
    } catch {
      if (request === revision) status.textContent = label("reminderError");
    }
  }
  async function change(id, action) {
    if (saving) return;
    saving = true;
    revision++;
    list.inert = true;
    try {
      await api("pet/reminders", { action, reminder_id: id });
      await refresh();
    } catch {
      await refresh();
      status.textContent = label("reminderError");
    } finally {
      saving = list.inert = false;
    }
  }
  function open(selected) {
    onOpen();
    if (selected) seen.add(selected);
    current = null;
    panel.hidden = false;
    list.replaceChildren();
    status.textContent = "";
    refresh(selected);
  }
  toggle.onclick = () => open();
  $("#close-reminders").setAttribute("aria-label", label("petClose"));
  $("#close-reminders").onclick = () => {
    revision++;
    panel.hidden = true;
    list.replaceChildren();
  };
  return {
    open,
    get visible() { return !panel.hidden; },
    receive(rows, version) {
      if (version !== revision || saving) return;
      const changed = due.map(stamp).join() !== rows.map(stamp).join();
      if (changed) receive(rows);
      if (!panel.hidden && (changed || Date.now() >= nextRefresh)) refresh();
    },
    get version() { return revision; },
    alert(available, now, hovering) {
      if (!available) {
        current = null;
        return;
      }
      if (current && hovering) current.expires = Math.max(current.expires, now + 2500);
      if (current && now >= current.expires) {
        seen.add(current.id);
        current = null;
      }
      if (!current && due.length > seen.size) {
        const item = due.find(row => !seen.has(stamp(row)));
        current = { phase: "reminder", id: stamp(item), text: item.title, expires: now + 15000 };
      }
      return current;
    }
  };
}
