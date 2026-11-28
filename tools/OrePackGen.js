#!/usr/bin/env node
'use strict';
/*
 * Generates the custom ore art of the vortex-skyblock pack (mining module: ten ores, tier 1 Amethyst .. tier 10 Starfall).
 * Everything is drawn here: a tileable rock per ore (the stone of its dungeon zone), natural ore clusters / veins drawn as
 * masks and shaded from the top-left (each cluster casts a shadow into the rock), and for the top tiers a glowing layer
 * (light_emission, animated). No vanilla texture is read or copied into the pack.
 *
 * The mining module stamps "vortex:ore/<ore>[_depleted]" on the item display over each node and "vortex:seed/<ore>" on Ore
 * Seeds (both draw vortex:block/ore/<ore>[_depleted]), and "vortex:item/<ore>" on the ore drops (vortex:item/ore/<ore>).
 * Those item definitions already exist; this only rewrites the models and textures.
 *
 * Writes:
 *   assets/vortex/textures/block/ore/<ore>.png, <ore>_depleted.png      16x16
 *   assets/vortex/textures/block/ore/<ore>_glow.png (+ .mcmeta)        tiers 7-10: the glowing ore pixels, animated
 *   assets/vortex/models/block/ore/<ore>.json                          cube_all; tiers 7-10 a cube plus a glowing shell
 *   assets/vortex/textures/item/ore/<ore>.png (+ .mcmeta when animated) 16x16 drop icons
 * and, with a second argument, a preview sheet (old art from a backup root and vanilla zone rock for the mine walls are
 * optional, preview only):
 *
 *     node tools/OrePackGen.js <pack root> [preview.png [old pack root] [vanilla assets/minecraft]]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const frac = v => v - Math.floor(v);
const TAU = Math.PI * 2;
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

function hash(a, b = 0, c = 0, d = 0) {
   let h = Math.imul((a | 0) ^ 0x2545f491, 0x9e3779b1);
   h = Math.imul(h ^ (b | 0) ^ (h >>> 15), 0x85ebca6b);
   h = Math.imul(h ^ (c | 0) ^ (h >>> 13), 0xc2b2ae35);
   h = Math.imul(h ^ (d | 0) ^ (h >>> 16), 0x27d4eb2f);
   h ^= h >>> 15;
   return (h >>> 0) / 4294967296;
}

// ---- rock ------------------------------------------------------------------------------------------------------------
// Five tones dark .. light. Value noise on the 16x16 torus (so the block tiles), quantised by rank so every rock keeps the
// same balance of tones; per style a stretch (deepslate's layers), grain and specks.

const ROCKS = {
   deepslate: {tones: ['#26262c', '#33333a', '#414148', '#505058', '#63636b'], cell: [[8, 3], [4, 2]], grain: 0.18},
   tuff: {tones: ['#4a4f47', '#585d54', '#666b61', '#757a6f', '#888c80'], cell: [[6, 6], [3, 3]], grain: 0.3, specks: 0.07},
   calcite: {tones: ['#b0b1aa', '#c2c3bc', '#d3d4cd', '#e0e1db', '#eeefea'], cell: [[8, 8], [4, 4]], grain: 0.12},
   icyslate: {tones: ['#222833', '#2e3542', '#3b4351', '#4a5363', '#5f6979'], cell: [[8, 3], [4, 2]], grain: 0.18},
   blackstone: {tones: ['#18151a', '#221e25', '#2d2830', '#39323c', '#4a414d'], cell: [[4, 4], [2, 2]], grain: 0.35},
   andesite: {tones: ['#7f807b', '#8e8f8a', '#9d9e99', '#adaea9', '#c0c1bc'], cell: [[6, 6], [3, 3]], grain: 0.25, specks: 0.05},
   nightslate: {tones: ['#1a1e2b', '#222737', '#2b3143', '#363d52', '#454d65'], cell: [[8, 4], [4, 2]], grain: 0.2},
   basalt: {tones: ['#221c1e', '#2d2627', '#393031', '#463b3b', '#574a48'], cell: [[3, 8], [2, 4]], grain: 0.25},
   obsidian: {tones: ['#0c0812', '#130d1c', '#1b1327', '#251a35', '#352549'], cell: [[8, 8], [4, 4]], grain: 0.15, glints: 0.04},
   nightsky: {tones: ['#090c1a', '#0e1427', '#141c36', '#1c2747', '#26345c'], cell: [[8, 8], [4, 4]], grain: 0.12},
};
const SHARE = [0.08, 0.2, 0.42, 0.22, 0.08];

function vnoise(seed, cw, ch, x, y) {
   const nx = 16 / cw, ny = 16 / ch;
   const gx = x / cw, gy = y / ch, x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
   const v = (i, j) => hash(((i % nx) + nx) % nx, ((j % ny) + ny) % ny, seed, cw * 31 + ch);
   const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
   return (v(x0, y0) * (1 - sx) + v(x0 + 1, y0) * sx) * (1 - sy) + (v(x0, y0 + 1) * (1 - sx) + v(x0 + 1, y0 + 1) * sx) * sy;
}

/** Rock tone index 0..4 per pixel. */
function rockTones(kind, seed) {
   const R = ROCKS[kind], val = [];
   for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
         let v = 0.6 * vnoise(seed, R.cell[0][0], R.cell[0][1], x, y) + 0.4 * vnoise(seed + 7, R.cell[1][0], R.cell[1][1], x, y);
         v = v * (1 - R.grain) + R.grain * hash(x, y, seed, 99);
         val.push(v);
      }
   }

   const order = val.map((v, i) => i).sort((a, b) => val[a] - val[b]);
   const tone = new Array(256);
   let k = 0;
   SHARE.forEach((s, t) => {
      const n = Math.round(s * 256);
      for (let i = 0; i < n && k < 256; i++) {
         tone[order[k++]] = t;
      }
   });
   while (k < 256) {
      tone[order[k++]] = 4;
   }

   if (R.specks) {
      for (let i = 0; i < 256; i++) {
         const h = hash(i, seed, 5);
         if (h < R.specks / 2) {
            tone[i] = 4;
         } else if (h < R.specks) {
            tone[i] = 0;
         }
      }
   }

   return tone;
}

