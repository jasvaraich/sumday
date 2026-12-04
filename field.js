/**
 * The field: the colour the glass is over.
 *
 * A day theme cut from glass has no colour of its own — it shows whatever sits
 * behind it. On a phone that would be the wallpaper, which no browser can read,
 * so the Data page asks for the picture once and this turns it into the four
 * colours the stylesheet paints the field with: a base and three tints.
 *
 * Nothing here touches the DOM. It takes the pixels of a canvas and answers in
 * hex, so it can be checked in Node as well as in the page.
 */

/** Anyway, no web API exposes the wallpaper, so a picture the person picks is
 *  the only honest source. See `sampleField`. */

/** Far enough apart that three tints read as three, not one smudged colour. */
const SEPARATION = 64;

/** The band every tint is fitted into: light enough that ink stays readable on
 *  top of it, whatever the picture was. Saturation is capped for the same
 *  reason — a neon wallpaper must not become a neon page. */
const TINT_LIGHTNESS = [0.88, 0.94];
const TINT_SATURATION = [0.06, 0.4];

/** The base sits under the tints, so it is nearly white. */
const BASE_LIGHTNESS = 0.965;
const BASE_SATURATION = [0.03, 0.22];

/**
 * The four colours a field is made of.
 * @param {Uint8ClampedArray} pixels RGBA, as `getImageData` gives them.
 * @returns {{base: string, a: string, b: string, c: string}|null}
 */
export function sampleField(pixels) {
  if (!pixels || pixels.length < 4) return null;

  const clusters = cluster(pixels);
  if (clusters.length === 0) return null;

  const chosen = pickApart(clusters, 3);
  const tints = chosen.map((cluster) => fit(cluster.rgb, TINT_LIGHTNESS, TINT_SATURATION));

  // A picture of one colour yields one tint; the field still wants three, and
  // three of the same colour is what a flat wallpaper should give.
  while (tints.length < 3) {
    tints.push(tints[tints.length - 1] || fit({ r: 250, g: 248, b: 242 }, TINT_LIGHTNESS, TINT_SATURATION));
  }

  return {
    base: fit(clusters[0].rgb, [BASE_LIGHTNESS, BASE_LIGHTNESS], BASE_SATURATION),
    a: tints[0],
    b: tints[1],
    c: tints[2],
  };
}

/** Every colour in the picture, grouped coarsely and counted, most used first. */
function cluster(pixels) {
  const buckets = new Map();

  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 8) continue;

    const key = ((pixels[i] >> 4) << 8) | ((pixels[i + 1] >> 4) << 4) | (pixels[i + 2] >> 4);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += pixels[i];
      bucket.g += pixels[i + 1];
      bucket.b += pixels[i + 2];
      bucket.n += 1;
    } else {
      buckets.set(key, { r: pixels[i], g: pixels[i + 1], b: pixels[i + 2], n: 1 });
    }
  }

  return [...buckets.values()]
    .map((bucket) => ({
      rgb: { r: bucket.r / bucket.n, g: bucket.g / bucket.n, b: bucket.b / bucket.n },
      count: bucket.n,
    }))
    .sort((one, other) => other.count - one.count);
}

/** The most used colours that are far enough apart to be told apart. */
function pickApart(clusters, wanted) {
  const chosen = [];
  for (const cluster of clusters) {
    if (chosen.every((other) => distance(cluster.rgb, other.rgb) >= SEPARATION)) chosen.push(cluster);
    if (chosen.length === wanted) break;
  }
  return chosen;
}

function distance(one, other) {
  const dr = one.r - other.r;
  const dg = one.g - other.g;
  const db = one.b - other.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** Keep the picture's hue, move its lightness and saturation into the band. */
function fit(rgb, [minLightness, maxLightness], [minSaturation, maxSaturation]) {
  const { h, s, l } = toHsl(rgb);
  const lightness = Math.min(maxLightness, Math.max(minLightness, l));
  const saturation = s < 0.02 ? 0 : Math.min(maxSaturation, Math.max(minSaturation, s));
  return toHex(h, saturation, lightness);
}

function toHsl({ r, g, b }) {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const l = (max + min) / 2;
  const spread = max - min;

  if (spread === 0) return { h: 0, s: 0, l };

  const s = spread / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === red) h = 60 * (((green - blue) / spread) % 6);
  else if (max === green) h = 60 * ((blue - red) / spread + 2);
  else h = 60 * ((red - green) / spread + 4);
  if (h < 0) h += 360;

  return { h, s, l };
}

function toHex(h, s, l) {
  const channel = (n) => {
    const k = (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(Math.min(1, Math.max(0, value)) * 255);
  };

  return `#${[channel(0), channel(8), channel(4)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
}
