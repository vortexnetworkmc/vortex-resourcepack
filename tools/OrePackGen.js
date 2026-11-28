#!/usr/bin/env node
'use strict';
/*
 * Draws the ore drop icons of the vortex-skyblock pack (mining module: the item every custom ore drops, custom_model_data
 * "vortex:item/<ore>" -> vortex:item/ore/<ore>). The ore BLOCKS are not drawn here: they keep their original art.
 *
 * Each icon is 16x16 pixel art drawn here (nothing vanilla is read or copied): a map of regions (the facets of a cut
 * stone, the faces of a crystal, rock), each region a tone of the ore's hue-shifted 8-tone palette (0 outline .. 7
 * highlight), an outline that is darker on the shadow side, specular pixels and sparkles. Richness rises with the tier:
 * rough Amethyst / Topaz / Jade, polished cut Sapphire / Ruby / Onyx, and Moonstone / Sunstone / Voidstone / Starfall with a
 * slow glint sweeping across them, their own inner light (sheen, glitter, a pulsing crack, a starry core) and twinkling
 * sparkles, animated through .png.mcmeta (interpolated).
 *
 * Writes assets/vortex/textures/item/ore/<ore>.png (+ .png.mcmeta for the animated ones) and, with a second argument, a
 * preview sheet (older icons for comparison come from the given pack roots):
 *
 *     node tools/OrePackGen.js <pack root> [preview.png [older pack root ...]]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const TAU = Math.PI * 2;
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function hash(a, b = 0, c = 0, d = 0) {
   let h = Math.imul((a | 0) ^ 0x2545f491, 0x9e3779b1);
   h = Math.imul(h ^ (b | 0) ^ (h >>> 15), 0x85ebca6b);
   h = Math.imul(h ^ (c | 0) ^ (h >>> 13), 0xc2b2ae35);
   h = Math.imul(h ^ (d | 0) ^ (h >>> 16), 0x27d4eb2f);
   h ^= h >>> 15;
   return (h >>> 0) / 4294967296;
}

// ---- the icons -----------------------------------------------------------------------------------------------------------
// The icons keep the shapes of the first redraw (drawn tone by tone: a..f dark .. light, x / y / z rock, w / v onyx band,
// g the ore's own light, '.' clear) and are enriched on top of them, per ore:
//   remap  the six tones onto an 8-tone hue-shifted palette (0 outline .. 7 highlight)
//   rim    the outline is lighter on the lit (top-left) side; just inside the shadow-side outline light bounces back
//   cut    sapphire / ruby: brilliant facets inside the silhouette (a table, star facets, girdle facets, lit from the top-left)
//   over   hand-placed pixels: highlights, facet edges, inclusions, sparkles ('s' / 'r')

const BASE = {
   amethyst: ['................', '.......a........', '......aea.......', '..a...aeda...a..', '.aea..aedba.aea.', '.adba.adcba.adba',
      '.adcbaadcbaadcba', '..adcbadcbaadcba', '..adcbadcbadcba.', '...adcbdcbadcba.', '...zzadcbdcbaz..', '..zyyzaccbazyz..',
      '.zyyyyzaazyyyz..', '.xzyyyyzzyyyzx..', '..xxzzzzzzzzx...', '................'],
   topaz: ['................', '................', '.....aaaa.......', '....adeeda.aa...', '...adeffedaeda..', '..adeeedddcdcba.',
      '..adeddcccccba..', '.adddccdccccba..', '.adccccdcccbba..', '..acccccccbbba..', '..abcccccbbbaa..', '...abbccbbbaa...',
      '....aabbbaaa....', '......aaaa......', '................', '................'],
   jade: ['................', '................', '....aaaaaa......', '...adeeeedaa....', '..adeedddeedaa..', '..adedcccdddeba.',
      '.adedccccccdcba.', '.adecccdccccbba.', '.adccccdeccccba.', '..acccccdccbbba.', '..abcccccdcbba..', '...abbccccdba...',
      '....aabbbbaa....', '......aaaa......', '................', '................'],
   sapphire: ['................', '................', '.....aaaaaa.....', '...aaeeffeeaa...', '..aeedddddeeba..', '.aedcdeeedcdcba.',
      '.aedcceffeccdba.', '.adcccedecccbba.', '.adccccdccccbba.', '.abcccccccccbba.', '..abccccccccba..', '...abbcccbbba...',
      '....aabbbbaa....', '......aaaa......', '................', '................'],
   ruby: ['................', '................', '...aaaaaaaaaa...', '..aeeeeeeeeeda..', '.aeedddddddddca.', '.aedeeeeeeedcba.',
      '.aedeffeeeedcba.', '.aedefeeeeedcba.', '.aedeeeeeedccba.', '.aedeeeeedcccba.', '.aeddcccccccbba.', '.adcccccccccbba.',
      '..abbbbbbbbbba..', '...aaaaaaaaaa...', '................', '................'],
   onyx: ['................', '................', '.........aaaaa..', '......aaaedccba.', '...aaaedcwwvcba.', '.aaedcwwvvccbba.',
      'aedcwwvccccbba..', 'adcvvccccbbbaa..', 'acccccbbbbaab...', 'abbbbbbaaabb....', 'aaabbaaabbb.....', '.aaaaaaaaa......',
      '................', '................', '................', '................'],
   moonstone: ['................', '................', '.....aaaaa......', '...aaddeedaa....', '..addeeeedcba...', '..adeeggedccba..',
      '.addeggggdccba..', '.adcegggdcccba..', '.adccdddcccbba..', '.abccccccbbba...', '..abbcccbbbaa...', '...aabbbbaaa....',
      '.....aaaaa......', '................', '................', '................'],
   sunstone: ['................', '................', '......aaaa......', '....aadegdaa....', '...adegdddcba...', '..adeddgdccba...',
      '..addgdccgcbba..', '.adddccdccbbba..', '.adcgccccgcbba..', '.acccccgcbbba...', '..abcgccbbbba...', '...abbbbbaaa....',
      '....aaaaaa......', '................', '................', '................'],
   voidstone: ['................', '...........aa...', '..........abda..', '.........abgca..', '...aa...abgcba..', '..abda.abgcba...',
      '..abcdabgcbba...', '...abgggccba....', '...abcgccba.....', '..abccgcba......', '.abccgcba.......', '.abccbba........',
      '..aabba.........', '....aa..........', '................', '................'],
   starfall: ['.............g..', '..g.............', '.........aa.....', '........adea....', '.......adegea...', '..g...adegecba..',
      '.....adeggecba..', '....adegggcba...', '...adeggecba....', '...adegecba..g..', '..adeecbba......', '..adecbba.......',
      '..abbbaa........', '...aaa......g...', '.g..............', '................'],
};
const REMAP = {a: 0, b: 2, c: 3, d: 5, e: 6, f: 7, w: 6, v: 5, x: 1, y: 3, z: 5};

const ORES = [
   {id: 'amethyst', tier: 1, pal: ['#200d38', '#3a1a60', '#55298c', '#7540bb', '#965ee0', '#b98aff', '#ddc4ff', '#fbf4ff'],
      rock: ['#16161b', '#26262d', '#36363e', '#494952', '#5e5e69', '#777782', '#94949f', '#b8b8c2'],
      // tips and ridges catch the light, a lit edge down each crystal's left face, the rock's top lit
      over: [[7, 2, 7], [3, 4, 7], [14, 4, 7], [8, 4, 6], [8, 5, 6], [8, 6, 6], [2, 5, 6], [2, 6, 6], [13, 5, 6], [13, 6, 6], [12, 6, 6],
         [9, 7, 6], [3, 3, 0], [4, 12, 'z'], [3, 11, 'z'], [5, 13, 'z'], [11, 12, 'z'], [12, 11, 'z'], [2, 13, 'y']]},
   {id: 'topaz', tier: 2, pal: ['#3a1405', '#6b280a', '#a04311', '#cf671a', '#ee8d28', '#ffb445', '#ffd889', '#fff6dc'],
      // a facet edge across the nugget, a lit bump on its right, tiny pale inclusions
      over: [[11, 4, 7], [5, 5, 7], [10, 8, 5], [9, 9, 4]]},
   {id: 'jade', tier: 3, pal: ['#052616', '#0b4325', '#136234', '#1c8646', '#2fa95c', '#58cc82', '#9deab7', '#effff4'], mottle: 1,
      // cloudy jade: pale veils, a polished highlight, darker clouds
      over: [[5, 3, 7], [4, 4, 7], [8, 8, 6], [9, 7, 5], [10, 10, 4]]},
   {id: 'sapphire', tier: 4, pal: ['#050a33', '#0a185e', '#112a92', '#1b42c8', '#2d62ee', '#5a8cff', '#a6caff', '#f4f9ff'], cut: 'oval',
      over: [[13, 1, 's'], [12, 1, 'r'], [14, 1, 'r'], [13, 0, 'r'], [13, 2, 'r']]},
   {id: 'ruby', tier: 5, pal: ['#2a0216', '#560522', '#8c0a26', '#bd1229', '#e2283a', '#ff5a58', '#ffa08a', '#fff2ea'], cut: 'cushion',
      over: [[14, 1, 's'], [13, 1, 'r'], [15, 1, 'r'], [14, 0, 'r'], [14, 2, 'r']]},
   {id: 'onyx', tier: 6, pal: ['#040406', '#0e0e13', '#1a1a22', '#282832', '#3d3d4b', '#9a9aa8', '#e6e6ee', '#ffffff'],
      // a polished slab: a long reflection on the top face, the bands' bright edges, a glint at the corner
      over: [[10, 3, 6], [9, 4, 5], [11, 3, 7], [12, 5, 4], [11, 6, 4], [10, 7, 4], [9, 8, 3], [5, 5, 7], [6, 6, 5], [3, 6, 7], [12, 3, 4],
         [13, 1, 's'], [12, 1, 'r'], [14, 1, 'r'], [13, 0, 'r']]},
   {id: 'moonstone', tier: 7, pal: ['#323b58', '#56628a', '#7c88ad', '#a3aecb', '#c4cde3', '#dde4f2', '#f0f4fb', '#ffffff'],
      light: ['#86c8ff', '#b9a6ff'], anim: {frames: 20, frametime: 3}, lift: 1,
      over: [[4, 4, 7], [5, 4, 7], [4, 5, 6], [6, 3, 6], [11, 9, 4], [10, 10, 4], [12, 13, 's'], [11, 13, 'r'], [13, 13, 'r'], [12, 14, 'r']]},
   {id: 'sunstone', tier: 8, pal: ['#3d0f04', '#6e1f07', '#a3360b', '#d15914', '#ef7e22', '#ff9f38', '#ffc96a', '#fff3c4'],
      anim: {frames: 20, frametime: 3},
      over: [[5, 3, 7], [4, 4, 7], [5, 4, 6], [9, 4, 'g'], [11, 7, 'g'], [6, 10, 'g'], [10, 9, 4], [11, 10, 4], [13, 12, 's']]},
   {id: 'voidstone', tier: 9, pal: ['#0d0418', '#1e0836', '#32105a', '#4c1a85', '#6a28b0', '#8e3fdb', '#c47aff', '#ffe6ff'],
      anim: {frames: 20, frametime: 3},
      over: [[12, 2, 7], [11, 3, 6], [4, 5, 6], [3, 6, 5], [13, 4, 4], [12, 5, 3], [11, 6, 3], [5, 12, 's'], [12, 10, 's']]},
   {id: 'starfall', tier: 10, pal: ['#06243a', '#0c3d5e', '#145e85', '#1e86ad', '#33b1d2', '#68d6ec', '#b2f2fb', '#ffffff'],
      anim: {frames: 20, frametime: 3},
      over: [[10, 3, 7], [9, 4, 7], [8, 5, 7], [12, 7, 4], [11, 8, 4], [10, 9, 3], [3, 11, 5]]},
];

const solid = ch => ch && !'.sr'.includes(ch);

/** The brilliant cut inside a silhouette: table, star facets, girdle facets, lit from the top-left. */
function cutTone(kind, x, y, b) {
   const cx = (b[0] + b[2] + 1) / 2, cy = (b[1] + b[3] + 1) / 2, rx = (b[2] - b[0] + 1) / 2, ry = (b[3] - b[1] + 1) / 2;
   const u = (x + 0.5 - cx) / rx, v = (y + 0.5 - cy) / ry;
   const p = kind === 'cushion' ? 3.2 : 2;
   const r = Math.pow(Math.pow(Math.abs(u), p) + Math.pow(Math.abs(v), p), 1 / p);
   if (r < 0.5) {
      // the table: bright, a white highlight up-left, a reflection low-right
      if (u > -0.5 && u < -0.05 && v > -0.55 && v < -0.1) {
         return 7;
      }

      if (u > 0.12 && u < 0.4 && v > 0.12 && v < 0.4) {
         return 6;
      }

      return u + v < -0.25 ? 5 : u + v > 0.4 ? 3 : 4;
   }

   const th = Math.atan2(v, u), sec = Math.round(th / (Math.PI / 4)), phi = sec * Math.PI / 4;
   const lit = -(Math.cos(phi) + Math.sin(phi)) / Math.SQRT2;   // 1 facing the top-left light .. -1
   let t = 3 + Math.round(1.4 * lit);
   if (r < 0.74) {
      t += 1;                                                    // star facets
      if (lit < -0.6) {
         t = 5;                                                  // light leaving the stone through the far facets
      }
   } else if (th - phi > 0) {
      t -= 1;                                                    // girdle facets, alternating
   }

   return clamp(t, 1, 6);
}

