#!/usr/bin/env node
'use strict';
/*
 * Generates the Rainbow and Vortex sets of the vortex-skyblock pack (gear 1.4: the Starfall raid's two best-in-slot sets,
 * helmet, chestplate, leggings, boots, sword, axe and pickaxe each). Everything is built here from boxes, shapes and
 * palettes; no vanilla model or texture is read or copied.
 *
 * The gear module makes every piece its NETHERITE_* item with the custom_model_data string "vortex:gear/<set>_<piece>" at
 * index 0, and gives the armour the equippable asset "vortex:<set>" (the worn look).
 *
 * Writes:
 *   assets/vortex/models/item/set/<set>_<piece>.json        real 3D models: cuboid elements (some turned 22.5 / 45 degrees),
 *                                                           glowing parts (light_emission), display transforms for the
 *                                                           hands, the inventory, the ground and item frames
 *   assets/vortex/textures/item/set/<set>_<piece>.png       the model's faces packed at 2 px per model unit, every frame
 *                                                           stacked; .png.mcmeta animates it (Rainbow: the colours flow
 *                                                           along the piece with a shimmer, Vortex: pulsing void energy and
 *                                                           a turning swirl)
 *   assets/vortex/equipment/<set>.json                      worn armour: humanoid + humanoid_leggings layers
 *   assets/vortex/textures/entity/equipment/humanoid/<set>.png and humanoid_leggings/<set>.png   64x32
 *   assets/minecraft/items/netherite_<piece>.json           select on custom_model_data (cases already there are kept),
 *                                                           falling back to the vanilla definition (armour: its trims)
 *   the sets' shards: vortex:item/set/<set>_shard, the cases vortex:shard/rainbow on prismarine_shard.json and
 *   vortex:shard/vortex on echo_shard.json (their other cases kept)
 * and, with a second argument, a preview sheet (every model from three angles, the worn sets on a player holding the
 * tools with the pack's third-person transforms, a first-person view, the hotbar at GUI scale 3).
 *
 *     node tools/SetPackGen.js <pack root> [preview.png [tools.png [older pack root]]] [--shards=shards.png]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---- maths and colour --------------------------------------------------------------------------------------------------

const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const frac = v => v - Math.floor(v);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, v) => {
   const t = clamp((v - a) / (b - a));
   return t * t * (3 - 2 * t);
};
const TAU = Math.PI * 2;

function hash(a, b = 0, c = 0, d = 0) {
   let h = Math.imul((a | 0) ^ 0x2545f491, 0x9e3779b1);
   h = Math.imul(h ^ (b | 0) ^ (h >>> 15), 0x85ebca6b);
   h = Math.imul(h ^ (c | 0) ^ (h >>> 13), 0xc2b2ae35);
   h = Math.imul(h ^ (d | 0) ^ (h >>> 16), 0x27d4eb2f);
   h ^= h >>> 15;
   return (h >>> 0) / 4294967296;
}

const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const WHITE = [255, 255, 255];

function ramp(stops, t) {
   t = clamp(t);
   for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) {
         const [p0, c0] = stops[i - 1], [p1, c1] = stops[i];
         return mix(c0, c1, (t - p0) / (p1 - p0 || 1));
      }
   }

   return stops[stops.length - 1][1].slice();
}

const ramps = list => list.map(([p, h]) => [p, hex(h)]);

// ---- the two sets' palettes ----------------------------------------------------------------------------------------

// Rainbow: a prismatic crystal whose colours run along the piece; white-gold fittings; indigo leather.
const SPECTRUM = ['#ff4f86', '#ff8f45', '#ffdf4a', '#5ef0a2', '#3ad6ff', '#5f80ff', '#b763ff'].map(hex);

function spectrum(h) {
   h = frac(h) * SPECTRUM.length;
   const i = Math.floor(h) % SPECTRUM.length, f = h - Math.floor(h);
   return mix(SPECTRUM[i], SPECTRUM[(i + 1) % SPECTRUM.length], lerp(f, f * f * (3 - 2 * f), 0.6));
}

const GOLD = ramps([[0, '#4f3210'], [0.25, '#9c6b24'], [0.5, '#d6a647'], [0.75, '#f5d98c'], [1, '#fffaea']]);
const LEATHER = ramps([[0, '#1f1546'], [0.35, '#3d2d8c'], [0.7, '#6550c8'], [1, '#a492f5']]);

// Vortex: dark netherite (violet-black), void energy.
const NETH = ramps([[0, '#09070c'], [0.25, '#15111a'], [0.5, '#221b29'], [0.72, '#342a3e'], [0.88, '#4d405c'], [1, '#76668c']]);
const VOID = ramps([[0, '#1a0638'], [0.3, '#4a12a6'], [0.58, '#8a3cff'], [0.8, '#c48bff'], [1, '#f6edff']]);

// ---- PNG ---------------------------------------------------------------------------------------------------------------

function encodePng(w, h, rgba) {
   const raw = Buffer.alloc((w * 4 + 1) * h);
   for (let y = 0; y < h; y++) {
      raw[y * (w * 4 + 1)] = 0;
      Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
   }

   const chunk = (type, data) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(zlib.crc32(td) >>> 0);
      return Buffer.concat([len, td, crc]);
   };
   const ihdr = Buffer.alloc(13);
   ihdr.writeUInt32BE(w, 0);
   ihdr.writeUInt32BE(h, 4);
   ihdr[8] = 8;
   ihdr[9] = 6;
   return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(raw, {level: 9})), chunk('IEND', Buffer.alloc(0))]);
}

// ---- 4x4 matrices (row major, column vectors) --------------------------------------------------------------------------

const M4 = {
   id: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
   mul(a, b) {
      const o = new Array(16).fill(0);
      for (let r = 0; r < 4; r++) {
         for (let c = 0; c < 4; c++) {
            let s = 0;
            for (let k = 0; k < 4; k++) {
               s += a[r * 4 + k] * b[k * 4 + c];
            }

            o[r * 4 + c] = s;
         }
      }

      return o;
   },
   chain: (...ms) => ms.reduce((a, b) => M4.mul(a, b)),
   T: (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1],
   S: (x, y = x, z = x) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1],
   Rx(d) {
      const c = Math.cos(d * Math.PI / 180), s = Math.sin(d * Math.PI / 180);
      return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1];
   },
   Ry(d) {
      const c = Math.cos(d * Math.PI / 180), s = Math.sin(d * Math.PI / 180);
      return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
   },
   Rz(d) {
      const c = Math.cos(d * Math.PI / 180), s = Math.sin(d * Math.PI / 180);
      return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
   },
   ap: (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
      m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]],
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => {
   const l = Math.hypot(a[0], a[1], a[2]) || 1;
   return [a[0] / l, a[1] / l, a[2] / l];
};

// ---- model elements ------------------------------------------------------------------------------------------------
// Units are model units (1/16 block), x right, y up, z towards the viewer of the inventory icon. The tools are built
// standing up (grip low, head high, centre x = z = 8); their display transforms lay them on the inventory diagonal.

/** An angle folded into -45..45 (a square turned 90 degrees is the same square); returns [angle, odd quarter turns]. */
function fold(a) {
   let q = 0;
   while (a > 45) {
      a -= 90;
      q++;
   }

   while (a < -45) {
      a += 90;
      q++;
   }

   return [a, q & 1];
}

function mk(from, to, mat, o, ctr) {
   const el = {from, to, mat, ctr: o.ctr || ctr, glow: o.glow || 0, fm: o.fm || null, skip: o.skip || null, R: o.R, tip: o.tip,
      hue: o.hue || 0, noShade: !!o.noShade};
   if (o.r && o.r[1]) {
      el.rot = {axis: o.r[0], angle: o.r[1], origin: o.r[2] || ctr};
   }

   return el;
}

/** A box centred on c. */
const C = (c, size, mat, o = {}) => mk(c.map((v, k) => v - size[k] / 2), c.map((v, k) => v + size[k] / 2), mat, o, c.slice());
/** A box from-to. */
const B = (from, to, mat, o = {}) => mk(from, to, mat, o, from.map((v, k) => (v + to[k]) / 2));

/**
 * A crystal: a w x len x d body leaning tilt degrees (about z) with a diamond point at either end (ends: 1 = the far end,
 * -1 = the near end). Every part is one element turned about z only.
 */
function crystal(c, w, len, d, tilt, mat, o = {}) {
   const rad = tilt * Math.PI / 180, ax = [-Math.sin(rad), Math.cos(rad)];
   const [bt, swap] = fold(tilt);
   const out = [C(c, swap ? [len, w, d] : [w, len, d], mat, {...o, r: ['z', bt]})];
   const a = w / Math.SQRT2;
   for (const sg of o.ends || [1, -1]) {
      const k = o.point || 1;
      const pc = [c[0] + ax[0] * sg * len / 2, c[1] + ax[1] * sg * len / 2, c[2]];
      out.push(C(pc, [a * k, a * k, d * 0.94], mat, {...o, r: ['z', fold(45 + tilt)[0]], tip: [c[0] + ax[0] * sg * (len / 2 + w / 2),
         c[1] + ax[1] * sg * (len / 2 + w / 2), c[2]]}));
   }

   return out;
}

/** A box from (x0, y0) to (x1, y1) turned by angle about z around its (xa, ya) end; mirrored copies flip x about 8. */
function arm(x0, y0, x1, y1, z0, z1, angle, pivot, mat, o = {}) {
   return B([x0, y0, z0], [x1, y1, z1], mat, {...o, r: ['z', angle, pivot]});
}

/** Mirror elements about x = 8 (rotations about y / z flip sign). */
function mirror(els) {
   return els.map(e => {
      const m = {...e, from: [16 - e.to[0], e.from[1], e.from[2]], to: [16 - e.from[0], e.to[1], e.to[2]], ctr: [16 - e.ctr[0], e.ctr[1], e.ctr[2]]};
      if (e.tip) {
         m.tip = [16 - e.tip[0], e.tip[1], e.tip[2]];
      }

      if (e.rot) {
         m.rot = {axis: e.rot.axis, angle: e.rot.axis === 'x' ? e.rot.angle : -e.rot.angle, origin: [16 - e.rot.origin[0], e.rot.origin[1], e.rot.origin[2]]};
      }

      return m;
   });
}

