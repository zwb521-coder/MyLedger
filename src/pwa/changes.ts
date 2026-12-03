// In-memory edit protection only. Never store form values, credentials or ledger data.
const dirty = new Map<Element, number>();
let submittedForm: Element | null = null;
let pending = 0;
let revision = 0;
export function observeEdits() {
  const onInput = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const form = target.closest('form, [role="dialog"]');
    if (form) {
      revision++;
      dirty.set(form, (dirty.get(form) ?? 0) + 1);
    }
  };
  document.addEventListener('input', onInput, true);
  document.addEventListener('change', onInput, true);
  const onSubmit = (event: Event) => {
    const form = event.target instanceof Element ? event.target : null;
    submittedForm = form;
    // Native listeners can run a microtask checkpoint before React's delegated
    // submit listener. Keep the origin through this event task only.
    window.setTimeout(() => {
      if (submittedForm === form) submittedForm = null;
    }, 0);
  };
  document.addEventListener('submit', onSubmit, true);
  return () => {
    document.removeEventListener('input', onInput, true);
    document.removeEventListener('change', onInput, true);
    document.removeEventListener('submit', onSubmit, true);
  };
}
export function beginOperation(form = submittedForm) {
  pending++;
  const generation = form ? dirty.get(form) : undefined;
  return (saved: boolean) => {
    pending--;
    if (saved && form && dirty.get(form) === generation) dirty.delete(form);
  };
}
export function updateSafety() {
  return { dirty: dirty.size > 0, busy: pending > 0, revision };
}
export function clearDraftEdits(key: string) {
  for (const element of dirty.keys())
    if (element.getAttribute('data-pwa-draft') === key) dirty.delete(element);
}
