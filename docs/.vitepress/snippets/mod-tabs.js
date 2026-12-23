import { Datagrid, column, tabs } from "@akinozgen17/datagrids";
import { agents, statusLabels, statusTones } from "./data.js";

new Datagrid("#mod-tabs", {
  label: "Field agents (tabs)",
  columns: [
    { key: "ref", title: "Ref" },
    { key: "name", title: "Name" },
    { key: "unit", title: "Unit" },
    column.badge("status", { title: "Status", labels: statusLabels, tones: statusTones }),
  ],
  data: agents(60),
  pageSize: 8,
  use: [
    tabs({
      tabs: [
        { id: "all", label: "All", values: {}, default: true },
        { id: "open", label: "Open", values: { status: "open" }, tone: "info" },
        { id: "pending", label: "Waiting", values: { status: "pending" }, tone: (n) => (n > 0 ? "warn" : null) },
        { id: "done", label: "Done", values: { status: "done" }, tone: "ok" },
      ],
      // a client grid: count every row, whatever tab is pressed
      counts: (raw, grid) => {
        const rows = grid.rows();
        const of = (status) => rows.filter((r) => r.status === status).length;
        return { all: rows.length, open: of("open"), pending: of("pending"), done: of("done") };
      },
    }),
  ],
});
