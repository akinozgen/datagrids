import { Datagrid, column, serverSide, yajra, filterPanel, savedFilters } from "@akinozgen17/datagrids";
import { statusLabels, statusTones } from "./data.js";

// Replace the array with your API calls
const records = [
  { id: "1", name: "R.P.D. open", values: { panel: { unit: "R.P.D.", status: "open" } }, readonly: true },
];
let nextId = 2;
const later = (value) => new Promise((resolve) => setTimeout(() => resolve(value), 200));

const store = {
  list: () => later(records.map((r) => ({ ...r }))),
  save(filter) {
    const record = { ...filter, id: filter.id ?? String(nextId++) };
    const i = records.findIndex((r) => r.id === record.id);
    records.splice(i < 0 ? records.length : i, 1, record);
    return later({ ...record });
  },
  remove(id) {
    records.splice(records.findIndex((r) => r.id === id), 1);
    return later();
  },
};

new Datagrid("#mod-saved-filters-store", {
  label: "Field agents (saved filters in your own store)",
  columns: [
    { key: "ref", title: "Ref" },
    { key: "name", title: "Name" },
    { key: "unit", title: "Unit" },
    column.badge("status", { title: "Status", labels: statusLabels, tones: statusTones }),
  ],
  pageSize: 8,
  use: [
    serverSide({ url: "/api/agents", protocol: yajra(), csrf: true }),
    filterPanel({ fields: { unit: "#mod-sfs-unit", status: "#mod-sfs-status" } }),
    savedFilters({ store }),
  ],
});
