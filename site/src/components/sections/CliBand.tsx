import { CLI_SHOWCASE_EXAMPLES } from '../../content/site-content';
import { Band } from '../ui/Band';
import { CopyButton } from '../ui/CopyButton';
import { Tabs } from '../ui/Tabs';

const LINE_TONES = {
  dim: 'text-ink-3',
  red: 'text-crimson-bright',
} as const;

const CLI_RAIL = (
  <p>
    Target processes by port, PID, name, command line, or regex. Run{' '}
    <code className='whitespace-nowrap'>garrote list --ports</code> to see TCP listeners. Add{' '}
    <code className='whitespace-nowrap'>--json</code> for JSON v1. If a server keeps restarting,
    find its parent with{' '}
    <code>
      garrote list <span className='whitespace-nowrap'>--ancestors</span> :3000
    </code>
    .
  </p>
);

export function CliBand() {
  return (
    <Band id='cli' title='examples' rail={CLI_RAIL}>
      <Tabs
        ariaLabel='CLI examples'
        items={CLI_SHOWCASE_EXAMPLES}
        renderPanel={example => {
          const scrollable = example.id === 'list' || example.id === 'json';
          return (
            <>
              <p className='mt-4 mb-3.5 text-sm text-pretty text-ink-2'>{example.summary}</p>
              <div className='border-y border-rule bg-surface'>
                <div className='flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-rule px-4.5 py-3'>
                  <p className='text-sm wrap-anywhere text-ink-0'>
                    <span className='me-[0.65ch] text-crimson select-none' aria-hidden='true'>
                      $
                    </span>
                    <code>{example.command}</code>
                  </p>
                  <CopyButton text={example.command} label={`Copy command ${example.command}`} />
                </div>

                <section
                  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard-scrollable command output region per WCAG 2.1.1
                  tabIndex={scrollable ? 0 : undefined}
                  aria-label={`${example.label} command output`}
                  className={scrollable ? 'overflow-x-auto' : undefined}
                >
                  <pre
                    className={`px-4.5 py-4 text-meta leading-relaxed text-ink-lead ${scrollable ? 'w-max min-w-full' : 'wrap-anywhere whitespace-pre-wrap'}`}
                  >
                    <code>
                      {example.lines.map((line, index) => {
                        const lineKey = `${example.id}-${index}-${line.text}`;
                        return (
                          <span
                            key={lineKey}
                            className={line.tone ? LINE_TONES[line.tone] : undefined}
                          >
                            {line.text}
                            {index < example.lines.length - 1 ? '\n' : ''}
                          </span>
                        );
                      })}
                    </code>
                  </pre>
                </section>
              </div>
            </>
          );
        }}
      />
    </Band>
  );
}
