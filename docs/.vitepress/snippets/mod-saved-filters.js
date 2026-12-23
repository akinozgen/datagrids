import { Datagrid, column, serverSide, yajra, filterPanel, savedFilters } from "@akinozgen17/datagrids";
import { statusLabels, statusTones } from "./data.js";

new Datagrid("#mod-saved-filters", {
  label: "Field agents (saved filters)",
  columns: [
    { key: "ref", title: "Ref" },
    { key: "name", title: "Name" },
    { key: "unit", title: "Unit" },
    column.badge("status", { title: "Status", labels: statusLabels, tones: statusTones }),
  ],
  pageSize: 8,
  use: [
    serverSide({ url: "/api/agents", protocol: yajra(), csrf: true }),
    filterPanel({ fields: { unit: "#mod-sf-unit", status: "#mod-sf-status" } }),
    savedFilters({ key: "docs-agents" }),
  ],
});
