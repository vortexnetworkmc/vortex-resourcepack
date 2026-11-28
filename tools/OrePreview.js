'use strict';
/*
 * The preview sheet of tools/OrePackGen.js: every ore drop icon at 1x / 2x / 4x on an inventory slot, next to the icons of
 * older pack roots (for a before / after), the animation of the top tiers frame by frame, and hotbars at GUI scale 2 and 3.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {Image} = require('./SetPreview.js');
const {hex} = require('./OrePackGen.js');

/** PNG (8-bit RGBA / RGB / palette) to RGBA. */
function decode(buf) {
   let pos = 8, w = 0, h = 0, bd = 0, ct = 0, plte = null, trns = null;
   const idat = [];
   while (pos < buf.length) {
      const len = buf.readUInt32BE(pos), t = buf.toString('ascii', pos + 4, pos + 8), d = buf.subarray(pos + 8, pos + 8 + len);
      if (t === 'IHDR') {
         w = d.readUInt32BE(0);
         h = d.readUInt32BE(4);
         bd = d[8];
         ct = d[9];
      } else if (t === 'IDAT') {
         idat.push(d);
      } else if (t === 'PLTE') {
         plte = d;
      } else if (t === 'tRNS') {
         trns = d;
      }

      pos += 12 + len;
   }

   if (bd !== 8) {
      throw new Error('bit depth ' + bd);
   }

   const bpp = {6: 4, 2: 3, 3: 1}[ct], stride = w * bpp;
   const raw = zlib.inflateSync(Buffer.concat(idat)), out = new Uint8Array(w * h * 4);
   let prev = new Uint8Array(stride), cur = new Uint8Array(stride);
   for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)];
      for (let i = 0; i < stride; i++) {
         const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
         let v = raw[y * (stride + 1) + 1 + i];
         if (f === 1) {
            v += a;
         } else if (f === 2) {
            v += b;
         } else if (f === 3) {
            v += (a + b) >> 1;
         } else if (f === 4) {
            const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
            v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
         }

         cur[i] = v & 255;
      }

      for (let x = 0; x < w; x++) {
         const px = ct === 6 ? [cur[x * 4], cur[x * 4 + 1], cur[x * 4 + 2], cur[x * 4 + 3]] : ct === 2 ? [cur[x * 3], cur[x * 3 + 1], cur[x * 3 + 2], 255] :
            [plte[cur[x] * 3], plte[cur[x] * 3 + 1], plte[cur[x] * 3 + 2], trns && cur[x] < trns.length ? trns[cur[x]] : 255];
         out.set(px, (y * w + x) * 4);
      }

      [prev, cur] = [cur, prev];
   }

   return {w, h, data: out};
}

/** Draws frame f of a 16 x 16N icon at (x, y), each pixel s x s. */
function icon(img, data, x, y, s, f = 0) {
   for (let i = 0; i < 256; i++) {
      const k = (f * 256 + i) * 4;
      if (data[k + 3] > 0) {
         img.fill(x + (i % 16) * s, y + (i >> 4) * s, s, s, [data[k], data[k + 1], data[k + 2]], data[k + 3] / 255);
      }
   }
}

/** An inventory slot (MC style bevel) around an n x n area at (x, y). */
function slot(img, x, y, n, b = 2) {
   img.fill(x, y, n + 2 * b, n + 2 * b, [139, 139, 139]);
   img.fill(x, y, n + 2 * b, b, [55, 55, 55]);
   img.fill(x, y, b, n + 2 * b, [55, 55, 55]);
   img.fill(x, y + n + b, n + 2 * b, b, [255, 255, 255]);
   img.fill(x + n + b, y, b, n + 2 * b, [255, 255, 255]);
}