const DIRS = ['north', 'south', 'west', 'east', 'up', 'down'];

/** A face of an unrotated element: its size (W along u, H along v) and the model point at (s, t) of the face. */
function faceGeom(el, dir) {
   const [x0, y0, z0] = el.from, [x1, y1, z1] = el.to;
   switch (dir) {
      case 'north': return {W: x1 - x0, H: y1 - y0, pos: (s, t) => [x1 - s, y1 - t, z0], n: [0, 0, -1]};
      case 'south': return {W: x1 - x0, H: y1 - y0, pos: (s, t) => [x0 + s, y1 - t, z1], n: [0, 0, 1]};
      case 'west': return {W: z1 - z0, H: y1 - y0, pos: (s, t) => [x0, y1 - t, z0 + s], n: [-1, 0, 0]};
      case 'east': return {W: z1 - z0, H: y1 - y0, pos: (s, t) => [x1, y1 - t, z1 - s], n: [1, 0, 0]};
      case 'up': return {W: x1 - x0, H: z1 - z0, pos: (s, t) => [x0 + s, y1, z0 + t], n: [0, 1, 0]};
      default: return {W: x1 - x0, H: z1 - z0, pos: (s, t) => [x0 + s, y0, z1 - t], n: [0, -1, 0]};
   }
}

/** The element's rotation (right-handed about its origin, as the game bakes it; no rescale). */
function elMatrix(el) {
   if (!el.rot) {
      return null;
   }

   const o = el.rot.origin;
   const R = el.rot.axis === 'x' ? M4.Rx(el.rot.angle) : el.rot.axis === 'y' ? M4.Ry(el.rot.angle) : M4.Rz(el.rot.angle);
   return M4.chain(M4.T(o[0], o[1], o[2]), R, M4.T(-o[0], -o[1], -o[2]));
}

function corners(el) {
   const m = elMatrix(el), out = [];
   for (let k = 0; k < 8; k++) {
      const p = [k & 1 ? el.to[0] : el.from[0], k & 2 ? el.to[1] : el.from[1], k & 4 ? el.to[2] : el.from[2]];
      out.push(m ? M4.ap(m, p) : p);
   }

   return out;
}

// ---- shaders: (face pixel context) -> colour -----------------------------------------------------------------------------
// c: p (model point, element rotation applied), n (normal), s/t (face units), W/H (face size), i/j (pixel), w/h (face
// pixels), ph (animation phase 0..1), seed (face id), el, dir.

const edgeTL = c => c.i === 0 || c.j === 0;
const edgeBR = c => c.i === c.w - 1 || c.j === c.h - 1;
const rim = c => Math.min(c.i, c.j, c.w - 1 - c.i, c.h - 1 - c.j);
const twinkle = (c, rate) => {
   const r = hash(c.seed, c.i, c.j, 77);
   if (r > rate) {
      return 0;
   }

   return Math.max(0, Math.sin((c.ph + hash(c.seed, c.i, c.j, 5)) * TAU));
};

/** A wrapped handle's helix: 0..1 along one turn of the wrap, continuous around the four side faces (period = one band). */
function helix(c, period) {
   const dx = c.el.to[0] - c.el.from[0], dz = c.el.to[2] - c.el.from[2];
   const off = {north: 0, west: dx, south: dx + dz, east: 2 * dx + dz}[c.dir];
   const around = off === undefined ? 0 : (off + c.s) / (2 * (dx + dz));
   return (c.p[1] + around * period) / period;
}

// Rainbow ---------------------------------------------------------------------------------------------------------------

const rbHue = c => c.p[1] * 0.04 + c.p[0] * 0.016 + c.p[2] * 0.01 - c.ph + c.el.hue;
/** the bright sweep that runs up the piece once per cycle */
const sweep = c => {
   const x = c.p[1] * 0.85 + c.p[0] * 0.55 - (c.ph * 52 - 12);
   return Math.exp(-x * x / 7);
};

const RB = {
   frames: 20, frametime: 5,
   prism(c) {
      let col = mix(spectrum(rbHue(c)), WHITE, 0.2);
      // cut-crystal facets: the face splits along its diagonal, the upper-left half catches the light
      const u = c.s / c.W - 0.5, v = c.t / c.H - 0.5;
      col = scl(col, u + v < 0 ? 1.04 : 0.86);
      // refraction streaks inside the crystal
      if (frac((c.p[0] * 0.7 + c.p[1] * 0.42 + c.p[2] * 0.7) / 2.6) < 0.1) {
         col = mix(col, WHITE, 0.28);
      }

      if (rim(c) === 0) {
         col = edgeTL(c) ? mix(col, WHITE, 0.55) : scl(col, 0.78);
      }

      col = mix(col, WHITE, 0.6 * sweep(c));
      const tw = twinkle(c, 0.03);
      return tw ? mix(col, WHITE, tw) : col;
   },
   core(c) {
      let col = mix(spectrum(rbHue(c) + 0.08), WHITE, 0.5);
      if (rim(c) === 0 && c.W > c.H === (c.i === 0 || c.i === c.w - 1)) {
         col = mix(col, WHITE, 0.4);
      }

      return mix(col, WHITE, 0.5 * sweep(c));
   },
   edge(c) {
      return mix(mix(spectrum(rbHue(c) + 0.04), WHITE, 0.62), WHITE, 0.5 * sweep(c));
   },
   gem(c) {
      let col = spectrum(rbHue(c) + 0.5);
      const u = c.s / c.W, v = c.t / c.H;
      const r = Math.hypot(u - 0.45, v - 0.45) * 2;
      col = scl(col, clamp(1.18 - 0.55 * r, 0.55, 1.2));
      if (c.w > 2 && c.h > 2 && rim(c) === 0 && edgeBR(c)) {
         col = scl(col, 0.65);
      }

      if (u < 0.42 && v < 0.42) {
         col = mix(col, WHITE, 0.75);
      }

      return mix(col, WHITE, 0.35 * sweep(c));
   },
   plat(c) {
      let k = 0.56 + 0.26 * (1 - c.t / c.H) + 0.14 * c.n[1];
      if (rim(c) === 0) {
         k = edgeTL(c) ? 0.97 : 0.32;
      }

      let col = ramp(GOLD, k);
      col = mix(col, spectrum(rbHue(c)), 0.05);
      return mix(col, WHITE, 0.55 * sweep(c));
   },
   wrap(c) {
      const q = helix(c, 1.8);
      const v = frac(q);
      if (v < 0.22) {
         return ramp(LEATHER, 0.08);
      }

      let col = ramp(LEATHER, 0.4 + 0.5 * Math.sin(Math.PI * (v - 0.22) / 0.78));
      if (((Math.floor(q) % 2) + 2) % 2 === 0 && v > 0.5 && v < 0.75) {
         col = mix(spectrum(rbHue(c)), WHITE, 0.35);
      }

      return col;
   },
};

// Vortex ----------------------------------------------------------------------------------------------------------------

/** the void pulse: a wave of brightness running up the piece */
const pulse = (c, k = 0.05) => 0.5 + 0.5 * Math.sin(TAU * (c.ph - c.p[1] * k - c.p[0] * 0.02));

/** Voronoi edge distance at p (model units): small on the cell borders -> the void cracks. */
function crackDist(p, cell, seed) {
   const q = [p[0] / cell, p[1] / cell, p[2] / cell];
   const b = q.map(Math.floor);
   let d1 = 1e9, d2 = 1e9;
   for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
         for (let dz = -1; dz <= 1; dz++) {
            const x = b[0] + dx, y = b[1] + dy, z = b[2] + dz;
            const f = [x + hash(x, y, z, seed), y + hash(x, y, z, seed + 1), z + hash(x, y, z, seed + 2)];
            const d = (f[0] - q[0]) ** 2 + (f[1] - q[1]) ** 2 + (f[2] - q[2]) ** 2;
            if (d < d1) {
               d2 = d1;
               d1 = d;
            } else if (d < d2) {
               d2 = d;
            }
         }
      }
   }

   return (Math.sqrt(d2) - Math.sqrt(d1)) * cell;
}

function metal(c, base) {
   const n = hash(c.seed, c.i, Math.floor(c.j / 3), 3);
   let k = base + 0.07 * n + 0.05 * c.n[1] - 0.06 * (c.t / c.H);
   if (rim(c) === 0) {
      k = edgeTL(c) ? 0.9 : 0.12;
   }

   return ramp(NETH, k);
}

const VX = {
   frames: 16, frametime: 4,
   neth(c) {
      let col = metal(c, 0.5);
      const d = crackDist(c.p, 4.6, 11);
      if (rim(c) > 0 && d < 0.6) {
         const g = ramp(VOID, 0.42 + 0.45 * pulse(c));
         col = d < 0.26 ? g : mix(col, scl(g, 0.5), 0.5);
      }

      return col;
   },
   plate(c) {
      return metal(c, 0.6);
   },
   glow(c) {
      const across = c.W <= c.H ? Math.abs(c.s / c.W - 0.5) * 2 : Math.abs(c.t / c.H - 0.5) * 2;
      return ramp(VOID, 0.45 + 0.4 * pulse(c) + 0.2 * (1 - across) - 0.08);
   },
   swirl(c) {
      if (c.dir !== 'north' && c.dir !== 'south') {
         return ramp(VOID, 0.35 + 0.3 * pulse(c));
      }

      const dx = c.p[0] - c.el.ctr[0], dy = c.p[1] - c.el.ctr[1];
      const r = Math.hypot(dx, dy) / (c.el.R || 1.4), th = Math.atan2(dy, dx) * (c.dir === 'north' ? -1 : 1);
      if (r > 0.97) {
         return ramp(NETH, 0.86);
      }

      const v = 0.5 + 0.5 * Math.sin(3 * th + r * 8.5 - TAU * c.ph);
      let col = ramp(VOID, 0.12 + 0.72 * v * (1 - 0.35 * r));
      return mix(col, ramp(VOID, 1), sstep(0.42, 0.05, r));
   },
   spike(c) {
      let col = metal(c, 0.55);
      if (c.el.tip) {
         const d = Math.hypot(...sub(c.p, c.el.tip));
         const g = sstep(1.6, 0.2, d);
         col = mix(col, ramp(VOID, 0.55 + 0.4 * pulse(c)), g * 0.95);
      }

      return col;
   },
   wrap(c) {
      // dark leather in rings, every third ring a band of void light
      const v = frac(c.p[1] / 1.2);
      const band = Math.floor(c.p[1] / 1.2);
      if (v < 0.2) {
         return ramp(NETH, 0.08);
      }

      let col = ramp(NETH, 0.42 + 0.3 * Math.sin(Math.PI * (v - 0.2) / 0.8));
      if (((band % 3) + 3) % 3 === 1 && v > 0.42 && v < 0.7) {
         col = ramp(VOID, 0.45 + 0.4 * pulse(c));
      }

      return col;
   },
};

