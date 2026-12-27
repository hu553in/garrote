import { SITE_META } from '../../content/meta';
import { SiteLink } from '../ui/SiteLink';

export function SiteHeader() {
  return (
    <header className='header-safe-pt flex items-center justify-end'>
      <nav
        className='inline-flex flex-wrap items-baseline justify-end gap-x-3.5 gap-y-2 text-meta text-ink-2'
        aria-label='Project links'
      >
        <SiteLink href={SITE_META.repoUrl} variant='muted'>
          GitHub
        </SiteLink>
        <span className='inline-block h-3 w-px self-center bg-rule-strong' aria-hidden='true' />
        <SiteLink href={SITE_META.bloodUrl} variant='accent'>
          Written in Blood
        </SiteLink>
        <span className='text-ink-3'>v{SITE_META.version}</span>
      </nav>
    </header>
  );
}
