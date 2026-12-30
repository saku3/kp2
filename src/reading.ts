/** Room left below a target that has just been scrolled into view, in pixels. */
const MARGIN = 16;
/** How much of the previous page stays on screen, so a line cut off at the bottom is shown again. */
const OVERLAP = 48;

/**
 * How far to scroll a pane to read on towards a target (the next step), at most one page at a
 * time so nothing in between is skipped. Null when the target is on screen: it can be acted on.
 *
 * `top` and `bottom` are the target's edges measured from the top of the pane's visible area, and
 * `height` is the height of that area. A target taller than the pane counts as on screen while its
 * last lines fill the pane, having been read through; not when it is scrolled further out. One
 * above the reader is scrolled back to in one go.
 */
export function readingScroll(top: number, bottom: number, height: number): number | null {
  const room = height - (bottom - top);
  const fits = room >= 0;
  const margin = Math.min(Math.max(room, 0), MARGIN);
  // A pixel of tolerance: scroll positions are rounded.
  if (bottom <= 1 || (fits && top < -1)) return top - margin;
  if (!fits && bottom < height - 1) return bottom - height;
  if (bottom <= height + 1) return null;
  const page = Math.max(height - OVERLAP, height / 2);
  return Math.min(page, bottom - height + margin);
}

/**
 * How far to scroll a pane sideways to show a block that is partly or wholly out of view that way,
 * its start first if it is too wide; 0 when it is in view. Measured like the above, from the left.
 */
export function sidewaysScroll(left: number, right: number, width: number): number {
  if (left < -1) return left - MARGIN;
  if (right > width + 1 && left > 1) return Math.min(right - width, left);
  return 0;
}
