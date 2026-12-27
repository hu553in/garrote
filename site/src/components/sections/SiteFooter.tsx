import { SITE_META } from '../../content/meta';
import { GarroteMark } from '../ui/GarroteMark';
import { SiteLink, type SiteLinkVariant } from '../ui/SiteLink';

const FOOTER_LINKS: ReadonlyArray<{ label: string; href: string; variant: SiteLinkVariant }> = [
  { label: 'GitHub', href: SITE_META.repoUrl, variant: 'muted' },
  { label: 'Releases', href: `${SITE_META.repoUrl}/releases`, variant: 'muted' },
  { label: 'llms.txt', href: '/llms.txt', variant: 'muted' },
  { label: 'CLI reference', href: '/index.md', variant: 'muted' },
  { label: 'Written in Blood', href: SITE_META.bloodUrl, variant: 'accent' },
];

export function SiteFooter() {
  return (
    <footer className='footer-safe-pb mt-footer-top flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-rule pt-7 text-meta text-ink-3'>
      <div className='inline-flex items-center gap-2.5 text-ink-2'>
        <GarroteMark variant='footer' />
        <span>
          {SITE_META.name} v{SITE_META.version} · MIT License
        </span>
      </div>

      <nav className='flex flex-wrap items-baseline gap-x-5 gap-y-2' aria-label='Footer links'>
        {FOOTER_LINKS.map(link => (
          <SiteLink key={link.label} href={link.href} variant={link.variant}>
            {link.label}
          </SiteLink>
        ))}
      </nav>
    </footer>
  );
}
