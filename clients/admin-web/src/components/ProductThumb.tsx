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
  const zoomUrl = canZoom && product.imageUrl ? product.imageUrl : null;

  return (
    <div
      className={`product-thumb relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-canvas-subtle ${
        large ? "thumb-large h-20 w-20" : "h-11 w-11"
      } ${showPhoto ? "thumb-has-photo" : `thumb-${product.accent}`} ${
        canZoom ? "thumb-zoomable cursor-pointer" : ""
      }`}
      onClick={zoomUrl ? () => onZoom?.(zoomUrl) : undefined}
      role={canZoom ? "button" : undefined}
      tabIndex={canZoom ? 0 : undefined}
      onKeyDown={
        zoomUrl
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onZoom?.(zoomUrl);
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
          className="product-thumb-img h-full w-full object-cover"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <MerchantProductVisual
          product={product}
          className={`thumb-fallback-svg border-0 ${large ? "h-16 w-16" : "h-9 w-9"}`}
        />
      )}
      {canZoom && (
        <span className="thumb-zoom-pill absolute right-1 bottom-1 inline-flex items-center gap-0.5 rounded bg-black/65 px-1.5 py-0.5 text-2xs text-white">
          <Icon name="eye" size={12} /> 放大
        </span>
      )}
      {large && (
        <i className="absolute top-1 left-1 rounded bg-surface/90 px-1.5 py-0.5 text-2xs font-medium not-italic text-ink-primary shadow-sm">
          {product.mode === "clearance" ? "清仓" : "批发"}
        </i>
      )}
    </div>
  );
}
