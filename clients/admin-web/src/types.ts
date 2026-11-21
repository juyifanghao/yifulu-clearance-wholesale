export type Workspace = "platform" | "merchant" | "buyer";
export type Section =
  | "dashboard"
  | "merchants"
  | "products"
  | "clearance"
  | "wholesale"
  | "orders"
  | "aftersales"
  | "quotes"
  | "inventory"
  | "permissions"
  | "settings";

export type ProductMode = "clearance" | "wholesale";
export type ProductStatus =
  | "PUBLISHED"
  | "PENDING_REVIEW"
  | "REJECTED"
  | "SUSPENDED";

export interface Product {
  id: string;
  /** Listing aggregate id used by moderation commands. */
  listingId?: string;
  /** Product aggregate version used for optimistic review/revision checks. */
  contentVersion?: number;
  /** Inventory aggregate version used by stock adjustment. */
  inventoryVersion?: number;
  title: string;
  mode: ProductMode;
  status: ProductStatus;
  merchantId: string;
  merchantName: string;
  category: string;
  price: number;
  originalPrice?: number;
  stock: number;
  sold: number;
  updatedAt: string;
  cover: string;
  accent: string;
  condition?: string;
  saleMode?: "PIECE" | "TAKE_ALL";
  minOrderQty?: number;
  purchaseStep?: number;
  skuCount?: number;
  reason?: string;
}

export interface LiveSession {
  token: string;
  userId: string;
  platformRoles: string[];
}

export interface LiveUser {
  id: string;
  login: string;
  platformRoles: string[];
  permissions?: string[];
  merchants: Array<{
    id: string;
    name: string;
    state: string;
    owner: boolean;
    roles: string[];
    permissions?: string[];
  }>;
}

export interface Merchant {
  id: string;
  name: string;
  owner: string;
  category: string;
  status: "ACTIVE" | "PENDING" | "SUSPENDED";
  products: number;
  paidAmount: number;
  joinedAt: string;
  logo: string;
}

export interface Order {
  id: string;
  buyer: string;
  merchant: string;
  mode: ProductMode;
  item: string;
  amount: number;
  status: "待付款" | "待发货" | "配送中" | "待收货" | "已完成" | "售后中";
  createdAt: string;
  delivery: "物流" | "自提";
}

export interface Quote {
  id: string;
  buyer: string;
  product: string;
  quantity: number;
  target: number;
  status: "待回复" | "已报价" | "已接受" | "已过期";
  expires: string;
}

export interface AfterSalesItem {
  id: string;
  order: string;
  buyer: string;
  item: string;
  reason: string;
  status: "待处理" | "平台介入" | "处理中" | "已处理";
  time: string;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: "success" | "info" | "warning";
}
