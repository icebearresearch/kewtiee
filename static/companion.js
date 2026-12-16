"use strict";

function createCompanion(bridge, label, onOpen, canSpeak) {
  const panel = $("#companion"), toggle = $("#show-companion");
  const enabled = $("#proactive"), quiet = $("#quiet"), preview = $("#preview");
  const kinds = ["welcome", "stretch", "night"];
  const cap = kind => kind[0].toUpperCase() + kind.slice(1);
  let prefs = { proactive: false, quiet: false }, index = 0, next = null;
  let saving = false, checking = false;
  function configure(settings) {
    prefs = settings;
    next = null;
    enabled.checked = prefs.proactive;
    quiet.checked = prefs.quiet;
    toggle.dataset.quiet = String(prefs.quiet);
    $("#companion-info").textContent = label(prefs.quiet ? "companionSilent" :
      prefs.proactive ? "companionInfo" : "companionOff");
    preview.textContent = label("preview" + cap(kinds[index]));
    preview.disabled = !prefs.proactive || prefs.quiet;
  }
  async function save() {
    saving = enabled.disabled = quiet.disabled = preview.disabled = true;
    try {
      configure(await bridge.saveSettings({ proactive: enabled.checked, quiet: quiet.checked }));
    } catch {
      configure(prefs);
      $("#companion-info").textContent = label("companionError");
    } finally {
      saving = enabled.disabled = quiet.disabled = false;
    }
  }
  function queue(kind, demo) {
    next = { phase: kind, personal: true, demo, id: "companion-" + kind,
      text: label("companion" + cap(kind)), expires: performance.now() + 7000 };
  }
  if (bridge) {
    toggle.hidden = false;
    toggle.onclick = () => { onOpen(); panel.hidden = false; };
    $("#close-companion").setAttribute("aria-label", label("petClose"));
    $("#close-companion").onclick = () => { panel.hidden = true; };
    enabled.onchange = quiet.onchange = save;
    preview.onclick = () => {
      panel.hidden = true;
      queue(kinds[index], true);
      index = (index + 1) % kinds.length;
      preview.textContent = label("preview" + cap(kinds[index]));
    };
    const timer = setInterval(async () => {
      if (checking || saving || !prefs.proactive || prefs.quiet) return;
      checking = true;
      try {
        const kind = await bridge.checkIn(canSpeak() && panel.hidden);
        if (kind && prefs.proactive && !prefs.quiet && !saving && panel.hidden && canSpeak())
          queue(kind, false);
      } catch { /* A closing window should never delay the renderer. */ }
      finally { checking = false; }
    }, 5000);
    window.addEventListener("pagehide", () => clearInterval(timer));
  }
  return {
    configure,
    get open() { return !panel.hidden; },
    get quiet() { return prefs.quiet; },
    get enabled() { return prefs.proactive && !prefs.quiet; },
    take() {
      const item = next;
      next = null;
      return item;
    }
  };
}

// A separate, pointer-transparent layer keeps the accents out of Yuki's
// pixel hit test. Advance on the sprite clock even on high-refresh displays.
function createAccent(canvas) {
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  const tau = Math.PI * 2;
  function sparkle(x, y, r, color) {
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    for (const [a,b] of [[1,0],[0,1],[-1,0],[0,-1]])
      ctx.quadraticCurveTo(x, y, x + a*r, y + b*r);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.stroke();
  }
  function heart(x, y, s) {
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(s,s);
    ctx.beginPath();
    ctx.moveTo(0,7);
    ctx.bezierCurveTo(-17,-4,-5,-13,0,-5);
    ctx.bezierCurveTo(5,-13,17,-4,0,7);
    ctx.fillStyle = "#fa8ca9";
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  return function paint(kind, tick) {
    if (!kind || tick >= 120) {
      if (!canvas.hidden) canvas.hidden = true;
      return;
    }
    canvas.hidden = false;
    ctx.clearRect(0,0,220,220);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.4;
    const t = tick / 120, arc = Math.sin(Math.PI*t);
    ctx.globalAlpha = Math.min(1, arc*4);
    if (kind === "welcome") {
      for (let i = 0; i < 3; i++) {
        const u = (t*1.35 - i*.17);
        if (u > 0 && u < 1) heart(177 + 12*Math.sin(tau*u+i), 92-72*u, Math.sin(Math.PI*u)*(1.15-i*.14));
      }
    } else if (kind === "reminder") {
      const x = 174, y = 61 - 12 * arc;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(.43 * Math.sin(4 * tau * t) * (1 - t));
      ctx.fillStyle = "#e68d40";
      ctx.beginPath();
      ctx.arc(0, 17, 3.7, 0, tau);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-11, 15);
      ctx.bezierCurveTo(-5, 10, -12, 0, 0, 0);
      ctx.bezierCurveTo(12, 0, 5, 10, 11, 15);
      ctx.closePath();
      ctx.fillStyle = "#ffc85e";
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      sparkle(x+14, y-2, 4+2*Math.sin(tau*t*3), "#ffd277");
    } else if (kind === "night") {
      const x = 175 + 5*Math.sin(tau*t), y = 55 - 18*arc;
      ctx.beginPath();
      ctx.arc(x,y,12,-Math.PI/2,0,true);
      ctx.bezierCurveTo(x-1,y+2,x-4,y-8,x,y-12);
      ctx.fillStyle = "#ffdb86";
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      sparkle(x+9,y-7,4+2*Math.sin(tau*t*2),"#c2acf7");
      sparkle(x-14,y+16,4+2*Math.cos(tau*t*2),"#ffcc73");
    } else {
      for (const side of [-1,1]) {
        const x = 110 + side*(67+18*arc);
        const y = (kind === "done" ? 68 : 116) - 46*arc;
        sparkle(x,y,8+3*Math.cos(tau*t*2),"#ffd076");
        sparkle(x+side*11,y+16,5+2*Math.sin(tau*t*2),"#b5a4ff");
      }
    }
  };
}
