export type Scheduler = (fn: () => void) => void;

/** Next animation frame, or a short timeout when frames are paused (window hidden or occluded). */
export const frameScheduler: Scheduler = (fn) => {
  if (typeof requestAnimationFrame !== "function") {
    setTimeout(fn, 0);
    return;
  }
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    fn();
  };
  requestAnimationFrame(once);
  setTimeout(once, 50);
};
