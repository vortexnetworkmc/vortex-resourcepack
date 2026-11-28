'use strict';
/*
 * The preview sheet of tools/OrePackGen.js, drawn with the software renderer of tools/SetPreview.js: per ore the old and
 * new node in 3D, the mined-out node, the node set into a dark mine wall of its zone's rock (with the glowing layer at
 * full brightness, as light_emission draws it), the texture flat, and the old and new drop icons.
 * Vanilla rock for the walls is read from a vanilla assets/minecraft folder when one is given (preview only, nothing of it
 * goes into the pack); without it the walls use the ore's own rock.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {M4, faceGeom, unit, sub, add} = require('./SetPackGen.js');
const {Image, Target, draw, blit, LIGHT_WORLD} = require('./SetPreview.js');
const {ROCKS, hex} = require('./OrePackGen.js');

/** PNG decoder for any 8-bit (or lower, palette) PNG, to RGBA. */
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

   const ch = {6: 4, 2: 3, 3: 1, 0: 1, 4: 2}[ct], bpp = Math.max(1, ch * bd / 8), stride = Math.ceil(w * ch * bd / 8);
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
         let px;
         if (ct === 6) {
            px = [cur[x * 4], cur[x * 4 + 1], cur[x * 4 + 2], cur[x * 4 + 3]];
         } else if (ct === 2) {
            px = [cur[x * 3], cur[x * 3 + 1], cur[x * 3 + 2], 255];
         } else if (ct === 3) {
            const ix = bd === 8 ? cur[x] : (cur[Math.floor(x * bd / 8)] >> (8 - bd - (x * bd) % 8)) & ((1 << bd) - 1);
            px = [plte[ix * 3], plte[ix * 3 + 1], plte[ix * 3 + 2], trns && ix < trns.length ? trns[ix] : 255];
         } else if (ct === 0) {
            const g = bd === 8 ? cur[x] : ((cur[Math.floor(x * bd / 8)] >> (8 - bd - (x * bd) % 8)) & ((1 << bd) - 1)) * (255 / ((1 << bd) - 1));
            px = [g, g, g, 255];
         } else {
            px = [cur[x * 2], cur[x * 2], cur[x * 2], cur[x * 2 + 1]];
         }

         out.set(px, (y * w + x) * 4);
      }

      [prev, cur] = [cur, prev];
   }

   return {w, h, data: out};
}

const tex16 = (data) => ({w: 16, h: 16, data});

/** The six faces of a cube (model units from..to) through M, texture tex (frame f), as cube_all maps them. */
function cubeQuads(M, from, to, tex, frame, emissive, light) {
   const el = {from, to};
   return ['north', 'south', 'west', 'east', 'up', 'down'].map(dir => {
      const gm = faceGeom(el, dir);
      const p = [[0, 0], [gm.W, 0], [gm.W, gm.H], [0, gm.H]].map(([s, t]) => M4.ap(M, gm.pos(s, t)));
      const cl = gm.pos(gm.W / 2, gm.H / 2), c = M4.ap(M, cl);
      return {p, uv: [[0, 0], [1, 0], [1, 1], [0, 1]], ub: [0, 0, 1, 1], c, n: unit(sub(M4.ap(M, add(cl, gm.n)), c)), tex,
         frame: frame || 0, emissive: !!emissive, light};
   });
}

/** A node: the base cube and, for the glowing ores, the shell. M maps model units (0..16) to the world. */
function nodeQuads(M, base, glow, frame, light) {
   const q = cubeQuads(M, [0, 0, 0], [16, 16, 16], base, 0, false, light);
   if (glow) {
      q.push(...cubeQuads(M, [-0.01, -0.01, -0.01], [16.01, 16.01, 16.01], glow, frame, true, light));
   }

   return q;
}

function rockOnly(o) {
   const R = ROCKS[o.rock], d = new Uint8Array(1024);
   const tones = require('./OrePackGen.js').rockTonesFor(o);
   for (let i = 0; i < 256; i++) {
      d.set([...hex(R.tones[tones[i]]), 255], i * 4);
   }

   return tex16(d);
}