function preview(ores, out, olderRoots) {
   const older = olderRoots.map(r => ({root: r, label: /backup/i.test(r) ? 'BEFORE (TRIANGLES)' : 'CURRENT'}));
   const versions = [...older.map(v => ({label: v.label, get: o => {
      const f = path.join(v.root, 'assets/vortex/textures/item/ore', o.id + '.png');
      return fs.existsSync(f) ? decode(fs.readFileSync(f)).data : null;
   }})), {label: 'NEW', get: o => o.frames}];
   const PAD = 20, ROW = 84, VW = 16 + 4 + 32 + 4 + 64 + 4 + 3 * 8;
   const animW = 6 * 72;
   const W = PAD * 2 + 150 + versions.length * (VW + 24) + animW;
   const H = 96 + ores.length * ROW + 30 + 2 * (14 + versions.length * 76 + 10);
   const img = new Image(W, H, [16, 15, 22]);
   img.text('VORTEX SKYBLOCK - ORE DROP ICONS', PAD, 18, 3, [236, 232, 246]);
   img.text('1X / 2X / 4X ON AN INVENTORY SLOT. TIERS 7-10 ANIMATE (A SLOW GLINT, THEIR OWN LIGHT, SPARKLES): FRAMES ON THE RIGHT.', PAD, 50, 1,
      [160, 155, 180]);
   const vx = i => PAD + 150 + i * (VW + 24);
   versions.forEach((v, i) => img.text(v.label, vx(i), 76, 1, i === versions.length - 1 ? [230, 225, 245] : [150, 145, 170]));
   const ax = vx(versions.length);
   img.text('NEW, ANIMATED (4X, ACROSS ONE CYCLE)', ax, 76, 1, [150, 145, 170]);
   ores.forEach((o, r) => {
      const y = 90 + r * ROW;
      img.fill(0, y, W, ROW - 4, r % 2 ? [20, 19, 27] : [24, 23, 32]);
      img.text(o.id.toUpperCase(), PAD, y + 26, 2, hex(o.pal[5]));
      img.text('TIER ' + o.tier, PAD, y + 48, 1, [165, 160, 185]);
      versions.forEach((v, i) => {
         const d = v.get(o);
         let x = vx(i);
         for (const s of [1, 2, 4]) {
            const n = 16 * s;
            slot(img, x, y + 6 + (64 - n) / 2, n);
            if (d) {
               icon(img, d, x + 2, y + 8 + (64 - n) / 2, s, v.label === 'NEW' && o.anim ? 2 : 0);
            }

            x += n + 12;
         }
      });
      if (o.anim) {
         for (let k = 0; k < 6; k++) {
            slot(img, ax + k * 72, y + 6, 64);
            icon(img, o.frames, ax + k * 72 + 2, y + 8, 4, Math.round(k * o.anim.frames / 6));
         }
      }
   });

   // hotbars: every version at GUI scale 2 and 3 (an item is 16 x scale, a slot 20 x scale)
   let hy = 96 + ores.length * ROW + 20;
   [2, 3].forEach(sc => {
      img.text('HOTBAR AT GUI SCALE ' + sc, PAD, hy, 1, [170, 165, 190]);
      hy += 14;
      versions.forEach(v => {
         const sz = 20 * sc, bx = PAD + 150;
         img.text(v.label, PAD, hy + sz / 2 - 3, 1, [150, 145, 170]);
         img.fill(bx - sc, hy - sc, ores.length * sz + 2 * sc, sz + 2 * sc, [16, 16, 16]);
         ores.forEach((o, k) => {
            img.fill(bx + k * sz, hy, sz, sz, [70, 70, 76]);
            img.fill(bx + k * sz + sc, hy + sc, sz - 2 * sc, sz - 2 * sc, [40, 40, 46]);
            const d = v.get(o);
            if (d) {
               icon(img, d, bx + k * sz + 2 * sc, hy + 2 * sc, sc, v.label === 'NEW' && o.anim ? 2 : 0);
            }
         });
         hy += sz + 16;
      });
      hy += 10;
   });
   fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
   fs.writeFileSync(out, img.png());
}

module.exports = {preview, decode};
