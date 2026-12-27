import { useEffect, useRef, useState } from 'react';

import {
  BLEED_CTRL_C_NOTE,
  BLEED_STAGE_STEPS,
  BLEED_STEPS,
  type BleedStageStepId,
  type BleedStepId,
} from '../../content/site-content';
import { Band } from '../ui/Band';

interface StageNodeSpec {
  id: 't1' | 't2' | 'kill';
  x: number;
  width: number;
  badge: string;
  badgeWidth: number;
  timing?: string;
  title: string;
  subtitle: string;
  exitLabel: string;
  exitSub: string;
}

const TIMELINE_MARKERS: ReadonlyArray<{ x: number; label: string; sub?: string }> = [
  { x: 28, label: '0ms' },
  { x: 248, label: '1500ms' },
  { x: 492, label: '4000ms', sub: '(2500ms if SigIgn)' },
  { x: 696, label: 'before every signal' },
];

const STAGE_NODES: readonly StageNodeSpec[] = [
  {
    id: 't1',
    x: 28,
    width: 186,
    badge: 'SIGINT',
    badgeWidth: 60,
    timing: 'T1 · 1500ms',
    title: 'root processes',
    subtitle: 'poll until exit',
    exitLabel: 'exited cleanly',
    exitSub: 'stop · exit 0',
  },
  {
    id: 't2',
    x: 248,
    width: 210,
    badge: 'SIGTERM',
    badgeWidth: 68,
    timing: 'T2 · 2500ms',
    title: 'surviving + --tree',
    subtitle: 'rescans children',
    exitLabel: 'graceful shutdown',
    exitSub: 'stop · exit 0',
  },
  {
    id: 'kill',
    x: 492,
    width: 174,
    badge: 'SIGKILL',
    badgeWidth: 68,
    title: 'parent first',
    subtitle: 'then children · ≤1s',
    exitLabel: 'forced kill',
    exitSub: 'still alive · exit 3',
  },
];

const STAGE_SCROLL_CENTER: Readonly<Record<BleedStageStepId, number>> = {
  t1: 121,
  sigign: 237,
  t2: 353,
  kill: 579,
  token: 750,
};

const VIEWBOX_X = 20;
const VIEWBOX_W = 804;

function FlowArrow({ x1, x2, lit = false }: { x1: number; x2: number; lit?: boolean }) {
  return (
    <g>
      <line
        x1={x1}
        y1={122}
        x2={x2}
        y2={122}
        className={lit ? 'stroke-crimson' : 'stroke-rule-strong'}
        strokeWidth={lit ? '2' : '1.5'}
      />
      <polygon
        points={`${x2},122 ${x2 - 8},117 ${x2 - 8},127`}
        className={lit ? 'fill-crimson' : 'fill-rule-strong'}
      />
    </g>
  );
}

function StageNode({ node, lit, active }: { node: StageNodeSpec; lit: boolean; active: boolean }) {
  const isKill = node.id === 'kill';
  const centerX = node.x + node.width / 2;
  const contentX = node.x + 12;
  const badgeCenterX = contentX + node.badgeWidth / 2;
  const cardStroke = active
    ? isKill
      ? 'stroke-crimson-bright'
      : 'stroke-crimson'
    : lit && isKill
      ? 'stroke-crimson'
      : 'stroke-rule-strong';
  const badgeFill = lit ? 'fill-crimson' : 'fill-surface-elevated stroke-rule-strong';

  return (
    <g>
      <rect
        x={node.x}
        y={72}
        width={node.width}
        height={96}
        data-active={active ? 'true' : undefined}
        className={`${active ? 'fill-surface-elevated' : 'fill-ground'} ${cardStroke}`}
        strokeWidth={active ? '2' : '1.25'}
      />
      <rect
        x={contentX}
        y={84}
        width={node.badgeWidth}
        height={20}
        rx={2}
        className={badgeFill}
        strokeWidth={lit ? undefined : '1'}
      />
      <text
        x={badgeCenterX}
        y={98}
        textAnchor='middle'
        className={lit ? 'fill-ink-0' : 'fill-ink-lead'}
        fontSize='11'
        fontWeight='700'
      >
        {node.badge}
      </text>
      {node.timing ? (
        <text
          x={contentX + node.badgeWidth + 10}
          y={98}
          className={lit ? 'fill-ink-2' : 'fill-ink-3'}
          fontSize='11'
        >
          {node.timing}
        </text>
      ) : null}
      <text x={contentX} y={128} className={lit ? 'fill-ink-lead' : 'fill-ink-2'} fontSize='12'>
        {node.title}
      </text>
      <text x={contentX} y={148} className='fill-ink-3' fontSize='11'>
        {node.subtitle}
      </text>

      <line
        x1={centerX}
        y1={168}
        x2={centerX}
        y2={204}
        className={lit && isKill ? 'stroke-crimson' : 'stroke-rule-hatch'}
        strokeWidth='1.25'
        strokeDasharray='3 3'
      />
      <circle
        cx={centerX}
        cy={206}
        r={3}
        className={lit ? (isKill ? 'fill-crimson' : 'fill-ink-lead') : 'fill-rule-strong'}
      />
      <text
        x={centerX}
        y={224}
        textAnchor='middle'
        className={lit && isKill ? 'fill-ink-lead' : lit ? 'fill-ink-2' : 'fill-ink-3'}
        fontSize='11'
      >
        {node.exitLabel}
      </text>
      <text x={centerX} y={240} textAnchor='middle' className='fill-ink-3' fontSize='11'>
        {node.exitSub}
      </text>
    </g>
  );
}

