import * as React from 'react';
import './squire-mascot.css';

/**
 * OpsKnight Squire: animated AIOps assistant mascot.
 * Self-contained: pure SVG + CSS, no dependencies beyond React.
 *
 * States map to the assistant lifecycle:
 *   idle       ready, waiting for input
 *   greeting   first open / onboarding / empty state
 *   listening  user typing or voice input
 *   thinking   request in flight (RCA, correlation, LLM call)
 *   speaking   streaming a response
 *   success    remediation / runbook step succeeded
 *   alert      new incident or anomaly needs a human
 *   error      action failed / provider unreachable
 *   offline    assistant unavailable or network disconnected
 *
 * Variants: "full" (with body, for panels and empty states) and
 * "avatar" (head only, for 16-40px chat avatars and buttons).
 * Honours prefers-reduced-motion.
 */
export type SquireState =
  | 'idle'
  | 'greeting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'success'
  | 'alert'
  | 'error'
  | 'offline';

export type SquireProp =
  | 'none'
  | 'shield'
  | 'lantern'
  | 'spyglass'
  | 'scroll'
  | 'horn'
  | 'coffee'
  | 'checklist'
  | 'flag'
  | 'popper';

export interface OpsKnightSquireProps extends Omit<React.SVGProps<SVGSVGElement>, 'ref'> {
  state?: SquireState;
  variant?: 'full' | 'avatar';
  /** px number or CSS length. Default 96 (full) / 32 (avatar). */
  size?: number | string;
  /** Animation speed multiplier: 1 = default, 2 = half speed. */
  speed?: number;
  /** Respect the application motion preference in addition to the OS preference. */
  animated?: boolean;
  /** Optional handheld prop attached directly to the right arm/hand rig. */
  prop?: SquireProp;
  /** Accessible label. Pass "" to mark decorative. */
  label?: string;
}

const CONFETTI_PIECES: ReadonlyArray<{
  shape: 'chip' | 'ribbon' | 'star' | 'diamond';
  fill: string;
  bx: string;
  by: string;
  br: string;
  cd: string;
  spin: string;
}> = [
  // Tall firework-arc curling streamers shooting 40-55px high above Squire
  {
    shape: 'ribbon',
    fill: '#f59e0b',
    bx: '74px',
    by: '72px',
    br: '-36deg',
    cd: '0ms',
    spin: '520ms',
  },
  {
    shape: 'ribbon',
    fill: '#0284c7',
    bx: '34px',
    by: '124px',
    br: '18deg',
    cd: '30ms',
    spin: '480ms',
  },
  {
    shape: 'ribbon',
    fill: '#10b981',
    bx: '-12px',
    by: '108px',
    br: '48deg',
    cd: '60ms',
    spin: '540ms',
  },
  {
    shape: 'ribbon',
    fill: '#e11d48',
    bx: '84px',
    by: '36px',
    br: '-64deg',
    cd: '90ms',
    spin: '460ms',
  },
  {
    shape: 'ribbon',
    fill: '#7c3aed',
    bx: '-34px',
    by: '68px',
    br: '62deg',
    cd: '115ms',
    spin: '500ms',
  },
  // Bold high-contrast confetti flakes & diamonds arcing high overhead
  {
    shape: 'chip',
    fill: '#e11d48',
    bx: '56px',
    by: '108px',
    br: '155deg',
    cd: '15ms',
    spin: '360ms',
  },
  {
    shape: 'chip',
    fill: '#facc15',
    bx: '14px',
    by: '130px',
    br: '-140deg',
    cd: '40ms',
    spin: '390ms',
  },
  {
    shape: 'chip',
    fill: '#7c3aed',
    bx: '66px',
    by: '88px',
    br: '175deg',
    cd: '75ms',
    spin: '350ms',
  },
  {
    shape: 'chip',
    fill: '#0ea5e9',
    bx: '-24px',
    by: '92px',
    br: '-165deg',
    cd: '100ms',
    spin: '420ms',
  },
  {
    shape: 'diamond',
    fill: '#f97316',
    bx: '44px',
    by: '64px',
    br: '95deg',
    cd: '50ms',
    spin: '380ms',
  },
  {
    shape: 'diamond',
    fill: '#10b981',
    bx: '2px',
    by: '78px',
    br: '-88deg',
    cd: '110ms',
    spin: '410ms',
  },
  {
    shape: 'chip',
    fill: '#ec4899',
    bx: '26px',
    by: '98px',
    br: '112deg',
    cd: '135ms',
    spin: '360ms',
  },
  {
    shape: 'diamond',
    fill: '#2563eb',
    bx: '78px',
    by: '58px',
    br: '-110deg',
    cd: '70ms',
    spin: '440ms',
  },
  {
    shape: 'chip',
    fill: '#fbbf24',
    bx: '-42px',
    by: '54px',
    br: '140deg',
    cd: '85ms',
    spin: '370ms',
  },
  // High-altitude firework stars & bursts twinkling at the crown of the fountain
  {
    shape: 'star',
    fill: '#f59e0b',
    bx: '42px',
    by: '116px',
    br: '90deg',
    cd: '20ms',
    spin: '500ms',
  },
  {
    shape: 'star',
    fill: '#e11d48',
    bx: '-4px',
    by: '122px',
    br: '-90deg',
    cd: '65ms',
    spin: '470ms',
  },
  {
    shape: 'star',
    fill: '#0d9488',
    bx: '72px',
    by: '96px',
    br: '45deg',
    cd: '115ms',
    spin: '450ms',
  },
  {
    shape: 'star',
    fill: '#7c3aed',
    bx: '20px',
    by: '74px',
    br: '-45deg',
    cd: '140ms',
    spin: '490ms',
  },
];