// ---- the ores ----------------------------------------------------------------------------------------------------------
// mask: '#' ore (shaded automatically), 's' ore sheen / star / forced glint, '.' rock. Palettes a..f: darkest edge ..
// glint. style: gem (clusters with a glint), vein, banded (black with white bands), pearl, ember, crack, star.

const ORES = [
   {id: 'amethyst', tier: 1, rock: 'deepslate', style: 'gem', pal: ['#3a1c5e', '#5c3090', '#8550c4', '#ad7cec', '#d6b5ff', '#fbf1ff'],
      mask: ['................', '...........#....', '....#.....##.#..', '...##.#...##.##.', '...##.##.######.', '..######..####..',
         '..#####.........', '...###..........', '................', '................', '........#.......', '..#....##.#.....',
         '.##...######..#.', '.###...####..##.', '.............##.', '................']},
   {id: 'topaz', tier: 2, rock: 'tuff', style: 'gem', pal: ['#6b3507', '#a3570c', '#d9891c', '#f5b73d', '#ffdc85', '#fff6d6'],
      mask: ['................', '..##............', '.####......###..', '.####.....#####.', '..##......####..', '...........##...',
         '................', '......###.......', '.....#####......', '.....####.......', '......##....##..', '...........####.',
         '..##.......###..', '.####...........', '..##............', '................']},
   {id: 'jade', tier: 3, rock: 'calcite', style: 'mottle', pal: ['#0d4426', '#17663a', '#22894e', '#3fb067', '#86e0a2', '#e0ffe9'],
      mask: ['................', '...###......##..', '..#####...####..', '..######..###...', '...####.........', '....##.....##...', '..........####..', '.........######.', '...##.....####..', '..####.....##...', '..#####.........', '...###....###...', '..........####..', '.##.......###...', '.###............', '................']},
   {id: 'sapphire', tier: 4, rock: 'icyslate', style: 'gem', pal: ['#0b1c5c', '#163389', '#2350c2', '#477cf0', '#93b9ff', '#f0f6ff'],
      mask: ['................', '...##...........', '..####..........', '..####.....##...', '...###....####..', '..........#####.',
         '...........####.', '............##..', '.....##.........', '....####........', '....#####.......', '.....###........',
         '.##.........#...', '.##........###..', '...........##...', '................']},
   {id: 'ruby', tier: 5, rock: 'blackstone', style: 'gem', pal: ['#470612', '#7d0f1f', '#b91d30', '#e6394a', '#ff8088', '#ffe3e5'],
      mask: ['................', '...#.#..........', '..##.##.........', '..#####...#.#...', '...###...##.##..', '....#....#####..', '..........###...', '................', '......#.#.......', '.....##.##......', '.....#####...#..', '..#...###...###.', '.###.........#..', '.###....#.......', '..#....###......', '................']},
   {id: 'onyx', tier: 6, rock: 'andesite', style: 'banded', pal: ['#060608', '#121217', '#1e1e25', '#3a3a45', '#d2d2d8', '#f4f4f7'],
      mask: ['................', '..####..........', '.######...###...', '.#######.#####..', '.######..######.', '..ssss...#####..', '..........sss...', '................', '....####........', '...######...##..', '...#######.####.', '....######.####.', '.##..ssss...ss..', '####............', '.ss.............', '................']},
   {id: 'moonstone', tier: 7, rock: 'nightslate', style: 'pearl', pal: ['#56658a', '#8a9ab8', '#c4cee3', '#e4eaf6', '#ffffff', '#8fd0ff'],
      glow: {frames: 12, frametime: 5},
      mask: ['................', '...........##...', '...##.....####..', '..####....##s#..', '..##s#.....##...', '...##...........',
         '................', '.......###......', '......#####.....', '......###s#.....', '.......###......', '.##.........##..',
         '####.......####.', '.#s#.......##s#.', '............##..', '................']},
   {id: 'sunstone', tier: 8, rock: 'basalt', style: 'ember', pal: ['#7a1d05', '#b8420b', '#e57a12', '#ffb22e', '#ffe07a', '#fffbe0'],
      glow: {frames: 10, frametime: 3},
      mask: ['................', '....#...........', '...##.....#.....', '..####...###....', '..#####.####....', '...###...##....#',
         '....#.........##', '..........#.....', '.......#.###....', '......#######...', '..#....#####....', '.###....###.....',
         '..##......#.....', '............##..', '...........###..', '................']},
   {id: 'voidstone', tier: 9, rock: 'obsidian', style: 'crack', pal: ['#3a0a52', '#6a14a0', '#a32ee0', '#d067ff', '#f2b8ff', '#fff2ff'],
      glow: {frames: 16, frametime: 3},
      mask: ['................', '..#.............', '..#.........##..', '...#.......#....', '...##.....#.....', '.....#....#.....', '.....#.....#....', '......##....#...', '........#...#...', '........#....#..', '.......#.....#..', '......#.......#.', '.....##.........', '....#.....##....', '....#.....##....', '................']},
   {id: 'starfall', tier: 10, rock: 'nightsky', style: 'star', pal: ['#0f4d69', '#177ea2', '#2bb4d5', '#6fe2f4', '#c4fbff', '#ffffff'],
      glow: {frames: 16, frametime: 4},
      mask: ['................', '..s.........s...', '........##......', '.......####.....', '...##..####..s..', '..####..##......',
         '..###..........s', '.s........###...', '.........#####..', '....s.....###...', '..##.........s..', '.####..##.......',
         '.###..####......', '......###...s...', '..s.............', '..........s.....']},
];

