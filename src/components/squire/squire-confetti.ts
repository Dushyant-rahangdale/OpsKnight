/**
 * The party popper's confetti: one short burst of small HTML pieces thrown from the muzzle, animated with the
 * Web Animations API on `transform` and `opacity` only, so it stays on the compositor instead of repainting
 * SVG on the main thread. Each piece launches, slows at its apex, then falls with a flutter and fades. It runs
 * once and removes itself; reduced motion, a hidden tab and a second burst while one is running all do nothing.
 */

export const CONFETTI_COLORS = [
  '#f59e0b',
  '#0284c7',
  '#10b981',
  '#e11d48',
  '#7c3aed',
  '#facc15',
] as const;

/** Enough to read as a burst at status-bar scale, few enough to stay cheap. */
export const CONFETTI_COUNT = 28;

const CHIP = 'width:7px;height:5px;border-radius:1px;';
/** Three in six are chips, so most of the burst is small flakes with the odd streamer, star and diamond. */
const SHAPES = [
  CHIP,
  CHIP,
  CHIP,
  'width:3px;height:13px;border-radius:2px;',
  'width:8px;height:8px;clip-path:polygon(50% 0,62% 38%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,38% 38%);',
  'width:6px;height:6px;clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%);',
] as const;

let stopActive: (() => void) | null = null;

/** Throw a burst from a viewport point. Returns a function that ends it early. */
export function fireConfetti(
  origin: { x: number; y: number },
  random: () => number = Math.random
): () => void {
  if (typeof document === 'undefined' || document.hidden) return () => {};
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return () => {};
  if (typeof Element.prototype.animate !== 'function') return () => {};
  stopActive?.();

  const root = document.createElement('div');
  root.setAttribute('aria-hidden', 'true');
  root.dataset.squireConfetti = '';
  root.style.cssText = `position:fixed;left:${origin.x}px;top:${origin.y}px;width:0;height:0;pointer-events:none;z-index:42;contain:layout style;`;

  const animations: Animation[] = [];
  for (let i = 0; i < CONFETTI_COUNT; i += 1) {
    const shape = SHAPES.at(Math.floor(random() * SHAPES.length));
    const piece = document.createElement('div');
    piece.style.cssText = `position:absolute;left:0;top:0;opacity:0;${shape}background:linear-gradient(135deg,rgb(255 255 255/0.42),rgb(255 255 255/0) 58%),${CONFETTI_COLORS.at(i % CONFETTI_COLORS.length)};`;
    root.append(piece);

    // A fan thrown upward: each piece peaks at its own height, drifts sideways, then falls.
    const angle = (-90 + (random() - 0.5) * 110) * (Math.PI / 180);
    const reach = 50 + random() * 70;
    const apexX = Math.cos(angle) * reach;
    const apexY = Math.sin(angle) * reach;
    const endX = apexX * 1.2 + (random() - 0.5) * 36;
    const endY = apexY + 120 + random() * 70;
    const turn = (random() < 0.5 ? -1 : 1) * (240 + random() * 360);
    const flip = 180 + Math.floor(random() * 3) * 180;
    const at = (x: number, y: number, rotate: number, flipDeg: number, scale: number) =>
      `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${rotate.toFixed(0)}deg) rotateX(${flipDeg}deg) scale(${scale})`;

    animations.push(
      piece.animate(
        [
          { transform: at(0, 0, 0, 0, 0.4), opacity: 1, easing: 'cubic-bezier(0.15,0.8,0.3,1)' },
          { offset: 0.34, transform: at(apexX, apexY, turn * 0.45, flip / 2, 1), opacity: 1, easing: 'cubic-bezier(0.45,0,0.9,0.55)' },
          { offset: 0.8, transform: at(endX * 0.92, endY * 0.9, turn * 0.9, flip * 0.9, 0.95), opacity: 1 },
          { transform: at(endX, endY, turn, flip, 0.9), opacity: 0 },
        ],
        { duration: 2200 + random() * 600, fill: 'both' }
      )
    );
  }
  document.body.append(root);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    document.removeEventListener('visibilitychange', onHide);
    for (const animation of animations) animation.cancel();
    root.remove();
    if (stopActive === finish) stopActive = null;
  };
  const onHide = () => {
    if (document.hidden) finish();
  };
  document.addEventListener('visibilitychange', onHide);
  stopActive = finish;
  void Promise.all(animations.map(animation => animation.finished)).then(finish, finish);
  return finish;
}
