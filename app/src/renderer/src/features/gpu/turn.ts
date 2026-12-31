export const TURN_CHECK_MS = 500

export function practicing(): boolean {
  return document.querySelector('[data-no-interrupt]') !== null
}
