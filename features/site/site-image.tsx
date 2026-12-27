import images from "./site-images.json";

export type SiteImageName = keyof typeof images;

/**
 * A picture of the site in the size the screen needs: the browser picks among the files made by
 * tools/site-images.mjs. [sizes] says how wide it is on the page. Static files, so nothing passes through
 * the server's image optimizer.
 */
export function SiteImage({ name, sizes, alt, first = false }: {
  name: SiteImageName;
  sizes: string;
  alt: string;
  /** On screen as soon as the page opens: not lazy, and ahead of the others. */
  first?: boolean;
}) {
  const { width, height, smaller } = images[name];
  const files = [...smaller.map(size => `/site/${name}-${size}.webp ${size}w`), `/site/${name}.webp ${width}w`];
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the sizes are ready files, no optimizer needed
    <img src={`/site/${name}.webp`} srcSet={files.join(", ")} sizes={sizes} width={width} height={height} alt={alt}
      decoding="async" {...(first ? { fetchPriority: "high" as const } : { loading: "lazy" as const })} />
  );
}
