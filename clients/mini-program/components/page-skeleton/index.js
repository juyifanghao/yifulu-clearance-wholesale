function buildRowItems(rows) {
  const count = Math.max(1, Math.min(10, Math.floor(Number(rows) || 4)));
  const list = [];
  for (let i = 1; i <= count; i += 1) {
    list.push(i);
  }
  return list;
}

Component({
  options: {
    addGlobalClass: true,
  },
  properties: {
    variant: {
      type: String,
      value: "list",
    },
    rows: {
      type: Number,
      value: 4,
      observer(newVal) {
        this.setData({ rowItems: buildRowItems(newVal) });
      },
    },
  },
  data: {
    rowItems: buildRowItems(4),
  },
  lifetimes: {
    attached() {
      const props = /** @type {any} */ (this.data);
      this.setData({ rowItems: buildRowItems(props.rows) });
    },
  },
});
