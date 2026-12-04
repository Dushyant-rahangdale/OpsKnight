'use client';

import { useEffect, useRef, useState } from 'react';

const IGNORE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/**
 * Shared j/k (and arrow) row navigation plus o / Enter inspection for custom list views
 * that do not render DirectoryTable. Resets focus gracefully when a drawer or dialog is open.
 */
export function useListKeyboardNav<T>({
  items,
  disabled = false,
  onInspect,
}: {
  items: readonly T[];
  disabled?: boolean;
  onInspect: (item: T) => void;
}) {
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const itemsRef = useRef(items);
  const onInspectRef = useRef(onInspect);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    onInspectRef.current = onInspect;
  }, [onInspect]);

  const effectiveIndex =
    focusedIndex !== null && focusedIndex >= 0 && focusedIndex < items.length ? focusedIndex : null;

  useEffect(() => {
    if (disabled) return;
    let lastGAt = 0;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest(IGNORE_SELECTOR)) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;

      const list = itemsRef.current;
      if (list.length === 0) return;

      const lower = event.key.toLowerCase();
      if (lower === 'g') {
        lastGAt = Date.now();
        return;
      }
      if (Date.now() - lastGAt < 1000) return;

      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        setFocusedIndex(prev => {
          if (prev === null || prev < 0 || prev >= list.length) return 0;
          return Math.min(prev + 1, list.length - 1);
        });
        return;
      }

      if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        setFocusedIndex(prev => {
          if (prev === null || prev < 0 || prev >= list.length) return 0;
          return Math.max(prev - 1, 0);
        });
        return;
      }

      if (lower === 'o' || (event.key === 'Enter' && !target?.closest('a, button'))) {
        if (effectiveIndex === null) return;
        const activeItem = list.at(effectiveIndex);
        if (activeItem) {
          event.preventDefault();
          onInspectRef.current(activeItem);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [disabled, effectiveIndex]);

  return { focusedIndex: effectiveIndex, setFocusedIndex };
}
