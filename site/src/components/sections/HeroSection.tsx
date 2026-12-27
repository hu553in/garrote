import { SITE_META } from '../../content/meta';
import { GarroteMark } from '../ui/GarroteMark';
import { SiteLink } from '../ui/SiteLink';
import { InstallSwitcher } from './InstallSwitcher';

export function HeroSection() {
  return (
    <section className='pt-hero-top pb-hero-bottom' aria-label='Overview and installation'>
      <div className='flex w-full max-w-hero flex-col gap-hero-gap'>
        <h1 className='flex items-center gap-2.5 leading-none text-crimson xs:gap-wordmark-gap'>
          <GarroteMark variant='hero' />
          <span className='font-display text-wordmark-sm leading-[0.9] tracking-wide uppercase ink-display-filter xs:text-wordmark'>
            GARROTE
          </span>
        </h1>

        <p className='max-w-[66ch] text-lead leading-loose text-pretty text-ink-lead'>
          a{' '}
          <SiteLink href='#bench' variant='stamp'>
            native, fast
          </SiteLink>{' '}
          process and port killer. graceful{' '}
          <SiteLink href='#bleed' variant='stamp'>
            bleed escalation
          </SiteLink>
          , clear{' '}
          <SiteLink href='#cli' variant='stamp'>
            cli and json
          </SiteLink>
          ,{' '}
          <SiteLink href='#guardrails' variant='stamp'>
            hard guardrails
          </SiteLink>{' '}
          always on.{' '}
          <SiteLink href={SITE_META.bloodUrl} variant='stamp'>
            written in blood
          </SiteLink>
          .
        </p>

        <p className='text-sm leading-relaxed text-pretty text-ink-2'>
          <strong className='font-normal text-crimson-bright'>pre-alpha.</strong> expect bugs. built
          with Blood v{SITE_META.toolchain}. {SITE_META.platforms}.
        </p>

        <InstallSwitcher />
      </div>
    </section>
  );
}
