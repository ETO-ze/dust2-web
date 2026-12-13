// Original crate finishes for Mirage's performance atlas. The frame, folds,
// board joints and fasteners are painted here and share the existing faces.
export function paintMirageCrates(ctx, side, tag) {
  if ((tag < 104 || tag > 107) && tag !== 118) return false;
  ctx.save();
  ctx.scale(side / 512, side / 512);
  let seed = 9023 + tag * 911;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  const rectangle = (x, y, width, height, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, width, height);
  };
  function gradient(x1, y1, x2, y2, colors) {
    const ramp = ctx.createLinearGradient(x1, y1, x2, y2);
    colors.forEach((color, i) => ramp.addColorStop(i / (colors.length - 1), color));
    return ramp;
  }
  function stroke(x1, y1, x2, y2, width, color) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  function circle(x, y, radius, color) {
    ctx.beginPath();
    ctx.fillStyle = color;
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
  }
  function rivet(x, y, radius = 4) {
    circle(x, y, radius + 1, '#262925a0');
    circle(x, y, radius, '#8b8a74');
    circle(x - .7, y - .9, radius * .62, '#c6c2a9');
    stroke(x - radius * .52, y + .8, x + radius * .48, y - .75, 1.2, '#424638bb');
  }
  function grain(x, y, width, height, count, weathered = false) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
    for (let i = 0; i < count; i++) {
      const u = x + random() * (width + 142) - 110;
      const v = y + random() * height;
      const end = u + random() * 134 + 16;
      const line = random() < .55 ? '#48302225' : '#ffe2a93c';
      stroke(u, v, end, v + (random() - .5) * 4, .6 + random() * 2.1, line);
    }
    if (weathered) {
      for (let i = 0; i < 14; i++) {
        const u = x + random() * width;
        const v = y + random() * height;
        stroke(u, v, u + random() * 66, v + random() * 4, 1 + random() * 2, '#a4937533');
      }
    }
    ctx.restore();
  }
  const wear = (color, count, limit) => {
    for (let i = 0; i < count; i++) {
      rectangle(random() * 512, random() * 512, .55 + random() * limit,
        .65 + random() * limit, color);
    }
  };
  if (tag === 104) {
    // Honey-coloured boards, corner braces and recessed nails.
    const boards = ['#a48d77', '#b3a088', '#a78f73', '#ae967d',
      '#b4a389', '#a78e71', '#ae9a7e', '#a18a73'];
    for (let i = 0; i < boards.length; i++) {
      const y = i * 64;
      rectangle(0, y, 512, 64, gradient(0, y, 0, y + 64, [boards[i], boards[i], '#938069']));
      grain(0, y, 512, 64, 45, true);
      rectangle(0, y, 512, 2.7, '#5a432ec7');
      rectangle(0, y + 3, 512, 1.4, '#ffe3b2a1');
    }
    for (const x of [10, 472]) {
      rectangle(x - 4, 0, 38, 512, '#47342369');
      rectangle(x, 0, 29, 512, gradient(x, 0, x + 29, 0, ['#baa486', '#aa947b', '#806e5b']));
      rectangle(x + 2, 0, 2, 512, '#dfbc86ba');
      for (let y = 20; y < 510; y += 64) rivet(x + 14, y, 3.1);
    }
    rectangle(0, 0, 512, 512, gradient(0, 0, 0, 512, ['#f6dfaf10', '#72543700', '#49352036']));
  }
  if (tag === 105) {
    // A painted zinc pallet with a narrow safety lip. Preserve the centre
    // as legible metal rather than painting warning stripes over every face.
    rectangle(0, 0, 512, 512, gradient(0, 0, 0, 512, ['#777970', '#626961', '#5d655e', '#787a6e']));
    for (const x of [84, 252, 420]) {
      rectangle(x - 19, 0, 37, 512, gradient(x - 19, 0, x + 18, 0,
        ['#444d49', '#777d73', '#858880', '#6e746c', '#555b52']));
    }
    for (const line of [18, 480]) {
      rectangle(0, line - 4, 512, 25, '#363c34ad');
      rectangle(0, line, 512, 16, '#c1a05e');
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, line, 512, 16);
      ctx.clip();
      for (let x = -28; x < 544; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, line);
        ctx.lineTo(x + 26, line);
        ctx.lineTo(x + 11, line + 16);
        ctx.lineTo(x - 15, line + 16);
        ctx.fillStyle = '#565345';
        ctx.fill();
      }
      ctx.restore();
    }
    for (const y of [53, 454]) for (const x of [27, 147, 365, 485]) rivet(x, y, 3.6);
    wear('#c8bc8430', 150, 3.3);
    wear('#232a2345', 115, 2.6);
  }
  if (tag === 106) {
    // Woven blue-green canvas with a stitched fold and occasional tie holes.
    rectangle(0, 0, 512, 512, gradient(0, 0, 512, 0,
      ['#607565', '#708474', '#596f64', '#6b8070', '#607565']));
    for (let i = 0; i < 310; i++) {
      const x = random() * 512;
      const color = random() > .37 ? '#253f3524' : '#bdc8a62f';
      stroke(x, 0, x + (random() - .5) * 11, 512, 1 + random() * 7, color);
    }
    for (const y of [24, 462]) {
      rectangle(0, y - 2, 512, 26, '#354d43aa');
      rectangle(0, y, 512, 17, gradient(0, y, 0, y + 17, ['#859478', '#647960', '#4d6657']));
      for (let x = 0; x < 512; x += 13) rectangle(x, y + 4.2, 6, 1.6, '#d3c8a37f');
      for (const x of [50, 206, 306, 462]) {
        circle(x, y + 12, 4.4, '#a2986b');
        circle(x, y + 12, 2.1, '#2a4039');
      }
    }
    wear('#d5d6b529', 190, 2.4);
  }
  if (tag === 107) {
    // Pallet slats with grey weathering and broad shadows between boards.
    rectangle(0, 0, 512, 512, '#796954');
    const slats = ['#99836a', '#a4977b', '#968570', '#a79171', '#98846b', '#a09277'];
    for (let i = 0; i < slats.length; i++) {
      const y = i * (512 / slats.length);
      rectangle(0, y, 512, 86, gradient(0, y, 0, y + 86, [slats[i], slats[i], '#7c6b56']));
      grain(0, y, 512, 83, 46, true);
      rectangle(0, y, 512, 3.3, '#4b4035');
      rectangle(0, y + 4, 512, 2.1, '#bea27f9e');
      for (const x of [21, 255, 492]) {
        rivet(x, y + 17, 2.6);
        rivet(x, y + 67, 2.6);
      }
    }
  }
  if (tag === 118) {
    // Muted olive lacquer and one soft identification band on the rack
    // contents. Broad shading keeps the narrow pieces readable in motion.
    rectangle(0, 0, 512, 512, gradient(0, 0, 512, 0,
      ['#817e6e', '#989282', '#7b796b', '#8d8a78', '#817e6e']));
    rectangle(0, 87, 512, 47, gradient(0, 87, 0, 134,
      ['#9d936e00', '#a59a73d1', '#a69b74dd', '#9a8d6400']));
    rectangle(0, 440, 512, 32, gradient(0, 440, 0, 472,
      ['#504e4300', '#504e4350', '#bfb59940', '#a39a8100']));
    wear('#ccc19d24', 78, 4);
    wear('#494e4539', 63, 3.1);
  }
  ctx.restore();
  return true;
}