const LABELS: Record<SquireState, string> = {
  idle: 'Squire is ready',
  greeting: 'Squire says hello',
  listening: 'Squire is listening',
  thinking: 'Squire is analysing',
  speaking: 'Squire is responding',
  success: 'Squire completed the action',
  alert: 'Squire needs your attention',
  error: 'Squire hit an error',
  offline: 'Squire is offline',
};

export function OpsKnightSquire({
  state = 'idle',
  variant = 'full',
  size,
  speed = 1,
  animated = true,
  prop = 'none',
  label,
  className,
  style,
  ...rest
}: OpsKnightSquireProps) {
  const uid = React.useId().replace(/:/g, '');
  const px = size ?? (variant === 'avatar' ? 32 : 96);
  const dim = typeof px === 'number' ? `${px}px` : px;
  // State is a closed union; these labels are fixed application strings.
  // eslint-disable-next-line security/detect-object-injection
  const a11y = label ?? LABELS[state];
  const duration = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const decorative = a11y === '';
  const activeProp = variant === 'full' ? prop : 'none';
  return (
    <svg
      viewBox={variant === 'avatar' ? '12 -3 96 92' : '0 0 120 120'}
      xmlns="http://www.w3.org/2000/svg"
      className={['opsknight-squire', className].filter(Boolean).join(' ')}
      data-state={state}
      data-motion={animated ? 'on' : 'off'}
      data-prop={activeProp}
      focusable="false"
      data-variant={variant}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : a11y}
      aria-hidden={decorative || undefined}
      style={{ width: dim, height: dim, ['--oksq-dur' as string]: duration, ...style }}
      {...rest}
    >
      <defs>
        {/* 3D studio key-light & ambient occlusion overlays (keep CSS --oksq-* theme colors intact) */}
        <radialGradient id={`${uid}-spec`} cx="32%" cy="24%" r="64%">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.52" />
          <stop offset="0.55" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-ao`} cx="74%" cy="78%" r="68%">
          <stop offset="0" stopColor="#0f172a" stopOpacity="0" />
          <stop offset="0.65" stopColor="#0f172a" stopOpacity="0.08" />
          <stop offset="1" stopColor="#0f172a" stopOpacity="0.28" />
        </radialGradient>
        <linearGradient id={`${uid}-visor3d`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.16" />
          <stop offset="0.4" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="1" stopColor="#000000" stopOpacity="0.32" />
        </linearGradient>
        <radialGradient id={`${uid}-lbounce`} cx="86%" cy="55%" r="55%">
          <stop offset="0" stopColor="#fbbf24" stopOpacity="0.52" />
          <stop offset="0.55" stopColor="#f59e0b" stopOpacity="0.14" />
          <stop offset="1" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>
        {activeProp !== 'none' && (
          <>
            <radialGradient id={`${uid}-lg`} cx="50%" cy="60%" r="60%">
              <stop offset="0" stopColor="#fff7d6" />
              <stop offset=".5" stopColor="#ffc25a" />
              <stop offset="1" stopColor="#d97706" stopOpacity=".85" />
            </radialGradient>
            <linearGradient id={`${uid}-lm`} x1="0" x2="1">
              <stop offset="0" stopColor="#52525b" />
              <stop offset=".5" stopColor="#d4d4d8" />
              <stop offset="1" stopColor="#3f3f46" />
            </linearGradient>
            <linearGradient id={`${uid}-sm`} x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#fb7185" />
              <stop offset=".45" stopColor="#e11d48" />
              <stop offset="1" stopColor="#881337" />
            </linearGradient>
            <linearGradient id={`${uid}-rim`} x1="0" x2="1">
              <stop offset="0" stopColor="#a1a1aa" />
              <stop offset=".5" stopColor="#f4f4f5" />
              <stop offset="1" stopColor="#71717a" />
            </linearGradient>
            <linearGradient id={`${uid}-gold`} x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#fef08a" />
              <stop offset=".5" stopColor="#f59e0b" />
              <stop offset="1" stopColor="#b45309" />
            </linearGradient>
            <linearGradient id={`${uid}-paper`} x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#fffbeb" />
              <stop offset=".55" stopColor="#fef3c7" />
              <stop offset="1" stopColor="#e7d3a8" />
            </linearGradient>
            <linearGradient id={`${uid}-em`} x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#34d399" />
              <stop offset=".55" stopColor="#10b981" />
              <stop offset="1" stopColor="#047857" />
            </linearGradient>
            <linearGradient id={`${uid}-popper`} x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#818cf8" />
              <stop offset=".45" stopColor="#6366f1" />
              <stop offset="1" stopColor="#312e81" />
            </linearGradient>
            <clipPath id={`${uid}-pc`}>
              <path d="M82.1 108 H86.9 L93.2 126.8 Q84.5 129.6 75.8 126.8 Z" />
            </clipPath>
            <clipPath id={`${uid}-sc`}>
              <path d="M91 86 L104 90 V102 C104 111 98 117 91 120 C84 117 78 111 78 102 V90 Z" />
            </clipPath>
          </>
        )}
      </defs>
      <ellipse className="oksq-shadow" cx="60" cy="118.5" rx="22" ry="2.4" />
      <g className="oksq-rig">
        <g className="oksq-body">
          <g className="oksq-cape">
            <path
              className="oksq-red"
              d="M47 80C36 85 25 97 16 114.5C25.5 111.5 33.5 113 42 117L55 95Z"
            />
            <path
              className="oksq-red-shade"
              d="M42 117L55 95L49.5 91C43.5 99 39.2 107.5 36.2 114.8C38.4 115.3 40.2 116 42 117Z"
            />
          </g>
          {/* left arm: two-segment shoulder + elbow/gauntlet for overlapping swing */}
          <g className="oksq-arm-l">
            <circle className="oksq-joint" cx="37" cy="89.5" r="4.1" />
            <rect className="oksq-armor" x="32.2" y="89" width="9.6" height="10.5" rx="4.8" />
            <rect x="32.2" y="89" width="9.6" height="10.5" rx="4.8" fill={`url(#${uid}-ao)`} />
            <rect x="32.2" y="89" width="9.6" height="10.5" rx="4.8" fill={`url(#${uid}-spec)`} />
            <g className="oksq-forearm oksq-forearm-l">
              <circle className="oksq-joint" cx="37" cy="98.5" r="3.6" />
              <rect className="oksq-armor" x="31.8" y="97.5" width="10.4" height="8" rx="4" />
              <rect x="31.8" y="97.5" width="10.4" height="8" rx="4" fill={`url(#${uid}-ao)`} />
              <rect className="oksq-rim" x="30.8" y="103.2" width="12.4" height="2.8" rx="1.4" />
              <g className="oksq-hand-l">
                <path
                  className="oksq-glove"
                  d="M31.6 105.6 H39.6 C40.2 106.7 41.4 106.2 42.3 106.7 C43.6 107.5 43.3 109.6 41.6 110 C41.6 112.5 39.8 114.4 36.8 114.4 C33.3 114.4 31.2 111.8 31.6 105.6 Z"
                />
                <path
                  d="M35.2 112.9 Q35.6 110.4 35.8 108.9 M38 113.1 Q38.4 110.7 38.6 109.1"
                  fill="none"
                  stroke="#1e293b"
                  strokeWidth="0.95"
                  strokeLinecap="round"
                  opacity="0.38"
                />
                <ellipse cx="34.8" cy="108" rx="2.4" ry="1.1" fill="#fff" opacity="0.24" />
              </g>
            </g>
          </g>
          {/* two-segment legs: hip-pivoted thigh + knee-pivoted boot for realistic stride & crouch */}
          <g className="oksq-feet" aria-hidden="true">
            <g className="oksq-leg oksq-leg-l">
              <rect className="oksq-armor" x="44.8" y="97" width="9.4" height="12.5" rx="4.7" />
              <rect x="44.8" y="97" width="9.4" height="12.5" rx="4.7" fill={`url(#${uid}-ao)`} />
              <g className="oksq-boot oksq-boot-l">
                <circle className="oksq-joint" cx="49.5" cy="107.5" r="4" />
                <rect className="oksq-rim" x="43.8" y="108" width="11.4" height="3" rx="1.5" />
                <path
                  className="oksq-glove"
                  d="M43.8 110.5 H55.2 C57.4 110.5 58.8 112.2 58.8 114.6 C58.8 116.8 57.1 118.4 54.5 118.4 H44.3 C42.5 118.4 41.9 116.4 42.9 113.8 Z"
                />
                <ellipse cx="52.6" cy="113.4" rx="3" ry="1.1" fill="#fff" opacity="0.28" />
              </g>
            </g>
            <g className="oksq-leg oksq-leg-r">
              <rect className="oksq-armor" x="65.8" y="97" width="9.4" height="12.5" rx="4.7" />
              <rect x="65.8" y="97" width="9.4" height="12.5" rx="4.7" fill={`url(#${uid}-ao)`} />
              <g className="oksq-boot oksq-boot-r">
                <circle className="oksq-joint" cx="70.5" cy="107.5" r="4" />
                <rect className="oksq-rim" x="64.8" y="108" width="11.4" height="3" rx="1.5" />
                <path
                  className="oksq-glove"
                  d="M64.8 110.5 H76.2 C78.4 110.5 79.8 112.2 79.8 114.6 C79.8 116.8 78.1 118.4 75.5 118.4 H65.3 C63.5 118.4 62.9 116.4 63.9 113.8 Z"
                />
                <ellipse cx="73.6" cy="113.4" rx="3" ry="1.1" fill="#fff" opacity="0.28" />
              </g>
            </g>
          </g>
          {/* torso unit with independent lean/weight & secondary pauldrons */}
          <g className="oksq-torso">
            <path
              className="oksq-armor-shade"
              d="M41 84C41 80 50 77 60 77S79 80 79 84L80.5 97C80.5 102 72 104.8 60 104.8S39.5 102 39.5 97Z"
            />
            <path
              className="oksq-armor"
              d="M42.5 84C42.5 80.5 50.5 78 60 78S77.5 80.5 77.5 84L79 95.5C79 99.8 71 102.5 60 102.5S41 99.8 41 95.5Z"
            />
            <path
              d="M42.5 84C42.5 80.5 50.5 78 60 78S77.5 80.5 77.5 84L79 95.5C79 99.8 71 102.5 60 102.5S41 99.8 41 95.5Z"
              fill={`url(#${uid}-spec)`}
            />
            <path
              className="oksq-lantern-bounce"
              d="M42.5 84C42.5 80.5 50.5 78 60 78S77.5 80.5 77.5 84L79 95.5C79 99.8 71 102.5 60 102.5S41 99.8 41 95.5Z"
              fill={`url(#${uid}-lbounce)`}
            />
            <path
              className="oksq-belt"
              d="M41.5 98.5Q60 101.5 78.5 98.5V101.6Q60 104.4 41.5 101.6Z"
            />
            <rect className="oksq-rim" x="55.5" y="98.6" width="9" height="4.2" rx="1.6" />
            <rect className="oksq-red" x="58.4" y="99.7" width="3.2" height="2" rx="0.8" />
            {/* chest crest */}
            <g className="oksq-crest">
              <circle className="oksq-crest-ring" cx="60" cy="91.2" r="7.6" />
              <path
                className="oksq-rim"
                d="M52.8 84.8H67.2V90.8C67.2 95.4 63.8 98.2 60 99.8C56.2 98.2 52.8 95.4 52.8 90.8Z"
              />
              <path
                className="oksq-red"
                d="M54.8 86.7H65.2V90.8C65.2 94.1 62.7 96.3 60 97.6C57.3 96.3 54.8 94.1 54.8 90.8Z"
              />
              <path className="oksq-red-hi" d="M54.8 86.7H60V97.6C57.3 96.3 54.8 94.1 54.8 90.8Z" />
            </g>
            <g className="oksq-pauldron-l">
              <ellipse className="oksq-armor-shade" cx="40" cy="86" rx="9.5" ry="7.5" />
              <ellipse className="oksq-armor" cx="39.5" cy="85" rx="8.5" ry="6.5" />
              <ellipse cx="39.5" cy="85" rx="8.5" ry="6.5" fill={`url(#${uid}-spec)`} />
            </g>
            <g className="oksq-pauldron-r">
              <ellipse className="oksq-armor-shade" cx="80" cy="86" rx="9.5" ry="7.5" />
              <ellipse className="oksq-armor" cx="80.5" cy="85" rx="8.5" ry="6.5" />
              <ellipse cx="80.5" cy="85" rx="8.5" ry="6.5" fill={`url(#${uid}-spec)`} />
              <ellipse
                className="oksq-lantern-bounce"
                cx="80.5"
                cy="85"
                rx="8.5"
                ry="6.5"
                fill={`url(#${uid}-lbounce)`}
              />
            </g>
          </g>
          {/* right arm: shoulder + articulated elbow/hand (waves, holds shield, or swings lantern) */}
          <g className="oksq-arm-r">
            <circle className="oksq-joint" cx="84" cy="89.5" r="4.1" />
            <rect className="oksq-armor" x="79.2" y="89" width="9.6" height="10.5" rx="4.8" />
            <rect x="79.2" y="89" width="9.6" height="10.5" rx="4.8" fill={`url(#${uid}-ao)`} />
            <rect x="79.2" y="89" width="9.6" height="10.5" rx="4.8" fill={`url(#${uid}-spec)`} />
            <g className="oksq-forearm oksq-forearm-r">
              <circle className="oksq-joint" cx="84" cy="98.5" r="3.6" />
              <rect className="oksq-armor" x="78.8" y="97.5" width="10.4" height="8" rx="4" />
              <rect x="78.8" y="97.5" width="10.4" height="8" rx="4" fill={`url(#${uid}-ao)`} />
              <rect
                className="oksq-lantern-bounce"
                x="78.8"
                y="97.5"
                width="10.4"
                height="8"
                rx="4"
                fill={`url(#${uid}-lbounce)`}
              />
              <rect className="oksq-rim" x="77.8" y="103.2" width="12.4" height="2.8" rx="1.4" />
              <g className="oksq-hand">
                {activeProp === 'lantern' && (
                  <g className="oksq-lantern-hang">
                    <path
                      d="M80 109 Q84 102 88 109"
                      fill="none"
                      stroke="#a1a1aa"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                    <rect x="76" y="110" width="16" height="4" rx="1.5" fill={`url(#${uid}-lm)`} />
                    <rect
                      x="77"
                      y="114"
                      width="14"
                      height="15"
                      rx="2.5"
                      fill={`url(#${uid}-lg)`}
                      stroke="#b45309"
                      strokeWidth="1"
                    />
                    <path
                      className="oksq-lantern-flame"
                      d="M84 117 C87 121 87 125 84 127 C81 125 81 121 84 117Z"
                      fill="#fffbeb"
                    />
                    <rect x="76" y="129" width="16" height="4" rx="1.5" fill={`url(#${uid}-lm)`} />
                  </g>
                )}
                {activeProp === 'spyglass' && (
                  <g className="oksq-spyglass" transform="rotate(66 84.5 109.5)">
                    <rect
                      x="82.4"
                      y="101"
                      width="4.2"
                      height="7"
                      rx="1"
                      fill={`url(#${uid}-rim)`}
                    />
                    <rect
                      x="81.6"
                      y="107"
                      width="5.8"
                      height="10.5"
                      rx="1.2"
                      fill={`url(#${uid}-gold)`}
                    />
                    <rect
                      x="80.7"
                      y="117"
                      width="7.6"
                      height="8"
                      rx="1.2"
                      fill={`url(#${uid}-gold)`}
                    />
                    <rect
                      x="80"
                      y="124.2"
                      width="9"
                      height="3.6"
                      rx="1.2"
                      fill={`url(#${uid}-rim)`}
                    />
                    <ellipse cx="84.5" cy="127.8" rx="3.4" ry="1.1" fill="#38bdf8" />
                    <path
                      className="oksq-prop-glint"
                      d="M89.5 126 L90.4 128 L92.4 128.9 L90.4 129.8 L89.5 131.8 L88.6 129.8 L86.6 128.9 L88.6 128 Z"
                      fill="#bae6fd"
                    />
                  </g>
                )}
                {activeProp === 'horn' && (
                  <g className="oksq-horn" transform="rotate(66 84.5 109.5)">
                    <rect
                      x="82.8"
                      y="101.5"
                      width="3.4"
                      height="3.5"
                      rx="1"
                      fill={`url(#${uid}-rim)`}
                    />
                    <path
                      d="M82.8 105 L86.2 105 L88 120.5 L92.2 127.2 Q84.5 129.4 76.8 127.2 L81 120.5 Z"
                      fill={`url(#${uid}-gold)`}
                    />
                    <ellipse cx="84.5" cy="127.3" rx="6.2" ry="1.4" fill="#92400e" />
                    <path
                      className="oksq-horn-wave w1"
                      d="M78.5 131 Q84.5 134 90.5 131"
                      fill="none"
                      stroke="#fcd34d"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                    <path
                      className="oksq-horn-wave w2"
                      d="M76 135 Q84.5 139 93 135"
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </g>
                )}
                {activeProp === 'coffee' && (
                  <g className="oksq-coffee" transform="rotate(130 84.5 109.5)">
                    <path
                      d="M87.5 107.6 C91.2 107.6 91.2 112.6 87.5 112.6"
                      fill="none"
                      stroke="#e2e8f0"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                    <rect
                      x="77.2"
                      y="104.5"
                      width="10.8"
                      height="11"
                      rx="2.4"
                      fill="#f8fafc"
                      stroke="#94a3b8"
                      strokeWidth="0.8"
                    />
                    <rect
                      x="77.6"
                      y="109.2"
                      width="10"
                      height="2.4"
                      fill="#e11d48"
                      opacity="0.85"
                    />
                    <ellipse cx="82.6" cy="105.4" rx="4.2" ry="1.2" fill="#451a03" />
                    <path
                      className="oksq-steam s1"
                      d="M80.5 103 C79.5 100.8 81.8 99.6 80.6 97.4"
                      fill="none"
                      stroke="#e2e8f0"
                      strokeWidth="1.3"
                      strokeLinecap="round"
                    />
                    <path
                      className="oksq-steam s2"
                      d="M84.4 102.6 C83.4 100.4 85.7 99.2 84.5 97"
                      fill="none"
                      stroke="#cbd5e1"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
                  </g>
                )}
                {activeProp === 'checklist' && (
                  <g className="oksq-checklist" transform="rotate(82 84.5 109.5)">
                    <rect
                      x="77"
                      y="97.5"
                      width="16"
                      height="19.5"
                      rx="2.2"
                      fill="#334155"
                      stroke="#475569"
                      strokeWidth="0.8"
                    />
                    <rect x="82" y="96" width="6" height="3" rx="1" fill={`url(#${uid}-gold)`} />
                    <rect x="78.8" y="99.8" width="12.4" height="15.2" rx="1.2" fill="#f8fafc" />
                    <path
                      d="M80.6 103.5 L81.8 104.7 L83.8 102.5 M80.6 108 L81.8 109.2 L83.8 107"
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M85.2 103.8 H89.6 M85.2 108.2 H89.6 M81 112.4 H89.6"
                      stroke="#94a3b8"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
                    <g className="oksq-quill">
                      <path
                        d="M85.2 111.5 L89.5 106.2 L92.6 104.2 C91.8 107 90.2 109.5 87.2 111.4 Z"
                        fill="#fef08a"
                        stroke="#d97706"
                        strokeWidth="0.7"
                      />
                    </g>
                  </g>
                )}
                {activeProp === 'scroll' && (
                  <g className="oksq-scroll" transform="rotate(64 84.5 109.5)">
                    <rect
                      x="79.5"
                      y="98.5"
                      width="10"
                      height="22"
                      rx="3"
                      fill={`url(#${uid}-paper)`}
                      stroke="#b45309"
                      strokeWidth="0.9"
                    />
                    <ellipse
                      cx="84.5"
                      cy="99.6"
                      rx="4.2"
                      ry="1.4"
                      fill="#fde68a"
                      stroke="#b45309"
                      strokeWidth="0.8"
                    />
                    <ellipse cx="84.5" cy="119.4" rx="4.2" ry="1.4" fill="#d97706" opacity="0.55" />
                    <rect x="79.3" y="107.8" width="10.4" height="3" rx="0.8" fill="#e11d48" />
                    <circle
                      cx="84.5"
                      cy="109.3"
                      r="2.6"
                      fill="#fb7185"
                      stroke="#9f1239"
                      strokeWidth="0.9"
                    />
                  </g>
                )}
                {activeProp === 'flag' && (
                  <g className="oksq-flag" transform="rotate(98 84.5 109.5)">
                    <rect
                      x="83.6"
                      y="77.5"
                      width="1.8"
                      height="39"
                      rx="0.9"
                      fill={`url(#${uid}-rim)`}
                    />
                    <circle cx="84.5" cy="76.5" r="1.9" fill={`url(#${uid}-gold)`} />
                    <g className="oksq-pennant">
                      <path
                        d="M85.2 78.6 H102 L98.5 83.6 L102 88.6 H85.2 Z"
                        fill={`url(#${uid}-em)`}
                        stroke="#047857"
                        strokeWidth="0.8"
                      />
                      <path
                        d="M89 83.6 L91.2 85.8 L95.2 81.4"
                        fill="none"
                        stroke="#ecfdf5"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                  </g>
                )}
                {activeProp === 'popper' && (
                  <g className="oksq-popper">
                    <g className="oksq-popper-body">
                      {/* Curled gold pull string & tassel tab */}
                      <path
                        d="M84.5 106.8 C78.5 103.5 79 98.5 83.2 97"
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                      />
                      <circle cx="83.4" cy="96.8" r="1.4" fill={`url(#${uid}-gold)`} />
                      <rect
                        x="82.2"
                        y="105.6"
                        width="4.6"
                        height="3.4"
                        rx="1.1"
                        fill={`url(#${uid}-gold)`}
                      />
                      {/* Iconic striped conical party popper tube with 3D sheen */}
                      <path
                        d="M82.1 108 H86.9 L93.2 126.8 Q84.5 129.6 75.8 126.8 Z"
                        fill={`url(#${uid}-popper)`}
                        stroke="#312e81"
                        strokeWidth="0.9"
                      />
                      <g clipPath={`url(#${uid}-pc)`}>
                        <path
                          d="M74 114 L94 109 M74 121 L95 116 M74 128 L96 123"
                          stroke="#facc15"
                          strokeWidth="2.8"
                          strokeLinecap="round"
                        />
                        <path
                          d="M75 117.6 L94 112.8 M75 124.6 L95 119.8"
                          stroke="#f43f5e"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                        />
                        <path
                          d="M82.5 108 L78 127.2 L81 127.8 L84 108 Z"
                          fill="#ffffff"
                          opacity="0.28"
                        />
                      </g>
                      <ellipse
                        cx="84.5"
                        cy="126.8"
                        rx="8.4"
                        ry="2.4"
                        fill="#1e1b4b"
                        stroke="#facc15"
                        strokeWidth="1.25"
                      />
                    </g>
                    {/* Nozzle shockwave ring + starburst flash */}
                    <circle
                      className="oksq-pop-ring"
                      cx="84.5"
                      cy="128"
                      r="7"
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="1.8"
                    />
                    <path
                      className="oksq-pop-flash"
                      d="M84.5 123 L87.1 127.5 L92.6 126.1 L89.1 130.6 L92.2 135.4 L86.6 133 L84.5 138.2 L82.4 133 L76.8 135.4 L79.9 130.6 L76.4 126.1 L81.9 127.5 Z"
                      fill="#facc15"
                      stroke="#f97316"
                      strokeWidth="0.7"
                    />
                    {/* Multi-shape confetti fountain with independent 3D flutter */}
                    <g className="oksq-confetti-burst" aria-hidden="true">
                      {CONFETTI_PIECES.map((piece, idx) => (
                        <g
                          key={idx}
                          className="oksq-confetti-piece"
                          style={
                            {
                              ['--bx' as string]: piece.bx,
                              ['--by' as string]: piece.by,
                              ['--br' as string]: piece.br,
                              ['--cd' as string]: piece.cd,
                              ['--spin' as string]: piece.spin,
                            } as React.CSSProperties
                          }
                        >
                          <g className="oksq-confetti-spin">
                            {piece.shape === 'ribbon' ? (
                              <path
                                d="M84.5 127 C81 131 88 135 84.5 139 C81.5 142.5 87.5 145.8 84.5 149.5"
                                fill="none"
                                stroke={piece.fill}
                                strokeWidth="2.4"
                                strokeLinecap="round"
                              />
                            ) : piece.shape === 'star' ? (
                              <path
                                d="M84.5 123 L86.1 126.4 L89.5 128 L86.1 129.6 L84.5 133 L82.9 129.6 L79.5 128 L82.9 126.4 Z"
                                fill={piece.fill}
                              />
                            ) : piece.shape === 'diamond' ? (
                              <path
                                d="M84.5 124.5 L87.7 128.1 L84.5 131.7 L81.3 128.1 Z"
                                fill={piece.fill}
                              />
                            ) : (
                              <rect
                                x="81.8"
                                y="126.3"
                                width="5.4"
                                height="3.4"
                                rx="0.7"
                                fill={piece.fill}
                              />
                            )}
                          </g>
                        </g>
                      ))}
                    </g>
                  </g>
                )}
                <path
                  className="oksq-glove"
                  d="M89.4 105.6 H81.4 C80.8 106.7 79.6 106.2 78.7 106.7 C77.4 107.5 77.7 109.6 79.4 110 C79.4 112.5 81.2 114.4 84.2 114.4 C87.7 114.4 89.8 111.8 89.4 105.6 Z"
                />
                <path
                  d="M83 112.9 Q82.6 110.4 82.4 108.9 M85.8 112.7 Q85.4 110.4 85.2 108.9"
                  fill="none"
                  stroke="#1e293b"
                  strokeWidth="0.95"
                  strokeLinecap="round"
                  opacity="0.38"
                />
                <ellipse cx="86" cy="108" rx="2.4" ry="1.1" fill="#fff" opacity="0.24" />
              </g>
            </g>
            {activeProp === 'shield' && (
              <g className="oksq-shield-arm">
                <path
                  d="M91 86 L104 90 V102 C104 111 98 117 91 120 C84 117 78 111 78 102 V90 Z"
                  fill={`url(#${uid}-rim)`}
                />
                <path
                  d="M91 88.5 L101.5 91.8 V102 C101.5 109.5 96.5 114.5 91 117.2 C85.5 114.5 80.5 109.5 80.5 102 V91.8 Z"
                  fill={`url(#${uid}-sm)`}
                />
                <path
                  d="M91 93.5 V111 M84.5 100.5 H97.5"
                  stroke="#fff1f2"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  opacity=".92"
                />
                <g clipPath={`url(#${uid}-sc)`}>
                  <rect
                    className="oksq-shield-shine"
                    x="74"
                    y="82"
                    width="6"
                    height="42"
                    fill="#fff"
                    opacity=".55"
                  />
                </g>
                <path
                  className="oksq-shield-glint g1"
                  d="M101 87 L102.2 90 L105.2 91.2 L102.2 92.4 L101 95.4 L99.8 92.4 L96.8 91.2 L99.8 90 Z"
                  fill="#fef08a"
                />
                <path
                  className="oksq-shield-glint g2"
                  d="M81 104 L82 106.4 L84.4 107.4 L82 108.4 L81 110.8 L80 108.4 L77.6 107.4 L80 106.4 Z"
                  fill="#ffffff"
                />
              </g>
            )}
          </g>
          {/* left arm reaching across to buff the shield (visible only during polish pose) */}
          {activeProp === 'shield' && (
            <g className="oksq-polish-rig" aria-hidden="true">
              <circle className="oksq-joint" cx="41" cy="92" r="4.5" />
              <path
                d="M41 92 L61 102"
                fill="none"
                stroke="var(--oksq-armor)"
                strokeWidth="11.5"
                strokeLinecap="round"
              />
              <path
                d="M42 94.5 L60.5 103.5"
                fill="none"
                stroke="var(--oksq-armor-shade)"
                strokeWidth="4.5"
                strokeLinecap="round"
              />
              <circle className="oksq-joint" cx="61" cy="102" r="4.6" />
              <g className="oksq-polish-forearm">
                <path
                  d="M61 102 L82 99"
                  fill="none"
                  stroke="var(--oksq-armor)"
                  strokeWidth="10.5"
                  strokeLinecap="round"
                />
                <path
                  d="M62 104 L81.5 101"
                  fill="none"
                  stroke="var(--oksq-armor-shade)"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
                <g className="oksq-polish-cloth">
                  <path
                    d="M84 95 C89 91 98 92 101 97 C103 102 98 108 90 107 C83 106 81 100 84 95 Z"
                    fill="#fef3c7"
                    stroke="#d97706"
                    strokeWidth="1.4"
                  />
                  <path
                    d="M87 98 Q93 96 97 101"
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                    opacity="0.75"
                  />
                  <rect
                    className="oksq-rim"
                    x="77.2"
                    y="94.5"
                    width="3"
                    height="9.8"
                    rx="1.5"
                    transform="rotate(-8 78.7 99.4)"
                  />
                  <path
                    className="oksq-glove"
                    d="M80 95 C83.5 94 87.2 93.8 89.8 95 C91.2 95.7 91 97.4 89.4 98 C90.8 99.2 90 102 87.5 102.6 C84 103.5 80.5 102.2 80 95 Z"
                  />
                  <path
                    d="M83.2 98.4 Q85.6 98.2 87.2 98.8 M83.2 100.6 Q85.4 100.4 86.8 100.9"
                    fill="none"
                    stroke="#1e293b"
                    strokeWidth="0.9"
                    strokeLinecap="round"
                    opacity="0.38"
                  />
                  <ellipse cx="83.6" cy="96.6" rx="2.1" ry="1" fill="#fff" opacity="0.22" />
                </g>
              </g>
            </g>
          )}
        </g>
        {/* collar scarf + clasp separated from trailing cloak */}
        <g className="oksq-scarf">
          <path
            className="oksq-red"
            d="M37.5 80.5C45 74.5 75 74.5 82.5 80.5C77 87 43 87 37.5 80.5Z"
          />
          <path
            className="oksq-red-shade"
            d="M40 82.2C48 85.6 72 85.6 80 82.2C74 86.6 46 86.6 40 82.2Z"
          />
          <circle className="oksq-rim" cx="60" cy="84" r="3.6" />
          <circle className="oksq-armor" cx="59.4" cy="83.4" r="1.6" />
        </g>
        {/* head */}
        <g className="oksq-head">
          <g className="oksq-plume">
            <path
              className="oksq-red"
              d="M49 16C44 5 31 1.5 20 7C28 7.5 32.5 10 35 13.5C26 13.5 17.5 19.5 13 30C23 24 33.5 22 43 24.5Z"
            />
            <path
              className="oksq-red-shade"
              d="M43 24.5C33.5 22 23 24 13 30C20 26.5 30 25.5 37 27Z"
            />
            <path className="oksq-red-hi-line" d="M44 15C40 9.5 33 7 27 8" />
          </g>
          <path
            className="oksq-fin"
            d="M53.5 17.5C55.5 12.5 58 9.5 61 8C63 10 65 13.5 66.5 17.5Z"
          />
          <g className="oksq-ear oksq-ear-l">
            <circle className="oksq-ear-ring" cx="24.5" cy="50" r="9" />
            <circle className="oksq-rim" cx="24.5" cy="50" r="9" />
            <circle className="oksq-armor" cx="23.6" cy="49.4" r="5.8" />
            <circle cx="23.6" cy="49.4" r="5.8" fill={`url(#${uid}-spec)`} />
          </g>
          <g className="oksq-ear oksq-ear-r">
            <circle className="oksq-ear-ring" cx="95.5" cy="50" r="9" />
            <circle className="oksq-rim" cx="95.5" cy="50" r="9" />
            <circle className="oksq-armor" cx="96.4" cy="49.4" r="5.8" />
            <circle cx="96.4" cy="49.4" r="5.8" fill={`url(#${uid}-spec)`} />
          </g>
          <ellipse className="oksq-helm-shade" cx="60" cy="46" rx="36" ry="33" />
          <ellipse className="oksq-helm" cx="58.6" cy="44.2" rx="34.4" ry="31.2" />
          <ellipse cx="58.6" cy="44.2" rx="34.4" ry="31.2" fill={`url(#${uid}-spec)`} />
          <ellipse cx="60" cy="46" rx="36" ry="33" fill={`url(#${uid}-ao)`} />
          <ellipse
            className="oksq-lantern-bounce"
            cx="60"
            cy="46"
            rx="36"
            ry="33"
            fill={`url(#${uid}-lbounce)`}
          />
          <path className="oksq-vent" d="M47.2 21.8L48.3 26.2M72.8 21.8L71.7 26.2" />
          {/* visor */}
          <path
            className="oksq-visor"
            d="M39 29.5H81C87.5 29.5 92 34.5 92 41.5V54.5C92 62.5 86 68 78 68H42C34 68 28 62.5 28 54.5V41.5C28 34.5 32.5 29.5 39 29.5Z"
          />
          <path
            d="M39 29.5H81C87.5 29.5 92 34.5 92 41.5V54.5C92 62.5 86 68 78 68H42C34 68 28 62.5 28 54.5V41.5C28 34.5 32.5 29.5 39 29.5Z"
            fill={`url(#${uid}-visor3d)`}
          />
          <path className="oksq-gloss" d="M35 33.5C38.5 31.8 43 31.4 48 31.4" opacity="0.22" />
          <path className="oksq-gloss" d="M77 33C82.5 33.5 87 36.5 88.3 41.5" />
          <g className="oksq-face">
            <g className="oksq-brows">
              <path className="oksq-ink oksq-brow l" d="M42.5 39Q47 35 52.5 37" />
              <path className="oksq-ink oksq-brow r" d="M67.5 37Q73 35 77.5 39" />
            </g>
            <g className="oksq-eyes">
              <g className="oksq-eyes-open">
                <ellipse className="oksq-fill oksq-eye l" cx="48" cy="49" rx="5.4" ry="6.8" />
                <ellipse className="oksq-fill oksq-eye r" cx="72" cy="49" rx="5.4" ry="6.8" />
              </g>
              <path
                className="oksq-ink oksq-eyes-happy"
                d="M42.6 52Q48 43.5 53.4 52M66.6 52Q72 43.5 77.4 52"
              />
              <path
                className="oksq-ink oksq-eyes-closed"
                d="M42.6 49.5Q48 54 53.4 49.5M66.6 49.5Q72 54 77.4 49.5"
              />
            </g>
            <path className="oksq-ink oksq-mouth" d="M54 58.8Q60 64.5 66 58.8" />
            <ellipse className="oksq-fill oksq-mouth-o" cx="60" cy="61" rx="2.8" ry="3.3" />
            <g className="oksq-dots">
              <circle className="oksq-fill" cx="54" cy="61.5" r="1.8" />
              <circle className="oksq-fill" cx="60" cy="61.5" r="1.8" />
              <circle className="oksq-fill" cx="66" cy="61.5" r="1.8" />
            </g>
          </g>
        </g>
        {/* badges */}
        <g className="oksq-zzz">
          <path className="oksq-z" d="M98 22H104L98 28H104" />
          <path className="oksq-z s" d="M106 12H110L106 16H110" />
        </g>
        <path
          className="oksq-spark s1"
          d="M104 26L105.5 30.5L110 32L105.5 33.5L104 38L102.5 33.5L98 32L102.5 30.5Z"
        />
        <path className="oksq-spark s2" d="M16 40L17 43L20 44L17 45L16 48L15 45L12 44L15 43Z" />
      </g>
    </svg>
  );
}

export default OpsKnightSquire;
