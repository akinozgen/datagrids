// Moves an element that is already on the page into the grid's toolbar; destroy() puts it back.
import type { ModuleDef } from "../core/types";
import { notice } from "../core/warn";

export interface ToolbarItemOptions {
  /** default "filters" */
  slot?: "start" | "end" | "filters";
  order?: number;
  /** module name (`grid.module()`); generated when omitted */
  name?: string;
  /** permission flag: false → the element is left where it is */
  can?: boolean;
}

let seq = 0;

export function toolbarItem(el: string | HTMLElement, opts: ToolbarItemOptions = {}): ModuleDef<string, { el: HTMLElement | null }> {
  const name = opts.name ?? `toolbarItem${++seq}`;
  return Object.freeze<ModuleDef<string, { el: HTMLElement | null }>>({
    name,
    kind: "toolbar" as const,
    can: opts.can,
    setup(ctx) {
      // resolved per grid, so a remount() finds the element again
      const node = typeof el === "string" ? document.querySelector<HTMLElement>(el) : el;
      if (!node || node.contains(ctx.root)) {
        notice("toolbarItem", node ? `"${String(el)}" contains the grid and cannot move into it.` : `no element for "${String(el)}".`);
        return { api: { el: null } };
      }
      const parent = node.parentNode;
      const next = node.nextSibling;
      const connected = !!parent?.isConnected;
      const order = node.getAttribute("data-dg-order");
      ctx.toolbar({ slot: opts.slot ?? "filters", order: opts.order, el: node });
      return {
        api: { el: node },
        destroy() {
          if (order === null) node.removeAttribute("data-dg-order");
          else node.setAttribute("data-dg-order", order);
          // removed or moved elsewhere by the page: leave it there
          if (!ctx.root.contains(node)) return;
          // the old place left the page meanwhile: only take the element out of the toolbar
          if (parent && (parent.isConnected || !connected)) parent.insertBefore(node, next?.parentNode === parent ? next : null);
          else node.remove();
        },
      };
    },
  });
}
