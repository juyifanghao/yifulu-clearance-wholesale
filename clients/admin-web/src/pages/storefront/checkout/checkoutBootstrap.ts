import type { LiveUser } from "../../../types";
import type {
  BuyerOrder,
  CatalogDetail,
  CheckoutSelection,
  SavedBuyerAddress,
  ShopDetail,
} from "../storefrontTypes";
import {
  mergeOrdersIntoAddresses,
  readUserAddressBook,
} from "../buyerAddressBook";
import {
  sortPickupPoints,
  supportsPickup,
  supportsShipping,
} from "../storefrontFormat";
import { storefrontApi } from "../storefrontApi";

export interface CheckoutBootstrapResult {
  details: CatalogDetail[];
  shop: ShopDetail | null;
  method: "SHIP" | "PICKUP";
  pickupPointId: string;
  addressBook: SavedBuyerAddress[];
  selectedAddressId: string;
  receiver: string;
  phone: string;
  address: string;
  deliveryConflict: boolean;
}

export async function loadCheckoutBootstrap(
  selections: CheckoutSelection[],
  user: LiveUser | null,
): Promise<CheckoutBootstrapResult> {
  const localSaved = readUserAddressBook(user?.id);
  const [details, histOrders] = await Promise.all([
    Promise.all(
      selections.map((sel) => storefrontApi.loadCatalogDetail(sel.listingId)),
    ),
    user
      ? storefrontApi.loadBuyerOrders().catch(() => [] as BuyerOrder[])
      : Promise.resolve([] as BuyerOrder[]),
  ]);

  const addressBook = mergeOrdersIntoAddresses(localSaved, histOrders);
  const primary =
    addressBook.find((item) => item.isDefault) ?? addressBook[0] ?? null;

  const merchantId = details[0]?.merchantId;
  const shop = merchantId
    ? await storefrontApi.loadShop(merchantId).catch(() => null)
    : null;

  const allCanShip = details.every((d) => supportsShipping(d));
  const allCanPickup = details.every((d) => supportsPickup(d));
  const deliveryConflict = details.length > 0 && !allCanShip && !allCanPickup;
  const points = sortPickupPoints(shop?.pickupPoints ?? details[0]?.pickupPoints);

  return {
    details,
    shop,
    method: !allCanShip && allCanPickup ? "PICKUP" : "SHIP",
    pickupPointId: points[0]?.id ?? "",
    addressBook,
    selectedAddressId: primary ? primary.id : "NEW",
    receiver: primary ? primary.receiver : "",
    phone: primary ? primary.phone : "",
    address: primary ? primary.address : "",
    deliveryConflict,
  };
}
