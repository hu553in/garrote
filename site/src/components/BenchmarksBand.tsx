import { useState } from 'react'
import {
  formatMetric,
  formatMultiplier,
  type BenchmarkCategoryId,
  type BenchmarkData,
  type SiteMeta,
} from '../lib/benchmarks'
import { ExtArrow } from './GarroteMark'
import { TabList, type TabOption } from './Tabs'

interface BenchmarksBandProps {
  benchmarks: BenchmarkData
  meta: SiteMeta
}

export function BenchmarksBand({ benchmarks, meta }: BenchmarksBandProps) {
  const categories = benchmarks.categories
  const firstId = categories[0]?.id ?? 'port-discovery'
  const [activeId, setActiveId] = useState<BenchmarkCategoryId>(firstId)

  const tabOptions: readonly TabOption<BenchmarkCategoryId>[] = categories.map(
    (cat) => ({
      id: cat.id,
      label: cat.label,
    }),
  )

  return (
    <section id="bench" className="band" aria-labelledby="bench-heading">
      <div className="band-rail">
        <h2 id="bench-heading">really fast</h2>
        <p>
          Direct <code>libproc</code> and <code>/proc</code> syscalls. Zero{' '}
          <code>lsof</code>, zero <code>ps</code>, zero Node.js runtime.
        </p>
        <a
          className="rail-link"
          href={`${meta.repoUrl}/tree/main/bench`}
          target="_blank"
          rel="noreferrer"
        >
          methodology &amp; scripts
          <ExtArrow />
        </a>
      </div>

      <div className="band-body">
        <TabList
          idPrefix="bench"
          ariaLabel="Benchmark suites"
          options={tabOptions}
          activeId={activeId}
          onChange={setActiveId}
        />

        {categories.map((cat) => {
          const isActive = cat.id === activeId
          const hasComparison = cat.rows.some((r) => r.rivalValue !== null)
          const singleRow =
            !hasComparison && cat.rows.length > 0 ? cat.rows[0] : null

          return (
            <div
              key={cat.id}
              role="tabpanel"
              aria-labelledby={`bench-tab-${cat.id}`}
              hidden={!isActive}
              className="tab-panel-shell"
            >
              <p className="bench-headline">{cat.headline}</p>

              {benchmarks.measured && hasComparison ? (
                <>
                  <div className="bench-table-wrap">
                    <table className="bench-table">
                      <thead>
                        <tr>
                          <th scope="col">baseline</th>
                          <th scope="col">
                            garrote vs baseline (shorter = faster)
                          </th>
                          <th scope="col" className="num">
                            speedup
                          </th>
                          <th scope="col" className="num col-garrote-num">
                            garrote
                          </th>
                          <th scope="col" className="num col-rival-num">
                            baseline
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {cat.rows.map((row) => {
                          if (row.rivalValue === null) return null
                          const maxVal = Math.max(
                            row.garroteValue,
                            row.rivalValue,
                            0.0001,
                          )
                          const widthPct = Math.min(
                            100,
                            Math.max(4, (row.garroteValue / maxVal) * 100),
                          )
                          const isFaster = cat.lowerIsBetter
                            ? row.garroteValue <= row.rivalValue
                            : row.garroteValue >= row.rivalValue

                          return (
                            <tr key={`${cat.id}-${row.label}`}>
                              <td className="bench-workload">
                                <code>{row.rival}</code>
                              </td>
                              <td className="bench-bar-cell">
                                <span
                                  className="bench-track"
                                  aria-hidden="true"
                                >
                                  <span
                                    className={
                                      isFaster
                                        ? 'bench-fill'
                                        : 'bench-fill bench-fill-slow'
                                    }
                                    style={{ width: `${widthPct.toFixed(1)}%` }}
                                  />
                                </span>
                              </td>
                              <td className="num bench-gain">
                                {formatMultiplier(
                                  row.speedup,
                                  cat.lowerIsBetter,
                                )}
                              </td>
                              <td className="num bench-val-garrote col-garrote-num">
                                {formatMetric(row.garroteValue, row.unit)}
                              </td>
                              <td className="num bench-val-rival col-rival-num">
                                {formatMetric(row.rivalValue, row.unit)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="bench-meta-foot">
                    <span>
                      garrote v{benchmarks.garroteVersion} · Blood v
                      {benchmarks.bloodVersion}
                      {benchmarks.machine?.cpu
                        ? ` · ${benchmarks.machine.cpu}`
                        : ''}
                      {benchmarks.machine?.os
                        ? ` · ${benchmarks.machine.os}`
                        : ''}
                    </span>
                    <span>
                      {benchmarks.machine?.hyperfine ?? 'hyperfine'} --warmup{' '}
                      {benchmarks.machine?.warmup ?? 5} --runs{' '}
                      {benchmarks.machine?.runs ?? 50}
                    </span>
                  </div>
                </>
              ) : benchmarks.measured && singleRow ? (
                <>
                  <div className="bench-single-box">
                    <div className="bench-single-primary">
                      <span className="bench-single-value">
                        {singleRow.bytes !== undefined
                          ? `${(singleRow.bytes / (1024 * 1024)).toFixed(2)} MiB`
                          : formatMetric(
                              singleRow.garroteValue,
                              singleRow.unit,
                            )}
                      </span>
                      <span className="bench-single-label">
                        <code>{singleRow.label}</code>
                        {singleRow.stddev !== undefined && (
                          <span className="bench-single-sub">
                            {' '}
                            mean ± {singleRow.stddev.toFixed(2)}{' '}
                            {singleRow.unit}
                          </span>
                        )}
                        {singleRow.bytes !== undefined && (
                          <span className="bench-single-sub">
                            {' '}
                            ({singleRow.bytes.toLocaleString('en-US')} bytes)
                          </span>
                        )}
                      </span>
                    </div>

                    {singleRow.median !== undefined &&
                      singleRow.min !== undefined &&
                      singleRow.max !== undefined && (
                        <div className="bench-single-stats">
                          <div>
                            <span className="bench-stat-key">median</span>
                            <span className="bench-stat-val">
                              {formatMetric(singleRow.median, singleRow.unit)}
                            </span>
                          </div>
                          <div>
                            <span className="bench-stat-key">min</span>
                            <span className="bench-stat-val">
                              {formatMetric(singleRow.min, singleRow.unit)}
                            </span>
                          </div>
                          <div>
                            <span className="bench-stat-key">max</span>
                            <span className="bench-stat-val">
                              {formatMetric(singleRow.max, singleRow.unit)}
                            </span>
                          </div>
                          <div>
                            <span className="bench-stat-key">runs</span>
                            <span className="bench-stat-val">
                              {singleRow.runs ?? 50}
                            </span>
                          </div>
                        </div>
                      )}

                    {singleRow.bytes !== undefined && (
                      <div className="bench-single-stats">
                        <div>
                          <span className="bench-stat-key">exact bytes</span>
                          <span className="bench-stat-val">
                            {singleRow.bytes.toLocaleString('en-US')} B
                          </span>
                        </div>
                        <div>
                          <span className="bench-stat-key">target</span>
                          <span className="bench-stat-val">
                            {benchmarks.machine?.os ?? 'unknown OS'}
                            {benchmarks.machine?.arch
                              ? ` (${benchmarks.machine.arch})`
                              : ''}
                          </span>
                        </div>
                        <div>
                          <span className="bench-stat-key">external tools</span>
                          <span className="bench-stat-val">
                            0 (no lsof, ps, or VM)
                          </span>
                        </div>
                        <div>
                          <span className="bench-stat-key">build</span>
                          <span className="bench-stat-val">
                            {benchmarks.machine?.builtByBench
                              ? '--release (BLOOD_CPU=generic)'
                              : 'custom binary'}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="bench-meta-foot">
                    <span>
                      garrote v{benchmarks.garroteVersion} · Blood v
                      {benchmarks.bloodVersion}
                      {benchmarks.machine?.cpu
                        ? ` · ${benchmarks.machine.cpu}`
                        : ''}
                      {benchmarks.machine?.os
                        ? ` · ${benchmarks.machine.os}`
                        : ''}
                    </span>
                    <span>
                      measured via bench/run.sh (zero fabricated rivals)
                    </span>
                  </div>
                </>
              ) : (
                <div className="bench-pending-box">
                  <div className="bench-pending-head">
                    <span className="ink-stamp ink-stamp-muted">
                      pending v{benchmarks.garroteVersion} run
                    </span>
                    <p className="bench-pending-copy">{benchmarks.note}</p>
                  </div>

                  <div className="bench-pending-track" aria-hidden="true">
                    <span>awaiting hyperfine</span>
                    <span className="bench-track" />
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
