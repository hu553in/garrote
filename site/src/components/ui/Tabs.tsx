import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react';

interface TabItem {
  id: string;
  label: string;
}

interface TabsProps<T extends TabItem> {
  ariaLabel: string;
  items: readonly T[];
  renderPanel: (item: T) => ReactNode;
  border?: 'bottom' | 'none';
  panelFocusable?: boolean;
}

export function Tabs<T extends TabItem>({
  ariaLabel,
  items,
  renderPanel,
  border = 'bottom',
  panelFocusable = false,
}: TabsProps<T>) {
  const baseId = useId();
  const [activeIndex, setActiveIndex] = useState(0);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function focusIndex(nextIndex: number) {
    if (nextIndex < 0 || nextIndex >= items.length) return;
    setActiveIndex(nextIndex);
    buttonRefs.current[nextIndex]?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    switch (event.key) {
      case 'ArrowRight': {
        event.preventDefault();
        focusIndex((currentIndex + 1) % items.length);
        break;
      }
      case 'ArrowLeft': {
        event.preventDefault();
        focusIndex((currentIndex - 1 + items.length) % items.length);
        break;
      }
      case 'Home': {
        event.preventDefault();
        focusIndex(0);
        break;
      }
      case 'End': {
        event.preventDefault();
        focusIndex(items.length - 1);
        break;
      }
    }
  }

  return (
    <>
      <div
        className={border === 'bottom' ? 'ink-tab-list border-b border-rule' : 'ink-tab-list'}
        role='tablist'
        aria-label={ariaLabel}
      >
        {items.map((item, idx) => {
          const selected = idx === activeIndex;
          return (
            <button
              key={item.id}
              ref={el => {
                buttonRefs.current[idx] = el;
              }}
              type='button'
              role='tab'
              id={`${baseId}-tab-${item.id}`}
              aria-controls={`${baseId}-panel-${item.id}`}
              className='ink-underline'
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveIndex(idx)}
              onKeyDown={event => handleKeyDown(event, idx)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {items.map((item, idx) => {
        const selected = idx === activeIndex;
        return (
          <div
            key={item.id}
            id={`${baseId}-panel-${item.id}`}
            role='tabpanel'
            aria-labelledby={`${baseId}-tab-${item.id}`}
            hidden={!selected}
            tabIndex={selected && panelFocusable ? 0 : undefined}
            className='min-w-0'
          >
            {renderPanel(item)}
          </div>
        );
      })}
    </>
  );
}
