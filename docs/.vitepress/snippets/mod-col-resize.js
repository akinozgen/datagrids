import { Datagrid, column, colResize } from "@akinozgen17/datagrids";
import { agents, statusLabels, statusTones } from "./data.js";

const out = document.querySelector("#mod-col-resize-out");

const grid = new Datagrid("#mod-col-resize", {
  label: "Field agents (resizable columns)",
  columns: [
    { key: "ref", title: "Ref" },
    { key: "name", title: "Name" },
    { key: "task", title: "Task" },
    column.badge("status", { title: "Status", labels: statusLabels, tones: statusTones }),
    column.money("amount", { title: "Amount", currency: "USD", locale: "en-US" }),
  ],
  data: agents(40),
  pageSize: 6,
  use: [colResize({ min: 72 })],
});

grid.on("columnresize", () => (out.textContent = `widths() → ${JSON.stringify(grid.colResize.widths())}`));
document.querySelector("#mod-col-resize-reset").addEventListener("click", () => grid.colResize.reset());
