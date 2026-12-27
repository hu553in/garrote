import { useEffect, useRef, useState } from 'react';

interface CopyButtonProps {
  text: string;
  label: string;
}

interface CopyState {
  status: 'idle' | 'copied' | 'failed';
  seq: number;
}

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator.clipboard?.writeText !== 'function') {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CopyButton({ text, label }: CopyButtonProps) {
  const [copyState, setCopyState] = useState<CopyState>({ status: 'idle', seq: 0 });
  const requestIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    const reqId = requestIdRef.current + 1;
    requestIdRef.current = reqId;
    const ok = await copyText(text);
    if (requestIdRef.current !== reqId) return;

    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }

    setCopyState(prev => ({ status: ok ? 'copied' : 'failed', seq: prev.seq + 1 }));

    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setCopyState(prev => ({ status: 'idle', seq: prev.seq }));
    }, 1800);
  }

  const suffix = copyState.seq % 2 === 0 ? '\u00A0' : '';
  const liveMessage =
    copyState.status === 'copied'
      ? `Copied to clipboard${suffix}`
      : copyState.status === 'failed'
        ? `Copy failed. Select the text and copy it manually.${suffix}`
        : '';

  return (
    <span className='relative inline-flex shrink-0 items-center'>
      <button
        type='button'
        className='inline-flex min-h-8 min-w-18 items-center justify-center border border-rule-strong bg-ground px-2.5 py-1 text-xs tracking-wider text-ink-2 uppercase transition-colors duration-150 hover:border-ink-2 hover:text-ink-0 focus-visible:border-ink-2 focus-visible:text-ink-0 data-copied:border-crimson data-copied:bg-crimson data-copied:font-bold data-copied:text-ink-0 data-failed:border-crimson data-failed:text-crimson-bright'
        aria-label={label}
        data-copied={copyState.status === 'copied' ? '' : undefined}
        data-failed={copyState.status === 'failed' ? '' : undefined}
        onClick={() => {
          void handleCopy();
        }}
      >
        {copyState.status === 'copied'
          ? 'copied'
          : copyState.status === 'failed'
            ? 'failed'
            : 'copy'}
      </button>
      <output className='sr-only'>{liveMessage}</output>
    </span>
  );
}