const WALL = {
   amethyst: ['deepslate', 'tuff'], topaz: ['tuff', 'dripstone_block'], jade: ['calcite', 'mossy_cobblestone'],
   sapphire: ['deepslate', 'packed_ice'], ruby: ['blackstone', 'basalt_side'], onyx: ['andesite', 'tuff'],
   moonstone: ['cobbled_deepslate', 'deepslate'], sunstone: ['blackstone', 'basalt_side'], voidstone: ['obsidian', 'crying_obsidian'],
   starfall: ['obsidian', 'blackstone'],
};

function preview(ores, out, oldRoot, vanillaRoot) {
   const PAD = 20, ROW = 150, GAP = 8;
   const cols = [
      {w: 150, label: ''}, {w: 140, label: 'BEFORE'}, {w: 140, label: 'NEW'}, {w: 140, label: 'MINED OUT'},
      {w: 560, label: 'IN A MINE (ZONE ROCK AROUND IT)'}, {w: 120, label: 'TEXTURE'}, {w: 120, label: 'DROP BEFORE'}, {w: 120, label: 'DROP NEW'},
   ];
   const W = PAD * 2 + cols.reduce((s, c) => s + c.w + GAP, 0) - GAP;
   const H = 96 + ores.length * (ROW + GAP);
   const img = new Image(W, H, [14, 13, 19]);
   img.text('VORTEX SKYBLOCK - CUSTOM ORES, REDRAWN', PAD, 18, 3, [236, 232, 246]);
   img.text('TIER 1 AMETHYST .. TIER 10 STARFALL. 16X16 LIKE VANILLA. TIERS 7-10 GLOW (LIGHT EMISSION) AND ANIMATE.', PAD, 50, 1, [160, 155, 180]);
   let cx = PAD;
   const colX = cols.map(c => {
      const x = cx;
      cx += c.w + GAP;
      return x;
   });
   cols.forEach((c, i) => img.text(c.label, colX[i] + 2, 76, 1, [175, 170, 195]));
   const load = (root, rel) => {
      const f = path.join(root, rel);
      return fs.existsSync(f) ? decode(fs.readFileSync(f)) : null;
   };

   ores.forEach((o, r) => {
      const y = 90 + r * (ROW + GAP);
      const a3 = hex(o.pal[3]), accent = a3[0] + a3[1] + a3[2] < 240 ? [205, 205, 215] : a3;
      img.fill(0, y - 2, W, ROW + 4, [20, 19, 27]);
      img.text(o.id.toUpperCase(), PAD, y + 50, 2, accent);
      img.text('TIER ' + o.tier, PAD, y + 72, 1, [170, 165, 190]);
      img.text(o.glow ? 'GLOWS, ANIMATED' : '', PAD, y + 86, 1, [170, 165, 190]);
      const base = tex16(o.tex), glow = o.glow ? {w: 16, h: 16, data: o.glowTex} : null;
      const iso = M4.chain(M4.Rx(28), M4.Ry(-38), M4.S(1 / 16), M4.T(-8, -8, -8));
      const cube = (quads, x) => {
         img.card(x, y, 140, ROW, [28, 27, 36], accent, 0.18);
         const T = new Target(140, ROW, 3);
         draw(T, quads, {view: M4.id(), scale: 70, cx: 70, cy: ROW / 2, light: LIGHT_WORLD});
         blit(img, T, x, y);
      };
      // before
      const old = oldRoot ? load(oldRoot, 'assets/vortex/textures/block/ore/' + o.id + '.png') : null;
      if (old) {
         cube(nodeQuads(iso, tex16(old.data), null, 0), colX[1]);
      }

      cube(nodeQuads(iso, base, glow, 2), colX[2]);
      cube(nodeQuads(iso, tex16(o.depleted), null, 0), colX[3]);

      // the mine wall: 8 x 4 blocks of the zone's rock, the floor in front, four live nodes and a mined-out one, dim light
      {
         const x0 = colX[4], ww = cols[4].w;
         const rocks = (WALL[o.id] || []).map(n => vanillaRoot ? load(vanillaRoot, 'textures/block/' + n + '.png') : null).filter(Boolean)
            .map(t => tex16(t.data.subarray(0, 1024)));
         if (!rocks.length) {
            rocks.push(rockOnly(o));
         }

         const nodes = {'3,1': 'live', '6,2': 'live', '8,1': 'live', '5,0': 'live', '10,2': 'live', '2,3': 'live', '7,0': 'dep'};
         const quads = [];
         const lightAt = (bx, by, bz) => {
            const d = Math.hypot(bx - 6.5, by - 2.0, bz - 2.4);
            return Math.max(0.28, Math.min(1, 1.35 - d * 0.2));
         };
         for (let bx = 0; bx < 14; bx++) {
            for (let by = 0; by < 5; by++) {
               const M = M4.chain(M4.T(bx, by, -1), M4.S(1 / 16));
               const k = nodes[bx + ',' + by], l = lightAt(bx + 0.5, by + 0.5, 0);
               if (k === 'live') {
                  quads.push(...nodeQuads(M, base, glow, (bx * 3 + by * 5) % (o.glow ? o.glow.frames : 1), l));
               } else if (k === 'dep') {
                  quads.push(...cubeQuads(M, [0, 0, 0], [16, 16, 16], tex16(o.depleted), 0, false, l));
               } else {
                  quads.push(...cubeQuads(M, [0, 0, 0], [16, 16, 16], rocks[hashi(bx, by) % 7 === 0 ? rocks.length - 1 : 0], 0, false, l));
               }
            }

            for (let bz = 0; bz < 2; bz++) {
               const M = M4.chain(M4.T(bx, -1, bz), M4.S(1 / 16));
               quads.push(...cubeQuads(M, [0, 0, 0], [16, 16, 16], rocks[hashi(bx, bz + 9) % 7 === 0 ? rocks.length - 1 : 0], 0, false, lightAt(bx + 0.5, 0, bz + 0.5)));
            }
         }

         const eye = [6.5, 2.1, 5.2], at = [6.5, 1.55, -1];
         const f = unit(sub(at, eye)), rr = unit([-f[2], 0, f[0]]), u = [rr[1] * f[2] - rr[2] * f[1], rr[2] * f[0] - rr[0] * f[2], rr[0] * f[1] - rr[1] * f[0]];
         const view = [rr[0], rr[1], rr[2], -(rr[0] * eye[0] + rr[1] * eye[1] + rr[2] * eye[2]), u[0], u[1], u[2], -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]),
            -f[0], -f[1], -f[2], f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2], 0, 0, 0, 1];
         img.fill(x0, y, ww, ROW, [8, 8, 12]);
         const T = new Target(ww, ROW, 2);
         draw(T, quads, {view, persp: true, f: (ROW / 2) / Math.tan(15 * Math.PI / 180), cx: ww / 2, cy: ROW / 2, light: LIGHT_WORLD});
         blit(img, T, x0, y);
      }

      // the texture flat (6x), with the glowing ores' layer over it
      {
         const x0 = colX[5] + 12, y0 = y + 27;
         for (let i = 0; i < 256; i++) {
            let c = [o.tex[i * 4], o.tex[i * 4 + 1], o.tex[i * 4 + 2]];
            if (o.glow && o.glowTex[(2 * 256 + i) * 4 + 3]) {
               const k = (2 * 256 + i) * 4;
               c = [o.glowTex[k], o.glowTex[k + 1], o.glowTex[k + 2]];
            }

            img.fill(x0 + (i % 16) * 6, y0 + (i >> 4) * 6, 6, 6, c);
         }
      }

      // drops, 6x on a slot-grey card
      const icon = (data, x, frame) => {
         img.fill(x + 6, y + 21, 108, 108, [139, 139, 139]);
         if (!data) {
            return;
         }

         const off = (frame || 0) * 256;
         for (let i = 0; i < 256; i++) {
            const k = (off + i) * 4;
            if (data[k + 3] > 0) {
               img.fill(x + 12 + (i % 16) * 6, y + 27 + (i >> 4) * 6, 6, 6, [data[k], data[k + 1], data[k + 2]]);
            }
         }
      };
      const oldItem = oldRoot ? load(oldRoot, 'assets/vortex/textures/item/ore/' + o.id + '.png') : null;
      icon(oldItem && oldItem.data, colX[6], 0);
      icon(o.item, colX[7], o.glow ? 2 : 0);
   });
   fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
   fs.writeFileSync(out, img.png());
}

function hashi(a, b) {
   return Math.abs((Math.imul(a + 17, 73856093) ^ Math.imul(b + 5, 19349663)) >>> 0);
}

module.exports = {preview, decode};
