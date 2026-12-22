import type { Photo } from "@/shared/data/points/types";
import { PhotoAttribution, PhotoFrame } from "@/frontend/components/photo-frame";

/** An airport's photo on its lounge page, with the full credit underneath. */
export function AirportPhoto({ photo }: { photo: Photo }) {
  return (
    <figure className="min-w-0">
      <PhotoFrame
        photo={photo}
        showCredit={false}
        sizes="(min-width: 1024px) 320px, calc(100vw - 32px)"
        className="aspect-[16/9] rounded-lg sm:max-lg:aspect-[3/1]"
      />
      <figcaption className="mt-2">
        <PhotoAttribution photo={photo} />
      </figcaption>
    </figure>
  );
}
