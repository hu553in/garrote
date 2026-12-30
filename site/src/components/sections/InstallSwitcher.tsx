import {
  AGENT_INSTALL_PROMPT,
  HOMEBREW_INSTALL_COMMAND,
  isHttpUrl,
  SHELL_INSTALL_COMMAND,
  SITE_META,
} from '../../content/meta';
import { CopyButton } from '../ui/CopyButton';
import { SiteLink } from '../ui/SiteLink';
import { Tabs } from '../ui/Tabs';

const INSTALL_TABS = [
  { id: 'terminal', label: 'terminal' },
  { id: 'agent', label: 'agent' },
] as const;

const TERMINAL_METHODS = [
  {
    label: 'Homebrew',
    command: HOMEBREW_INSTALL_COMMAND,
    copyLabel: 'Copy Homebrew install command',
  },
  {
    label: 'Shell installer',
    command: SHELL_INSTALL_COMMAND,
    copyLabel: 'Copy shell installer command',
  },
] as const;

const INSTALL_LINKS = [
  { label: 'Build from source', href: `${SITE_META.repoUrl}#build-from-source` },
  { label: 'CLI reference', href: '/index.md' },
  { label: 'llms.txt', href: '/llms.txt' },
  { label: 'install.sh', href: '/install.sh' },
] as const;

function renderWithBreakableUrls(text: string) {
  const parts = text.split(/(https?:\/\/[^\s`)]+)/gu);
  return parts.map((part, index) => {
    if (!isHttpUrl(part)) {
      return part;
    }
    const slashIdx = part.lastIndexOf('/');
    const key = `${index}-${part}`;
    if (slashIdx <= 'https://'.length) {
      return (
        <span key={key} className='text-crimson-bright'>
          {part}
        </span>
      );
    }
    return (
      <span key={key} className='text-crimson-bright'>
        {part.slice(0, slashIdx + 1)}
        <wbr />
        {part.slice(slashIdx + 1)}
      </span>
    );
  });
}

function CommandCode({ text }: { text: string }) {
  return (
    <pre className='min-w-0 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-ink-1'>
      <code>{renderWithBreakableUrls(text)}</code>
    </pre>
  );
}

export function InstallSwitcher() {
  return (
    <div className='mt-1.5 flex flex-col'>
      <Tabs
        ariaLabel='Install in a terminal or with an agent'
        items={INSTALL_TABS}
        border='none'
        renderPanel={tab =>
          tab.id === 'agent' ? (
            <div className='grid grid-cols-1 items-start gap-x-5 gap-y-3 border-y border-rule bg-surface px-4.5 py-4 transition-colors duration-150 hover:border-rule-strong hover:bg-surface-hover md:grid-cols-[minmax(0,1fr)_auto]'>
              <CommandCode text={AGENT_INSTALL_PROMPT} />
              <div className='justify-self-end md:justify-self-auto'>
                <CopyButton text={AGENT_INSTALL_PROMPT} label='Copy agent setup prompt' />
              </div>
            </div>
          ) : (
            <div className='flex flex-col divide-y divide-rule border-y border-rule bg-surface'>
              {TERMINAL_METHODS.map(method => (
                <div
                  key={method.label}
                  className='grid grid-cols-1 items-center gap-x-5 gap-y-2.5 px-4.5 py-3.5 transition-colors duration-150 hover:bg-surface-hover md:grid-cols-[minmax(0,1fr)_auto]'
                >
                  <div className='flex min-w-0 flex-col gap-0.5'>
                    <span className='text-micro tracking-wider text-ink-3 uppercase'>
                      {method.label}
                    </span>
                    <CommandCode text={method.command} />
                  </div>
                  <div className='justify-self-end md:justify-self-auto'>
                    <CopyButton text={method.command} label={method.copyLabel} />
                  </div>
                </div>
              ))}
            </div>
          )
        }
      />

      <div className='mt-3.5 flex flex-wrap items-baseline gap-x-4 gap-y-2 text-meta xs:gap-x-6'>
        {INSTALL_LINKS.map(link => (
          <SiteLink key={link.label} href={link.href} variant='accent'>
            {link.label}
          </SiteLink>
        ))}
      </div>
    </div>
  );
}
