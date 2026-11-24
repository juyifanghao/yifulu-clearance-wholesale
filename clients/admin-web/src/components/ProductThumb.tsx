import { useEffect, useState } from "react";
import type { Product } from "../types";
import { Icon } from "./ui";
import { MerchantProductVisual } from "./MerchantProductVisual";

export function ProductThumb({
  product,
  large = false,
  onZoom,
}: {
  product: Product;
  large?: boolean;
  onZoom?: (url: string) => void;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [product.imageUrl]);

  const showPhoto = Boolean(product.imageUrl && !failed);
  const canZoom = Boolean(large && showPhoto && onZoom && product.imageUrl);

  return (
    <div
      className={`product-thumb ${large ? "thumb-large" : ""} ${
        showPhoto ? "thumb-has-photo" : `thumb-${product.accent}`
      } ${canZoom ? "thumb-zoomable" : ""}`}
      onClick={
        canZoom && product.imageUrl
          ? () => onZoom?.(product.imageUrl!)
          : undefined
      }
      role={canZoom ? "button" : undefined}
      tabIndex={canZoom ? 0 : undefined}
      onKeyDown={
        canZoom && product.imageUrl
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onZoom?.(product.imageUrl!);
              }
            }
          : undefined
      }
      title={canZoom ? "点击放大查看商品主图" : undefined}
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
      {canZoom && (
        <span className="thumb-zoom-pill">
          <Icon name="eye" size={12} /> 放大
        </span>
      )}
      {large && <i>{product.mode === "clearance" ? "清仓" : "批发"}</i>}
    </div>
  );
}
