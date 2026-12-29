// Close while the dialog is still attached so the browser restores focus to its trigger.
export function showModal(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  dialog.showModal();
  return () => dialog.close();
}
