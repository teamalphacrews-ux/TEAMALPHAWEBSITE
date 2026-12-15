// One submission can emit invalid for every field. Only the first error should
// move focus, even when a later control presents its own choice sheet.
export function isFirstInvalid(field) {
  if (!field.form) return true;
  return Array.from(field.form.elements).find(item => item.willValidate && !item.validity.valid) === field;
}

export function focusInlineError(event) {
  // Keep the native submission constraint, replacing just the browser popup
  // with the field's associated inline message.
  event.preventDefault();
  const field = event.currentTarget;
  if (!isFirstInvalid(field)) return;
  requestAnimationFrame(() => {
    if (field.isConnected && !field.validity.valid) field.focus();
  });
}
