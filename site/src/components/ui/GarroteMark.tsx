const MARK_SIZES = {
  hero: 'ink-display-filter h-mark-sm w-auto shrink-0 xs:h-mark',
  footer: 'h-4.5 w-auto shrink-0 text-crimson',
} as const;

interface GarroteMarkProps {
  variant: keyof typeof MARK_SIZES;
}

export function GarroteMark({ variant }: GarroteMarkProps) {
  return (
    <svg className={MARK_SIZES[variant]} viewBox='0 0 76 64' fill='none' aria-hidden='true'>
      <path d='M11 11L19 53' stroke='currentColor' strokeWidth='6.5' strokeLinecap='square' />
      <path d='M65 11L57 53' stroke='currentColor' strokeWidth='6.5' strokeLinecap='square' />
      <path d='M15.5 32H25.5' stroke='currentColor' strokeWidth='3.6' strokeLinecap='square' />
      <path d='M50.5 32H60.5' stroke='currentColor' strokeWidth='3.6' strokeLinecap='square' />
      <circle cx='38' cy='32' r='13.5' stroke='currentColor' strokeWidth='3.8' />
      <path
        d='M27.5 23.5L48.5 40.5'
        stroke='currentColor'
        strokeWidth='2.4'
        strokeLinecap='square'
        opacity='0.72'
      />
      <circle cx='38' cy='32' r='3.2' fill='currentColor' />
    </svg>
  );
}
