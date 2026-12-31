// Notices when the reader moves the text by hand: wheel, trackpad or finger (spec §6.3).

/** The text rests this long before the script goes on from where it is. */
export const HAND_SETTLE_MS = 250;

export interface HandScrollEvents {
  /** Every movement by hand. */
  onMove: () => void;
  /** The text came to rest. */
  onRest: () => void;
}

/** Watches `el` until the returned function is called. */
export function watchHandScroll(el: HTMLElement, events: HandScrollEvents): () => void {
  let moving = false;
  let touching = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const restSoon = (): void => {
    if (timer) clearTimeout(timer);
    timer = touching
      ? null
      : setTimeout(() => {
          moving = false;
          events.onRest();
        }, HAND_SETTLE_MS);
  };
  const move = (): void => {
    moving = true;
    events.onMove();
    restSoon();
  };
  const onWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey && (e.deltaY !== 0 || e.deltaX !== 0)) move(); // ctrl + wheel zooms the page
  };
  const onTouchMove = (): void => {
    touching = true;
    move();
  };
  const onTouchEnd = (): void => {
    touching = false;
    if (moving) restSoon();
  };
  // Momentum after the finger left, or after the last turn of the wheel.
  const onScroll = (): void => {
    if (moving) restSoon();
  };

  const passive = { passive: true } as const;
  el.addEventListener('wheel', onWheel, passive);
  el.addEventListener('touchmove', onTouchMove, passive);
  el.addEventListener('touchend', onTouchEnd, passive);
  el.addEventListener('touchcancel', onTouchEnd, passive);
  el.addEventListener('scroll', onScroll, passive);
  return () => {
    if (timer) clearTimeout(timer);
    el.removeEventListener('wheel', onWheel);
    el.removeEventListener('touchmove', onTouchMove);
    el.removeEventListener('touchend', onTouchEnd);
    el.removeEventListener('touchcancel', onTouchEnd);
    el.removeEventListener('scroll', onScroll);
  };
}