// ---- shading -------------------------------------------------------------------------------------------------------------

const at = (m, x, y) => m[((y % 16) + 16) % 16][((x % 16) + 16) % 16];
const isOre = (m, x, y) => at(m, x, y) !== '.';

/** Connected clusters (4-neighbour, wrapping) -> cluster id per pixel. */
function clusters(m) {
   const id = new Array(256).fill(-1);
   let n = 0;
   for (let i = 0; i < 256; i++) {
      if (id[i] >= 0 || !isOre(m, i % 16, i >> 4)) {
         continue;
      }

      const st = [i];
      id[i] = n;
      while (st.length) {
         const k = st.pop(), x = k % 16, y = k >> 4;
         for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const xx = (x + dx + 16) % 16, yy = (y + dy + 16) % 16, j = yy * 16 + xx;
            if (id[j] < 0 && isOre(m, xx, yy)) {
               id[j] = n;
               st.push(j);
            }
         }
      }

      n++;
   }

   return {id, n};
}

/** Tone 0..5 of an ore pixel from its neighbours: lit from the top-left. */
function oreTone(o, x, y, cl) {
   const m = o.mask, ch = at(m, x, y);
   const up = isOre(m, x, y - 1), dn = isOre(m, x, y + 1), lf = isOre(m, x - 1, y), rt = isOre(m, x + 1, y);
   const light = (up ? 0 : 1) + (lf ? 0 : 1), dark = (dn ? 0 : 1) + (rt ? 0 : 1);
   let t = clamp(2 + light - dark, 0, 4);
   switch (o.style) {
      case 'banded':
         // black body, the white band inside, a grey gloss on the lit edge
         if (ch === 's') {
            return isOre(m, x, y - 1) && at(m, x, y - 1) !== 's' ? 4 : 5;
         }

         return light && !dark ? 3 : dark ? 0 : light ? 2 : 1;
      case 'pearl':
         if (ch === 's') {
            return 5;
         }

         return light === 2 ? 4 : light ? 3 : dark === 2 ? 0 : dark ? 1 : 2;
      case 'ember':
         return !light && !dark ? 4 : light === 2 ? 5 : light ? 3 : dark === 2 ? 0 : dark ? 1 : 2;
      case 'crack':
         return 3 + ((x + y) % 2);
      case 'star':
         if (ch === 's') {
            return 5;
         }

         break;
      case 'mottle':
         return clamp(t + (hash(x, y, 3) < 0.3 ? 1 : 0) - (hash(x, y, 4) < 0.25 ? 1 : 0), 0, 4);
      case 'vein':
         t = clamp(t + (hash(x, y, 3) < 0.25 ? 1 : 0) - (hash(x, y, 4) < 0.2 ? 1 : 0), 0, 4);
         break;
   }

   // the glint: the top-left-most pixel of every cluster of 4+ pixels
   if ((o.style === 'gem' || o.style === 'star') && cl.first[cl.id[y * 16 + x]] === y * 16 + x && cl.size[cl.id[y * 16 + x]] >= 4) {
      return 5;
   }

   return t;
}

