import { Datagrid, column, flashChanges } from "@akinozgen17/datagrids";
import { agents, statusLabels, statusTones } from "./data.js";

const grid = new Datagrid("#mod-flash-changes", {
  label: "Field agents (change marks)",
  columns: [
    { key: "ref", title: "Ref" },
    { key: "name", title: "Name" },
    column.badge("status", { title: "Status", labels: statusLabels, tones: statusTones }),
    column.money("amount", { title: "Amount", currency: "USD", locale: "en-US" }),
  ],
  data: agents(30),
  pageSize: 6,
  use: [flashChanges({ announce: true })],
});

// stands in for a reload that brings new values
let round = 0;
document.querySelector("#mod-flash-changes-update").addEventListener("click", () => {
  round++;
  grid.setData(
    grid.rows().map((r, i) => {
      if ((i + round) % 3) return r;
      return { ...r, amount: r.amount + 125, status: r.status === "open" ? "done" : "open" };
    }),
  );
});

// flash() marks cells on demand
document.querySelector("#mod-flash-changes-first").addEventListener("click", () => {
  const first = grid.viewRows()[0];
  if (first) grid.flashChanges.flash(grid.keyOf(first), ["name"]);
});
