import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TruncatedText } from '@/components/patterns';

function setDimensions(
  el: HTMLElement,
  dims: { scrollWidth: number; clientWidth: number; scrollHeight?: number; clientHeight?: number }
) {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: dims.scrollWidth });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: dims.clientWidth });
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    value: dims.scrollHeight ?? 20,
  });
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    value: dims.clientHeight ?? 20,
  });
}

describe('TruncatedText', () => {
  it('opens tooltip on focus only when text overflows horizontally', () => {
    const longText = 'Continuous Chain Service with an Extraordinarily Long Operational Title';
    render(<TruncatedText text={longText} delayDuration={0} data-testid="clipped" tabIndex={0} />);

    const el = screen.getByTestId('clipped');
    setDimensions(el, { scrollWidth: 320, clientWidth: 160 });

    fireEvent.focus(el);
    expect(screen.getByRole('tooltip')).toHaveTextContent(longText);
  });

  it('does not open tooltip when text fits inside its container', () => {
    render(
      <TruncatedText text="Short Name" delayDuration={0} data-testid="unclipped" tabIndex={0} />
    );

    const el = screen.getByTestId('unclipped');
    setDimensions(el, { scrollWidth: 80, clientWidth: 160, scrollHeight: 20, clientHeight: 20 });

    fireEvent.focus(el);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('supports multi-line clamping and detects vertical overflow', () => {
    const longSentence =
      'Primary payment gateway webhook receiver experiencing elevated latency across EU-West and US-East clusters due to connection pool saturation.';
    render(
      <TruncatedText
        as="p"
        lines={2}
        text={longSentence}
        delayDuration={0}
        data-testid="multiclampped"
        tabIndex={0}
      />
    );

    const el = screen.getByTestId('multiclampped');
    expect(el.tagName).toBe('P');
    expect(el.className).toContain('line-clamp-2');
    setDimensions(el, { scrollWidth: 220, clientWidth: 220, scrollHeight: 72, clientHeight: 40 });

    fireEvent.focus(el);
    expect(screen.getByRole('tooltip')).toHaveTextContent(longSentence);
  });

  it('respects disableTooltip and semantic attributes like aria-current', () => {
    const spy = vi.fn();
    render(
      <TruncatedText
        as="span"
        text="Current Crumb"
        aria-current="page"
        disableTooltip
        onClick={spy}
        data-testid="crumb"
      />
    );
    const el = screen.getByTestId('crumb');
    expect(el).toHaveAttribute('aria-current', 'page');
    fireEvent.click(el);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