const SETS = {rainbow: RB, vortex: VX};

// ---- the models ----------------------------------------------------------------------------------------------------------

const Z = 8;
const g = (n) => ({glow: n});

// The tools have a stepped cross-section so they read as solid from the side: an outer slab, an inset inner slab twice as
// deep, and (sword) a core / fuller deeper still; edges are thinner than the slab they run along, gems and the vortex eye
// stand proud of everything, shards are as deep as they are wide.

/**
 * A stepped blade standing on x = 8: per segment [y0, y1, width] an outer slab dOut deep and an inner slab inset from
 * both sides dIn deep, and a diamond point (outer and inner) on the last segment's top.
 */
function blade(segs, inset, dOut, dIn, mat, tipMat) {
   const e = [];
   for (const [y0, y1, w] of segs) {
      e.push(C([8, (y0 + y1) / 2, Z], [w, y1 - y0, dOut], mat));
      e.push(C([8, (y0 + y1) / 2, Z], [w - 2 * inset, y1 - y0, dIn], mat));
   }

   const [, yt, wt] = segs[segs.length - 1];
   const wi = wt - 2 * inset;
   e.push(C([8, yt, Z], [wt / Math.SQRT2, wt / Math.SQRT2, dOut - 0.02], tipMat, {r: ['z', 45], tip: [8, yt + wt / 2, Z]}));
   e.push(C([8, yt, Z], [wi / Math.SQRT2, wi / Math.SQRT2, dIn - 0.02], tipMat, {r: ['z', 45], tip: [8, yt + wt / 2, Z]}));
   return e;
}

function rainbowSword() {
   const e = [];
   // pommel: a crystal under a white-gold cap
   e.push(C([8, -3.3, Z], [1.9, 1.9, 2.4], 'gem', {r: ['z', 45], glow: 14}));
   e.push(C([8, -1.9, Z], [2.8, 1.0, 2.8], 'plat'));
   e.push(C([8, 1.2, Z], [1.9, 5.2, 1.9], 'wrap'));                   // grip y -1.4..3.8
   e.push(C([8, 4.2, Z], [2.7, 0.8, 2.7], 'plat'));
   // guard: a white-gold bar stepped to a raised centre, a gem, crystal wings rising outwards
   e.push(C([8, 5.4, Z], [4.2, 1.8, 3.0], 'plat'));                   // 4.5..6.3
   e.push(C([8, 5.4, Z], [2.6, 2.2, 3.6], 'plat'));
   e.push(C([8, 5.4, Z], [1.6, 1.6, 4.1], 'gem', {r: ['z', 45], glow: 15}));
   const wing = [arm(2.3, 4.85, 6.3, 6.05, 7.0, 9.0, -22.5, [6.3, 5.45, Z], 'prism'),
      ...crystal([2.55, 7.25, Z], 1.25, 1.1, 1.9, 22.5, 'prism', {ends: [1], glow: 6})];
   e.push(...wing, ...mirror(wing));
   // blade: crystal slabs stepping in to a diamond point, a raised glowing spine, glowing edges
   e.push(...blade([[6.3, 16, 4.2], [16, 20.4, 3.6], [20.4, 22.4, 2.8]], 0.7, 1.4, 2.2, 'prism', 'prism'));
   e.push(C([8, 14.0, Z], [1.3, 15.4, 2.8], 'core', {glow: 11}));    // 6.3..21.7
   e.push(C([8, 21.7, Z], [0.92, 0.92, 2.76], 'core', {r: ['z', 45], glow: 11}));
   const edge = [B([5.6, 6.6, 7.55], [5.95, 15.8, 8.45], 'edge', g(13)), B([5.9, 16.2, 7.55], [6.25, 20.2, 8.45], 'edge', g(13))];
   e.push(...edge, ...mirror(edge));
   // gems set in the spine
   e.push(C([8, 8.3, Z], [1.7, 1.7, 3.3], 'gem', {r: ['z', 45], glow: 15}));
   e.push(C([8, 12.2, Z], [1.1, 1.1, 3.24], 'gem', {r: ['z', 45], glow: 15, hue: 0.33}));
   e.push(C([8, 15.8, Z], [1.1, 1.1, 3.24], 'gem', {r: ['z', 45], glow: 15, hue: 0.66}));
   // two shards floating beside the blade, one drifting in front of it
   e.push(...crystal([3.2, 17.8, Z], 1.15, 2.0, 1.15, 22.5, 'prism', {glow: 9, hue: 0.2}));
   e.push(...crystal([12.9, 13.4, Z + 1.2], 1.0, 1.6, 1.0, -22.5, 'prism', {glow: 9, hue: 0.6}));
   return e;
}

/** The pickaxe / axe handle: pommel, wrapped grip with fittings; top = the grip's top y. */
function handle(top, mats) {
   const [gem, fit, wrap] = mats;
   const e = [];
   if (gem === 'spike') {
      e.push(...crystal([8, -3.9, Z], 1.3, 0.4, 1.8, 0, 'spike', {ends: [-1], point: 1.3}));
      e.push(C([8, -3.0, Z], [1.6, 1.6, 2.2], 'glow', {r: ['z', 45], glow: 15}));
   } else {
      e.push(C([8, -3.5, Z], [1.7, 1.7, 2.3], 'gem', {r: ['z', 45], glow: 14}));
   }

   e.push(C([8, -2.2, Z], [2.8, 1.0, 2.8], fit));
   e.push(C([8, (top - 1.7) / 2, Z], [1.9, top + 1.7, 1.9], wrap));
   e.push(C([8, 4.2, Z], [2.4, 0.7, 2.4], fit));
   e.push(C([8, top - 4.6, Z], [2.4, 0.7, 2.4], fit));
   return e;
}

function rainbowPickaxe() {
   const e = handle(15.2, ['gem', 'plat', 'wrap']);
   // head: white-gold socket with a gem, thick crystal arms (a raised band along each) curving down to points
   e.push(C([8, 15.6, Z], [3.0, 1.0, 3.0], 'plat'));
   e.push(C([8, 17.8, Z], [4.0, 3.6, 3.6], 'plat'));                  // 16..19.6
   e.push(C([8, 17.8, Z], [1.9, 1.9, 4.2], 'gem', {r: ['z', 45], glow: 15}));
   e.push(C([8, 19.95, Z], [3.0, 0.7, 3.0], 'plat'));
   const side = [
      B([10.0, 16.5, 6.6], [13.8, 19.1, 9.4], 'prism'),
      B([10.0, 17.2, 6.2], [13.6, 18.4, 9.8], 'prism', {hue: 0.05}),
      arm(13.5, 16.55, 17.0, 19.05, 6.7, 9.3, -22.5, [13.5, 17.8, Z], 'prism'),
      arm(13.5, 17.25, 16.8, 18.35, 6.3, 9.7, -22.5, [13.5, 17.8, Z], 'prism', {hue: 0.05}),
      ...crystal([17.3, 15.6, Z], 2.2, 1.6, 2.4, -135, 'prism', {ends: [1]}),
      B([10.0, 16.15, 7.25], [13.6, 16.5, 8.75], 'edge', g(13)),
   ];
   e.push(...side, ...mirror(side));
   // a crystal floating over the head
   e.push(...crystal([8, 22.6, Z], 1.5, 1.6, 1.5, 0, 'prism', {glow: 9, hue: 0.4}));
   return e;
}

/** The axe head (both sets): a socket on the handle, a broad blade on the left thinning out to a crescent edge. */
function axeHead(R) {
   const body = R ? 'prism' : 'neth', fit = R ? 'plat' : 'neth', horn = R ? 'prism' : 'spike';
   const e = handle(14.0, R ? ['gem', 'plat', 'wrap'] : ['spike', 'plate', 'wrap']);
   e.push(C([8, 17.0, Z], [3.0, 6.4, 3.6], fit));                     // socket 13.8..20.2
   e.push(B([4.6, 12.2, 6.6], [6.6, 21.8, 9.4], body));                // blade, thick by the socket
   e.push(B([1.6, 12.2, 6.9], [4.6, 21.8, 9.1], body));                // blade
   e.push(B([-0.4, 13.0, 7.2], [1.7, 21.0, 8.8], body, {hue: 0.1}));   // crescent
   // horns flaring up and down from the crescent (their outer ends rise / drop)
   e.push(arm(-2.2, 20.0, 2.6, 22.2, 7.3, 8.7, -22.5, [2.6, 21.1, Z], horn, {hue: 0.1, tip: [-1.85, 22.95, Z]}));
   e.push(arm(-2.2, 11.8, 2.6, 14.0, 7.3, 8.7, 22.5, [2.6, 12.9, Z], horn, {hue: 0.1, tip: [-1.85, 11.05, Z]}));
   e.push(B([-1.0, 13.3, 7.55], [-0.35, 20.7, 8.45], R ? 'edge' : 'glow', g(15)));
   return e;
}

function rainbowAxe() {
   const e = axeHead(true);
   e.push(C([8, 20.6, Z], [2.6, 0.8, 3.0], 'plat'));
   e.push(C([3.9, 17.0, Z], [2.2, 2.2, 3.4], 'gem', {r: ['z', 45], glow: 15}));
   // the back spike: a crystal pointing right
   e.push(...crystal([10.8, 17.0, Z], 1.6, 2.2, 2.4, -90, 'prism', {ends: [1]}));
   // a crystal floating over the head
   e.push(...crystal([8, 22.9, Z], 1.2, 1.4, 1.2, 0, 'prism', {glow: 9, hue: 0.5}));
   return e;
}

