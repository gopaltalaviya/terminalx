/**
 * Replaces a text field's whole value as one native edit, so the browser's own
 * undo (Ctrl+Z / Cmd+Z) brings the previous text back. The field's input event
 * then updates the draft as typing would. Where the browser has no undoable
 * insert, `fallback` sets the text directly.
 */
export function replaceUndoable(field: HTMLTextAreaElement | HTMLInputElement | null, text: string, fallback: (text: string) => void): void {
  if (!field || typeof document.execCommand !== "function") {
    fallback(text);
    return;
  }
  field.focus({ preventScroll: true });
  field.setSelectionRange(0, field.value.length);
  let inserted = false;
  try {
    inserted = document.execCommand("insertText", false, text);
  } catch {
    inserted = false;
  }
  if (!inserted || field.value !== text) {
    fallback(text);
    return;
  }
  field.setSelectionRange(text.length, text.length);
}
