// The smaller copies of the site's pictures, for phones: public/site/<name>-<width>.webp.
// Run again after changing a picture of public/site: node tools/site-images.mjs
// sharp comes with Next.js; no dependency of our own.
import { readFileSync } from "node:fs";
import sharp from "sharp";

const images = JSON.parse(readFileSync(new URL("../features/site/site-images.json", import.meta.url), "utf8"));
const folder = new URL("../public/site/", import.meta.url).pathname;

await Promise.all(Object.entries(images).flatMap(([name, { width, height, smaller }]) => smaller.map(async size => {
  const picture = sharp(`${folder}${name}.webp`);
  const real = await picture.metadata();
  if (real.width !== width || real.height !== height)
    throw new Error(`${name}.webp mede ${real.width}x${real.height}; atualize features/site/site-images.json.`);
  await picture.resize(size).webp({ quality: 82, effort: 6 }).toFile(`${folder}${name}-${size}.webp`);
})));