function analyse(o) {
   const cl = clusters(o.mask);
   cl.first = new Array(cl.n).fill(-1);
   cl.size = new Array(cl.n).fill(0);
   let best = new Array(cl.n).fill(1e9);
   for (let i = 0; i < 256; i++) {
      const c = cl.id[i];
      if (c < 0) {
         continue;
      }

      cl.size[c]++;
      const x = i % 16, y = i >> 4, score = x + y * 1.1;
      if (score < best[c]) {
         best[c] = score;
         cl.first[c] = i;
      }
   }

   return cl;
}

function setPx(buf, i, c, a = 255) {
   buf[i * 4] = clamp(Math.round(c[0]), 0, 255);
   buf[i * 4 + 1] = clamp(Math.round(c[1]), 0, 255);
   buf[i * 4 + 2] = clamp(Math.round(c[2]), 0, 255);
   buf[i * 4 + 3] = a;
}

/** The rock colour of a pixel, darkened where an ore cluster sits up / left of it (the cluster's shadow). */
function rockColour(o, tone, x, y, depleted) {
   const R = ROCKS[o.rock], m = o.mask;
   let t = tone[y * 16 + x];
   const shadow = isOre(m, x - 1, y) || isOre(m, x, y - 1);
   if (shadow) {
      t = Math.max(0, t - (depleted ? 1 : 1));
   }

   let c = hex(R.tones[t]);
   if (R.glints && hash(x, y, 41) < R.glints) {
      c = mix(c, hex('#6a4a92'), 0.6);
   }

   if (o.style === 'crack' && !depleted) {
      // the void bleeds into the rock beside the cracks
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => isOre(m, x + dx, y + dy)).length;
      if (near) {
         c = mix(c, hex(o.pal[1]), 0.22 + 0.12 * near);
      }
   }

   if (o.style === 'ember' && !depleted) {
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => isOre(m, x + dx, y + dy));
      if (near) {
         c = mix(c, hex(o.pal[0]), 0.35);
      }
   }

   return c;
}