function vortexSword() {
   const e = [];
   e.push(...crystal([8, -3.9, Z], 1.3, 0.4, 1.8, 0, 'spike', {ends: [-1], point: 1.3}));
   e.push(C([8, -3.0, Z], [1.6, 1.6, 2.2], 'glow', {r: ['z', 45], glow: 15}));
   e.push(C([8, -1.9, Z], [2.8, 1.0, 2.8], 'plate'));
   e.push(C([8, 1.1, Z], [1.9, 5.0, 1.9], 'wrap'));                   // grip y -1.4..3.6
   e.push(C([8, 4.0, Z], [2.7, 0.9, 2.7], 'plate'));
   // guard: a heavy block, the vortex eye, wings sweeping up into spikes with glowing undersides
   e.push(C([8, 5.5, Z], [4.6, 2.3, 3.4], 'neth'));                   // 4.35..6.65
   e.push(C([8, 5.5, Z], [2.5, 2.5, 3.8], 'swirl', {glow: 15, R: 1.7}));
   e.push(C([8, 5.5, Z], [2.5, 2.5, 3.76], 'swirl', {r: ['z', 45], glow: 15, R: 1.7}));
   const wing = [arm(1.9, 4.75, 6.0, 6.25, 6.9, 9.1, -22.5, [6.0, 5.5, Z], 'neth'),
      ...crystal([2.1, 7.4, Z], 1.4, 1.6, 2.0, 22.5, 'spike', {ends: [1], point: 1.15}),
      arm(2.4, 4.45, 6.0, 4.8, 7.3, 8.7, -22.5, [6.0, 5.5, Z], 'glow', g(15))];
   e.push(...wing, ...mirror(wing));
   // blade: dark slabs stepping in to a point, a void fuller standing out of both faces, burning edges
   e.push(...blade([[6.6, 16, 4.6], [16, 20.6, 3.8], [20.6, 22.6, 3.0]], 0.8, 1.6, 2.4, 'neth', 'spike'));
   e.push(C([8, 14.4, Z], [0.9, 14.8, 2.8], 'glow', g(15)));         // 7..21.8
   const edge = [B([5.45, 7.2, 7.5], [5.75, 15.8, 8.5], 'glow', g(15)), B([5.85, 16.2, 7.5], [6.15, 20.4, 8.5], 'glow', g(15))];
   e.push(...edge, ...mirror(edge));
   // jagged teeth near the guard
   const teeth = [C([5.6, 8.4, Z], [1.3, 1.3, 1.3], 'spike', {r: ['z', 45], tip: [4.7, 8.4, Z]}),
      C([5.7, 11.4, Z], [1.0, 1.0, 1.3], 'spike', {r: ['z', 45], tip: [5.0, 11.4, Z]})];
   e.push(...teeth, ...mirror(teeth));
   // void shards orbiting the blade, one drifting in front of it
   e.push(...crystal([3.0, 18.2, Z], 1.0, 1.9, 1.0, 22.5, 'glow', g(15)));
   e.push(...crystal([13.0, 13.8, Z + 1.2], 0.85, 1.5, 0.85, -22.5, 'glow', g(15)));
   return e;
}

function vortexPickaxe() {
   const e = handle(15.0, ['spike', 'plate', 'wrap']);
   // head: a dark block with the vortex eye
   e.push(C([8, 15.4, Z], [3.0, 1.0, 3.0], 'plate'));
   e.push(C([8, 17.9, Z], [4.2, 4.0, 3.8], 'neth'));                  // 15.9..19.9
   e.push(C([8, 17.9, Z], [2.4, 2.4, 4.2], 'swirl', {glow: 15, R: 1.65}));
   e.push(C([8, 17.9, Z], [2.4, 2.4, 4.16], 'swirl', {r: ['z', 45], glow: 15, R: 1.65}));
   // heavy arms (a raised band along each) bending down into long spikes, glowing underneath
   const side = [
      B([10.1, 16.5, 6.5], [13.9, 19.3, 9.5], 'neth'),
      B([10.1, 17.3, 6.1], [13.7, 18.5, 9.9], 'plate'),
      arm(13.6, 16.55, 17.2, 19.25, 6.6, 9.4, -22.5, [13.6, 17.9, Z], 'neth'),
      arm(13.6, 17.35, 17.0, 18.45, 6.2, 9.8, -22.5, [13.6, 17.9, Z], 'plate'),
      ...crystal([17.6, 15.3, Z], 2.4, 2.2, 2.6, -135, 'spike', {ends: [1], point: 1.15}),
      B([10.1, 16.15, 7.1], [13.8, 16.5, 8.9], 'glow', g(15)),
      arm(13.6, 16.2, 17.0, 16.55, 7.2, 8.8, -22.5, [13.6, 17.9, Z], 'glow', g(15)),
   ];
   e.push(...side, ...mirror(side));
   // a crown of spikes on top
   e.push(...crystal([8, 20.9, Z], 1.5, 1.4, 2.2, 0, 'spike', {ends: [1], point: 1.2}));
   e.push(...crystal([5.7, 20.3, Z], 1.0, 1.0, 1.6, 22.5, 'spike', {ends: [1], point: 1.2}));
   e.push(...crystal([10.3, 20.3, Z], 1.0, 1.0, 1.6, -22.5, 'spike', {ends: [1], point: 1.2}));
   return e;
}

function vortexAxe() {
   const e = axeHead(false);
   e.push(...crystal([8, 21.0, Z], 1.6, 1.2, 2.4, 0, 'spike', {ends: [1], point: 1.2}));
   e.push(C([3.9, 17.0, Z], [2.5, 2.5, 3.4], 'swirl', {glow: 15, R: 1.7}));
   e.push(C([3.9, 17.0, Z], [2.5, 2.5, 3.36], 'swirl', {r: ['z', 45], glow: 15, R: 1.7}));
   // back spike
   e.push(...crystal([10.9, 17.0, Z], 1.8, 2.4, 2.6, -90, 'spike', {ends: [1], point: 1.2}));
   return e;
}


// The sets' shards (gear 1.4: the Starfall raid boss drops them, the Dungeon Forge turns them into set pieces): the gear
// module stamps vortex:shard/rainbow on PRISMARINE_SHARD and vortex:shard/vortex on ECHO_SHARD. A crystal cluster standing
// up, every crystal as deep as it is wide, a glowing spine through the main crystal, small crystals floating around it.

/** A crystal leaning tilt degrees whose base sits at (bx, by): its centre is half its length up its axis. */
function grown(bx, by, z, w, len, d, tilt, mat, o) {
   const a = tilt * Math.PI / 180;
   return crystal([bx - Math.sin(a) * len / 2, by + Math.cos(a) * len / 2, z], w, len, d, tilt, mat, o);
}

function rainbowShard() {
   const e = [];
   e.push(...crystal([8, 9.4, Z], 3.4, 9.6, 3.4, 0, 'prism', {glow: 9}));            // the main crystal, 4.6..14.2 (+ points)
   e.push(...crystal([8, 9.4, Z], 1.2, 9.2, 3.9, 0, 'core', {glow: 15}));            // its glowing spine
   e.push(...grown(7.0, 3.6, Z - 0.4, 2.4, 5.6, 2.4, 22.5, 'prism', {glow: 9, hue: 0.25}));
   e.push(...grown(9.2, 3.4, Z + 0.5, 2.2, 4.6, 2.2, -22.5, 'prism', {glow: 9, hue: 0.55}));
   e.push(...grown(8.0, 3.2, Z + 1.6, 1.6, 3.0, 1.6, -45, 'prism', {glow: 9, hue: 0.8, ends: [1]}));
   e.push(C([8, 9.6, Z], [1.5, 1.5, 4.3], 'gem', {r: ['z', 45], glow: 15}));          // a gem set in the heart
   e.push(...crystal([3.2, 12.6, Z], 1.0, 1.6, 1.0, 22.5, 'prism', {glow: 12, hue: 0.4}));
   e.push(...crystal([12.9, 11.2, Z + 0.8], 0.9, 1.4, 0.9, -22.5, 'prism', {glow: 12, hue: 0.7}));
   e.push(...crystal([11.6, 16.4, Z - 0.6], 0.8, 1.2, 0.8, -22.5, 'prism', {glow: 12, hue: 0.1}));
   return e;
}

function vortexShard() {
   const e = [];
   e.push(...crystal([8, 9.4, Z], 3.6, 9.6, 3.6, 0, 'neth'));                          // dark crystal with void cracks
   e.push(...crystal([8, 9.4, Z], 1.2, 9.2, 4.1, 0, 'glow', {glow: 15}));            // the burning core
   e.push(C([8, 9.4, Z], [2.6, 2.6, 4.5], 'swirl', {glow: 15, R: 1.8}));             // the vortex eye
   e.push(C([8, 9.4, Z], [2.6, 2.6, 4.46], 'swirl', {r: ['z', 45], glow: 15, R: 1.8}));
   e.push(...grown(7.0, 3.6, Z - 0.4, 2.4, 5.6, 2.4, 22.5, 'spike', {point: 1.2}));
   e.push(...grown(9.2, 3.4, Z + 0.5, 2.2, 4.6, 2.2, -22.5, 'spike', {point: 1.2}));
   e.push(...grown(8.0, 3.2, Z + 1.6, 1.6, 3.0, 1.6, -45, 'spike', {point: 1.2, ends: [1]}));
   e.push(...crystal([3.4, 12.4, Z], 1.0, 1.8, 1.0, 22.5, 'glow', {glow: 15}));
   e.push(...crystal([12.7, 11.0, Z + 0.8], 0.9, 1.5, 0.9, -22.5, 'glow', {glow: 15}));
   return e;
}

/** A shard: upright in the hand, leaning a little and turned to show its depth in the inventory. */
function shardDisplay(els) {
   return {
      thirdperson_righthand: {rotation: [0, 0, 0], translation: [0, 2.5, 1.5], scale: [0.42, 0.42, 0.42]},
      thirdperson_lefthand: {rotation: [0, 0, 0], translation: [0, 2.5, 1.5], scale: [0.42, 0.42, 0.42]},
      firstperson_righthand: {rotation: [0, -90, 20], translation: [0, 3.2, 0], scale: [0.5, 0.5, 0.5]},
      firstperson_lefthand: {rotation: [0, 90, -20], translation: [0, 3.2, 0], scale: [0.5, 0.5, 0.5]},
      gui: fit(els, [12, -30, -16], 15.4),
      ground: {rotation: [0, 0, 0], translation: [0, 2, 0], scale: [0.36, 0.36, 0.36]},
      fixed: fit(els, [0, 180, 0], 14),
      head: {rotation: [0, 180, 0], translation: [0, 13, 7], scale: [0.6, 0.6, 0.6]},
   };
}

