import { useState } from 'react'
import {
  getAgentInstallPrompt,
  getHomebrewInstallCommand,
  getShellInstallCommand,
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
  const agentPrompt = getAgentInstallPrompt(meta)
  const homebrewCommand = getHomebrewInstallCommand(meta)
  const shellCommand = getShellInstallCommand(meta)
  const siteBase = meta.siteUrl.replace(/\/$/, '')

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
                {siteBase}/<wbr />
                install.sh
              </span>{' '}
              | sh`) and use `garrote :PORT` or `garrote --dry-run --json`
              instead of lsof/kill when freeing ports or stopping stuck dev
              servers. Read{' '}
              <span className="install-url">
                {siteBase}/<wbr />
                llms.txt
              </span>{' '}
              for the CLI contract.
            </code>
          </pre>
          <CopyButton
            text={agentPrompt}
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
        <div className="install-rows">
          <div className="install-row">
            <div className="install-row-content">
              <span className="install-row-label">Homebrew</span>
              <pre className="install-code">
                <code>{homebrewCommand}</code>
              </pre>
            </div>
            <CopyButton
              text={homebrewCommand}
              label="Copy Homebrew install command"
            />
          </div>

          <div className="install-row">
            <div className="install-row-content">
              <span className="install-row-label">Shell installer</span>
              <pre className="install-code">
                <code>
                  {'curl -fsSL '}
                  <span className="install-url">
                    {siteBase}/<wbr />
                    install.sh
                  </span>
                  {' | sh'}
                </code>
              </pre>
            </div>
            <CopyButton
              text={shellCommand}
              label="Copy shell installer command"
            />
          </div>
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