function oreTexture(o) {
   const tone = rockTones(o.rock, o.tier * 13), cl = analyse(o), buf = new Uint8Array(1024);
   for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
         const i = y * 16 + x;
         setPx(buf, i, isOre(o.mask, x, y) ? hex(o.pal[oreTone(o, x, y, cl)]) : rockColour(o, tone, x, y, false));
      }
   }

   return buf;
}

/** Mined out: the rock with dark pits where the clusters were and a few dull crumbs of ore. */
function depletedTexture(o) {
   const tone = rockTones(o.rock, o.tier * 13), R = ROCKS[o.rock], buf = new Uint8Array(1024);
   const pit = [hex(R.tones[0]), scl(hex(R.tones[0]), 0.72)];
   for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
         const i = y * 16 + x;
         if (isOre(o.mask, x, y)) {
            const edge = !isOre(o.mask, x, y - 1) || !isOre(o.mask, x - 1, y);
            let c = edge ? pit[1] : pit[0];
            if (hash(x, y, o.tier, 8) < 0.16) {
               c = mix(hex(o.pal[1]), pit[0], 0.45);
            }

            setPx(buf, i, c);
         } else {
            setPx(buf, i, rockColour(o, tone, x, y, true));
         }
      }
   }

   return buf;
}

/** Tiers 7-10: the glowing ore pixels (everything else clear), frame by frame. */
function glowTexture(o) {
   const cl = analyse(o), N = o.glow.frames, buf = new Uint8Array(1024 * N);
   for (let f = 0; f < N; f++) {
      const ph = f / N;
      for (let y = 0; y < 16; y++) {
         for (let x = 0; x < 16; x++) {
            if (!isOre(o.mask, x, y)) {
               continue;
            }

            const t = oreTone(o, x, y, cl);
            let c = hex(o.pal[t]);
            switch (o.style) {
               case 'pearl': {
                  // a blue sheen drifting across each pebble
                  const s = Math.pow(Math.max(0, Math.cos(TAU * (ph - (x + y) / 9))), 4);
                  c = mix(c, hex(o.pal[5]), t >= 2 && t < 5 ? 0.55 * s : 0);
                  break;
               }

               case 'ember': {
                  const k = 0.82 + 0.18 * Math.sin(TAU * (ph + hash(x, y, 2)));
                  c = scl(c, k);
                  break;
               }

               case 'crack': {
                  // a pulse running along the cracks
                  const w = 0.5 + 0.5 * Math.sin(TAU * (ph - (x + y) / 14));
                  c = mix(hex(o.pal[2]), hex(o.pal[5]), Math.pow(w, 1.5));
                  break;
               }

               case 'star': {
                  if (at(o.mask, x, y) === 's') {
                     const w = Math.max(0, Math.sin(TAU * (ph + hash(x, y, 6))));
                     c = mix(hex(o.pal[2]), hex(o.pal[5]), w);
                  } else {
                     const w = 0.5 + 0.5 * Math.sin(TAU * (ph - (x - y) / 10));
                     c = mix(c, hex(o.pal[5]), 0.35 * w * (t >= 3 ? 1 : 0.5));
                  }

                  break;
               }

               default:
            }

            setPx(buf, f * 256 + y * 16 + x, c);
         }
      }
   }

   return buf;
}