// Armour icons: the piece in 3D, front towards the viewer (+z), seen from above and to the side.

function helmetIcon(set) {
   const R = set === 'rainbow';
   const mP = R ? 'prism' : 'neth', mF = R ? 'plat' : 'plate';
   const e = [];
   // a rounded shell from stacked slabs, a rim, a brow band over an eye-level T opening, cheek guards
   e.push(C([8, 8.2, 8], [8.6, 7.0, 8.6], mP));                          // 4.7..11.7, front z 12.3
   e.push(C([8, 12.2, 8], [7.4, 1.0, 7.4], mP, {hue: 0.1}));             // 11.7..12.7
   e.push(C([8, 13.0, 8], [5.4, 0.6, 5.4], mP, {hue: 0.15}));            // 12.7..13.3
   e.push(C([8, 4.85, 8], [9.0, 0.7, 9.0], mF));                         // rim
   e.push(B([3.5, 9.3, 12.25], [12.5, 10.4, 12.7], mF));                 // brow band
   const cheek = [B([3.5, 4.6, 10.2], [5.1, 9.3, 12.62], mP, {hue: 0.2})];
   e.push(...cheek, ...mirror(cheek));
   if (R) {
      e.push(B([5.1, 8.0, 12.3], [10.9, 9.3, 12.36], 'void'));
      e.push(B([7.25, 4.6, 12.3], [8.75, 8.0, 12.36], 'void'));
      e.push(C([8, 9.85, 12.85], [1.4, 1.4, 0.5], 'gem', {r: ['z', 45], glow: 15}));
      // a crystal fin along the crown, crystal wings swept up from the temples
      e.push(...crystal([8, 14.2, 7.6], 1.3, 1.4, 6.0, 0, 'prism', {glow: 10, ends: [1], hue: 0.3}));
      const wing = [...crystal([3.0, 11.2, 7.2], 1.0, 3.2, 1.0, 22.5, 'prism', {glow: 9, ends: [1]}),
         ...crystal([2.6, 9.6, 6.8], 0.9, 2.6, 0.9, 45, 'prism', {glow: 9, ends: [1], hue: 0.25})];
      e.push(...wing, ...mirror(wing));
   } else {
      // closed great helm: the T burns through the faceplate, swept horns, a crest blade
      e.push(B([5.1, 8.25, 12.3], [10.9, 8.95, 12.42], 'glow', g(15)));
      e.push(B([7.65, 5.0, 12.3], [8.35, 8.25, 12.42], 'glow', g(15)));
      const horn = [arm(0.2, 10.2, 4.0, 11.8, 7.0, 9.0, -22.5, [4.0, 11.0, 8], 'neth'),
         ...crystal([0.1, 13.2, 8], 1.4, 2.4, 1.6, 22.5, 'spike', {ends: [1], point: 1.1})];
      e.push(...horn, ...mirror(horn));
      e.push(...crystal([8, 14.1, 7.6], 1.1, 1.2, 6.0, 0, 'spike', {ends: [1], point: 1.2}));
   }

   return e;
}

function chestIcon(set) {
   const R = set === 'rainbow';
   const mP = R ? 'prism' : 'neth', mF = R ? 'plat' : 'plate';
   const e = [];
   e.push(C([8, 10.6, 8], [9.4, 5.0, 5.2], mP));                         // chest 8.1..13.1
   e.push(C([8, 6.2, 8], [8.0, 4.0, 4.6], mP, {hue: 0.15}));             // waist 4.2..8.2
   e.push(C([8, 4.0, 8], [8.6, 1.2, 5.0], mF));                          // belt 3.4..4.6
   e.push(B([4.8, 12.9, 6.2], [11.2, 13.55, 10.7], mF));                 // collar
   const pec = [B([3.9, 8.7, 10.6], [7.8, 12.5, 11.0], R ? 'prism' : 'plate', {hue: 0.3})];
   e.push(...pec, ...mirror(pec));
   e.push(B([5.0, 5.0, 10.3], [11.0, 7.8, 10.6], mF));                   // abdomen plate
   const pauldron = [C([2.3, 11.7, 8], [3.6, 2.6, 6.0], mP, {hue: 0.4}), C([2.5, 13.2, 8], [2.8, 0.8, 5.0], mP, {hue: 0.4}),
      C([2.2, 10.2, 8], [3.9, 0.6, 6.2], mF)];
   if (R) {
      pauldron.push(...crystal([2.6, 14.6, 8], 1.0, 1.2, 1.0, 22.5, 'prism', {glow: 9, ends: [1]}));
      e.push(C([8, 10.6, 11.15], [2.4, 2.4, 0.7], 'gem', {r: ['z', 45], glow: 15}));
      e.push(B([7.6, 5.2, 10.55], [8.4, 7.6, 10.75], 'edge', g(13)));
   } else {
      pauldron.push(...crystal([2.3, 14.6, 8], 1.2, 1.4, 1.4, 22.5, 'spike', {ends: [1], point: 1.2}));
      pauldron.push(...crystal([3.4, 14.4, 6.2], 0.9, 1.0, 1.1, 22.5, 'spike', {ends: [1], point: 1.2}));
      e.push(C([8, 10.6, 11.2], [2.6, 2.6, 0.6], 'swirl', {glow: 15, R: 1.7}));
      e.push(C([8, 10.6, 11.18], [2.6, 2.6, 0.56], 'swirl', {r: ['z', 45], glow: 15, R: 1.7}));
      e.push(B([7.65, 5.2, 10.55], [8.35, 7.6, 10.75], 'glow', g(15)));
   }

   e.push(...pauldron, ...mirror(pauldron));
   return e;
}

function leggingsIcon(set) {
   const R = set === 'rainbow';
   const mP = R ? 'prism' : 'neth', mF = R ? 'plat' : 'plate';
   const e = [];
   e.push(C([8, 13.2, 8], [9.2, 1.8, 5.2], mF));                         // belt 12.3..14.1
   e.push(C([8, 13.2, 10.75], [1.7, 1.7, 0.6], R ? 'gem' : 'glow', {r: ['z', 45], glow: 15}));
   e.push(B([5.0, 10.6, 10.3], [11.0, 12.3, 10.65], mP, {hue: 0.2}));    // front fauld
   const leg = [C([5.3, 9.4, 8], [4.0, 5.8, 4.6], mP),                    // thigh 6.5..12.3
      C([5.3, 4.2, 8], [3.6, 4.6, 4.2], mP, {hue: 0.2}),                  // shin 1.9..6.5
      C([5.3, 6.6, 10.35], [2.8, 2.2, 0.7], mF),                          // knee
      C([5.3, 2.2, 8], [3.9, 0.6, 4.5], mF)];
   leg.push(R ? C([5.3, 6.6, 10.75], [1.2, 1.2, 0.5], 'gem', {r: ['z', 45], glow: 15}) :
      C([5.3, 6.6, 10.9], [1.4, 1.4, 0.8], 'spike', {r: ['z', 45], tip: [5.3, 6.6, 11.3]}));
   e.push(...leg, ...mirror(leg));
   return e;
}

function bootsIcon(set) {
   const R = set === 'rainbow';
   const mP = R ? 'prism' : 'neth', mF = R ? 'plat' : 'plate';
   const boot = [C([4.6, 7.4, 7.0], [3.8, 5.0, 3.8], mP),                // shin 4.9..9.9
      C([4.6, 3.6, 8.4], [3.8, 2.6, 6.6], mP, {hue: 0.2}),                // foot 2.3..4.9, z 5.1..11.7
      C([4.6, 3.8, 11.75], [3.4, 2.0, 0.6], mF),                          // toe cap
      C([4.6, 2.0, 8.4], [4.0, 0.6, 7.0], mF),                            // sole
      C([4.6, 9.9, 7.0], [4.2, 0.9, 4.2], mF)];                           // cuff
   if (R) {
      boot.push(...crystal([1.9, 8.6, 6.6], 0.9, 2.2, 0.9, 45, 'prism', {glow: 9, ends: [1]}));
      boot.push(...crystal([2.2, 7.1, 6.2], 0.8, 1.8, 0.8, 67.5, 'prism', {glow: 9, ends: [1], hue: 0.25}));
      boot.push(C([4.6, 9.9, 9.25], [1.1, 1.1, 0.4], 'gem', {r: ['z', 45], glow: 15}));
   } else {
      boot.push(B([2.5, 1.55, 4.8], [6.7, 1.75, 12.0], 'glow', g(15)));
      boot.push(...crystal([2.2, 8.4, 6.6], 1.0, 1.6, 1.0, 45, 'spike', {ends: [1], point: 1.2}));
      boot.push(C([4.6, 9.9, 9.2], [1.1, 1.1, 0.35], 'glow', {r: ['z', 45], glow: 15}));
   }

   const right = mirror(boot).map(el => shift(el, [0, 0, 0.6]));
   return [...boot.map(el => shift(el, [0, 0, -0.6])), ...right];
}


function shift(el, d) {
   const m = {...el, from: add(el.from, d), to: add(el.to, d), ctr: add(el.ctr, d)};
   if (el.tip) {
      m.tip = add(el.tip, d);
   }

   if (el.rot) {
      m.rot = {...el.rot, origin: add(el.rot.origin, d)};
   }

   return m;
}

// 'void' (the face opening) is a plain dark material in both sets
RB.void = () => [26, 20, 44];
VX.void = () => [10, 6, 16];

const TOOL = 'tool', ARMOUR = 'armour', SHARD = 'shard';
const PIECES = [
   {key: 'helmet', kind: ARMOUR, build: helmetIcon},
   {key: 'chestplate', kind: ARMOUR, build: chestIcon},
   {key: 'leggings', kind: ARMOUR, build: leggingsIcon},
   {key: 'boots', kind: ARMOUR, build: bootsIcon},
   {key: 'sword', kind: TOOL, build: {rainbow: rainbowSword, vortex: vortexSword}},
   {key: 'pickaxe', kind: TOOL, build: {rainbow: rainbowPickaxe, vortex: vortexPickaxe}},
   {key: 'axe', kind: TOOL, build: {rainbow: rainbowAxe, vortex: vortexAxe}},
   {key: 'shard', kind: SHARD, build: {rainbow: rainbowShard, vortex: vortexShard}},
];
/** the shards' vanilla items (the gear module's GearSet.shard) */
const SHARD_ITEM = {rainbow: 'prismarine_shard', vortex: 'echo_shard'};

