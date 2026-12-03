let stopCurrent: (() => void) | null = null;

/**
 * Glides the page to an element at an even, gentle pace. Native smooth scrolling rushes through
 * long distances and differs between browsers. The target is measured on every frame, so photos
 * loading on the way can't make it miss. Touching the screen or using the wheel stops it.
 */
export function glideTo(
  getElement: () => HTMLElement | null,
  { block = "start", margin = 24 }: { block?: "start" | "center"; margin?: number } = {},
) {
  stopCurrent?.();

  const targetY = () => {
    const el = getElement();
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const gap =
      block === "center" ? Math.max(margin, (window.innerHeight - box.height) / 2) : margin;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    return Math.max(0, Math.min(max, box.top + window.scrollY - gap));
  };
  const jump = (top: number) => window.scrollTo({ top, behavior: "instant" });

  const first = targetY();
  if (first === null) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    jump(first);
    return;
  }

  const from = window.scrollY;
  // Longer way, more time: about 0.8s nearby, 2.4s across the whole page.
  const duration = Math.min(2400, Math.max(800, 600 + Math.abs(first - from) * 0.25));
  let start = 0;
  let frame = 0;

  const stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("wheel", stop);
    window.removeEventListener("touchstart", stop);
    if (stopCurrent === stop) stopCurrent = null;
  };
  const step = (now: number) => {
    start ||= now;
    const progress = Math.min(1, (now - start) / duration);
    // Ease in and out along a sine curve: no sudden burst of speed in the middle.
    const eased = (1 - Math.cos(Math.PI * progress)) / 2;
    const to = targetY();
    if (to === null) return stop();
    jump(from + (to - from) * eased);
    if (progress < 1) frame = requestAnimationFrame(step);
    else stop();
  };

  stopCurrent = stop;
  window.addEventListener("wheel", stop, { passive: true });
  window.addEventListener("touchstart", stop, { passive: true });
  frame = requestAnimationFrame(step);
}
