const STAMP_SEEDS = [7, 19, 31, 43] as const;

export function InkDefs() {
  return (
    <svg
      width='0'
      height='0'
      className='pointer-events-none absolute size-0 overflow-hidden'
      aria-hidden='true'
    >
      <defs>
        <filter
          id='garrote-ink'
          x='-6%'
          y='-6%'
          width='112%'
          height='112%'
          colorInterpolationFilters='sRGB'
        >
          <feTurbulence
            type='fractalNoise'
            baseFrequency='0.025 0.0325'
            numOctaves={2}
            seed={3}
            result='n'
          />
          <feDisplacementMap
            in='SourceGraphic'
            in2='n'
            scale={1.9}
            xChannelSelector='R'
            yChannelSelector='G'
          />
        </filter>
        {STAMP_SEEDS.map((seed, index) => (
          <filter
            key={seed}
            id={`stamp-ink-${index + 1}`}
            x='-12%'
            y='-25%'
            width='124%'
            height='150%'
            colorInterpolationFilters='sRGB'
          >
            <feTurbulence
              type='fractalNoise'
              baseFrequency='0.055 0.085'
              numOctaves={2}
              seed={seed}
              result='n'
            />
            <feDisplacementMap
              in='SourceGraphic'
              in2='n'
              scale={3.4}
              xChannelSelector='R'
              yChannelSelector='G'
            />
          </filter>
        ))}
      </defs>
    </svg>
  );
}