// ---- texture layout and painting ---------------------------------------------------------------------------------------

const DENSITY = 2;   // texture pixels per model unit

function layout(els) {
   const faces = [];
   els.forEach((el, k) => {
      for (const dir of DIRS) {
         if (el.skip && el.skip.includes(dir)) {
            continue;
         }

         const gm = faceGeom(el, dir);
         faces.push({k, dir, gm, w: Math.max(1, Math.round(gm.W * DENSITY)), h: Math.max(1, Math.round(gm.H * DENSITY))});
      }
   });
   const order = faces.map((f, i) => i).sort((a, b) => faces[b].h - faces[a].h || faces[b].w - faces[a].w);
   for (const F of [32, 64, 128, 256]) {
      let x = 0, y = 0, row = 0, ok = true;
      for (const i of order) {
         const f = faces[i], fw = f.w + 2, fh = f.h + 2;
         if (fw > F) {
            ok = false;
            break;
         }

         if (x + fw > F) {
            x = 0;
            y += row;
            row = 0;
         }

         if (y + fh > F) {
            ok = false;
            break;
         }

         f.x = x + 1;
         f.y = y + 1;
         x += fw;
         row = Math.max(row, fh);
      }

      if (ok) {
         return {F, faces};
      }
   }

   throw new Error('faces do not fit a 256 texture');
}

function paint(els, lay, shaders) {
   const {F, faces} = lay, N = shaders.frames;
   const data = new Uint8Array(F * F * N * 4);
   const ms = els.map(elMatrix);
   faces.forEach((f, fi) => {
      const el = els[f.k], m = ms[f.k];
      const mat = (el.fm && el.fm[f.dir]) || el.mat;
      const sh = shaders[mat];
      if (!sh) {
         throw new Error('no shader ' + mat);
      }

      const n = m ? unit(sub(M4.ap(m, f.gm.n), M4.ap(m, [0, 0, 0]))) : f.gm.n;
      for (let fr = 0; fr < N; fr++) {
         const base = fr * F * F;
         for (let j = 0; j < f.h; j++) {
            for (let i = 0; i < f.w; i++) {
               const s = (i + 0.5) / f.w * f.gm.W, t = (j + 0.5) / f.h * f.gm.H;
               const p0 = f.gm.pos(s, t);
               const c = {p: m ? M4.ap(m, p0) : p0, n, s, t, W: f.gm.W, H: f.gm.H, i, j, w: f.w, h: f.h, ph: fr / N, seed: fi * 31 + f.k,
                  el, dir: f.dir};
               const col = sh(c);
               const o = (base + (f.y + j) * F + f.x + i) * 4;
               data[o] = clamp(Math.round(col[0]), 0, 255);
               data[o + 1] = clamp(Math.round(col[1]), 0, 255);
               data[o + 2] = clamp(Math.round(col[2]), 0, 255);
               data[o + 3] = 255;
            }
         }

         // a pixel of padding around the face, copied from its border
         for (let j = -1; j <= f.h; j++) {
            for (let i = -1; i <= f.w; i++) {
               if (i >= 0 && j >= 0 && i < f.w && j < f.h) {
                  continue;
               }

               const si = clamp(i, 0, f.w - 1), sj = clamp(j, 0, f.h - 1);
               const o = (base + (f.y + j) * F + f.x + i) * 4, q = (base + (f.y + sj) * F + f.x + si) * 4;
               data.copyWithin(o, q, q + 4);
            }
         }
      }
   });
   return {F, N, data};
}

// ---- display transforms --------------------------------------------------------------------------------------------------

const r4 = v => Math.round(v * 1e4) / 1e4;

function fit(els, rot, size) {
   const R = M4.chain(M4.Rx(rot[0]), M4.Ry(rot[1]), M4.Rz(rot[2]));
   let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
   for (const el of els) {
      for (const p of corners(el)) {
         const q = M4.ap(R, sub(p, [8, 8, 8]));
         x0 = Math.min(x0, q[0]);
         x1 = Math.max(x1, q[0]);
         y0 = Math.min(y0, q[1]);
         y1 = Math.max(y1, q[1]);
      }
   }

   const s = Math.min(4, size / (x1 - x0), size / (y1 - y0));
   return {rotation: rot, translation: [r4(-(x0 + x1) / 2 * s), r4(-(y0 + y1) / 2 * s), 0], scale: [r4(s), r4(s), r4(s)]};
}

/**
 * The tools stand upright; the vanilla handheld transforms are for a sprite on the diagonal (= upright turned -45 about
 * z), so each rotation here is the vanilla one with that turn folded in. Left hands mirror the right (y, z negated) as
 * the vanilla handheld model does.
 */
function toolDisplay(els) {
   const third = {rotation: [0, -90, 10], translation: [0, 4, 0.5], scale: [0.78, 0.78, 0.78]};
   const first = {rotation: [0, -90, -20], translation: [0, 2.4, -1], scale: [0.55, 0.55, 0.55]};
   const left = d => ({rotation: [d.rotation[0], -d.rotation[1], -d.rotation[2]], translation: d.translation, scale: d.scale});
   return {
      thirdperson_righthand: third, thirdperson_lefthand: left(third),
      firstperson_righthand: first, firstperson_lefthand: left(first),
      gui: fit(els, [0, 0, -45], 15.6),
      ground: {rotation: [0, 0, -45], translation: [0, 2, 0], scale: [0.42, 0.42, 0.42]},
      fixed: fit(els, [0, 180, -45], 15),
      head: {rotation: [0, 180, -45], translation: [0, 13, 7], scale: [0.8, 0.8, 0.8]},
   };
}

function armourDisplay(els) {
   return {
      thirdperson_righthand: {rotation: [75, 45, 0], translation: [0, 2.5, 0], scale: [0.4, 0.4, 0.4]},
      thirdperson_lefthand: {rotation: [75, -45, 0], translation: [0, 2.5, 0], scale: [0.4, 0.4, 0.4]},
      firstperson_righthand: {rotation: [0, -25, 0], translation: [0, 1, 0], scale: [0.45, 0.45, 0.45]},
      firstperson_lefthand: {rotation: [0, 25, 0], translation: [0, 1, 0], scale: [0.45, 0.45, 0.45]},
      gui: fit(els, [16, -30, 0], 15.4),
      ground: {rotation: [0, 0, 0], translation: [0, 3, 0], scale: [0.32, 0.32, 0.32]},
      fixed: fit(els, [0, 180, 0], 14),
      head: {rotation: [0, 180, 0], translation: [0, 13, 7], scale: [0.6, 0.6, 0.6]},
   };
}

// ---- writing -------------------------------------------------------------------------------------------------------------

let PACK = '.';

function writeFile(rel, data) {
   const f = path.join(PACK, rel);
   fs.mkdirSync(path.dirname(f), {recursive: true});
   fs.writeFileSync(f, data);
}

function writeJson(rel, obj) {
   const file = path.join(PACK, rel);
   if (fs.existsSync(file)) {
      try {
         if (JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))) === JSON.stringify(obj)) {
            return;
         }
      } catch (e) {
         // unreadable: rewrite it
      }
   }

   writeFile(rel, JSON.stringify(obj, null, 2) + '\n');
}

function modelJson(id, els, lay, display, guiLight) {
   const tex = 'vortex:item/set/' + id;
   const byEl = els.map(() => ({}));
   for (const f of lay.faces) {
      const k = 16 / lay.F;
      byEl[f.k][f.dir] = {uv: [r4(f.x * k), r4(f.y * k), r4((f.x + f.w) * k), r4((f.y + f.h) * k)], texture: '#0'};
   }

   return {
      textures: {0: tex, particle: tex},
      gui_light: guiLight,
      elements: els.map((el, k) => {
         const o = {from: el.from.map(r4), to: el.to.map(r4)};
         if (el.rot) {
            o.rotation = {angle: el.rot.angle, axis: el.rot.axis, origin: el.rot.origin.map(r4)};
         }

         if (el.glow) {
            o.shade = false;
            o.light_emission = el.glow;
         }

         o.faces = byEl[k];
         return o;
      }),
      display,
   };
}

// ---- worn armour (64x32, the humanoid armour layout) -------------------------------------------------------------------

// box UV regions: u, v (texture offset), w, h, d (box size); faces: top, bottom, right (-x, outer for the right limbs),
// front, left (+x), back. Body positions are model pixels, y down, from the top of the head.
const WORN_PARTS = {
   head: {u: 0, v: 0, w: 8, h: 8, d: 8, o: [-4, -8, -4]},
   body: {u: 16, v: 16, w: 8, h: 12, d: 4, o: [-4, 0, -2]},
   arm: {u: 40, v: 16, w: 4, h: 12, d: 4, o: [-8, 0, -2]},
   leg: {u: 0, v: 16, w: 4, h: 12, d: 4, o: [-3.9, 12, -2]},
};

function boxFaces(P) {
   const {u, v, w, h, d} = P;
   return {
      top: {x: u + d, y: v, W: w, H: d}, bottom: {x: u + d + w, y: v, W: w, H: d},
      right: {x: u, y: v + d, W: d, H: h}, front: {x: u + d, y: v + d, W: w, H: h},
      left: {x: u + d + w, y: v + d, W: d, H: h}, back: {x: u + 2 * d + w, y: v + d, W: w, H: h},
   };
}

class Tex {
   constructor(w, h) {
      this.w = w;
      this.h = h;
      this.d = new Uint8Array(w * h * 4);
   }

   set(x, y, c) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h || !c) {
         return;
      }

      const o = (y * this.w + x) * 4;
      this.d[o] = clamp(Math.round(c[0]), 0, 255);
      this.d[o + 1] = clamp(Math.round(c[1]), 0, 255);
      this.d[o + 2] = clamp(Math.round(c[2]), 0, 255);
      this.d[o + 3] = c.length > 3 ? c[3] : 255;
   }
}

