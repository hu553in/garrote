import { isHttpUrl } from '../../content/meta';

const LINK_BASE =
  'inline-block min-h-7 py-0.5 transition-colors duration-150 hover:text-ink-0 focus-visible:text-ink-0';

const LINK_VARIANTS = {
  accent: `${LINK_BASE} text-crimson-bright`,
  muted: `${LINK_BASE} text-ink-2`,
  stamp: 'ink-stamp',
} as const;

export type SiteLinkVariant = keyof typeof LINK_VARIANTS;

function ExtArrow() {
  return (
    <svg
      className='ms-[0.18em] inline-block size-[0.72em] shrink-0 align-[-0.04em]'
      viewBox='0 0 12 12'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.5'
      strokeLinecap='square'
      strokeLinejoin='miter'
      aria-hidden='true'
    >
      <path d='M2.25 9.75 9.5 2.5' vectorEffect='non-scaling-stroke' />
      <path d='M4.25 2.25H9.75V7.75' vectorEffect='non-scaling-stroke' />
    </svg>
  );
}

interface SiteLinkProps {
  href: string;
  variant: SiteLinkVariant;
  children: string;
}

export function SiteLink({ href, variant, children }: SiteLinkProps) {
  if (!isHttpUrl(href)) {
    return (
      <a className={LINK_VARIANTS[variant]} href={href}>
        {children}
      </a>
    );
  }

  const splitAt = children.lastIndexOf(' ') + 1;

  return (
    <a className={LINK_VARIANTS[variant]} href={href} target='_blank' rel='noreferrer'>
      {children.slice(0, splitAt)}
      <span className='whitespace-nowrap'>
        {children.slice(splitAt)}
        <ExtArrow />
      </span>
      <span className='sr-only'> (opens in new tab)</span>
    </a>
  );
}
