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
          return (
            <div
              key={cat.id}
              role="tabpanel"
              aria-labelledby={`bench-tab-${cat.id}`}
              hidden={!isActive}
              className="tab-panel-shell"
            >
              <p className="bench-headline">{cat.headline}</p>

              {benchmarks.measured && cat.rows.length > 0 ? (
                <>
                  <div className="bench-table-wrap">
                    <table className="bench-table">
                      <thead>
                        <tr>
                          <th scope="col">workload</th>
                          <th scope="col">garrote vs baseline</th>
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
                            <tr key={`${cat.id}-${row.label}-${row.rival}`}>
                              <td className="bench-workload">{row.label}</td>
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
                                {formatMetric(row.rivalValue, row.unit)}{' '}
                                <span>({row.rival})</span>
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
                    <span>hyperfine --warmup 5 --runs 50</span>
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

                  <div className="bench-table-wrap">
                    <table className="spec-table">
                      <thead>
                        <tr>
                          <th scope="col">suite</th>
                          <th scope="col">garrote command</th>
                          <th scope="col">baseline</th>
                          <th scope="col">unit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {categories.map((specCat) => (
                          <tr
                            key={specCat.id}
                            data-active={specCat.id === cat.id ? 'true' : undefined}
                          >
                            <td>{specCat.label}</td>
                            <td>
                              <code>{specCat.garroteCommand}</code>
                            </td>
                            <td>
                              <code>{specCat.rivalLabel}</code>
                            </td>
                            <td>{specCat.unit}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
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