/** Paints every face of a part: fn(face, x, y, W, H, bodyPos) -> colour or null (transparent). */
function paintPart(tex, part, fn, only) {
   const P = WORN_PARTS[part], F = boxFaces(P);
   for (const [face, r] of Object.entries(F)) {
      if (only && !only.includes(face)) {
         continue;
      }

      for (let y = 0; y < r.H; y++) {
         for (let x = 0; x < r.W; x++) {
            const [ox, oy, oz] = P.o;
            let bp;
            switch (face) {
               case 'front': bp = [ox + x + 0.5, oy + y + 0.5, oz]; break;
               case 'back': bp = [ox + P.w - x - 0.5, oy + y + 0.5, oz + P.d]; break;
               case 'right': bp = [ox, oy + y + 0.5, oz + P.d - x - 0.5]; break;
               case 'left': bp = [ox + P.w, oy + y + 0.5, oz + x + 0.5]; break;
               case 'top': bp = [ox + x + 0.5, oy, oz + P.d - y - 0.5]; break;
               default: bp = [ox + x + 0.5, oy + P.h, oz + y + 0.5];
            }

            tex.set(r.x + x, r.y + y, fn(face, x, y, r.W, r.H, bp));
         }
      }
   }
}

// Worn armour designs, one grid per box face (the humanoid armour layout): '.' clear, p/P/q plate (mid / lit edge /
// shaded edge), h/G/g/d trim (highlight / light / mid / dark), o outline, +/*/- gem (shine / body / shadow), w/v/V/x/X
// glow (dim .. white hot). Side faces are drawn with the front at the left.
const PAD4 = n => Array(n).fill('....');
const PAD8 = n => Array(n).fill('........');

const WORN = {
   rainbow: {
      humanoid: {
         head: {
            front: ['hGGGGGGd', 'PPP+*PPP', 'ppp*-ppp', 'dgGGGGgd', 'pg....gp', 'pg....gp', 'qg....gq', 'dd....dd'],
            side: ['hGGGGGGd', 'gPPPPPPP', 'gppGGppp', 'gpG+*Gpp', 'gpG*-Gpp', 'gppGGppp', 'gqqqqqqq', 'dddddddd'],
            top: ['pppgGppp', 'pppgGppp', 'pppgGppp', 'pppgGppp', 'pppgGppp', 'pppgGppp', 'ppp+*ppp', 'ppp*-ppp'],
            back: ['hGGGGGGd', 'PPPgGPPP', 'pppgGppp', 'pppgGppp', 'pppgGppp', 'pppgGppp', 'qqqgGqqq', 'dddddddd'],
         },
         body: {
            front: ['hGGGGGGd', 'PPPGGPPP', 'ppg+*gpp', 'pg+**-gp', 'pg***-gp', 'ppg*-gpp', 'qqqggqqq', 'hGGGGGGd', 'PPPgGPPP', 'pppgGppp',
               'qqqgGqqq', 'dddddddd'],
            back: ['hGGGGGGd', 'PPPgGPPP', 'pppgGppp', 'pppgGppp', 'qqqgGqqq', 'PPPgGPPP', 'pppgGppp', 'hGGGGGGd', 'PPPgGPPP', 'pppgGppp',
               'qqqgGqqq', 'dddddddd'],
            side: ['hGGd', 'PPPP', 'pppp', 'pppp', 'pppp', 'pppp', 'qqqq', 'hGGd', 'PPPP', 'pppp', 'qqqq', 'dddd'],
            top: ['hGGGGGGd', 'GggggggG', 'GggggggG', 'dddddddd'],
            bottom: ['dddddddd', 'dddddddd', 'dddddddd', 'dddddddd'],
         },
         arm: {
            outer: ['hGGd', 'P+*P', 'p*-p', 'hGGd', 'dggd', 'PPPP', 'pppp', 'qqqq', 'hGGd', 'pppp', 'qqqq', 'dddd'],
            front: ['hGGd', 'PPPP', 'pppp', 'hGGd', 'dggd', 'PPPP', 'pppp', 'qqqq', 'hGGd', 'p+*p', 'p*-p', 'dddd'],
            back: ['hGGd', 'PPPP', 'pppp', 'hGGd', 'dggd', 'PPPP', 'pppp', 'qqqq', 'hGGd', 'pppp', 'qqqq', 'dddd'],
            inner: ['dggd', 'qqqq', 'qqqq', 'dggd', 'dddd', 'qqqq', 'qqqq', 'qqqq', 'dggd', 'qqqq', 'qqqq', 'dddd'],
            top: ['hGGd', 'GPPg', 'Gppg', 'dggd'],
            bottom: ['dggd', 'gqqg', 'gqqg', 'dggd'],
         },
         leg: {   // the boots
            front: [...PAD4(7), 'hGGd', 'P+*P', 'pppp', 'qqqq', 'dggd'],
            outer: [...PAD4(7), 'hGGd', 'PhGP', 'hGpp', 'qqqq', 'dggd'],
            inner: [...PAD4(7), 'dggd', 'qqqq', 'qqqq', 'qqqq', 'dddd'],
            back: [...PAD4(7), 'hGGd', 'PPPP', 'pppp', 'qqqq', 'dggd'],
            bottom: ['dggd', 'gddg', 'gddg', 'dggd'],
         },
      },
      humanoid_leggings: {
         body: {
            front: [...PAD8(8), 'hGGGGGGd', 'ggg+*ggg', 'ggg*-ggg', 'dddddddd'],
            back: [...PAD8(8), 'hGGGGGGd', 'gggggggg', 'gggggggg', 'dddddddd'],
            side: [...PAD4(8), 'hGGd', 'gggg', 'gggg', 'dddd'],
         },
         leg: {
            front: ['hGGd', 'PPPP', 'pppp', 'qqqq', 'dggd', 'g+*g', 'g*-g', 'dggd', 'PPPP', 'qqqq', '....', '....'],
            outer: ['hGGd', 'PPPP', 'pppp', 'qqqq', 'dggd', 'PPPP', 'qqqq', 'dggd', 'PPPP', 'qqqq', '....', '....'],
            inner: ['dggd', 'qqqq', 'qqqq', 'qqqq', 'dggd', 'qqqq', 'qqqq', 'dggd', 'qqqq', 'qqqq', '....', '....'],
            back: ['hGGd', 'PPPP', 'pppp', 'qqqq', 'dggd', 'PPPP', 'qqqq', 'dggd', 'PPPP', 'qqqq', '....', '....'],
         },
      },
   },
   vortex: {
      humanoid: {
         head: {
            front: ['hGGhhGGd', 'Pppwwppq', 'Pppppppq', 'oxVvvVxo', 'oooooooo', 'PpwPqwpq', 'PpwPqwpq', 'dddGGddd'],
            side: ['hGGGGGGd', 'GPppppPq', 'GpppVppq', 'GppVxVpq', 'GpppVppq', 'Gpppppqq', 'qqqqqqqq', 'dddddddd'],
            top: ['PppGhppq', 'PppGhppq', 'PppvVppq', 'PppGhppq', 'PppGhppq', 'PppvVppq', 'PppGhppq', 'PppGhppq'],
            back: ['hGGGGGGd', 'PppGhppq', 'PppvVppq', 'PppGhppq', 'PppvVppq', 'PppGhppq', 'qqqqqqqq', 'dddddddd'],
         },
         body: {
            front: ['hGhGhGhd', 'Pppppppq', 'Ppwvvwpq', 'PwvVVvwq', 'PvVxxVvq', 'PwvVVvwq', 'Ppwvvwpq', 'qqqddqqq', 'PppvVppq', 'PppvVppq',
               'qqqvVqqq', 'dddddddd'],
            back: ['hGGGGGGd', 'PppGhppq', 'PppvVppq', 'PppvVppq', 'qqqvVqqq', 'PppvVppq', 'PppvVppq', 'qqqvVqqq', 'PppGhppq', 'Pppppppq',
               'qqqqqqqq', 'dddddddd'],
            side: ['hGGd', 'Pppq', 'Pppq', 'Pppq', 'Pppq', 'Pppq', 'qqqq', 'hGGd', 'Pppq', 'Pppq', 'qqqq', 'dddd'],
            top: ['hGhGhGhd', 'GppppppG', 'GppppppG', 'dddddddd'],
            bottom: ['dddddddd', 'dddddddd', 'dddddddd', 'dddddddd'],
         },
         arm: {
            outer: ['GhGh', 'PVvq', 'PvVq', 'hGGd', 'oooo', 'Pppq', 'Pppq', 'qqqq', 'hGGd', 'PVvq', 'Pvwq', 'vVVv'],
            front: ['GhGh', 'Pppq', 'Pppq', 'hGGd', 'oooo', 'Pppq', 'Pppq', 'qqqq', 'hGGd', 'Pvvq', 'Pppq', 'vVVv'],
            back: ['GhGh', 'Pppq', 'Pppq', 'hGGd', 'oooo', 'Pppq', 'Pppq', 'qqqq', 'hGGd', 'Pppq', 'Pppq', 'vVVv'],
            inner: ['dGGd', 'qqqq', 'qqqq', 'dGGd', 'oooo', 'qqqq', 'qqqq', 'qqqq', 'dGGd', 'qqqq', 'qqqq', 'wvvw'],
            top: ['hGhd', 'GPpG', 'GppG', 'dGGd'],
            bottom: ['wvvw', 'vVVv', 'vVVv', 'wvvw'],
         },
         leg: {
            front: [...PAD4(7), 'hvVd', 'Pppq', 'Pppq', 'qqqq', 'vVVv'],
            outer: [...PAD4(7), 'hGGd', 'PVvq', 'Pppq', 'qqqq', 'vVVv'],
            inner: [...PAD4(7), 'dGGd', 'qqqq', 'qqqq', 'qqqq', 'wvvw'],
            back: [...PAD4(7), 'hGGd', 'Pppq', 'Pppq', 'qqqq', 'vVVv'],
            bottom: ['wvvw', 'vVVv', 'vVVv', 'wvvw'],
         },
      },
      humanoid_leggings: {
         body: {
            front: [...PAD8(8), 'hGGGGGGd', 'gggxVggg', 'gggvvggg', 'dddddddd'],
            back: [...PAD8(8), 'hGGGGGGd', 'gggggggg', 'gggggggg', 'dddddddd'],
            side: [...PAD4(8), 'hGGd', 'gggg', 'gggg', 'dddd'],
         },
         leg: {
            front: ['hGGd', 'Pppq', 'Pppq', 'Pppq', 'dGGd', 'GxVG', 'GvVG', 'dGGd', 'Pppq', 'qqqq', '....', '....'],
            outer: ['hGGd', 'PVvq', 'Pvwq', 'Pppq', 'dGGd', 'Pppq', 'Pppq', 'dGGd', 'Pppq', 'qqqq', '....', '....'],
            inner: ['dGGd', 'qqqq', 'qqqq', 'qqqq', 'dGGd', 'qqqq', 'qqqq', 'dGGd', 'qqqq', 'qqqq', '....', '....'],
            back: ['hGGd', 'Pppq', 'Pppq', 'Pppq', 'dGGd', 'Pppq', 'Pppq', 'dGGd', 'Pppq', 'qqqq', '....', '....'],
         },
      },
   },
};

