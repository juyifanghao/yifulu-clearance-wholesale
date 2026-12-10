import { useEffect, useState } from "react";
import { ProductPhoto } from "../StorefrontPrimitives";

interface ProductDetailGalleryProps {
  listingId: string;
  category: string;
  title: string;
  images: string[];
  resetSeq: number;
}

export function ProductDetailGallery({
  listingId,
  category,
  title,
  images,
  resetSeq,
}: ProductDetailGalleryProps) {
  const [activeImageIdx, setActiveImageIdx] = useState(0);

  useEffect(() => {
    setActiveImageIdx(0);
  }, [resetSeq]);

  return (
    <div className="space-y-2.5">
      <ProductPhoto
        listingId={listingId}
        imageId={images[activeImageIdx] ?? images[0]}
        category={category}
        title={title}
        className="aspect-square w-full rounded-xl border border-line"
        eager
      />
      {images.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {images.map((imgId, idx) => (
            <button
              key={imgId}
              type="button"
              className={`h-15 w-15 overflow-hidden rounded-lg border-2 transition-colors ${
                idx === activeImageIdx
                  ? "border-brand-storefront"
                  : "border-line hover:border-brand-storefront/50"
              }`}
              onClick={() => setActiveImageIdx(idx)}
              aria-label={`查看第 ${idx + 1} 张实物图`}
            >
              <ProductPhoto
                listingId={listingId}
                imageId={imgId}
                category={category}
                title={title}
                className="h-full w-full"
                eager
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
