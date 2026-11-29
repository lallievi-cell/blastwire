const FOCUSABLE = [
  'button:not(:disabled)',
  'a[href]',
  'input:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'summary',
  '[tabindex="0"]',
].join(',');

interface Dialog {
  element: HTMLElement;
  label: string;
  initialFocus: string;
  dismissible?: boolean;
}

export function manageModalFocus(app: HTMLElement, dialogs: Dialog[]): void {
  let active: Dialog | undefined;
  let returnFocus: HTMLElement | null = null;
  const modalFocus = new WeakMap<HTMLElement, HTMLElement>();

  function canFocus(element: HTMLElement | null): element is HTMLElement {
    return Boolean(element?.getClientRects().length && !element.matches(':disabled'));
  }

  function sync(): void {
    const next = dialogs.find(({ element }) => !element.classList.contains('hidden'));
    if (next === active) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement) {
      if (!active) returnFocus = app.contains(focused) ? focused : null;
      else if (active.element.contains(focused)) modalFocus.set(active.element, focused);
    }
    for (const { element } of dialogs) {
      if (element.classList.contains('hidden')) modalFocus.delete(element);
      element.inert = Boolean(next && next.element !== element);
    }

    active = next;
    app.inert = Boolean(next);
    if (next) {
      const previous = modalFocus.get(next.element) ?? null;
      const initial = Array.from(next.element.querySelectorAll<HTMLElement>(next.initialFocus)).find(canFocus);
      (canFocus(previous) ? previous : initial ?? next.element).focus();
    } else {
      const target = canFocus(returnFocus)
        ? returnFocus
        : app.querySelector<HTMLElement>('.grid-cell[tabindex="0"]');
      target?.focus();
      returnFocus = null;
    }
  }

  const observer = new MutationObserver(sync);
  for (const { element, label } of dialogs) {
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'true');
    element.setAttribute('aria-label', label);
    element.tabIndex = -1;
    observer.observe(element, { attributes: true, attributeFilter: ['class'] });
  }

  document.addEventListener('keydown', (event) => {
    if (!active) return;
    if (event.key === 'Escape' && active.dismissible) {
      event.preventDefault();
      active.element.classList.add('hidden');
      return;
    }
    if (event.key !== 'Tab') return;

    const items = Array.from(active.element.querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter((element) => element.tabIndex >= 0 && canFocus(element));
    const focused = document.activeElement;
    if (
      !active.element.contains(focused) ||
      focused === active.element ||
      focused === (event.shiftKey ? items[0] : items.at(-1))
    ) {
      event.preventDefault();
      const target = event.shiftKey ? items.at(-1) : items[0];
      (target ?? active.element).focus();
    }
  });
  queueMicrotask(sync);
}
