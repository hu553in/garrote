import { useState } from 'react'
import {
  CLI_SHOWCASE_EXAMPLES,
  type CliShowcaseExample,
} from '../content/agent-doc'
import { CopyButton } from './CopyButton'
import { TabList, type TabOption } from './Tabs'

const CLI_TABS: readonly TabOption<CliShowcaseExample['id']>[] =
  CLI_SHOWCASE_EXAMPLES.map((item) => ({
    id: item.id,
    label: item.label,
  }))

export function CliBand() {
  const [activeId, setActiveId] = useState<CliShowcaseExample['id']>('port')

  return (
    <section id="cli" className="band" aria-labelledby="cli-heading">
      <div className="band-rail">
        <h2 id="cli-heading">graceful bleed</h2>
        <p>
          One syntax for ports, PIDs, names, cmdlines, and regex. Predictable
          stdout, stderr, and exit codes for humans and coding agents.
        </p>
      </div>

      <div className="band-body">
        <TabList
          idPrefix="cli"
          ariaLabel="CLI examples"
          options={CLI_TABS}
          activeId={activeId}
          onChange={setActiveId}
        />

        {CLI_SHOWCASE_EXAMPLES.map((example) => {
          const isActive = example.id === activeId
          return (
            <div
              key={example.id}
              role="tabpanel"
              aria-labelledby={`cli-tab-${example.id}`}
              hidden={!isActive}
              className="tab-panel-shell"
            >
              <p className="cli-summary">{example.summary}</p>
              <div className="cli-frame">
                <div className="cli-cmd-bar">
                  <p className="cli-cmd">
                    <span className="cli-prompt" aria-hidden="true">
                      $
                    </span>
                    <code>{example.command}</code>
                  </p>
                  <CopyButton
                    text={example.command}
                    label={`Copy command ${example.command}`}
                  />
                </div>

                <pre className="cli-output">
                  <code>
                    {example.lines.map((line, index) => {
                      const toneClass =
                        line.tone === 'red'
                          ? 'cli-line cli-line-red'
                          : line.tone === 'dim'
                            ? 'cli-line cli-line-dim'
                            : 'cli-line cli-line-hi'
                      const badgeSoft =
                        line.badge === 'RESCAN' || line.badge === 'SIGINT'
                      return (
                        <span key={`${example.id}-${index}`} className={toneClass}>
                          {line.badge ? (
                            <span
                              className={
                                badgeSoft
                                  ? 'cli-badge cli-badge-soft'
                                  : 'cli-badge'
                              }
                            >
                              {line.badge}
                            </span>
                          ) : null}
                          {line.text}
                          {index < example.lines.length - 1 ? '\n' : ''}
                        </span>
                      )
                    })}
                  </code>
                </pre>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