/** Rainbow: crystal plates in a head-to-toe spectrum, white-gold trim, gems in the opposite colour. */
function rainbowColour(tok, bp, x, y, W, H, part) {
   // the spectrum runs head to toe like the set's name: red helm, orange / yellow chest, green / cyan legs, violet boots
   const hue = clamp((bp[1] + 8) / 32) * 0.86 + 0.02 * (x / W);
   const holo = () => mix(spectrum(hue), WHITE, 0.14);
   const gem = spectrum(hue + 0.5);
   switch (tok) {
      case 'p': return holo();
      case 'P': return mix(holo(), WHITE, 0.24);
      case 'q': return scl(holo(), 0.84);
      case 'h': return ramp(GOLD, 1.0);
      case 'G': return ramp(GOLD, 0.82);
      case 'g': return ramp(GOLD, 0.62);
      case 'd': return ramp(GOLD, 0.34);
      case 'o': return hex('#241a4c');
      case '+': return mix(gem, WHITE, 0.8);
      case '*': return gem;
      case '-': return scl(gem, 0.58);
      default: return mix(holo(), WHITE, 0.6);
   }
}

/** Vortex: dark netherite plates with lit / shaded edges, gunmetal trim, burning void glow. */
function vortexColour(tok, bp, x, y) {
   const n = hash(Math.floor(bp[0] * 2), Math.floor(bp[1] * 2), Math.floor(bp[2] * 2), 9);
   switch (tok) {
      case 'p': return ramp(NETH, 0.48 + 0.06 * n);
      case 'P': return ramp(NETH, 0.7);
      case 'q': return ramp(NETH, 0.27);
      case 'h': return ramp(NETH, 1.0);
      case 'G': return ramp(NETH, 0.86);
      case 'g': return ramp(NETH, 0.62);
      case 'd': return ramp(NETH, 0.18);
      case 'o': return ramp(NETH, 0.04);
      case 'w': return ramp(VOID, 0.36);
      case 'v': return ramp(VOID, 0.6);
      case 'V': return ramp(VOID, 0.8);
      case 'x': return ramp(VOID, 0.93);
      case 'X': return ramp(VOID, 1.0);
      default: return ramp(NETH, 0.5);
   }
}

function paintWorn(set) {
   const colour = set === 'rainbow' ? rainbowColour : vortexColour;
   const out = {};
   for (const [layer, parts] of Object.entries(WORN[set])) {
      const tex = new Tex(64, 32);
      for (const [part, design] of Object.entries(parts)) {
         paintPart(tex, part, (face, x, y, W, H, bp) => {
            let key = face;
            if (face === 'right' || face === 'left') {
               key = part === 'head' || part === 'body' ? 'side' : face === 'right' ? 'outer' : 'inner';
            }

            const ix = face === 'right' ? W - 1 - x : x;
            const grid = design[key];
            const ch = grid && grid[y] && grid[y][ix];
            return !ch || ch === '.' ? null : colour(ch, bp, ix, y, W, H, part);
         });
      }

      out[layer] = tex;
   }

   return out;
}


// ---- item definitions ----------------------------------------------------------------------------------------------------

const TRIMS = ['quartz', 'iron', 'netherite', 'redstone', 'copper', 'gold', 'emerald', 'diamond', 'lapis', 'amethyst', 'resin'];

/** The vanilla definition of a netherite piece: the model, or for armour the select on its trim material. */
function vanilla(item) {
   const plain = {type: 'minecraft:model', model: 'minecraft:item/' + item};
   if (!/_(helmet|chestplate|leggings|boots)$/.test(item)) {
      return plain;
   }

   return {type: 'minecraft:select', property: 'minecraft:trim_material',
      cases: TRIMS.map(m => ({when: 'minecraft:' + m, model: {type: 'minecraft:model', model: 'minecraft:item/' + item + '_' + m + '_trim'}})),
      fallback: plain};
}

/**
 * assets/minecraft/items/<item>.json: a select on custom_model_data index 0. Cases already in the file are kept (ours
 * are replaced in place / appended), and so is its fallback; a new file falls back to the vanilla definition.
 */
function definition(item, cases) {
   const rel = 'assets/minecraft/items/' + item + '.json';
   const file = path.join(PACK, rel);
   let def = {model: {type: 'minecraft:select', property: 'minecraft:custom_model_data', index: 0, cases: [], fallback: vanilla(item)}};
   if (fs.existsSync(file)) {
      const old = JSON.parse(fs.readFileSync(file, 'utf8'));
      const m = old.model || {};
      if (m.type === 'minecraft:select' && m.property === 'minecraft:custom_model_data' && (m.index || 0) === 0) {
         def = old;
         def.model.cases = def.model.cases || [];
         def.model.fallback = def.model.fallback || vanilla(item);
      } else {
         def.model.fallback = m;
      }
   }

   const list = def.model.cases;
   for (const [when, model] of cases) {
      const c = {when, model: {type: 'minecraft:model', model}};
      const i = list.findIndex(e => e.when === when);
      if (i >= 0) {
         list[i] = c;
      } else {
         list.push(c);
      }
   }

   writeJson(rel, def);
   return list.length;
}

// ---- build everything ----------------------------------------------------------------------------------------------------

function buildAll() {
   const out = {models: {}, worn: {}};
   for (const set of Object.keys(SETS)) {
      const shaders = SETS[set];
      for (const pc of PIECES) {
         const els = typeof pc.build === 'function' ? pc.build(set) : pc.build[set]();
         for (const el of els) {
            for (const v of [...el.from, ...el.to]) {
               if (v < -16 || v > 32) {
                  throw new Error(set + '_' + pc.key + ': element out of bounds ' + JSON.stringify(el.from) + JSON.stringify(el.to));
               }
            }

            if (el.rot && ![-45, -22.5, 0, 22.5, 45].includes(el.rot.angle)) {
               throw new Error(set + '_' + pc.key + ': angle ' + el.rot.angle);
            }
         }

         const lay = layout(els);
         const tex = paint(els, lay, shaders);
         const display = pc.kind === TOOL ? toolDisplay(els) : pc.kind === SHARD ? shardDisplay(els) : armourDisplay(els);
         const id = set + '_' + pc.key;
         out.models[id] = {id, set, piece: pc.key, kind: pc.kind, els, lay, tex, display, json: modelJson(id, els, lay, display, 'front')};
      }

      out.worn[set] = paintWorn(set);
   }

   return out;
}

function write(built) {
   const byItem = {};
   for (const m of Object.values(built.models)) {
      const {F, N, data} = m.tex;
      writeFile('assets/vortex/textures/item/set/' + m.id + '.png', encodePng(F, F * N, data));
      const sh = SETS[m.set];
      writeJson('assets/vortex/textures/item/set/' + m.id + '.png.mcmeta', {animation: {frametime: sh.frametime, interpolate: true}});
      writeJson('assets/vortex/models/item/set/' + m.id + '.json', m.json);
      const item = m.kind === SHARD ? SHARD_ITEM[m.set] : 'netherite_' + m.piece;
      (byItem[item] = byItem[item] || []).push([m.kind === SHARD ? 'vortex:shard/' + m.set : 'vortex:gear/' + m.id, 'vortex:item/set/' + m.id]);
   }

   for (const [set, w] of Object.entries(built.worn)) {
      writeFile('assets/vortex/textures/entity/equipment/humanoid/' + set + '.png', encodePng(64, 32, w.humanoid.d));
      writeFile('assets/vortex/textures/entity/equipment/humanoid_leggings/' + set + '.png', encodePng(64, 32, w.humanoid_leggings.d));
      writeJson('assets/vortex/equipment/' + set + '.json',
         {layers: {humanoid: [{texture: 'vortex:' + set}], humanoid_leggings: [{texture: 'vortex:' + set}]}});
   }

   for (const [item, cases] of Object.entries(byItem)) {
      const n = definition(item, cases);
      console.log(item + '.json: ' + n + ' cases');
   }
}

module.exports = {buildAll, M4, encodePng, faceGeom, elMatrix, DIRS, WORN_PARTS, boxFaces, Tex, ramp, VOID, NETH, GOLD, spectrum, hex, mix,
   clamp, frac, unit, sub, add, dot, scl};

if (require.main === module) {
   PACK = path.resolve(process.argv[2] || '.');
   const built = buildAll();
   write(built);
   for (const m of Object.values(built.models)) {
      console.log(m.id + ': ' + m.els.length + ' elements, texture ' + m.tex.F + 'x' + m.tex.F + ' x' + m.tex.N + ' frames');
   }

   if (process.argv[3] && !process.argv[3].startsWith('--')) {
      require('./SetPreview.js').preview(built, process.argv[3]);
      console.log('preview: ' + process.argv[3]);
   }

   const shardArg = process.argv.find(a => a.startsWith('--shards='));
   if (shardArg) {
      require('./SetPreview.js').shardSheet(built, shardArg.slice(9));
      console.log('shard sheet: ' + shardArg.slice(9));
   }

   if (process.argv[4] && !process.argv[4].startsWith('--')) {
      // the tools close up, edge-on included; a fifth argument (an older pack root) adds its tools edge-on for comparison
      require('./SetPreview.js').toolSheet(built, process.argv[4], process.argv[5]);
      console.log('tool sheet: ' + process.argv[4]);
   }
}
