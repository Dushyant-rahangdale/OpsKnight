import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFETTI_COUNT, fireConfetti } from '@/components/squire/squire-confetti';

type FakeAnimation = { finished: Promise<void>; cancel: () => void; land: () => void };

describe('fireConfetti', () => {
  let animations: FakeAnimation[];
  let reduceMotion: boolean;

  beforeEach(() => {
    animations = [];
    reduceMotion = false;
    // jsdom has no Web Animations, so each piece gets a stand-in the test can land.
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: vi.fn(() => {
        let land: () => void = () => {};
        const finished = new Promise<void>(resolve => {
          land = resolve;
        });
        const animation = { finished, cancel: vi.fn(), land };
        animations.push(animation);
        return animation;
      }),
    });
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reduceMotion && query.includes('reduce'),
    }));
  });

  afterEach(() => {
    document.querySelector('[data-squire-confetti]')?.remove();
    Reflect.deleteProperty(Element.prototype, 'animate');
    vi.unstubAllGlobals();
  });

  const burst = () => document.querySelectorAll('[data-squire-confetti]');

  it('throws one burst from the given point, hidden from assistive technology and clicks', () => {
    fireConfetti({ x: 120, y: 480 });
    expect(burst()).toHaveLength(1);
    const root = burst()[0] as HTMLElement;
    expect(root.children).toHaveLength(CONFETTI_COUNT);
    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(root.style.left).toBe('120px');
    expect(root.style.top).toBe('480px');
    expect(root.style.pointerEvents).toBe('none');
  });

  it('animates only transform and opacity, once, and not as an endless loop', () => {
    fireConfetti({ x: 0, y: 0 }, () => 0.5);
    const calls = (Element.prototype.animate as unknown as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(CONFETTI_COUNT);
    for (const [keyframes, options] of calls) {
      for (const frame of keyframes as Array<Record<string, unknown>>) {
        expect(Object.keys(frame).filter(key => key !== 'offset' && key !== 'easing').sort()).toEqual([
          'opacity',
          'transform',
        ]);
      }
      expect((options as { iterations?: number }).iterations ?? 1).toBe(1);
      expect((options as { duration: number }).duration).toBeGreaterThan(2_000);
    }
  });

  it('removes itself once every piece has landed', async () => {
    fireConfetti({ x: 0, y: 0 });
    for (const animation of animations) animation.land();
    await Promise.resolve();
    await Promise.resolve();
    expect(burst()).toHaveLength(0);
  });

  it('can be ended early, and a second burst replaces the first instead of stacking', () => {
    const end = fireConfetti({ x: 0, y: 0 });
    fireConfetti({ x: 10, y: 10 });
    expect(burst()).toHaveLength(1);
    expect((burst()[0] as HTMLElement).style.left).toBe('10px');
    end();
    expect(burst()).toHaveLength(1);
  });

  it('cancels the animations when the tab is hidden', () => {
    fireConfetti({ x: 0, y: 0 });
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(burst()).toHaveLength(0);
    expect(animations.every(animation => (animation.cancel as ReturnType<typeof vi.fn>).mock.calls.length === 1)).toBe(true);
    vi.restoreAllMocks();
  });

  it('does nothing for people who ask for reduced motion, or when the tab is hidden', () => {
    reduceMotion = true;
    fireConfetti({ x: 0, y: 0 });
    expect(burst()).toHaveLength(0);

    reduceMotion = false;
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    fireConfetti({ x: 0, y: 0 });
    expect(burst()).toHaveLength(0);
    vi.restoreAllMocks();
  });

  it('does nothing where the Web Animations API is missing', () => {
    Reflect.deleteProperty(Element.prototype, 'animate');
    fireConfetti({ x: 0, y: 0 });
    expect(burst()).toHaveLength(0);
  });
});
