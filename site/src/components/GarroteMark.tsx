interface GarroteMarkProps {
  className?: string
}

export function GarroteMark({ className }: GarroteMarkProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 76 64"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M11 11L19 53"
        stroke="currentColor"
        strokeWidth="6.5"
        strokeLinecap="square"
      />
      <path
        d="M65 11L57 53"
        stroke="currentColor"
        strokeWidth="6.5"
        strokeLinecap="square"
      />
      <path
        d="M15.5 32H25.5"
        stroke="currentColor"
        strokeWidth="3.6"
        strokeLinecap="square"
      />
      <path
        d="M50.5 32H60.5"
        stroke="currentColor"
        strokeWidth="3.6"
        strokeLinecap="square"
      />
      <circle
        cx="38"
        cy="32"
        r="13.5"
        stroke="currentColor"
        strokeWidth="3.8"
      />
      <path
        d="M27.5 23.5L48.5 40.5"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="square"
        opacity="0.72"
      />
      <circle cx="38" cy="32" r="3.2" fill="currentColor" />
    </svg>
  )
}

export function ExtArrow() {
  return (
    <svg
      className="ext-arrow"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <path d="M2.25 9.75 9.5 2.5" vectorEffect="non-scaling-stroke" />
      <path d="M4.25 2.25H9.75V7.75" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
