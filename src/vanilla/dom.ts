/**
 * Reads of a document that the surrounding page cannot redirect.
 *
 * An `<img>`, `<form>`, `<embed>`, `<object>` or `<iframe>` that carries a
 * `name` attribute shadows the built-in property of that name on its document.
 * `doc.body` can then be an injected image, a collection of two of them, or the
 * window of a frame. Rich text that was sanitized but kept `name` is enough to
 * do it. The accessor on `Document.prototype` is not shadowed, so the read goes
 * through it.
 *
 * The React binding does the same for the page's own document. A vanilla picker
 * can live in any document, so this one takes the document as an argument.
 */

/** The properties the binding reads. Methods such as `createElement` are not covered. */
type ShadowableName = 'activeElement' | 'body' | 'defaultView' | 'documentElement';

export function documentProperty<K extends ShadowableName>(doc: Document, name: K): Document[K] {
  /* With no `Document` global there is no accessor to borrow, and the plain read
     is all there is. A server-side DOM library can leave things that way. */
  if (typeof Document !== 'undefined') {
    const getter = Object.getOwnPropertyDescriptor(Document.prototype, name)?.get;
    if (getter) {
      try {
        return getter.call(doc) as Document[K];
      } catch {
        /* `doc` was built by another DOM implementation and the accessor refuses
           it. The plain read below still works there. */
      }
    }
  }
  return doc[name];
}
