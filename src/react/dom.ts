/**
 * Reads of `document` that the surrounding page cannot redirect.
 *
 * An `<img>`, `<form>`, `<embed>`, `<object>` or `<iframe>` that carries a
 * `name` attribute shadows the built-in property of that name on the document
 * object. `document.body` can then be an injected image, a collection of two of
 * them, or the window of a frame. Rich text that was sanitized but kept `name`
 * is enough to do it. The accessor on `Document.prototype` is not shadowed, so
 * these helpers call it directly.
 *
 * Every helper returns `null` on the server, where there is no document.
 */

type ShadowableName = 'activeElement' | 'body' | 'documentElement';

function read(name: ShadowableName): unknown {
  if (typeof document === 'undefined') return null;
  if (typeof Document !== 'undefined') {
    try {
      const getter = Object.getOwnPropertyDescriptor(Document.prototype, name)?.get;
      if (getter) return getter.call(document) as unknown;
    } catch {
      // A stand-in `document` that is not a real `Document` rejects the
      // accessor. The plain read below still works there.
    }
  }
  return document[name];
}

/** The plain read that `read` falls back to can still be shadowed, so only an element passes. */
function asElement(value: unknown): Element | null {
  return typeof Element !== 'undefined' && value instanceof Element ? value : null;
}

/** What `document.activeElement` reports: the focused element, or `<body>` when nothing is. */
export function activeElement(): Element | null {
  return asElement(read('activeElement'));
}

/** The document's own `<body>`, or `null` before it has one. */
export function documentBody(): Element | null {
  return asElement(read('body'));
}

/** The document's root `<html>` element. */
export function documentRoot(): Element | null {
  return asElement(read('documentElement'));
}
