"use strict";

// The flying question never takes focus or captures clicks. Test against the
// moving ellipse so that a pointer left on the send button won't pop it.
let activeFlight;
function floatQuestion({ question, accent, x, y }, finished = () => {}) {
  activeFlight?.remove();
  const bubble = document.createElement("div");
  activeFlight = bubble;
  bubble.className = "floating-question";
  bubble.style.setProperty("--tint", accent);
  bubble.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.textContent = question;
  bubble.append(text);
  document.body.append(bubble);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const width = bubble.offsetWidth, height = bubble.offsetHeight;
  const edge = width / 2 + 10;
  const center = Math.max(edge, Math.min(innerWidth - edge, x));
  const startY = Math.max(height / 2 + 12, Math.min(innerHeight - height / 2 - 8, y));
  const rise = Math.max(0, Math.min(385, startY - height / 2 - 22));
  const drift = Math.min(32, center - width / 2 - 4, innerWidth - center - width / 2 - 4);
  const start = performance.now();
  let ended = false;
  function finish() {
    if (bubble !== activeFlight) return;
    bubble.remove();
    activeFlight = null;
    finished();
  }
  function pop() {
    ended = true;
    bubble.classList.add("popped");
    if (!reduce) for (let i = 0; i < 15; i++) {
      const particle = document.createElement("i"), angle = i * 2 * Math.PI / 15;
      const dx = Math.cos(angle) * width / 2, dy = Math.sin(angle) * height / 2;
      particle.style.left = width / 2 + dx * .8 + "px";
      particle.style.top = height / 2 + dy * .8 + "px";
      particle.style.setProperty("--dx", Math.cos(angle) * (22 + i % 3 * 10) + "px");
      particle.style.setProperty("--dy", Math.sin(angle) * (20 + i % 4 * 6) + "px");
      bubble.append(particle);
    }
    setTimeout(finish, reduce ? 70 : 470);
  }
  bubble.testPoint = (px, py) => {
    if (ended || performance.now() - start < 300) return;
    const rect = bubble.getBoundingClientRect();
    const dx = (px - rect.left) / rect.width * 2 - 1;
    const dy = (py - rect.top) / rect.height * 2 - 1;
    if (dx * dx + dy * dy <= 1) pop();
  };
  function frame(now) {
    if (ended || bubble !== activeFlight) return;
    const t = Math.max(0, (now - start) / 1000);
    if (t >= 7.5) { finish(); return; }
    const u = t / 7.5;
    const lift = reduce ? Math.min(95, rise) : rise * (.37 * (1 - Math.exp(-t * 2.7)) + .63 * u);
    const cx = center + (reduce ? 0 : drift * Math.sin(t * 1.9) * Math.min(1, t * 2));
    const cy = startY - lift + (reduce ? 0 : Math.sin(t * 3.7) * 5);
    const scale = reduce || t > .7 ? 1 : 1 - .3 * Math.exp(-t * 9);
    bubble.style.transform = "translate3d(" + (cx - width / 2) + "px," + (cy - height / 2) + "px,0) scale(" + scale + ")";
    bubble.style.opacity = Math.min(1, (7.5 - t) / 1.1);
    requestAnimationFrame(frame);
  }
  frame(start);
}
if (window.flightBridge) {
  window.flightBridge.onLaunch(data => floatQuestion(data, () => window.flightBridge.done(data.sequence)));
  window.flightBridge.onPoint(({ x, y }) => activeFlight?.testPoint(x, y));
} else {
  window.addEventListener("pointermove", e => activeFlight?.testPoint(e.clientX, e.clientY), { passive: true });
}
