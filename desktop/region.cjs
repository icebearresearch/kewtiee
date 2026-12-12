"use strict";

// Electron's pointer and display coordinates are logical pixels. Thumbnails
// can be downsampled and have their own native pixel dimensions.
function regionAt(point, bounds, size) {
  const dx = point.x - bounds.x, dy = point.y - bounds.y;
  if (!(dx >= 0 && dx < bounds.width && dy >= 0 && dy < bounds.height)) return null;
  function axis(offset, span, pixels, length) {
    const cursor = Math.floor(offset * pixels / span);
    const extent = Math.max(1, Math.round(Math.min(length, span) * pixels / span));
    const start = Math.min(pixels - extent, Math.max(0, cursor - Math.floor(extent / 2)));
    return { start, extent, focus: Math.round(1000 * (cursor - start + .5) / extent) };
  }
  const x = axis(dx, bounds.width, size.width, 640);
  const y = axis(dy, bounds.height, size.height, 360);
  return { rect: { x: x.start, y: y.start, width: x.extent, height: y.extent },
    focus: [x.focus, y.focus] };
}

module.exports = { regionAt };
