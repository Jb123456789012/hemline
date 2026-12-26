import type { ComponentProps } from "react";

const ignore = () => {};

/**
 * An image that shows up as soon as it's loaded, without holding anything else back. React keeps the old page on
 * screen for up to 0.8 seconds until the images of the next one are in, except for images with their own onLoad.
 */
export function Picture({ alt, ...props }: ComponentProps<"img"> & { alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img onLoad={ignore} alt={alt} {...props} />;
}
