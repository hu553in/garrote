import { useEffect, useState } from 'react';

type StepId = 'all' | 't1' | 'sigign' | 't2' | 'kill' | 'token';

interface StepMeta {
  id: StepId;
  label: string;
  headline: string;
  detail: string;
}

const STEPS: readonly StepMeta[] = [
  {
    id: 'all',
    label: 'overview',
    headline: 'Default --bleed budget (4s):',
    detail:
      'T1 = 37.5% (1500ms) for SIGINT, T2 = 62.5% (2500ms) for SIGTERM, then SIGKILL with <= 1000ms exit confirmation. Exits early the moment the process dies.',
  },
  {
    id: 't1',
    label: 'T1 SIGINT',
    headline: 'Stage 1 (0 -> 1500ms):',
    detail:
      'Sends SIGINT to matched root process(es) and polls with lightweight backoff (10 -> 20 -> 40 -> 50ms) via kill(pid, 0) + start_token.',
  },
  {
    id: 'sigign',
    label: 'SigIgn skip',
    headline: 'Linux SigIgn optimization:',
    detail:
      'Reads /proc/<pid>/status SigIgn bit 1 (0x2) at zero extra syscall cost. Background processes ignoring SIGINT skip T1 immediately to SIGTERM.',
  },
  {
    id: 't2',
    label: 'T2 SIGTERM',
    headline: 'Stage 2 (1500 -> 4000ms):',
    detail:
      'With --tree, rescans ppid descendants to catch workers respawned during T1, verifies start_token, and sends SIGTERM across root + surviving children.',
  },
  {
    id: 'kill',
    label: 'SIGKILL',
    headline: 'Stage 3 (4000ms+):',
    detail:
      'Rescans --tree once more and delivers SIGKILL parent-first so supervisors cannot respawn children before workers are reaped. Waits up to 1000ms.',
  },
  {
    id: 'token',
    label: 'start_token',
    headline: 'PID-reuse lock:',
    detail:
      'Re-checks starttime (Linux /proc/<pid>/stat field 22) or pbi_start_tv (macOS PROC_PIDTBSDINFO) right before every kill(2). Recycled PIDs are never signaled.',
  },
];

const PLAY_SEQUENCE: readonly StepId[] = ['t1', 'sigign', 't2', 'kill', 'token', 'all'];

