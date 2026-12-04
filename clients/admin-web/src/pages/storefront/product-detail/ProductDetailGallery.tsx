import { useEffect, useState } from "react";
import { ProductPhoto } from "../StorefrontIcons";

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
    <div className="sf-detail-gallery">
      <ProductPhoto
        listingId={listingId}
        imageId={images[activeImageIdx] ?? images[0]}
        category={category}
        title={title}
        className="sf-detail-main-photo"
        eager
      />
      {images.length > 1 && (
        <div className="sf-detail-thumbs">
          {images.map((imgId, idx) => (
            <button
              key={imgId}
              type="button"
              className={`sf-detail-thumb-btn ${idx === activeImageIdx ? "is-active" : ""}`}
              onClick={() => setActiveImageIdx(idx)}
              aria-label={`查看第 ${idx + 1} 张实物图`}
            >
              <ProductPhoto
                listingId={listingId}
                imageId={imgId}
                category={category}
                title={title}
                className="sf-detail-thumb-photo"
                eager
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