/** The tone (palette, index, char) of every pixel of an icon, before animation. */
function tones(o) {
   const G = BASE[o.id], out = new Array(256).fill(null);
   let b = [16, 16, -1, -1];
   for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
         if (G[y][x] !== '.') {
            b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
         }
      }
   }

   const open = (x, y) => !solid((G[y] || '')[x]);
   for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
         const ch = G[y][x];
         if (ch === '.') {
            continue;
         }

         if (ch === 'g') {
            out[y * 16 + x] = {pal: 'main', t: 6, ch};
            continue;
         }

         const pal = 'xyz'.includes(ch) ? 'rock' : 'main';
         let t = REMAP[ch];
         const edgeShadow = open(x + 1, y) || open(x, y + 1), edgeLit = open(x - 1, y) || open(x, y - 1);
         if (ch === 'a' || ch === 'x') {
            // the outline: a step lighter where it faces the light only
            t = edgeLit && !edgeShadow ? 1 : 0;
         } else if (o.cut && !edgeShadow && !edgeLit) {
            t = cutTone(o.cut, x, y, b);
         }

         if (o.lift && t > 0) {
            t += o.lift;                                // a pale stone: its body sits a step higher on the palette
         }

         if (o.mottle && ch === 'c') {
            const h = hash(x, y, 23);
            t += h < 0.25 ? 1 : h > 0.8 ? -1 : 0;
         }

         out[y * 16 + x] = {pal, t, ch};
      }
   }

   // light bouncing back just inside the shadow-side outline
   for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
         const p = out[y * 16 + x];
         if (!p || p.t === 0 || p.ch === 'g' || p.pal !== 'main') {
            continue;
         }

         const q = (xx, yy) => xx < 16 && yy < 16 ? out[yy * 16 + xx] : null;
         const r1 = q(x + 1, y), d1 = q(x, y + 1);
         if (p.t <= 3 && ((r1 && r1.t === 0 && open(x + 2, y)) || (d1 && d1.t === 0 && open(x, y + 2)))) {
            p.t += 1;
         }
      }
   }

   for (const [x, y, t] of o.over || []) {
      if (t === 's' || t === 'r' || t === 'g') {
         out[y * 16 + x] = {pal: 'main', t: {s: 7, r: 5, g: 6}[t], ch: t};
      } else if (typeof t === 'string') {
         out[y * 16 + x] = {pal: 'rock', t: REMAP[t], ch: t};
      } else {
         out[y * 16 + x] = {pal: 'main', t, ch: String(t)};
      }
   }

   return out.map(p => p && {...p, t: clamp(p.t, 0, 7)});
}

