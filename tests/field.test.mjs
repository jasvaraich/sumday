/**
 * Node test for the field's colour maths — no browser needed:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { sampleField } from '../field.js';

/** A picture made of one flat colour, as getImageData hands it over. */
function flat(r, g, b, count = 64) {
  const pixels = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    pixels[i * 4] = r;
    pixels[i * 4 + 1] = g;
    pixels[i * 4 + 2] = b;
    pixels[i * 4 + 3] = 255;
  }
  return pixels;
}

/** A picture in two halves, each its own colour. */
function halves(first, second, count = 32) {
  return new Uint8ClampedArray([...flat(...first, count), ...flat(...second, count)]);
}

const HEX = /^#[0-9a-f]{6}$/i;

function channels(hex) {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
}

/** Perceived lightness, roughly: enough to assert "light enough for black ink". */
function lightness(hex) {
  const [r, g, b] = channels(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function hue(hex) {
  const [r, g, b] = channels(hex).map((value) => value / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return -1;

  const spread = max - min;
  if (max === r) return (60 * ((g - b) / spread) + 360) % 360;
  if (max === g) return 60 * ((b - r) / spread + 2);
  return 60 * ((r - g) / spread + 4);
}

test('a picture answers with four colours', () => {
  const field = sampleField(flat(40, 90, 200));
  assert.ok(field, 'no field came back');
  for (const colour of [field.base, field.a, field.b, field.c]) {
    assert.match(colour, HEX);
  }
});

test('every colour is light enough for dark ink to sit on it', () => {
  // A dark wallpaper is the hard case: the field must still be a light surface.
  const field = sampleField(flat(12, 12, 40));
  for (const colour of [field.base, field.a, field.b, field.c]) {
    assert.ok(lightness(colour) > 0.82, `${colour} is too dark`);
  }
});

test('the base is lighter than the tints it sits under', () => {
  const field = sampleField(flat(40, 90, 200));
  assert.ok(lightness(field.base) >= lightness(field.a));
});

test('two well-separated colours give two different tints', () => {
  const field = sampleField(halves([30, 80, 200], [200, 120, 30]));
  assert.notEqual(field.a, field.b);
});

test('the picture’s hue survives the fitting', () => {
  const field = sampleField(flat(40, 90, 200));
  const blue = hue(field.a);
  assert.ok(blue > 190 && blue < 250, `expected a blue, got hue ${blue}`);
});

test('a white picture stays grey instead of inventing a hue', () => {
  const field = sampleField(flat(255, 255, 255));
  for (const colour of [field.a, field.b, field.c]) {
    const [r, g, b] = channels(colour);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    assert.ok(spread <= 12, `${colour} has a tint it should not have`);
  }
});

test('transparent pixels are ignored', () => {
  const pixels = new Uint8ClampedArray([200, 30, 30, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const field = sampleField(pixels);
  assert.ok(field);
  assert.match(field.base, HEX);
});

test('an empty picture has no field', () => {
  assert.equal(sampleField(new Uint8ClampedArray(0)), null);
  assert.equal(sampleField(null), null);
});