export function BleedDiagram() {
  const [step, setStep] = useState<StepId>('all');
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    let idx = 0;

    const timer = setInterval(() => {
      idx += 1;
      if (idx >= PLAY_SEQUENCE.length) {
        setPlaying(false);
        clearInterval(timer);
        return;
      }
      setStep(PLAY_SEQUENCE[idx] ?? 'all');
    }, 1500);

    return () => clearInterval(timer);
  }, [playing]);

  function handleStepSelect(id: StepId) {
    setPlaying(false);
    setStep(id);
  }

  function handlePlay() {
    if (playing) {
      setPlaying(false);
      setStep('all');
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      const currentIdx = PLAY_SEQUENCE.indexOf(step);
      const next = PLAY_SEQUENCE[(currentIdx + 1) % PLAY_SEQUENCE.length] ?? 'all';
      setStep(next);
      return;
    }
    setStep(PLAY_SEQUENCE[0] ?? 't1');
    setPlaying(true);
  }

  const isLit = (target: Exclude<StepId, 'all'>) => step === 'all' || step === target;
  const activeMeta = STEPS.find(item => item.id === step) ?? STEPS[0]!;

  return (
    <div>
      <div className='bleed-controls'>
        {/* eslint-disable-next-line jsx-a11y/prefer-tag-over-role -- non-form step button bar without fieldset chrome */}
        <div className='bleed-step-group' role='group' aria-label='Escalation stages'>
          {STEPS.map(item => (
            <button
              key={item.id}
              type='button'
              className='bleed-step-btn'
              aria-pressed={step === item.id}
              onClick={() => handleStepSelect(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button type='button' className='bleed-play-btn' onClick={handlePlay}>
          {playing ? 'stop' : 'step through'}
        </button>
      </div>

      <div className='bleed-diagram-wrap'>
        <svg
          className='bleed-svg'
          viewBox='0 0 760 284'
          // eslint-disable-next-line jsx-a11y/prefer-tag-over-role -- interactive inline SVG diagram requires role="img" for screen readers
          role='img'
          aria-label='Garrote --bleed escalation diagram: T1 SIGINT (with Linux SigIgn skip), T2 SIGTERM with --tree rescan, SIGKILL parent-first, and start_token verification before every kill(2) call.'
        >
          <line x1='28' y1='122' x2='732' y2='122' stroke='#2a2826' strokeWidth='1.5' />

          <g fill='#686868' fontSize='11'>
            <text x='28' y='20'>
              0ms
            </text>
            <text x='234' y='20'>
              1500ms (37.5%)
            </text>
            <text x='466' y='20'>
              4000ms (100%)
            </text>
            <text x='646' y='20'>
              before kill(2)
            </text>
          </g>

          <g className={isLit('sigign') ? 'node-lit' : 'node-dim'}>
            <path
              d='M 112 72 L 112 48 L 310 48 L 310 72'
              fill='none'
              stroke={step === 'sigign' ? '#ff4258' : '#8a3542'}
              strokeWidth={step === 'sigign' ? '2' : '1.4'}
              strokeDasharray='5 3'
            />
            <polygon
              points='310,72 306,65 314,65'
              fill={step === 'sigign' ? '#ff4258' : '#8a3542'}
            />
            <rect x='122' y='38' width='178' height='18' fill='#111010' />
            <text
              x='211'
              y='51'
              textAnchor='middle'
              fill={step === 'sigign' ? '#ff4258' : '#c65a6a'}
              fontSize='10.5'
            >
              Linux SigIgn → skip T1
            </text>
          </g>

          <g className={isLit('t1') || isLit('t2') ? 'node-lit' : 'node-dim'}>
            <line x1='196' y1='122' x2='234' y2='122' stroke='#dc1f3a' strokeWidth='2' />
            <polygon points='234,122 226,117 226,127' fill='#dc1f3a' />
          </g>

          <g className={isLit('t2') || isLit('kill') ? 'node-lit' : 'node-dim'}>
            <line x1='428' y1='122' x2='466' y2='122' stroke='#dc1f3a' strokeWidth='2' />
            <polygon points='466,122 458,117 458,127' fill='#dc1f3a' />
          </g>

          <g className={isLit('kill') || isLit('token') ? 'node-lit' : 'node-dim'}>
            <line
              x1='612'
              y1='122'
              x2='646'
              y2='122'
              stroke='#686868'
              strokeWidth='1.5'
              strokeDasharray='4 4'
            />
            <polygon points='646,122 638,117 638,127' fill='#686868' />
          </g>

          <g className={isLit('t1') ? 'node-lit' : 'node-dim'}>
            <rect
              x='28'
              y='72'
              width='168'
              height='96'
              fill='#0a0a0a'
              stroke={step === 't1' ? '#dc1f3a' : '#353330'}
              strokeWidth={step === 't1' ? '2' : '1.25'}
            />
            <rect x='40' y='84' width='60' height='20' rx='2' fill='#dc1f3a' />
            <text x='70' y='98' textAnchor='middle' fill='#0a0a0a' fontSize='11' fontWeight='700'>
              SIGINT
            </text>
            <text x='110' y='98' fill='#8a8a8a' fontSize='11'>
              T1 · 1500ms
            </text>
            <text x='40' y='128' fill='#e4e4e4' fontSize='12'>
              root process(es)
            </text>
            <text x='40' y='148' fill='#686868' fontSize='11'>
              poll 10→20→40→50ms
            </text>

            <line
              x1='112'
              y1='168'
              x2='112'
              y2='204'
              stroke='#484642'
              strokeWidth='1.25'
              strokeDasharray='3 3'
            />
            <circle cx='112' cy='206' r='3' fill='#e4e4e4' />
            <text x='112' y='224' textAnchor='middle' fill='#8a8a8a' fontSize='11'>
              exited cleanly
            </text>
            <text x='112' y='239' textAnchor='middle' fill='#686868' fontSize='10'>
              stop · exit 0
            </text>
          </g>

          <g className={isLit('t2') ? 'node-lit' : 'node-dim'}>
            <rect
              x='234'
              y='72'
              width='194'
              height='96'
              fill='#0a0a0a'
              stroke={step === 't2' ? '#dc1f3a' : '#353330'}
              strokeWidth={step === 't2' ? '2' : '1.25'}
            />
            <rect x='246' y='84' width='68' height='20' rx='2' fill='#dc1f3a' />
            <text x='280' y='98' textAnchor='middle' fill='#0a0a0a' fontSize='11' fontWeight='700'>
              SIGTERM
            </text>
            <text x='324' y='98' fill='#8a8a8a' fontSize='11'>
              T2 · 2500ms
            </text>
            <text x='246' y='128' fill='#e4e4e4' fontSize='12'>
              + --tree child rescan
            </text>
            <text x='246' y='148' fill='#686868' fontSize='11'>
              catches respawned workers
            </text>

            <line
              x1='331'
              y1='168'
              x2='331'
              y2='204'
              stroke='#484642'
              strokeWidth='1.25'
              strokeDasharray='3 3'
            />
            <circle cx='331' cy='206' r='3' fill='#e4e4e4' />
            <text x='331' y='224' textAnchor='middle' fill='#8a8a8a' fontSize='11'>
              graceful shutdown
            </text>
            <text x='331' y='239' textAnchor='middle' fill='#686868' fontSize='10'>
              stop · exit 0
            </text>
          </g>

          <g className={isLit('kill') ? 'node-lit' : 'node-dim'}>
            <rect
              x='466'
              y='72'
              width='146'
              height='96'
              fill='#0a0a0a'
              stroke='#dc1f3a'
              strokeOpacity={step === 'kill' ? '1' : '0.65'}
              strokeWidth={step === 'kill' ? '2' : '1.25'}
            />
            <rect x='478' y='84' width='68' height='20' rx='2' fill='#dc1f3a' />
            <text x='512' y='98' textAnchor='middle' fill='#0a0a0a' fontSize='11' fontWeight='700'>
              SIGKILL
            </text>
            <text x='478' y='128' fill='#e4e4e4' fontSize='12'>
              parent first
            </text>
            <text x='478' y='148' fill='#686868' fontSize='11'>
              then children · ≤1s
            </text>

            <line
              x1='539'
              y1='168'
              x2='539'
              y2='204'
              stroke='#dc1f3a'
              strokeWidth='1.25'
              strokeDasharray='3 3'
            />
            <circle cx='539' cy='206' r='3' fill='#dc1f3a' />
            <text x='539' y='224' textAnchor='middle' fill='#e4e4e4' fontSize='11'>
              forced kill
            </text>
            <text x='539' y='239' textAnchor='middle' fill='#686868' fontSize='10'>
              or D-state · exit 3
            </text>
          </g>

          <g className={isLit('token') ? 'node-lit' : 'node-dim'}>
            <rect
              x='646'
              y='72'
              width='94'
              height='96'
              fill='#151313'
              stroke={step === 'token' ? '#ff4258' : '#353330'}
              strokeWidth={step === 'token' ? '2' : '1.25'}
            />
            <text x='693' y='99' textAnchor='middle' fill='#ff4258' fontSize='11' fontWeight='700'>
              GUARD
            </text>
            <text x='693' y='125' textAnchor='middle' fill='#e4e4e4' fontSize='11'>
              start_token
            </text>
            <text x='693' y='143' textAnchor='middle' fill='#8a8a8a' fontSize='10.5'>
              match?
            </text>
            <text x='693' y='192' textAnchor='middle' fill='#686868' fontSize='10'>
              mismatch →
            </text>
            <text x='693' y='206' textAnchor='middle' fill='#8a8a8a' fontSize='10'>
              skip kill(2)
            </text>
          </g>

          <line x1='28' y1='260' x2='732' y2='260' stroke='#1d1d1d' strokeWidth='1' />
          <text x='28' y='276' fill='#686868' fontSize='10.5'>
            Ctrl-C interrupts nanosleep(2) immediately (EINTR) → reports delivered signals and exits
            130.
          </text>
        </svg>
      </div>

      <output className='bleed-caption'>
        <strong>{activeMeta.headline}</strong> {activeMeta.detail}
      </output>
    </div>
  );
}
