"use client";

import { ZoomableImage } from "@/components/ui/zoomable-image";
import { cn } from "@/lib/utils";

interface FanLayer {
  url: string;
  angle: number;
  z: number;
}

function getFanLayers(urls: string[]): FanLayer[] {
  if (urls.length >= 3) {
    return [
      { url: urls[1], angle: -16, z: 1 },
      { url: urls[2], angle: 16, z: 2 },
      { url: urls[0], angle: 0, z: 3 },
    ];
  }
  if (urls.length === 2) {
    return [
      { url: urls[1], angle: -14, z: 1 },
      { url: urls[0], angle: 10, z: 2 },
    ];
  }
  return [{ url: urls[0], angle: 0, z: 1 }];
}

interface FanImagePreviewProps {
  urls: string[];
  className?: string;
  imgClassName?: string;
}

export function FanImagePreview({ urls, className, imgClassName }: FanImagePreviewProps) {
  const items = urls.filter(Boolean).slice(0, 3);
  if (items.length === 0) return null;

  if (items.length === 1) {
    return (
      <ZoomableImage
        src={items[0]}
        className={cn("overflow-hidden rounded-lg border", className)}
        imgClassName={cn("h-full w-full object-cover", imgClassName)}
      />
    );
  }

  const layers = getFanLayers(items);

  return (
    <div className={cn("relative overflow-visible", className)}>
      {layers.map((layer) => (
        <div
          key={layer.url}
          className="absolute inset-[2px] origin-bottom"
          style={{
            transform: `rotate(${layer.angle}deg)`,
            zIndex: layer.z,
          }}
        >
          <ZoomableImage
            src={layer.url}
            className="h-full w-full overflow-hidden rounded-lg border shadow-sm"
            imgClassName={cn("h-full w-full object-cover", imgClassName)}
          />
        </div>
      ))}
    </div>
  );
}
