"use client";

import { useMemo, useState } from "react";
import Lightbox from "yet-another-react-lightbox";
import Counter from "yet-another-react-lightbox/plugins/counter";
import Fullscreen from "yet-another-react-lightbox/plugins/fullscreen";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";
import "yet-another-react-lightbox/plugins/counter.css";
import { cn } from "@/lib/utils";

interface ImageLightboxProps {
  open: boolean;
  index?: number;
  images: string[];
  onClose: () => void;
}

export function ImageLightbox({ open, index = 0, images, onClose }: ImageLightboxProps) {
  const slides = useMemo(() => images.map((src) => ({ src })), [images]);

  return (
    <Lightbox
      open={open}
      close={onClose}
      index={index}
      slides={slides}
      plugins={[Zoom, Fullscreen, Counter]}
      carousel={{ finite: slides.length <= 1 }}
      controller={{ closeOnBackdropClick: true }}
      zoom={{
        maxZoomPixelRatio: 4,
        scrollToZoom: true,
      }}
      counter={{ container: { style: { top: 0, bottom: "unset" } } }}
    />
  );
}

interface ZoomableImageProps {
  src: string;
  alt?: string;
  className?: string;
  imgClassName?: string;
  /** Gallery URLs; defaults to `[src]`. Click opens at `index`. */
  images?: string[];
  index?: number;
}

export function ZoomableImage({
  src,
  alt = "",
  className,
  imgClassName,
  images,
  index = 0,
}: ZoomableImageProps) {
  const [open, setOpen] = useState(false);
  const gallery = images?.length ? images : [src];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn("cursor-zoom-in overflow-hidden", className)}
        aria-label="放大查看图片"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} loading="lazy" decoding="async" className={imgClassName} />
      </button>
      <ImageLightbox
        open={open}
        index={index}
        images={gallery}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

interface ZoomableImageGalleryProps {
  images: string[];
  className?: string;
  itemClassName?: string;
  imgClassName?: string;
}

export function ZoomableImageGallery({
  images,
  className,
  itemClassName,
  imgClassName,
}: ZoomableImageGalleryProps) {
  const [index, setIndex] = useState(-1);

  if (images.length === 0) return null;

  return (
    <>
      <div className={cn("flex flex-wrap gap-2", className)}>
        {images.map((url, imageIndex) => (
          <button
            key={url}
            type="button"
            onClick={() => setIndex(imageIndex)}
            className={cn("cursor-zoom-in overflow-hidden", itemClassName)}
            aria-label="放大查看图片"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="" loading="lazy" decoding="async" className={imgClassName} />
          </button>
        ))}
      </div>
      <ImageLightbox
        open={index >= 0}
        index={Math.max(index, 0)}
        images={images}
        onClose={() => setIndex(-1)}
      />
    </>
  );
}
