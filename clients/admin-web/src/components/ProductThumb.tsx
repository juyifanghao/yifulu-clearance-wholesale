import { useEffect, useState } from "react";
import type { Product } from "../types";
import { MerchantProductVisual } from "./MerchantProductVisual";

export function ProductThumb({
  product,
  large = false,
}: {
  product: Product;
  large?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [product.imageUrl]);

  const showPhoto = Boolean(product.imageUrl && !failed);

  return (
    <div
      className={`product-thumb ${large ? "thumb-large" : ""} ${
        showPhoto ? "thumb-has-photo" : `thumb-${product.accent}`
      }`}
    >
      {showPhoto ? (
        <img
          src={product.imageUrl}
          alt={product.title}
          className="product-thumb-img"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <MerchantProductVisual product={product} className="thumb-fallback-svg" />
      )}
      {large && <i>{product.mode === "clearance" ? "清仓" : "批发"}</i>}
    </div>
  );
}
