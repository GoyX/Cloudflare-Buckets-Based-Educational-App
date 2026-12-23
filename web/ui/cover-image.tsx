"use client";
import { useEffect, useRef, useState } from "react";

/** A cover that cannot be loaded gives way to the book behind it. */
export function CoverImage({ src, srcSet, sizes, first }: { src: string; srcSet?: string; sizes?: string; first?: boolean }) {
  const [broken, setBroken] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  // It may have failed before this code was there to hear about it.
  useEffect(() => { if (image.current?.complete && !image.current.naturalWidth) setBroken(true); }, []);
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={image} src={src} srcSet={srcSet} sizes={sizes} alt="" loading={first ? undefined : "lazy"} fetchPriority={first ? "high" : undefined} decoding="async" className={broken ? "is-broken" : undefined} onError={() => setBroken(true)} />;
}
