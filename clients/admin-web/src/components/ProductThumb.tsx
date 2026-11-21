import type { Product } from "../types";
import { modeLabel } from "./ui";

export function ProductThumb({
  product,
  large = false,
}: {
  product: Product;
  large?: boolean;
}) {
  return (
    <div
      className={`product-thumb ${large ? "thumb-large" : ""} thumb-${product.accent}`}
    >
      <span>{product.cover}</span>
      <i>{product.mode === "clearance" ? "清仓" : "批发"}</i>
    </div>
  );
}