/** The icon's frames (RGBA, 16 x 16N). */
function frames(o) {
   const tn = tones(o), N = o.anim ? o.anim.frames : 1, buf = new Uint8Array(1024 * N);
   const P = {main: o.pal.map(hex)};
   if (o.rock) {
      P.rock = o.rock.map(hex);
   }

   for (let f = 0; f < N; f++) {
      const ph = f / N;
      for (let i = 0; i < 256; i++) {
         const p = tn[i];
         if (!p) {
            continue;
         }

         const x = i % 16, y = i >> 4;
         let c = P[p.pal][p.t];
         if (o.anim) {
            if (p.ch === 'g') {
               c = innerLight(o, P.main, x, y, ph);
            } else if (p.ch === 's' || p.ch === 'r') {
               // sparkles twinkle, each on its own beat
               const w = Math.sin(TAU * (ph + hash(x, y, o.tier)));
               if (w < 0.15) {
                  continue;
               }

               c = mix(P.main[p.ch === 's' ? 5 : 4], P.main[7], p.ch === 's' ? w : w * 0.5);
            }

            // the glint: a soft band sweeping from the top-left across the stone, then a pause
            if (p.pal === 'main' && p.ch !== 's' && p.ch !== 'r') {
               const d = (x + y) - (-6 + ph * 1.7 * 36);
               const k = Math.exp(-d * d / 5) * (p.t === 0 ? 0.25 : 0.5);
               c = mix(c, P.main[7], k);
            }
         }

         buf[(f * 256 + i) * 4] = clamp(Math.round(c[0]), 0, 255);
         buf[(f * 256 + i) * 4 + 1] = clamp(Math.round(c[1]), 0, 255);
         buf[(f * 256 + i) * 4 + 2] = clamp(Math.round(c[2]), 0, 255);
         buf[(f * 256 + i) * 4 + 3] = 255;
      }
   }

   return buf;
}

