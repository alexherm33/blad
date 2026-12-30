'use strict';

/** Enough of the window to get hold of it with the mouse. */
const GRIP = { width: 120, height: 40 };

/**
 * The place and size the window had last time, if that place still exists: the screen it was on
 * may have been unplugged since. Otherwise only the size, and Windows chooses a place.
 */
function usableBounds(bounds, workAreas) {
  const { x, y, width, height } = bounds ?? {};
  if (![width, height].every((side) => Number.isFinite(side) && side > 0)) return {};
  const size = { width: Math.round(width), height: Math.round(height) };
  if (![x, y].every(Number.isFinite)) return size;
  const visible = workAreas.some((area) => {
    const across = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    // The window is moved by its top edge.
    return across >= GRIP.width && y >= area.y - 8 && y <= area.y + area.height - GRIP.height;
  });
  return visible ? { x: Math.round(x), y: Math.round(y), ...size } : size;
}

module.exports = { usableBounds };
