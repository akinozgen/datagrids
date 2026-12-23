import { Datagrid, column } from "@akinozgen17/datagrids";
import { agents } from "./data.js";

const rows = agents(30).map((r, i) => ({
  ...r,
  brief: `${r.task}. Report back to ${r.unit} before the end of the shift and log every item used.`,
  used: (i * 37) % 130, // over the quota on some rows
  quota: 100,
  seen: new Date(Date.now() - ((i * i * 53) % 9000) * 60_000).toISOString(),
}));

new Datagrid("#guide-cells", {
  label: "Cell options",
  pageSize: 6,
  data: rows,
  columns: [
    column.text("ref", { title: "Ref", copy: true }),
    column.text("name", { title: "Agent", sub: "unit" }),
    column.text("brief", { title: "Brief", clamp: 2 }),
    column.progress("used", {
      title: "Quota",
      headerTitle: "Share of the monthly quota already used",
      max: "quota",
      tones: { 0: "ok", 80: "warn", 100: "bad" },
      cellTitle: (value, row) => `${value} of ${row.quota}`,
    }),
    column.money("amount", { title: "Amount", currency: "USD", locale: "en-US", copy: true }),
    column.date("seen", { title: "Last seen", relative: true }),
  ],
});
