import { BENCH_URL } from '../../content/meta';
import { BENCHMARK_DATA } from '../../content/site-content';
import {
  type BenchmarkCategory,
  type BenchmarkUnit,
  type ComparisonRow,
  formatBuildLabel,
  formatBytesCount,
  formatHyperfineSummary,
  formatMachineSummary,
  formatMachineTarget,
  formatMetric,
  formatMultiplier,
} from '../../lib/benchmarks';
import { Band } from '../ui/Band';
import { SiteLink } from '../ui/SiteLink';
import { Tabs } from '../ui/Tabs';

interface StatItem {
  label: string;
  value: string;
}

function BenchmarkFootnote({ note }: { note: string }) {
  return (
    <div className='mt-3.5 flex flex-wrap justify-between gap-x-6 gap-y-2 text-xs text-ink-3 italic'>
      <span>{formatMachineSummary(BENCHMARK_DATA)}</span>
      <span>{note}</span>
    </div>
  );
}

function StatGrid({ items }: { items: readonly StatItem[] }) {
  return (
    <div
      className={`grid grid-cols-2 gap-x-5 gap-y-3.5 border-t border-rule pt-4 ${items.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}
    >
      {items.map(item => (
        <div key={item.label} className='min-w-0'>
          <span className='mb-1 block text-micro tracking-widest text-ink-3 uppercase'>
            {item.label}
          </span>
          <span className='block text-sm wrap-anywhere text-ink-0'>{item.value}</span>
        </div>
      ))}
    </div>
  );
}

function BenchmarkComparisonTable({
  categoryLabel,
  unit,
  rows,
}: {
  categoryLabel: string;
  unit: BenchmarkUnit;
  rows: readonly ComparisonRow[];
}) {
  const isSize = unit === 'bytes';

  return (
    <>
      <table className='bench-table relative mt-1.5 w-full text-xs xs:text-sm'>
        <caption className='sr-only'>{categoryLabel} benchmark comparison</caption>
        <thead>
          <tr>
            <th scope='col'>baseline</th>
            <th scope='col'>shorter is {isSize ? 'smaller' : 'faster'}</th>
            <th scope='col'>{isSize ? 'ratio' : 'speedup'}</th>
            <th scope='col'>garrote</th>
            <th scope='col'>{isSize ? 'baseline size' : 'baseline time'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const baselinePct = 100 / row.speedup;
            const widthPct = Math.min(100, Math.max(4, baselinePct));
            const baselineLabel =
              baselinePct < 1 ? '<1% of baseline' : `${Math.round(baselinePct)}% of baseline`;
            const isBetter = row.garroteValue <= row.rivalValue;

            return (
              <tr key={row.rival}>
                <th
                  scope='row'
                  className='font-normal wrap-anywhere text-ink-lead md:max-w-[40ch] md:min-w-36'
                >
                  <code>
                    {Array.from(row.rival.matchAll(/\S+|\s+/gu), token =>
                      token[0].trim() ? (
                        <span key={token.index} className='inline-block max-w-full'>
                          {token[0]}
                        </span>
                      ) : (
                        token[0]
                      )
                    )}
                  </code>
                </th>
                <td className='md:w-[30%] md:min-w-34'>
                  <span className='sr-only'>{baselineLabel}</span>
                  <span className='bench-track block h-3.5 w-full' aria-hidden='true'>
                    <span
                      className={
                        isBetter
                          ? 'bench-fill block h-full'
                          : 'bench-fill bench-fill-slow block h-full'
                      }
                      style={{ width: `${widthPct.toFixed(1)}%` }}
                    />
                  </span>
                </td>
                <td className='font-bold text-crimson-bright'>
                  {formatMultiplier(row.speedup, unit)}
                </td>
                <td className='text-ink-0'>
                  <span className='mb-1 block text-ink-2 md:hidden print:hidden' aria-hidden='true'>
                    garrote
                  </span>
                  {formatMetric(row.garroteValue, unit)}
                </td>
                <td className='text-ink-3'>
                  <span className='mb-1 block text-ink-2 md:hidden print:hidden' aria-hidden='true'>
                    baseline
                  </span>
                  {formatMetric(row.rivalValue, unit)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <BenchmarkFootnote
        note={isSize ? 'measured via bench/run.ts' : formatHyperfineSummary(BENCHMARK_DATA.machine)}
      />
    </>
  );
}

function BenchmarkSingleReadout({
  primaryValue,
  label,
  stddevMs,
  stats,
  footnote,
}: {
  primaryValue: string;
  label: string;
  stddevMs?: number | undefined;
  stats: readonly StatItem[];
  footnote: string;
}) {
  return (
    <>
      <div className='mt-3.5 flex flex-col gap-4.5 border-y border-rule py-5.5'>
        <div className='flex flex-wrap items-baseline gap-x-5 gap-y-2.5'>
          <span className='font-display text-metric leading-none tracking-wide text-crimson ink-display-filter'>
            {primaryValue}
          </span>
          <span className='min-w-0 text-sm wrap-anywhere text-ink-1'>
            <code>{label}</code>
            {stddevMs !== undefined && (
              <span className='text-ink-2'> mean ± {stddevMs.toFixed(2)} ms</span>
            )}
          </span>
        </div>

        {stats.length > 0 ? <StatGrid items={stats} /> : null}
      </div>

      <BenchmarkFootnote note={footnote} />
    </>
  );
}

function BenchmarkPending({ category }: { category: BenchmarkCategory }) {
  const pendingNote = BENCHMARK_DATA.measured
    ? `No measurements for ${category.label} yet.`
    : BENCHMARK_DATA.note;
  const awaitingLabel =
    category.id === 'binary-size' ? 'awaiting bench/run.ts' : 'awaiting hyperfine';

  return (
    <div className='mt-4 border border-rule bg-surface p-5'>
      <div className='mb-3.5 flex flex-wrap items-center gap-x-3.5 gap-y-2.5'>
        <span className='ink-stamp ink-stamp-muted'>
          {BENCHMARK_DATA.garroteVersion
            ? `pending v${BENCHMARK_DATA.garroteVersion} run`
            : 'pending run'}
        </span>
        <p className='text-sm text-pretty text-ink-lead'>{pendingNote}</p>
      </div>

      <div
        className='mt-3.5 mb-4 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3 text-xs text-ink-3'
        aria-hidden='true'
      >
        <span>{awaitingLabel}</span>
        <span className='bench-track block h-3.5 w-full' />
      </div>
    </div>
  );
}

function renderPayload(cat: BenchmarkCategory) {
  const { payload } = cat;
  switch (payload.kind) {
    case 'comparison':
      return (
        <BenchmarkComparisonTable
          categoryLabel={cat.label}
          unit={payload.unit}
          rows={payload.rows}
        />
      );
    case 'timed': {
      const stats: StatItem[] =
        payload.medianMs !== undefined && payload.minMs !== undefined && payload.maxMs !== undefined
          ? [
              { label: 'median', value: formatMetric(payload.medianMs, 'ms') },
              { label: 'min', value: formatMetric(payload.minMs, 'ms') },
              { label: 'max', value: formatMetric(payload.maxMs, 'ms') },
              ...(payload.runs === undefined
                ? []
                : [{ label: 'runs', value: String(payload.runs) }]),
            ]
          : [];
      return (
        <BenchmarkSingleReadout
          primaryValue={formatMetric(payload.meanMs, 'ms')}
          label={payload.label}
          stddevMs={payload.stddevMs}
          stats={stats}
          footnote={formatHyperfineSummary(BENCHMARK_DATA.machine)}
        />
      );
    }
    case 'size':
      return (
        <BenchmarkSingleReadout
          primaryValue={formatMetric(payload.bytes, 'bytes')}
          label={payload.label}
          stats={[
            { label: 'exact bytes', value: `${formatBytesCount(payload.bytes)} B` },
            {
              label: 'target',
              value: formatMachineTarget(BENCHMARK_DATA.machine, true) ?? 'unknown OS',
            },
            { label: 'build', value: formatBuildLabel(BENCHMARK_DATA.machine) },
          ]}
          footnote='measured via bench/run.ts'
        />
      );
    case 'pending':
      return <BenchmarkPending category={cat} />;
  }
}

const BENCH_RAIL = (
  <>
    <p>
      Garrote reads <code>sysctl</code>, <code>libproc</code>, and <code>/proc</code> directly
      without <code>lsof</code>, <code>ps</code>, or an external runtime.
    </p>
    <SiteLink href={BENCH_URL} variant='accent'>
      benchmark scripts on GitHub
    </SiteLink>
  </>
);

export function BenchmarksBand() {
  return (
    <Band id='bench' title='benchmarks' rail={BENCH_RAIL}>
      <Tabs
        ariaLabel='Benchmark suites'
        items={BENCHMARK_DATA.categories}
        panelFocusable
        renderPanel={cat => (
          <>
            <p className='my-4 text-sm text-pretty text-ink-2'>{cat.headline}</p>
            {renderPayload(cat)}
          </>
        )}
      />
    </Band>
  );
}
