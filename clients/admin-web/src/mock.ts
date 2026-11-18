import type { Merchant, Order, Product, Quote } from "./types";

export const merchants: Merchant[] = [
  { id: "m-001", name: "华东商用设备仓", owner: "周先生", category: "餐饮设备 / 商用家具", status: "ACTIVE", products: 86, paidAmount: 286520, joinedAt: "2026-10-18", logo: "华" },
  { id: "m-002", name: "杉禾库存贸易", owner: "李女士", category: "家居百货 / 尾货", status: "ACTIVE", products: 142, paidAmount: 173280, joinedAt: "2026-10-26", logo: "杉" },
  { id: "m-003", name: "北辰工业品", owner: "赵先生", category: "工业耗材", status: "PENDING", products: 0, paidAmount: 0, joinedAt: "2026-11-16", logo: "北" },
  { id: "m-004", name: "汇达商业空间", owner: "王女士", category: "展架 / 冷链设备", status: "SUSPENDED", products: 31, paidAmount: 62800, joinedAt: "2026-09-04", logo: "汇" }
];

export const initialProducts: Product[] = [
  { id: "p-1001", title: "商用四门冷柜 2024 年库存尾货", mode: "clearance", status: "PUBLISHED", merchantId: "m-001", merchantName: "华东商用设备仓", category: "商用设备", price: 2680, originalPrice: 5980, stock: 12, sold: 8, updatedAt: "今天 10:18", cover: "冷", accent: "ice", condition: "全新库存", saleMode: "PIECE" },
  { id: "p-1002", title: "不锈钢操作台与货架整批", mode: "clearance", status: "PENDING_REVIEW", merchantId: "m-001", merchantName: "华东商用设备仓", category: "商用家具", price: 12800, stock: 1, sold: 0, updatedAt: "今天 09:42", cover: "架", accent: "steel", condition: "九成新", saleMode: "TAKE_ALL", reason: "缺少搬运说明" },
  { id: "p-1003", title: "家用收纳箱 透明款 60L", mode: "wholesale", status: "PUBLISHED", merchantId: "m-002", merchantName: "杉禾库存贸易", category: "家居百货", price: 9.8, originalPrice: 16.5, stock: 3260, sold: 842, updatedAt: "昨天 18:30", cover: "箱", accent: "mint", minOrderQty: 20, purchaseStep: 10, skuCount: 4 },
  { id: "p-1004", title: "商用展示架 黑色可调节", mode: "wholesale", status: "PUBLISHED", merchantId: "m-004", merchantName: "汇达商业空间", category: "展示陈列", price: 78, stock: 460, sold: 126, updatedAt: "昨天 14:06", cover: "架", accent: "dark", minOrderQty: 5, purchaseStep: 1, skuCount: 6 },
  { id: "p-1005", title: "二手立式冰柜 500L", mode: "clearance", status: "REJECTED", merchantId: "m-004", merchantName: "汇达商业空间", category: "商用设备", price: 1980, stock: 3, sold: 0, updatedAt: "11-15 16:20", cover: "冰", accent: "blue", condition: "使用两年", saleMode: "PIECE", reason: "成色照片不清晰" },
  { id: "p-1006", title: "一次性餐盒 750ml 透明款", mode: "wholesale", status: "PUBLISHED", merchantId: "m-002", merchantName: "杉禾库存贸易", category: "餐饮耗材", price: 0.42, stock: 18000, sold: 6200, updatedAt: "11-14 11:26", cover: "盒", accent: "orange", minOrderQty: 100, purchaseStep: 100, skuCount: 3 },
  { id: "p-1007", title: "超市货架与收银台组合包", mode: "clearance", status: "SUSPENDED", merchantId: "m-001", merchantName: "华东商用设备仓", category: "商用家具", price: 8600, stock: 1, sold: 0, updatedAt: "11-12 08:54", cover: "柜", accent: "wood", condition: "闲置资产", saleMode: "TAKE_ALL" }
];

export const orders: Order[] = [
  { id: "YL202611160001", buyer: "杭州小满餐饮", merchant: "华东商用设备仓", mode: "clearance", item: "商用四门冷柜 × 2", amount: 5360, status: "待发货", createdAt: "今天 11:24", delivery: "物流" },
  { id: "YL202611160002", buyer: "陈先生", merchant: "杉禾库存贸易", mode: "wholesale", item: "收纳箱 60L × 80", amount: 720, status: "待付款", createdAt: "今天 10:48", delivery: "物流" },
  { id: "YL202611150021", buyer: "宁波拾光便利店", merchant: "华东商用设备仓", mode: "clearance", item: "货架整批", amount: 12800, status: "售后中", createdAt: "昨天 16:20", delivery: "自提" },
  { id: "YL202611150014", buyer: "苏州简食工坊", merchant: "杉禾库存贸易", mode: "wholesale", item: "餐盒 750ml × 1000", amount: 420, status: "配送中", createdAt: "昨天 12:02", delivery: "物流" },
  { id: "YL202611140009", buyer: "王女士", merchant: "汇达商业空间", mode: "wholesale", item: "黑色展示架 × 10", amount: 780, status: "已完成", createdAt: "11-14 09:36", delivery: "自提" },
  { id: "YL202611130006", buyer: "青岛麦田咖啡", merchant: "华东商用设备仓", mode: "clearance", item: "二手立式冰柜 × 1", amount: 1980, status: "待收货", createdAt: "11-13 15:10", delivery: "物流" }
];

export const quotes: Quote[] = [
  { id: "Q-20261116008", buyer: "杭州小满餐饮", product: "不锈钢操作台与货架整批", quantity: 1, target: 10800, status: "待回复", expires: "今天 18:00" },
  { id: "Q-20261116005", buyer: "宁波拾光便利店", product: "二手立式冰柜 500L", quantity: 2, target: 3400, status: "已报价", expires: "明天 12:00" },
  { id: "Q-20261115011", buyer: "苏州简食工坊", product: "商用展示架 黑色可调节", quantity: 30, target: 2100, status: "已接受", expires: "已成交" }
];

export const productStatusLabel: Record<Product["status"], string> = {
  PUBLISHED: "已上架",
  PENDING_REVIEW: "待审核",
  REJECTED: "需修改",
  SUSPENDED: "已下架"
};