function SigIgnBypass({ lit, active }: { lit: boolean; active: boolean }) {
  return (
    <g>
      <path
        d='M 121 72 L 121 48 L 353 48 L 353 72'
        fill='none'
        data-active={active ? 'true' : undefined}
        className={
          active ? 'stroke-crimson-bright' : lit ? 'stroke-crimson-muted' : 'stroke-rule-strong'
        }
        strokeWidth={active ? '2' : '1.4'}
        strokeDasharray='5 3'
      />
      <polygon
        points='353,72 349,65 357,65'
        className={active ? 'fill-crimson-bright' : lit ? 'fill-crimson-muted' : 'fill-rule-strong'}
      />
      <rect
        x={136}
        y={38}
        width={202}
        height={18}
        data-active={active ? 'true' : undefined}
        className='fill-surface'
      />
      <text
        x={237}
        y={51}
        textAnchor='middle'
        className={active ? 'fill-crimson-bright' : lit ? 'fill-crimson-soft' : 'fill-ink-3'}
        fontSize='11'
      >
        SigIgn → skip T1
      </text>
    </g>
  );
}

function GuardNode({ lit, active }: { lit: boolean; active: boolean }) {
  return (
    <g>
      <rect
        x={696}
        y={72}
        width={108}
        height={96}
        data-active={active ? 'true' : undefined}
        className={`fill-surface-elevated ${active ? 'stroke-crimson-bright' : 'stroke-rule-strong'}`}
        strokeWidth={active ? '2' : '1.25'}
      />
      <text
        x={750}
        y={99}
        textAnchor='middle'
        className={lit ? 'fill-crimson-bright' : 'fill-ink-2'}
        fontSize='11'
        fontWeight='700'
      >
        GUARD
      </text>
      <text
        x={750}
        y={125}
        textAnchor='middle'
        className={lit ? 'fill-ink-lead' : 'fill-ink-2'}
        fontSize='11'
      >
        start_token
      </text>
      <text
        x={750}
        y={143}
        textAnchor='middle'
        className={lit ? 'fill-ink-2' : 'fill-ink-3'}
        fontSize='11'
      >
        match?
      </text>
      <text x={750} y={193} textAnchor='middle' className='fill-ink-3' fontSize='11'>
        mismatch →
      </text>
      <text
        x={750}
        y={209}
        textAnchor='middle'
        className={lit ? 'fill-ink-2' : 'fill-ink-3'}
        fontSize='11'
      >
        no signal sent
      </text>
    </g>
  );
}

const BLEED_RAIL = (
  <p>
    By default, Garrote gives a process up to 4s to exit after <code>SIGINT</code> and{' '}
    <code>SIGTERM</code>. It sends <code>SIGKILL</code> only if the process is still running.
  </p>
);

