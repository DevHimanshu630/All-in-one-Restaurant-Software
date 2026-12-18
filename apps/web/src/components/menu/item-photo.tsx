import { UtensilsCrossed } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * An item's photo, or a neutral placeholder when it has none. `src` is a
 * full address. The plain <img> is deliberate: the files are already sized
 * and compressed when they are uploaded, and come from the API or a bucket.
 */
export function ItemPhoto({ src, alt = "", className }: { src?: string | null; alt?: string; className?: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} loading="lazy" decoding="async" className={cn("shrink-0 rounded-control bg-canvas object-cover ring-1 ring-line", className)} />
  ) : (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center rounded-control bg-canvas text-muted/50 ring-1 ring-line", className)}>
      <UtensilsCrossed className="size-2/5" />
    </span>
  );
}