/** The top tiers' own light ('g' pixels), per frame. */
function innerLight(o, pal, x, y, ph) {
   switch (o.id) {
      case 'moonstone': {
         // adularescence: a blue / violet sheen floating over the stone
         const w = 0.5 + 0.5 * Math.sin(TAU * (ph - (x - y) / 10));
         return mix(mix(pal[6], hex(o.light[0]), 0.7), hex(o.light[1]), 0.65 * w);
      }

      case 'sunstone': {
         // glitter: each fleck catches the light on its own beat
         const w = Math.max(0, Math.sin(TAU * (ph + hash(x, y, 31))));
         return mix(pal[6], pal[7], w);
      }

      case 'voidstone': {
         // the crack's light pulses down the shard
         const w = 0.5 + 0.5 * Math.sin(TAU * (ph * 2 + (x - y) / 9));
         return mix(pal[6], pal[7], w);
      }

      default: {
         // the star's core breathes
         const w = 0.5 + 0.5 * Math.sin(TAU * ph);
         return mix(pal[6], pal[7], 0.4 + 0.6 * w);
      }
   }
}

// ---- files ---------------------------------------------------------------------------------------------------------------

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

let PACK = '.';

function build() {
   for (const o of ORES) {
      const g = BASE[o.id];
      if (g.length !== 16 || g.some(r => r.length !== 16)) {
         throw new Error(o.id + ': grid is not 16x16: ' + g.map(r => r.length).join(','));
      }

      o.frames = frames(o);
   }

   return ORES;
}

function write(ores) {
   for (const o of ores) {
      const f = path.join(PACK, 'assets/vortex/textures/item/ore/' + o.id);
      fs.mkdirSync(path.dirname(f), {recursive: true});
      fs.writeFileSync(f + '.png', encodePng(16, 16 * (o.anim ? o.anim.frames : 1), o.frames));
      if (o.anim) {
         fs.writeFileSync(f + '.png.mcmeta', JSON.stringify({animation: {frametime: o.anim.frametime, interpolate: true}}, null, 2) + '\n');
      } else if (fs.existsSync(f + '.png.mcmeta')) {
         fs.unlinkSync(f + '.png.mcmeta');
      }
   }
}

module.exports = {build, ORES, encodePng, hex, mix};

if (require.main === module) {
   PACK = path.resolve(process.argv[2] || '.');
   const ores = build();
   write(ores);
   console.log('ore icons: ' + ores.map(o => o.id + (o.anim ? ' (animated)' : '')).join(', '));
   if (process.argv[3]) {
      require('./OrePreview.js').preview(ores, process.argv[3], process.argv.slice(4));
      console.log('preview: ' + process.argv[3]);
   }
}
