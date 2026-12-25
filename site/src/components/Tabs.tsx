import { type KeyboardEvent, useRef } from 'react';

export interface TabOption<T extends string> {
  id: T;
  label: string;
}

interface TabListProps<T extends string> {
  idPrefix: string;
  ariaLabel: string;
  options: readonly TabOption<T>[];
  activeId: T;
  onChange: (id: T) => void;
}

export function TabList<T extends string>({
  idPrefix,
  ariaLabel,
  options,
  activeId,
  onChange,
}: TabListProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function selectIndex(nextIndex: number) {
    const option = options[nextIndex];
    if (!option) return;
    onChange(option.id);
    const el = buttonRefs.current[nextIndex];
    el?.focus();
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const currentIndex = options.findIndex(opt => opt.id === activeId);
    if (currentIndex === -1) return;

    switch (event.key) {
      case 'ArrowRight': {
        event.preventDefault();
        selectIndex((currentIndex + 1) % options.length);
        break;
      }
      case 'ArrowLeft': {
        event.preventDefault();
        selectIndex((currentIndex - 1 + options.length) % options.length);
        break;
      }
      case 'Home': {
        event.preventDefault();
        selectIndex(0);
        break;
      }
      case 'End': {
        event.preventDefault();
        selectIndex(options.length - 1);
        break;
      }
    }
  }

  return (
    <div className='tablist-row'>
      <div
        className='tablist'
        role='tablist'
        aria-label={ariaLabel}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        {options.map((opt, idx) => {
          const selected = opt.id === activeId;
          return (
            <button
              key={opt.id}
              ref={el => {
                buttonRefs.current[idx] = el;
              }}
              type='button'
              role='tab'
              id={`${idPrefix}-tab-${opt.id}`}
              className='tab-btn'
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(opt.id)}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
