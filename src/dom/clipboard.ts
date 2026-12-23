// Clipboard writing: the async API in a secure context, a `copy` event + execCommand elsewhere.
import { h } from "../core/util";

type Data = string | PromiseLike<string>;

/** Writes text (and optionally an HTML flavour) to the clipboard; rejects when the browser refuses. */
export async function writeClipboard(host: HTMLElement, text: Data, html?: Data): Promise<void> {
  const clip = window.isSecureContext ? navigator.clipboard : undefined;
  if (clip) {
    try {
      // the clipboard is called right away: waiting for the data first would lose the user activation
      if (html !== undefined && typeof ClipboardItem !== "undefined" && clip.write) {
        const blob = (data: Data, type: string) => {
          const b = Promise.resolve(data).then((s) => new Blob([s], { type }));
          b.catch(() => {}); // the clipboard may refuse before it reads the data
          return b;
        };
        await clip.write([new ClipboardItem({ "text/plain": blob(text, "text/plain"), "text/html": blob(html, "text/html") })]);
      } else await clip.writeText(typeof text === "string" ? text : await text);
      return;
    } catch {
      // refused: the older way below (failed data rejects again there and is the error reported)
    }
  }
  legacyCopy(host, await text, html === undefined ? undefined : await html);
}

/** Works without a secure context (plain HTTP); `host` keeps the field inside an open dialog. */
function legacyCopy(host: HTMLElement, text: string, html?: string): void {
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/plain", text);
    if (html !== undefined) e.clipboardData.setData("text/html", html);
    e.preventDefault();
  };
  const focused = document.activeElement as HTMLElement | null;
  const area = h("textarea", { class: "dg-offscreen", readonly: true, "aria-hidden": "true", tabindex: "-1" });
  area.value = text;
  document.addEventListener("copy", onCopy, true);
  host.append(area);
  let ok = false;
  try {
    area.focus({ preventScroll: true });
    area.select();
    ok = document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", onCopy, true);
    area.remove();
    focused?.focus?.({ preventScroll: true });
  }
  if (!ok) throw new Error("datagrids: the browser refused to copy");
}
