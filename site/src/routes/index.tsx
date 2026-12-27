import { createFileRoute } from '@tanstack/react-router';

import { BenchmarksBand } from '../components/sections/BenchmarksBand';
import { BleedBand } from '../components/sections/BleedBand';
import { CliBand } from '../components/sections/CliBand';
import { GuardrailsBand } from '../components/sections/GuardrailsBand';
import { HeroSection } from '../components/sections/HeroSection';
import { SiteFooter } from '../components/sections/SiteFooter';
import { SiteHeader } from '../components/sections/SiteHeader';
import { InkDefs } from '../components/ui/InkDefs';

export const Route = createFileRoute('/')({
  component: HomePage,
});

function HomePage() {
  return (
    <div className='relative overflow-x-clip'>
      <InkDefs />

      <div className='sheet-frame relative z-1 mx-auto w-full lining-nums tabular-nums'>
        <SiteHeader />

        <main>
          <HeroSection />
          <CliBand />
          <BenchmarksBand />
          <BleedBand />
          <GuardrailsBand />
        </main>

        <SiteFooter />
      </div>

      <div className='ink-grain pointer-events-none fixed inset-0 z-40' aria-hidden='true' />
      <div className='ink-paper pointer-events-none fixed inset-0 z-40' aria-hidden='true' />
    </div>
  );
}