// ---- drop icons ----------------------------------------------------------------------------------------------------------
// Drawn tone by tone: a..f the ore palette (a outline .. f glint), x/y/z rock (dark .. light), g glow (animated), '.'
// clear. Light from the top-left like vanilla items.

const ITEMS = {
   // a cluster of amethyst points growing out of a lump of deepslate
   amethyst: ['................', '.......a........', '......aea.......', '..a...aeda...a..', '.aea..aedba.aea.', '.adba.adcba.adba',
      '.adcbaadcbaadcba', '..adcbadcbaadcba', '..adcbadcbadcba.', '...adcbdcbadcba.', '...zzadcbdcbaz..', '..zyyzaccbazyz..',
      '.zyyyyzaazyyyz..', '.xzyyyyzzyyyzx..', '..xxzzzzzzzzx...', '................'],
   // a raw topaz nugget with rough facets
   topaz: ['................', '................', '.....aaaa.......', '....adeeda.aa...', '...adeffedaeda..', '..adeeedddcdcba.',
      '..adeddcccccba..', '.adddccdccccba..', '.adccccdcccbba..', '..acccccccbbba..', '..abcccccbbbaa..', '...abbccbbbaa...',
      '....aabbbaaa....', '......aaaa......', '................', '................'],
   // an angular chunk of jade with lighter streaks
   jade: ['................', '................', '....aaaaaa......', '...adeeeedaa....', '..adeedddeedaa..', '..adedcccdddeba.',
      '.adedccccccdcba.', '.adecccdccccbba.', '.adccccdeccccba.', '..acccccdccbbba.', '..abcccccdcbba..', '...abbccccdba...',
      '....aabbbbaa....', '......aaaa......', '................', '................'],
   // a cut sapphire: oval, a bright table, facets
   sapphire: ['................', '................', '.....aaaaaa.....', '...aaeeffeeaa...', '..aeedddddeeba..', '.aedcdeeedcdcba.',
      '.aedcceffeccdba.', '.adcccedecccbba.', '.adccccdccccbba.', '.abcccccccccbba.', '..abccccccccba..', '...abbcccbbba...',
      '....aabbbbaa....', '......aaaa......', '................', '................'],
   // a rough ruby crystal, broken at the base
   ruby: ['................', '................', '...aaaaaaaaaa...', '..aeeeeeeeeeda..', '.aeedddddddddca.', '.aedeeeeeeedcba.', '.aedeffeeeedcba.', '.aedefeeeeedcba.', '.aedeeeeeedccba.', '.aedeeeeedcccba.', '.aeddcccccccbba.', '.adcccccccccbba.', '..abbbbbbbbbba..', '...aaaaaaaaaa...', '................', '................'],
   // a polished onyx slab: black with white bands
   onyx: ['................', '................', '.........aaaaa..', '......aaaedccba.', '...aaaedcwwvcba.', '.aaedcwwvvccbba.',
      'aedcwwvccccbba..', 'adcvvccccbbbaa..', 'acccccbbbbaab...', 'abbbbbbaaabb....', 'aaabbaaabbb.....', '.aaaaaaaaa......',
      '................', '................', '................', '................'],
   // a moonstone cabochon: pearly, a blue sheen moves across it (animated)
   moonstone: ['................', '................', '.....aaaaa......', '...aaddeedaa....', '..addeeeedcba...', '..adeeggedccba..',
      '.addeggggdccba..', '.adcegggdcccba..', '.adccdddcccbba..', '.abccccccbbba...', '..abbcccbbbaa...', '...aabbbbaaa....',
      '.....aaaaa......', '................', '................', '................'],
   // sunstone: a warm rough stone full of glittering sparks (animated)
   sunstone: ['................', '................', '......aaaa......', '....aadegdaa....', '...adegdddcba...', '..adeddgdccba...',
      '..addgdccgcbba..', '.adddccdccbbba..', '.adcgccccgcbba..', '.acccccgcbbba...', '..abcgccbbbba...', '...abbbbbaaa....',
      '....aaaaaa......', '................', '................', '................'],
   // a jagged void shard with a burning crack (animated)
   voidstone: ['................', '...........aa...', '..........abda..', '.........abgca..', '...aa...abgcba..', '..abda.abgcba...',
      '..abcdabgcbba...', '...abgggccba....', '...abcgccba.....', '..abccgcba......', '.abccgcba.......', '.abccbba........',
      '..aabba.........', '....aa..........', '................', '................'],
   // a star fragment: a glowing crystal shard with sparks around it (animated)
   starfall: ['.............g..', '..g.............', '.........aa.....', '........adea....', '.......adegea...', '..g...adegecba..',
      '.....adeggecba..', '....adegggcba...', '...adeggecba....', '...adegecba..g..', '..adeecbba......', '..adecbba.......',
      '..abbbaa........', '...aaa......g...', '.g..............', '................'],
};
const ITEM_ROCK = ['#3a3a41', '#4c4c54', '#5f5f68'];

