/**
 * Which picker saw the last key press.
 *
 * A picker takes the focus back when a key press removed the focused cell and the
 * focus fell to `<body>`. With several pickers on a page that is true for each of
 * them at that moment, so only the one that saw the last key press may do it.
 */

let lastKeyRoot: Element | null = null;

/** Notes the element around the focus when a key is pressed in a picker. */
export function noteKeyPress(root: Element): void {
  lastKeyRoot = root;
}

/** Whether the last key press was in the picker around `element`. */
export function sawLastKeyPress(element: Element): boolean {
  return lastKeyRoot?.contains(element) ?? false;
}
