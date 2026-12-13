export const miragePlasterSize = 512;
export const miragePlasterMetres = 1.68;

function lattice(x, y, columns, rows, salt) {
  let value = Math.imul(x % columns, 374761393) ^ Math.imul(y % rows, 668265263) ^ salt;
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

// Periodic noise makes the mineral grain continuous across a repeat. Separate
// horizontal and vertical periods give the trowel marks a direction.
function sample(x, y, columns, rows, salt) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const sx = x - ix, sy = y - iy;
  const u = sx * sx * (3 - 2 * sx), v = sy * sy * (3 - 2 * sy);
  const a = lattice(ix, iy, columns, rows, salt), b = lattice(ix+1, iy, columns, rows, salt);
  const c = lattice(ix, iy+1, columns, rows, salt), d = lattice(ix+1, iy+1, columns, rows, salt);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

export function createMiragePlaster() {
  const size = miragePlasterSize;
  const raster = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const broad = sample(u * 7, v * 9, 7, 9, 514);
      const flow = sample(u * 13, v * 44 + broad * 1.6, 13, 44, 799);
      const grains = sample(u * 96, v * 96, 96, 96, 1301);
      const pores = sample(u * 172, v * 181, 172, 181, 2099);
      const abrasion = sample(u * 42, v * 49, 42, 49, 3557);
      const pits = Math.max(0, pores - .70) * (.45 + .55 * abrasion);
      raster[y * size + x] = Math.round(136 + (broad - .5) * 23 + (flow - .5) * 37
        + (grains - .5) * 33 + (abrasion - .5) * 17 - pits * 138);
    }
  }
  return raster;
}