function itemFrames(o) {
   const rows = ITEMS[o.id], N = o.glow ? o.glow.frames : 1, buf = new Uint8Array(1024 * N);
   const glowCells = [];
   for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
         if (rows[y][x] === 'g') {
            glowCells.push([x, y]);
         }
      }
   }

   for (let f = 0; f < N; f++) {
      const ph = f / N;
      for (let y = 0; y < 16; y++) {
         for (let x = 0; x < 16; x++) {
            const ch = rows[y][x];
            if (ch === '.') {
               continue;
            }

            let c;
            if ('abcdef'.includes(ch)) {
               c = hex(o.pal['abcdef'.indexOf(ch)]);
            } else if ('xyz'.includes(ch)) {
               c = hex(ITEM_ROCK['xyz'.indexOf(ch)]);
            } else if (ch === 'w' || ch === 'v') {
               c = hex(ch === 'w' ? '#f0f0f4' : '#b4b4bc');
            } else {
               // g: the animated glow
               const inside = isInside(rows, x, y);
               switch (o.style) {
                  case 'pearl': {
                     const s = Math.pow(Math.max(0, Math.cos(TAU * (ph - (x + y) / 8))), 3);
                     c = mix(hex(o.pal[4]), hex(o.pal[5]), 0.75 * s);
                     break;
                  }

                  case 'ember': {
                     const w = Math.max(0, Math.sin(TAU * (ph + hash(x, y, 9))));
                     c = mix(hex(o.pal[3]), hex(o.pal[5]), w);
                     break;
                  }

                  case 'crack': {
                     const w = 0.5 + 0.5 * Math.sin(TAU * (ph + (x + y) / 12));
                     c = mix(hex(o.pal[2]), hex(o.pal[5]), Math.pow(w, 1.4));
                     break;
                  }

                  default: {
                     if (!inside) {
                        // a spark around the fragment: on and off
                        const w = Math.sin(TAU * (ph + hash(x, y, 12)));
                        if (w < 0.1) {
                           continue;
                        }

                        c = mix(hex(o.pal[3]), hex(o.pal[5]), w);
                     } else {
                        const w = 0.5 + 0.5 * Math.sin(TAU * (ph - (x - y) / 9));
                        c = mix(hex(o.pal[4]), hex(o.pal[5]), w);
                     }
                  }
               }
            }

            setPx(buf, f * 256 + y * 16 + x, c);
         }
      }
   }

   return buf;
}

/** A g pixel with drawn pixels on all four sides is part of the shape; a lone one is a spark. */
function isInside(rows, x, y) {
   const g = (xx, yy) => rows[yy] && rows[yy][xx] && rows[yy][xx] !== '.';
   return g(x - 1, y) && g(x + 1, y) && g(x, y - 1) && g(x, y + 1);
}

// ---- PNG / files ---------------------------------------------------------------------------------------------------------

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

