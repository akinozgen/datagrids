import { Datagrid, column, serverSide, yajra, filterPanel, filterChips } from "@akinozgen17/datagrids";
import { statusLabels, statusTones } from "./data.js";

new Datagrid("#mod-filter-chips", {
  label: "Field agents (filter chips)",
  columns: [
    { key: "ref", title: "Ref" },
    { key: "name", title: "Name" },
    { key: "unit", title: "Unit" },
    { key: "place", title: "Place" },
    column.badge("status", { title: "Status", labels: statusLabels, tones: statusTones }),
  ],
  pageSize: 8,
  use: [
    serverSide({ url: "/api/agents", protocol: yajra(), csrf: true }),
    filterPanel({
      fields: {
        name: "#mod-fc-name",
        status: "#mod-fc-status",
        unit: "#mod-fc-unit",
        place: "#mod-fc-place",
      },
    }),
    // unit and place share one chip
    filterChips({ groups: { where: { label: "Where", keys: ["unit", "place"] } } }),
  ],
});