export function BleedBand() {
  const [step, setStep] = useState<BleedStepId>('all');
  const [playing, setPlaying] = useState(false);
  const scrollRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!playing) return;
    let idx = 0;

    const timer = setInterval(() => {
      idx += 1;
      const nextStage = BLEED_STAGE_STEPS[idx];
      if (nextStage === undefined) {
        showStep('all');
        setPlaying(false);
        clearInterval(timer);
        return;
      }
      showStep(nextStage.id);
    }, 2500);

    return () => clearInterval(timer);
  }, [playing]);

  function showStep(id: BleedStepId) {
    setStep(id);
    const container = scrollRef.current;
    if (!container || container.scrollWidth <= container.clientWidth) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (id === 'all') {
      if (container.scrollLeft > 0) {
        container.scrollTo({ left: 0, behavior: reduced ? 'auto' : 'smooth' });
      }
      return;
    }
    const centerFrac = (STAGE_SCROLL_CENTER[id] - VIEWBOX_X) / VIEWBOX_W;
    const targetLeft = Math.max(0, centerFrac * container.scrollWidth - container.clientWidth / 2);
    container.scrollTo({ left: targetLeft, behavior: reduced ? 'auto' : 'smooth' });
  }

  function handleStepSelect(id: BleedStepId) {
    setPlaying(false);
    showStep(id);
  }

  function handlePlay() {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const currentIdx = BLEED_STEPS.findIndex(item => item.id === step);
      const next = BLEED_STEPS[(currentIdx + 1) % BLEED_STEPS.length] ?? BLEED_STEPS[0];
      showStep(next.id);
      return;
    }
    showStep(BLEED_STAGE_STEPS[0]?.id ?? 't1');
    setPlaying(true);
  }

  const isLit = (target: BleedStageStepId) => step === 'all' || step === target;
  const activeMeta = BLEED_STEPS.find(item => item.id === step) ?? BLEED_STEPS[0];

  return (
    <Band id='bleed' title='graceful bleed' rail={BLEED_RAIL}>
      <div className='flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-rule'>
        <fieldset className='ink-tab-list' aria-label='Escalation stages'>
          {BLEED_STEPS.map(item => (
            <button
              key={item.id}
              type='button'
              className='ink-underline'
              aria-pressed={step === item.id}
              onClick={() => handleStepSelect(item.id)}
            >
              {item.label}
            </button>
          ))}
        </fieldset>
        <button
          type='button'
          className='mb-1.5 min-h-8 min-w-30 border border-rule-strong px-2.5 py-1 text-center text-xs tracking-wider text-crimson-bright uppercase transition-colors duration-150 hover:border-crimson hover:text-ink-0 focus-visible:border-crimson focus-visible:text-ink-0'
          onClick={handlePlay}
        >
          {playing ? 'stop' : 'step through'}
        </button>
      </div>

      <div className='bleed-card my-4 border border-rule bg-surface'>
        <section
          ref={scrollRef}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard-scrollable diagram region per WCAG 2.1.1
          tabIndex={0}
          aria-label='Bleed escalation diagram'
          className='overflow-x-auto px-3.5 pt-4 pb-3'
        >
          <svg
            className='bleed-svg h-auto w-full min-w-180'
            viewBox={`${VIEWBOX_X} 0 ${VIEWBOX_W} 252`}
            // eslint-disable-next-line jsx-a11y/prefer-tag-over-role -- inline SVG diagram requires role="img" for screen readers
            role='img'
            aria-label='Garrote --bleed escalation diagram: T1 SIGINT (1500ms, exit 0 if process exits, skipped when SIGINT is ignored so SIGTERM starts at 0ms and SIGKILL at 2500ms), T2 SIGTERM (2500ms with --tree rescan, exit 0), SIGKILL parent-first (up to 1s wait, exit 3 if still alive), guarded by start_token before every kill(2). Ctrl-C exits 130.'
          >
            <g aria-hidden='true'>
              <g className='fill-ink-3' fontSize='11'>
                {TIMELINE_MARKERS.map(marker => (
                  <text key={marker.label} x={marker.x} y={20}>
                    {marker.label}
                    {marker.sub ? (
                      <tspan x={marker.x} dy='13'>
                        {marker.sub}
                      </tspan>
                    ) : null}
                  </text>
                ))}
              </g>

              <SigIgnBypass lit={isLit('sigign')} active={step === 'sigign'} />

              <FlowArrow x1={214} x2={248} lit={isLit('t1') || isLit('t2')} />
              <FlowArrow x1={458} x2={492} lit={isLit('t2') || isLit('kill')} />

              {STAGE_NODES.map(node => (
                <StageNode
                  key={node.id}
                  node={node}
                  lit={isLit(node.id)}
                  active={step === node.id}
                />
              ))}

              <GuardNode lit={isLit('token')} active={step === 'token'} />
            </g>
          </svg>
        </section>
        <p className='border-t border-rule px-3.5 py-2.5 text-xs text-ink-2'>
          <strong className='font-bold text-ink-lead'>Ctrl-C:</strong> {BLEED_CTRL_C_NOTE}
        </p>
      </div>

      <div className='grid text-sm leading-relaxed text-pretty [&>*]:col-start-1 [&>*]:row-start-1'>
        {BLEED_STEPS.map(item => (
          <p key={item.id} aria-hidden='true' className='pointer-events-none invisible select-none'>
            <strong className='font-bold'>{item.headline}</strong> {item.detail}
          </p>
        ))}
        <output aria-live={playing ? 'off' : 'polite'} className='block text-ink-lead'>
          <strong className='font-bold text-crimson-bright'>{activeMeta.headline}</strong>{' '}
          {activeMeta.detail}
        </output>
      </div>
    </Band>
  );
}
