import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * Follow a drag that starts on a divider. Pointer capture keeps the events coming to the divider
 * even when the pointer is over an iframe, the terminal canvas, or outside the window.
 */
export function followDrag(e: ReactPointerEvent<HTMLElement>, onMove: (ev: PointerEvent) => void, onEnd: () => void): void {
  e.preventDefault();
  const divider = e.currentTarget;
  divider.setPointerCapture(e.pointerId);
  const ends = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;
  const end = () => {
    divider.removeEventListener('pointermove', onMove);
    ends.forEach((type) => divider.removeEventListener(type, end));
    onEnd();
  };
  divider.addEventListener('pointermove', onMove);
  ends.forEach((type) => divider.addEventListener(type, end));
}
