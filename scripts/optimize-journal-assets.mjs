/** Rebuild the web derivatives from the archived originals. Bump the directory
 * version and its references before changing any published immutable file. */
import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';

const output = 'public/optimized/v1';
await mkdir(output, { recursive: true });
const assets = [
  ['textures/paper-texture.webp', 'paper', [900], 84],
  ['textures/riverside-film.webp', 'riverside', [720], 86],
  ['objects/handbook-cover-v2.png', 'handbook', [460, 920], 88],
  // All three layers and the lighting masks must share the same canvas.
  ['objects/backpack-photo-v2.png', 'bag-back', [800, 1359], 87],
  ['objects/backpack-photo-mid.png', 'bag-mid', [800, 1359], 87],
  ['objects/backpack-photo-front.png', 'bag-front', [800, 1359], 87],
  ['objects/wind-photo-v3.png', 'wind', [240, 480], 90],
  ['objects/solar-direction-v1.png', 'direction', [240, 480], 90],
  ['objects/light-meter-v2.png', 'light', [240, 480], 90],
];
for (const [source, name, widths, quality] of assets) {
  for (const width of widths) {
    const path = `${output}/${name}-${width}.webp`;
    const { size } = await sharp(`public/${source}`).resize({ width })
      .webp({ quality, alphaQuality: 100, effort: 6, smartSubsample: true }).toFile(path);
    console.log(path, size);
  }
}
