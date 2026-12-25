import { useState } from 'react'
import {
  AGENT_INSTALL_PROMPT,
  TERMINAL_INSTALL_COMMANDS,
} from '../content/agent-doc'
import type { SiteMeta } from '../lib/benchmarks'
import { CopyButton } from './CopyButton'
import { ExtArrow } from './GarroteMark'
import { TabList, type TabOption } from './Tabs'

type InstallTab = 'agent' | 'terminal'

const INSTALL_TABS: readonly TabOption<InstallTab>[] = [
  { id: 'agent', label: 'agent' },
  { id: 'terminal', label: 'terminal' },
]

interface InstallSwitcherProps {
  meta: SiteMeta
}

export function InstallSwitcher({ meta }: InstallSwitcherProps) {
  const [tab, setTab] = useState<InstallTab>('agent')

  return (
    <div className="install-box">
      <TabList
        idPrefix="install"
        ariaLabel="Install with an agent or in a terminal"
        options={INSTALL_TABS}
        activeId={tab}
        onChange={setTab}
      />

      <div
        role="tabpanel"
        aria-labelledby="install-tab-agent"
        hidden={tab !== 'agent'}
        className="tab-panel-shell"
      >
        <div className="install-panel-inner">
          <pre className="install-code">
            <code>
              Install garrote (`brew install {meta.homebrewFormula}` or `curl
              -fsSL{' '}
              <span className="install-url">
                {meta.siteUrl}/<wbr />
                install.sh
              </span>{' '}
              | sh`) and use `garrote :PORT` or `garrote --dry-run --json`
              instead of lsof/kill when freeing ports or stopping stuck dev
              servers. Read{' '}
              <span className="install-url">
                {meta.siteUrl}/<wbr />
                llms.txt
              </span>{' '}
              for the CLI contract.
            </code>
          </pre>
          <CopyButton
            text={AGENT_INSTALL_PROMPT}
            label="Copy agent setup prompt"
          />
        </div>
      </div>

      <div
        role="tabpanel"
        aria-labelledby="install-tab-terminal"
        hidden={tab !== 'terminal'}
        className="tab-panel-shell"
      >
        <div className="install-panel-inner">
          <pre className="install-code">
            <code>
              {`brew install ${meta.homebrewFormula}\n`}
              <span className="install-comment">{'# or\n'}</span>
              {'curl -fsSL '}
              <span className="install-url">{`${meta.siteUrl}/install.sh`}</span>
              {' | sh'}
            </code>
          </pre>
          <CopyButton
            text={TERMINAL_INSTALL_COMMANDS}
            label="Copy terminal install commands"
          />
        </div>
      </div>

      <div className="install-links">
        <a href={meta.repoUrl} target="_blank" rel="noreferrer">
          GitHub
          <ExtArrow />
        </a>
        <a href="/llms.txt">llms.txt</a>
        <a href="/install.sh">install.sh</a>
        <a href="/index.md">index.md</a>
      </div>
    </div>
  )
}