function writeFile(rel, data) {
   const f = path.join(PACK, rel);
   fs.mkdirSync(path.dirname(f), {recursive: true});
   fs.writeFileSync(f, data);
}

/** Writes a JSON file unless the file already holds the same JSON (an existing file keeps its layout). */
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

function removeFile(rel) {
   const f = path.join(PACK, rel);
   if (fs.existsSync(f)) {
      fs.unlinkSync(f);
   }
}

const FULL = [0, 0, 16, 16];
const cubeFaces = tex => Object.fromEntries(['north', 'south', 'east', 'west', 'up', 'down'].map(d => [d, {uv: FULL, texture: tex}]));

/** The live node model: cube_all; with a glow layer a cube plus a glowing shell a hair outside it. */
function oreModel(o) {
   const t = 'vortex:block/ore/' + o.id;
   if (!o.glow) {
      return {parent: 'minecraft:block/cube_all', textures: {all: t}};
   }

   return {
      parent: 'minecraft:block/block',
      textures: {particle: t, all: t, glow: t + '_glow'},
      elements: [
         {from: [0, 0, 0], to: [16, 16, 16], faces: cubeFaces('#all')},
         {from: [-0.01, -0.01, -0.01], to: [16.01, 16.01, 16.01], shade: false, light_emission: 15, faces: cubeFaces('#glow')},
      ],
   };
}

function build() {
   for (const o of ORES) {
      if (o.mask.length !== 16 || o.mask.some(r => r.length !== 16)) {
         throw new Error(o.id + ': mask is not 16x16');
      }

      const it = ITEMS[o.id];
      if (it.length !== 16 || it.some(r => r.length !== 16)) {
         throw new Error(o.id + ': item is not 16x16 ' + it.map(r => r.length).join(','));
      }

      o.tex = oreTexture(o);
      o.depleted = depletedTexture(o);
      o.glowTex = o.glow ? glowTexture(o) : null;
      o.item = itemFrames(o);
   }

   return ORES;
}

function write(ores) {
   for (const o of ores) {
      const b = 'assets/vortex/textures/block/ore/' + o.id;
      writeFile(b + '.png', encodePng(16, 16, o.tex));
      writeFile(b + '_depleted.png', encodePng(16, 16, o.depleted));
      if (o.glow) {
         writeFile(b + '_glow.png', encodePng(16, 16 * o.glow.frames, o.glowTex));
         writeJson(b + '_glow.png.mcmeta', {animation: {frametime: o.glow.frametime, interpolate: true}});
      } else {
         removeFile(b + '_glow.png');
         removeFile(b + '_glow.png.mcmeta');
      }

      writeJson('assets/vortex/models/block/ore/' + o.id + '.json', oreModel(o));
      writeJson('assets/vortex/models/block/ore/' + o.id + '_depleted.json', {parent: 'minecraft:block/cube_all', textures: {all: b.replace('assets/vortex/textures/', 'vortex:') + '_depleted'}});
      const i = 'assets/vortex/textures/item/ore/' + o.id;
      const n = o.glow ? o.glow.frames : 1;
      writeFile(i + '.png', encodePng(16, 16 * n, o.item));
      if (n > 1) {
         writeJson(i + '.png.mcmeta', {animation: {frametime: o.glow.frametime, interpolate: true}});
      } else {
         removeFile(i + '.png.mcmeta');
      }
   }
}

module.exports = {build, ORES, ROCKS, encodePng, hex, mix, scl, clamp, hash, oreModel, rockTonesFor: o => rockTones(o.rock, o.tier * 13)};

if (require.main === module) {
   PACK = path.resolve(process.argv[2] || '.');
   const ores = build();
   write(ores);
   console.log('ores: ' + ores.map(o => o.id + (o.glow ? ' (glow, ' + o.glow.frames + ' frames)' : '')).join(', '));
   if (process.argv[3]) {
      require('./OrePreview.js').preview(ores, process.argv[3], process.argv[4], process.argv[5]);
      console.log('preview: ' + process.argv[3]);
   }
}
