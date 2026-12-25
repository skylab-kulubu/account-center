/** A full page load. Apart, so a test can replace it (jsdom does not navigate). */
export function reloadPage(): void {
  window.location.reload();
}
