import { GUARDRAIL_ITEMS } from '../../content/site-content';
import { Band } from '../ui/Band';

const GUARDRAILS_RAIL = (
  <>
    <p>
      <code>:3000</code> can stop multiple TCP listeners without prompting. Use{' '}
      <code className='whitespace-nowrap'>-i</code> to choose which to stop.
    </p>
    <p>
      With a UDP target or <code className='inline-block max-w-full'>--include-connected</code>,
      multiple direct matches require confirmation or{' '}
      <code className='whitespace-nowrap'>--yes</code>.
    </p>
    <p>
      After you confirm, Garrote rechecks port ownership. A new owner never inherits your selection.
    </p>
    <p>
      <code className='whitespace-nowrap'>--force</code> skips the wait before SIGKILL. All process
      and permission checks still apply.
    </p>
  </>
);

export function GuardrailsBand() {
  return (
    <Band id='guardrails' title='guardrails' rail={GUARDRAILS_RAIL}>
      <div className='guardrail-grid grid grid-cols-1 gap-px border border-rule bg-rule md:grid-cols-2'>
        {GUARDRAIL_ITEMS.map(item => (
          <article
            key={item.title}
            className='guardrail-card flex min-w-0 flex-col gap-2.5 bg-ground p-5.5 pb-5'
          >
            <h3 className='text-sm leading-snug font-bold text-balance text-ink-0'>{item.title}</h3>
            <p className='text-meta leading-relaxed text-pretty text-ink-2'>{item.description}</p>
            <code className='mt-auto border-t border-rule-subtle pt-2.5 text-xs wrap-anywhere text-crimson-bright'>
              {item.proof}
            </code>
          </article>
        ))}
      </div>
    </Band>
  );
}
