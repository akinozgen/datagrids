import { Datagrid, column } from "@akinozgen17/datagrids";
import { agents, statusLabels } from "./data.js";

const out = document.querySelector("#guide-edit-out");
const rows = agents(30).map((r, i) => ({ ...r, active: i % 3 !== 0, locked: i === 1 }));

// stands in for your request: the second row always fails
const save = (row) =>
  new Promise((resolve, reject) => {
    setTimeout(() => (row.locked ? reject(new Error(`${row.ref} is locked.`)) : resolve()), 700);
  });

const grid = new Datagrid("#guide-edit", {
  label: "Editable cells",
  pageSize: 6,
  data: rows,
  columns: [
    column.text("ref", { title: "Ref" }),
    column.text("name", { title: "Agent" }),
    column.toggle("active", {
      title: "Active",
      showLabel: true,
      save,
      disabled: (row) => (row.status === "cancelled" ? "Cancelled records can't be changed." : false),
    }),
    column.choice("status", {
      title: "Status",
      options: statusLabels,
      save,
      confirm: (row, value) => (value === "cancelled" ? `Cancel the record of ${row.name}?` : null),
    }),
  ],
});

grid.on("edit", ({ key, column: col, value, previous }) => {
  out.textContent = `saved ${col}: ${previous} → ${value}`;
  if (col !== "status") return;
  grid.refreshRow(key); // the switch depends on the status: draw the row again
  grid.table.querySelector(`tr[data-key="${key}"] .dg-cell-select`)?.focus();
});
grid.on("editerror", ({ column: col, error }) => {
  out.textContent = `${col} not saved: ${error.message}`;
});
