const api = require("./api");
function money(n) {
  return (Number(n || 0) / 100).toFixed(2);
}
function form(e) {
  return { [e.currentTarget.dataset.field]: e.detail.value };
}
async function run(page, work) {
  if (page.data.busy) return;
  page.setData({ busy: true, error: "" });
  try {
    return await work();
  } catch (e) {
    page.setData({ error: e.message || e.errMsg || "操作失败" });
  } finally {
    page.setData({ busy: false });
  }
}
const labels = {
  PENDING_PAYMENT: "待付款",
  ACTIVE: "已付款待履约",
  CLOSING: "关单核对中",
  CANCELLED: "已取消",
  COMPLETED: "已完成",
  CLOSED: "已关闭",
  PAYMENT_EXCEPTION: "付款异常待处理",
  APPLIED: "待审核",
  APPROVED: "已批准",
  REJECTED: "已驳回",
  DISPUTED: "平台处理中",
  REFUNDING: "退款处理中",
  REFUNDED: "已退款",
  RETURN_REQUIRED: "待寄回",
  RETURN_IN_TRANSIT: "退回途中",
  PUBLISHED: "在售",
  SUSPENDED: "已下架",
  CONSUMED: "已用于订单",
  ISSUED: "待接受报价",
  ACCEPTED: "报价已接受",
  REQUESTED: "询价待报价",
};
function state(x) {
  return labels[x] || x;
}
module.exports = { money, form, run, state, api };
