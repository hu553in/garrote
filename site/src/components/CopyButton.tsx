import { useEffect, useRef, useState } from 'react'

interface CopyButtonProps {
  text: string
  label: string
}

let lastAnnouncement = ''

function legacyCopy(text: string): boolean {
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0'
  document.body.append(field)
  field.select()
  try {
    return document.execCommand('copy')
  } finally {
    field.remove()
    previousFocus?.focus({ preventScroll: true })
  }
}

export function CopyButton({ text, label }: CopyButtonProps) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [liveMessage, setLiveMessage] = useState('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])

  async function handleCopy() {
    let ok = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        ok = true
      } else {
        ok = legacyCopy(text)
      }
    } catch {
      try {
        ok = legacyCopy(text)
      } catch {
        ok = false
      }
    }

    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
    }

    setState(ok ? 'copied' : 'failed')

    let nextAnnouncement = ok ? 'Copied to clipboard' : 'Copy failed'
    if (nextAnnouncement === lastAnnouncement) {
      nextAnnouncement += '\u00A0'
    }
    lastAnnouncement = nextAnnouncement
    setLiveMessage(nextAnnouncement)

    timerRef.current = setTimeout(() => {
      setState('idle')
      setLiveMessage('')
    }, 1800)
  }

  return (
    <span className="copy-wrap">
      <button
        type="button"
        className="copy-btn"
        aria-label={label}
        data-copied={state === 'copied' ? '' : undefined}
        data-failed={state === 'failed' ? '' : undefined}
        onClick={handleCopy}
      >
        {state === 'copied' ? 'copied' : state === 'failed' ? 'failed' : 'copy'}
      </button>
      <span className="sr-only" role="status">
        {liveMessage}
      </span>
    </span>
  )
}
