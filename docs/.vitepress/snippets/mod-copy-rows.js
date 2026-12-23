import { Datagrid, column, selection, copyRows } from "@akinozgen17/datagrids";
import { agents, statusLabels, statusTones } from "./data.js";

const out = document.querySelector("#mod-copy-rows-out");

const grid = new Datagrid("#mod-copy-rows", {
  label: "Field agents (copy rows)",
  columns: [
    column.select(),
    { key: "ref", title: "Ref" },
    { key: "name", title: "Name" },
    column.badge("status", { title: "Status", labels: statusLabels, tones: statusTones }),
    column.money("amount", { title: "Amount", currency: "USD", locale: "en-US" }),
  ],
  data: agents(30),
  pageSize: 6,
  use: [selection({ bulk: { actions: [copyRows()] } })],
});

// the plain-text flavour that went to the clipboard
grid.on("copy", ({ text }) => (out.textContent = text));
grid.on("copyerror", () => (out.textContent = "The browser refused to copy."));
