/*
 * 卖家身份徽标扩展插槽（首页、列表、店铺、详情、进货车共用）。
 * 仅当后端返回经平台审核的明确 sellerType 字段时才展示对应标签；
 * 字段缺失或未知时 label 为空、不渲染任何徽标，绝不在客户端根据店铺名称猜测或伪造身份。
 */
const SELLER_TYPE_LABELS = {
  SELF_OPERATED: "自营",
  FACTORY: "源头工厂",
  MERCHANT: "入驻商家",
};
function resolveBadge(source) {
  const code = source && source.sellerType;
  if (!code || !Object.prototype.hasOwnProperty.call(SELLER_TYPE_LABELS, code)) {
    return { label: "", tone: "" };
  }
  return {
    label: SELLER_TYPE_LABELS[code],
    tone:
      code === "SELF_OPERATED"
        ? "self"
        : code === "FACTORY"
          ? "factory"
          : "merchant",
  };
}
Component({
  properties: {
    source: { type: Object, value: null },
  },
  data: { label: "", tone: "" },
  observers: {
    source(value) {
      this.setData(resolveBadge(value));
    },
  },
});
