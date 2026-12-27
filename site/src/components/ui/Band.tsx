import type { ReactNode } from 'react';

interface BandProps {
  id: string;
  title: string;
  rail: ReactNode;
  children: ReactNode;
}

export function Band({ id, title, rail, children }: BandProps) {
  const headingId = `${id}-heading`;
  return (
    <section
      id={id}
      className='grid scroll-mt-8 grid-cols-1 items-start gap-6 border-t border-rule py-band lg:grid-cols-[var(--spacing-rail)_minmax(0,1fr)] lg:gap-x-14'
      aria-labelledby={headingId}
    >
      <div className='flex min-w-0 flex-col items-start gap-3.5 text-sm [&_p]:max-w-[64ch] [&_p]:leading-relaxed [&_p]:text-pretty [&_p]:text-ink-2 [&_p_code]:text-ink-lead'>
        <h2
          id={headingId}
          className='font-cond text-heading leading-snug font-medium tracking-wider text-balance text-ink-1 uppercase'
        >
          {title}
        </h2>
        {rail}
      </div>
      <div className='min-w-0'>{children}</div>
    </section>
  );
}
