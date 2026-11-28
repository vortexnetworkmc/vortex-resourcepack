'use strict';
/*
 * The preview sheet of tools/SetPackGen.js: a small software renderer (z-buffered, perspective-correct, supersampled)
 * that draws the generated models with the game's transforms: the inventory icon through the model's gui display,
 * free three-quarter views, a player wearing the worn armour layers (humanoid at 1.0 inflation, humanoid_leggings at 0.5)
 * holding the tools through the third-person hand chain (arm -> -90 x, 180 y, hand offset -> display -> model), a
 * first-person view (the hand offset, the firstperson display, 70 degree field of view) and the hotbar at GUI scale 3.
 */
const fs = require('fs');
const path = require('path');
const {M4, faceGeom, elMatrix, WORN_PARTS, boxFaces, encodePng, clamp, unit, sub, add, dot, ramp, hex} = require('./SetPackGen.js');

// ---- rendering ---------------------------------------------------------------------------------------------------------

class Target {
   constructor(w, h, ss = 3) {
      this.w = w;
      this.h = h;
      this.ss = ss;
      this.W = w * ss;
      this.H = h * ss;
      this.col = new Float32Array(this.W * this.H * 3);
      this.z = new Float32Array(this.W * this.H).fill(-Infinity);
   }
}

const LIGHT_WORLD = (() => {
   const a = unit([0.2, 1, -0.7]), b = unit([-0.2, 1, 0.7]);
   return n => Math.min(1, 0.4 + 0.6 * (Math.max(0, dot(n, a)) + Math.max(0, dot(n, b))));
})();
const LIGHT_GUI = (() => {
   const a = unit([0.18, 0.3, 1]);
   return n => clamp(0.4 + 0.66 * Math.max(0, dot(n, a)), 0, 1);
})();
// gui_light side (block-like): tops brightest, the left face lit, the right face shaded
const LIGHT_SIDE = (() => {
   const a = unit([-0.25, 0.85, 0.5]);
   return n => clamp(0.45 + 0.62 * Math.max(0, dot(n, a)), 0, 1);
})();
const guiLight = m => m.json.gui_light === 'side' ? LIGHT_SIDE : LIGHT_GUI;

function draw(T, quads, cam) {
   const S = T.ss;
   for (const q of quads) {
      const c = M4.ap(cam.view, q.c);
      const n = unit(sub(M4.ap(cam.view, add(q.c, scl3(q.n, 0.05))), c));
      if (cam.persp ? dot(n, c) >= 0 : n[2] <= 1e-4) {
         continue;
      }

      const b = q.emissive ? 1 : cam.light(q.n) * (q.light === undefined ? 1 : q.light);
      const sp = q.p.map(p0 => {
         const p = M4.ap(cam.view, p0);
         return cam.persp ? [cam.cx * S + cam.f * S * p[0] / -p[2], cam.cy * S - cam.f * S * p[1] / -p[2], 1 / -p[2]] :
            [cam.cx * S + cam.scale * S * p[0], cam.cy * S - cam.scale * S * p[1], p[2]];
      });
      tri(T, sp[0], sp[1], sp[2], q.uv[0], q.uv[1], q.uv[2], q, b, cam.persp);
      tri(T, sp[0], sp[2], sp[3], q.uv[0], q.uv[2], q.uv[3], q, b, cam.persp);
   }
}

const scl3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

function tri(T, a, b, c, ta, tb, tc, q, bright, persp) {
   const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
   if (Math.abs(area) < 1e-9) {
      return;
   }

   const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(T.W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
   const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(T.H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
   const tex = q.tex, tw = tex.w, th = tex.h, fo = (q.frame || 0) * th;
   const ux0 = Math.floor(q.ub[0] * tw + 1e-4), ux1 = Math.ceil(q.ub[2] * tw - 1e-4) - 1;
   const vy0 = Math.floor(q.ub[1] * th + 1e-4), vy1 = Math.ceil(q.ub[3] * th - 1e-4) - 1;
   for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
         const px = x + 0.5;
         const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
         const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
         const w2 = 1 - w0 - w1;
         if (w0 < -1e-7 || w1 < -1e-7 || w2 < -1e-7) {
            continue;
         }

         const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
         const k = y * T.W + x;
         if (z <= T.z[k]) {
            continue;
         }

         let u, v;
         if (persp) {
            u = (w0 * ta[0] * a[2] + w1 * tb[0] * b[2] + w2 * tc[0] * c[2]) / z;
            v = (w0 * ta[1] * a[2] + w1 * tb[1] * b[2] + w2 * tc[1] * c[2]) / z;
         } else {
            u = w0 * ta[0] + w1 * tb[0] + w2 * tc[0];
            v = w0 * ta[1] + w1 * tb[1] + w2 * tc[1];
         }

         const tx = clamp(Math.floor(u * tw), ux0, ux1), ty = clamp(Math.floor(v * th), vy0, vy1);
         const o = ((fo + ty) * tw + tx) * 4;
         if (tex.data[o + 3] < 128) {
            continue;
         }

         T.z[k] = z;
         T.col[k * 3] = tex.data[o] * bright;
         T.col[k * 3 + 1] = tex.data[o + 1] * bright;
         T.col[k * 3 + 2] = tex.data[o + 2] * bright;
      }
   }
}

/** Downsamples the target onto the sheet at (x0, y0). */
function blit(img, T, x0, y0) {
   const S = T.ss;
   for (let y = 0; y < T.h; y++) {
      for (let x = 0; x < T.w; x++) {
         let r = 0, g = 0, b = 0, n = 0;
         for (let sy = 0; sy < S; sy++) {
            for (let sx = 0; sx < S; sx++) {
               const k = (y * S + sy) * T.W + x * S + sx;
               if (T.z[k] !== -Infinity) {
                  r += T.col[k * 3];
                  g += T.col[k * 3 + 1];
                  b += T.col[k * 3 + 2];
                  n++;
               }
            }
         }

         if (n) {
            img.px(x0 + x, y0 + y, [r / n, g / n, b / n], n / (S * S));
         }
      }
   }
}

// ---- meshes --------------------------------------------------------------------------------------------------------------

const MODEL = M4.chain(M4.T(-0.5, -0.5, -0.5), M4.S(1 / 16));

/** A display transform as the game applies it (left hands: x translation, y and z rotation negated). */
function displayM(d, left) {
   const t = d.translation || [0, 0, 0], r = d.rotation || [0, 0, 0], s = d.scale || [1, 1, 1];
   const f = left ? -1 : 1;
   return M4.chain(M4.T(f * t[0] / 16, t[1] / 16, t[2] / 16), M4.Rx(r[0]), M4.Ry(f * r[1]), M4.Rz(f * r[2]), M4.S(s[0], s[1], s[2]));
}

function itemQuads(m, M, frame) {
   const F = m.tex.F, tex = {w: F, h: F, data: m.tex.data};
   return m.lay.faces.map(f => {
      const el = m.els[f.k], em = elMatrix(el);
      const loc = p => em ? M4.ap(em, p) : p;
      const W = f.gm.W, H = f.gm.H;
      const p = [[0, 0], [W, 0], [W, H], [0, H]].map(([s, t]) => M4.ap(M, loc(f.gm.pos(s, t))));
      const u0 = f.x / F, v0 = f.y / F, u1 = (f.x + f.w) / F, v1 = (f.y + f.h) / F;
      const cl = loc(f.gm.pos(W / 2, H / 2)), nl = sub(loc(add(f.gm.pos(W / 2, H / 2), f.gm.n)), cl);
      const c = M4.ap(M, cl);
      return {p, uv: [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], ub: [u0, v0, u1, v1], c, n: unit(sub(M4.ap(M, add(cl, nl)), c)), tex,
         frame: frame % m.tex.N, emissive: !!el.glow};
   });
}

/** The quads of an entity-model box (pixels, y down) with box UV at (u, v) of a texture, inflated by dil. */
function boxQuads(M, from, size, u, v, tex, dil, mirror) {
   const [w, h, d] = size;
   const x0 = from[0] - dil, y0 = from[1] - dil, z0 = from[2] - dil;
   const x1 = from[0] + w + dil, y1 = from[1] + h + dil, z1 = from[2] + d + dil;
   const X = s => x0 + s * (x1 - x0) / w, Y = t => y0 + t * (y1 - y0) / h;
   const faces = [
      {r: [u + d, v, w, d], pos: (s, t) => [X(s), y0, z1 - t * (z1 - z0) / d], n: [0, -1, 0]},
      {r: [u + d + w, v, w, d], pos: (s, t) => [X(s), y1, z0 + t * (z1 - z0) / d], n: [0, 1, 0]},
      {r: [u, v + d, d, h], pos: (s, t) => [x0, Y(t), z1 - s * (z1 - z0) / d], n: [-1, 0, 0]},
      {r: [u + d, v + d, w, h], pos: (s, t) => [X(s), Y(t), z0], n: [0, 0, -1]},
      {r: [u + d + w, v + d, d, h], pos: (s, t) => [x1, Y(t), z0 + s * (z1 - z0) / d], n: [1, 0, 0]},
      {r: [u + 2 * d + w, v + d, w, h], pos: (s, t) => [x1 - s * (x1 - x0) / w, Y(t), z1], n: [0, 0, 1]},
   ];
   return faces.map(f => {
      const mp = p => mirror ? [x0 + x1 - p[0], p[1], p[2]] : p;
      const [rx, ry, rw, rh] = f.r;
      const p = [[0, 0], [rw, 0], [rw, rh], [0, rh]].map(([s, t]) => M4.ap(M, mp(f.pos(s, t))));
      const cl = mp(f.pos(rw / 2, rh / 2)), nl = mirror ? [-f.n[0], f.n[1], f.n[2]] : f.n;
      const c = M4.ap(M, cl);
      const uv = [[rx, ry], [rx + rw, ry], [rx + rw, ry + rh], [rx, ry + rh]].map(([a, b]) => [a / tex.w, b / tex.h]);
      return {p, uv, ub: [rx / tex.w, ry / tex.h, (rx + rw) / tex.w, (ry + rh) / tex.h], c, n: unit(sub(M4.ap(M, add(cl, nl)), c)), tex,
         frame: 0, emissive: false};
   });
}

// a plain mannequin skin (64x32, the old single-layer layout): skin, dark tunic, simple face
function mannequinSkin() {
   const w = 64, h = 32, d = new Uint8Array(w * h * 4);
   const set = (x, y, c) => {
      const o = (y * w + x) * 4;
      d[o] = c[0];
      d[o + 1] = c[1];
      d[o + 2] = c[2];
      d[o + 3] = 255;
   };
   const fill = (x0, y0, ww, hh, c) => {
      for (let y = y0; y < y0 + hh; y++) {
         for (let x = x0; x < x0 + ww; x++) {
            set(x, y, c);
         }
      }
   };
   const skin = [214, 168, 132], hair = [58, 40, 30], cloth = [52, 56, 70], pants = [38, 40, 52], shoe = [30, 30, 34];
   fill(0, 0, 32, 16, skin);
   fill(8, 0, 8, 8, hair);
   fill(24, 8, 8, 8, hair);
   fill(0, 8, 8, 3, hair);
   fill(16, 8, 8, 3, hair);
   fill(8, 8, 8, 2, hair);
   set(9, 12, [255, 255, 255]);
   set(10, 12, [70, 50, 120]);
   set(13, 12, [70, 50, 120]);
   set(14, 12, [255, 255, 255]);
   fill(11, 14, 2, 1, [150, 100, 80]);
   fill(16, 16, 24, 16, cloth);
   fill(40, 16, 16, 16, cloth);
   fill(40, 28, 16, 4, skin);
   fill(0, 16, 16, 16, pants);
   fill(0, 29, 16, 3, shoe);
   return {w, h, data: d};
}

function texOf(t) {
   return {w: t.w, h: t.h, data: t.d};
}

/**
 * A player (yaw 0: facing +z) at the origin wearing the set's worn layers, holding items; returns the quads.
 * hands: {right: model, left: model}.
 */
function playerQuads(worn, hands, frame) {
   const root = M4.chain(M4.Ry(180), M4.S(-1, -1, 1), M4.S(0.9375), M4.T(0, -1.501, 0));
   const part = (pivot, rot) => M4.chain(root, M4.T(pivot[0] / 16, pivot[1] / 16, pivot[2] / 16), M4.Rz(rot[2] || 0), M4.Ry(rot[1] || 0),
      M4.Rx(rot[0] || 0));
   const px = m => M4.chain(m, M4.S(1 / 16));
   const armR = [-18, -4, 0], armL = [-18, 4, 0];
   const P = {
      head: {pv: [0, 0, 0], rot: [0, 0, 0], box: [-4, -8, -4], size: [8, 8, 8], uv: WORN_PARTS.head},
      body: {pv: [0, 0, 0], rot: [0, 0, 0], box: [-4, 0, -2], size: [8, 12, 4], uv: WORN_PARTS.body},
      rarm: {pv: [-5, 2, 0], rot: armR, box: [-3, -2, -2], size: [4, 12, 4], uv: WORN_PARTS.arm},
      larm: {pv: [5, 2, 0], rot: armL, box: [-1, -2, -2], size: [4, 12, 4], uv: WORN_PARTS.arm, mirror: true},
      rleg: {pv: [-1.9, 12, 0], rot: [0, 0, 0], box: [-2, 0, -2], size: [4, 12, 4], uv: WORN_PARTS.leg},
      lleg: {pv: [1.9, 12, 0], rot: [0, 0, 0], box: [-2, 0, -2], size: [4, 12, 4], uv: WORN_PARTS.leg, mirror: true},
   };
   const skin = mannequinSkin();
   const hum = texOf(worn.humanoid), legs = texOf(worn.humanoid_leggings);
   const quads = [];
   for (const p of Object.values(P)) {
      quads.push(...boxQuads(px(part(p.pv, p.rot)), p.box, p.size, p.uv.u, p.uv.v, skin, 0, p.mirror));
   }

   const layer = (names, tex, dil) => {
      for (const nm of names) {
         const p = P[nm];
         quads.push(...boxQuads(px(part(p.pv, p.rot)), p.box, p.size, p.uv.u, p.uv.v, tex, dil, p.mirror));
      }
   };
   layer(['head', 'body', 'rarm', 'larm'], hum, 1.0);
   layer(['rleg', 'lleg'], hum, 1.0);
   layer(['body', 'rleg', 'lleg'], legs, 0.5);
   for (const [side, m] of Object.entries(hands)) {
      if (!m) {
         continue;
      }

      const left = side === 'left';
      const p = left ? P.larm : P.rarm;
      const M = M4.chain(part(p.pv, p.rot), M4.Rx(-90), M4.Ry(180), M4.T((left ? -1 : 1) / 16, 0.125, -0.625),
         displayM(m.display[left ? 'thirdperson_lefthand' : 'thirdperson_righthand'], left), MODEL);
      quads.push(...itemQuads(m, M, frame));
   }

   return quads;
}

function lookAt(eye, target) {
   const f = unit(sub(target, eye));
   const r = unit([f[1] * 0 - f[2] * 1, f[2] * 0 - f[0] * 0, f[0] * 1 - f[1] * 0]);   // f x up(0,1,0)
   const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
   return [r[0], r[1], r[2], -dot(r, eye), u[0], u[1], u[2], -dot(u, eye), -f[0], -f[1], -f[2], dot(f, eye), 0, 0, 0, 1];
}

/** An orthographic camera framing the quads (seen through view) in a w x h tile with a margin. */
function frameOrtho(quads, view, w, h, margin, light) {
   let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
   for (const q of quads) {
      for (const p0 of q.p) {
         const p = M4.ap(view, p0);
         x0 = Math.min(x0, p[0]);
         x1 = Math.max(x1, p[0]);
         y0 = Math.min(y0, p[1]);
         y1 = Math.max(y1, p[1]);
      }
   }

   const scale = Math.min((w - 2 * margin) / (x1 - x0), (h - 2 * margin) / (y1 - y0));
   return {view: M4.chain(M4.T(-(x0 + x1) / 2, -(y0 + y1) / 2, 0), view), scale, cx: w / 2, cy: h / 2, light};
}

// ---- the sheet -----------------------------------------------------------------------------------------------------------

const FONT = {
   A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110', C: '01110100011000010000100001000101110',
   D: '11110100011000110001100011000111110', E: '11111100001000011110100001000011111', F: '11111100001000011110100001000010000',
   G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001', I: '01110001000010000100001000010001110',
   J: '00111000100001000010000101001001100', K: '10001100101010011000101001001010001', L: '10000100001000010000100001000011111',
   M: '10001110111010110101100011000110001', N: '10001100011100110101100111000110001', O: '01110100011000110001100011000101110',
   P: '11110100011000111110100001000010000', Q: '01110100011000110001101011001001101', R: '11110100011000111110101001001010001',
   S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100', U: '10001100011000110001100011000101110',
   V: '10001100011000101010010100010000100', W: '10001100011000110101101011010101010', X: '10001100010101000100010101000110001',
   Y: '10001100010101000100001000010000100', Z: '11111000010001000100010001000011111', ' ': '00000000000000000000000000000000000',
   '-': '00000000000000011111000000000000000', '+': '00000001000010011111001000010000000', '&': '01100100101010001000101011001001101',
   0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111',
   3: '11111000100010000010000011000101110', 4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110',
   6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000', 8: '01110100011000101110100011000101110',
   9: '01110100011000101111000010001001100', '(': '00010001000100001000010000010000010', ')': '01000001000001000010000100010001000',
   '.': '00000000000000000000000000110001100', ',': '00000000000000000000001100010001000', '=': '00000000001111100000111110000000000',
   ':': '00000001000010000000001000010000000', '/': '00001000010001000100010001000010000'};

class Image {
   constructor(w, h, bg) {
      this.w = w;
      this.h = h;
      this.d = new Uint8Array(w * h * 4);
      this.fill(0, 0, w, h, bg);
   }

   px(x, y, c, a = 1) {
      x |= 0;
      y |= 0;
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) {
         return;
      }

      const k = (y * this.w + x) * 4;
      for (let i = 0; i < 3; i++) {
         this.d[k + i] = clamp(Math.round(this.d[k + i] * (1 - a) + c[i] * a), 0, 255);
      }

      this.d[k + 3] = 255;
   }

   fill(x0, y0, w, h, c, a = 1) {
      for (let y = y0; y < y0 + h; y++) {
         for (let x = x0; x < x0 + w; x++) {
            this.px(x, y, c, a);
         }
      }
   }

   /** a tile: dark card with a soft spotlight of the accent colour */
   card(x0, y0, w, h, base, accent, k = 0.22) {
      for (let y = 0; y < h; y++) {
         for (let x = 0; x < w; x++) {
            const dx = (x - w / 2) / (w * 0.6), dy = (y - h * 0.45) / (h * 0.6);
            const f = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
            const t = f * f * k;
            this.px(x0 + x, y0 + y, [base[0] + (accent[0] - base[0]) * t, base[1] + (accent[1] - base[1]) * t, base[2] + (accent[2] - base[2]) * t]);
         }
      }
   }

   text(s, x0, y0, scale, c) {
      let x = x0;
      for (const ch of s.toUpperCase()) {
         const gl = FONT[ch] || FONT[' '];
         for (let i = 0; i < 35; i++) {
            if (gl[i] === '1') {
               this.fill(x + (i % 5) * scale, y0 + Math.floor(i / 5) * scale, scale, scale, c);
            }
         }

         x += 6 * scale;
      }

      return x;
   }

   rainbowText(s, x0, y0, scale, h0) {
      let x = x0, n = 0;
      const spec = require('./SetPackGen.js').spectrum;
      for (const ch of s) {
         x = this.text(ch, x, y0, scale, spec(h0 + n++ * 0.11));
      }

      return x;
   }

   png() {
      return encodePng(this.w, this.h, this.d);
   }
}

// MC-style inventory slot
function slot(img, x, y, size) {
   img.fill(x, y, size, size, [139, 139, 139]);
   img.fill(x, y, size, 3, [55, 55, 55]);
   img.fill(x, y, 3, size, [55, 55, 55]);
   img.fill(x, y + size - 3, size, 3, [255, 255, 255]);
   img.fill(x + size - 3, y, 3, size, [255, 255, 255]);
}

function preview(built, out) {
   const W = 1800, PAD = 24;
   const TILE = 150, GAP = 8;
   const panelH = 816;
   const H = 70 + 2 * panelH;
   const img = new Image(W, H, [13, 12, 20]);
   img.rainbowText('RAINBOW', PAD, 22, 4, 0);
   let tx = img.text(' AND ', PAD + 7 * 24, 22, 4, [235, 230, 245]);
   tx = img.text('VORTEX', tx, 22, 4, [176, 110, 255]);
   img.text(' SETS - VORTEX SKYBLOCK PACK (3D MODELS, ANIMATED TEXTURES, WORN ARMOUR)', tx, 30, 2, [170, 165, 190]);

   const pieces = ['helmet', 'chestplate', 'leggings', 'boots', 'sword', 'pickaxe', 'axe'];
   const sets = [
      {key: 'rainbow', name: 'RAINBOW SET', base: [24, 22, 36], card: [34, 31, 50], accent: [255, 214, 255], fr: 9},
      {key: 'vortex', name: 'VORTEX SET', base: [16, 12, 22], card: [24, 19, 32], accent: [150, 70, 255], fr: 4},
   ];
   sets.forEach((st, si) => {
      const y0 = 70 + si * panelH;
      img.fill(0, y0, W, panelH - 6, st.base);
      if (st.key === 'rainbow') {
         img.rainbowText(st.name, PAD, y0 + 16, 3, 0.1);
      } else {
         img.text(st.name, PAD, y0 + 16, 3, [190, 130, 255]);
      }

      const gx = PAD, gy = y0 + 70;
      img.text('ROW 1: INVENTORY ICON (GUI DISPLAY)   ROWS 2-3: THREE-QUARTER VIEWS', gx + 260, y0 + 24, 1, [150, 145, 170]);
      pieces.forEach((pc, ci) => {
         const m = built.models[st.key + '_' + pc];
         const x = gx + ci * (TILE + GAP);
         img.text(pc, x + 2, gy - 28, 2, [225, 220, 240]);
         for (let r = 0; r < 3; r++) {
            const y = gy + r * (TILE + GAP);
            img.card(x, y, TILE, TILE, st.card, st.accent, 0.25);
            const T = new Target(TILE, TILE, 3);
            let quads, cam;
            if (r === 0) {
               // the inventory icon: the gui display, a slot of 1 block
               slot(img, x + 15, y + 15, TILE - 30);
               quads = itemQuads(m, M4.chain(displayM(m.display.gui, false), MODEL), st.fr);
               cam = {view: M4.id(), scale: TILE - 36, cx: TILE / 2, cy: TILE / 2, light: guiLight(m)};
            } else {
               const rot = m.kind === 'tool' ?
                  (r === 1 ? M4.chain(M4.Rx(14), M4.Ry(42), M4.Rz(-45)) : M4.chain(M4.Rx(-18), M4.Ry(-130), M4.Rz(-45))) :
                  (r === 1 ? M4.chain(M4.Rx(18), M4.Ry(38)) : M4.chain(M4.Rx(20), M4.Ry(-150)));
               quads = itemQuads(m, M4.chain(rot, MODEL), st.fr + r * 3);
               cam = frameOrtho(quads, M4.id(), TILE, TILE, 12, LIGHT_GUI);
            }

            draw(T, quads, cam);
            blit(img, T, x, y);
         }
      });

      // the worn set on a player, holding the tools through the third-person transforms
      const worn = built.worn[st.key];
      const pw = 205, ph = 3 * TILE + 2 * GAP;
      const views = [
         {eye: [0.9, 1.55, 4.4], at: [0, 0.98, 0], hands: {}, label: 'FRONT'},
         {eye: [-4.4, 1.5, 1.2], at: [0, 0.98, 0.35], hands: {right: built.models[st.key + '_sword']}, label: 'SWORD'},
         {eye: [-1.6, 1.75, -4.2], at: [0, 0.98, 0], hands: {right: built.models[st.key + '_pickaxe']}, label: 'BACK'},
      ];
      views.forEach((v, vi) => {
         const x = gx + 7 * (TILE + GAP) + 28 + vi * (pw + GAP);
         img.card(x, gy, pw, ph, st.card, st.accent, 0.3);
         // floor shadow
         for (let yy = 0; yy < 18; yy++) {
            for (let xx = 0; xx < 120; xx++) {
               const dx = (xx - 60) / 60, dy = (yy - 9) / 9;
               const f = 1 - dx * dx - dy * dy;
               if (f > 0) {
                  img.px(x + pw / 2 - 60 + xx, gy + ph - 44 + yy, [0, 0, 0], f * 0.45);
               }
            }
         }

         const T = new Target(pw, ph, 2);
         const quads = playerQuads(worn, v.hands, st.fr);
         const cam = frameOrtho(quads, lookAt(v.eye, v.at), pw, ph - 30, 10, LIGHT_WORLD);
         draw(T, quads, cam);
         blit(img, T, x, gy);
         img.text(v.label, x + 10, gy + ph - 18, 2, [220, 215, 235]);
      });
      img.text('WORN (HUMANOID + HUMANOID_LEGGINGS) AND HELD (THIRD-PERSON DISPLAY)', gx + 7 * (TILE + GAP) + 28, gy - 28, 1, [150, 145, 170]);

      // bottom row: first person, hotbar at GUI scale 3, the sword's animation
      const by = gy + ph + 34;
      const fpw = 400, fph = 225;
      img.text('FIRST PERSON (FOV 70)', gx, by - 14, 1, [150, 145, 170]);
      for (let yy = 0; yy < fph; yy++) {
         const t = yy / fph;
         img.fill(gx, by + yy, fpw, 1, st.key === 'rainbow' ? [120 - 40 * t, 160 - 50 * t, 210 - 40 * t] : [40 - 20 * t, 26 - 14 * t, 60 - 30 * t]);
      }

      const Tf = new Target(fpw, fph, 2);
      const mFP = built.models[st.key + '_sword'];
      const qf = itemQuads(mFP, M4.chain(M4.T(0.56, -0.52, -0.72), displayM(mFP.display.firstperson_righthand, false), MODEL), st.fr);
      draw(Tf, qf, {view: M4.id(), persp: true, f: (fph / 2) / Math.tan(35 * Math.PI / 180), cx: fpw / 2, cy: fph / 2, light: LIGHT_WORLD});
      blit(img, Tf, gx, by);
      // crosshair
      img.fill(gx + fpw / 2 - 5, by + fph / 2, 11, 1, [240, 240, 240]);
      img.fill(gx + fpw / 2, by + fph / 2 - 5, 1, 11, [240, 240, 240]);

      // hotbar at GUI scale 3 (slot 60 px, item 48 px)
      const hx = gx + fpw + 40, hy = by + 20;
      img.text('HOTBAR AT GUI SCALE 3', hx, by - 14, 1, [150, 145, 170]);
      img.fill(hx - 3, hy - 3, 9 * 60 + 6, 66, [20, 20, 20]);
      for (let k = 0; k < 9; k++) {
         img.fill(hx + k * 60, hy, 60, 60, [80, 80, 86]);
         img.fill(hx + k * 60 + 3, hy + 3, 54, 54, [48, 48, 54]);
      }

      ['sword', 'pickaxe', 'axe', 'helmet', 'chestplate', 'leggings', 'boots'].forEach((pc, k) => {
         const m = built.models[st.key + '_' + pc];
         const T = new Target(48, 48, 4);
         draw(T, itemQuads(m, M4.chain(displayM(m.display.gui, false), MODEL), st.fr), {view: M4.id(), scale: 48, cx: 24, cy: 24, light: guiLight(m)});
         blit(img, T, hx + k * 60 + 6, hy + 6);
      });
      // the same on a light inventory background at GUI scale 2
      const ix = hx, iy = hy + 90;
      img.text('INVENTORY AT GUI SCALE 2', ix, iy - 14, 1, [150, 145, 170]);
      img.fill(ix - 6, iy - 6, 7 * 36 + 12, 48, [198, 198, 198]);
      ['sword', 'pickaxe', 'axe', 'helmet', 'chestplate', 'leggings', 'boots'].forEach((pc, k) => {
         const m = built.models[st.key + '_' + pc];
         img.fill(ix + k * 36, iy, 36, 36, [139, 139, 139]);
         img.fill(ix + k * 36, iy, 36, 2, [55, 55, 55]);
         img.fill(ix + k * 36, iy, 2, 36, [55, 55, 55]);
         img.fill(ix + k * 36, iy + 34, 36, 2, [255, 255, 255]);
         img.fill(ix + k * 36 + 34, iy, 2, 36, [255, 255, 255]);
         const T = new Target(32, 32, 4);
         draw(T, itemQuads(m, M4.chain(displayM(m.display.gui, false), MODEL), st.fr), {view: M4.id(), scale: 32, cx: 16, cy: 16, light: guiLight(m)});
         blit(img, T, ix + k * 36 + 2, iy + 2);
      });

      // animation frames of the sword and the helmet
      const ax = hx + 9 * 60 + 40;
      img.text('ANIMATION (FRAMES ACROSS ONE CYCLE)', ax, by - 14, 1, [150, 145, 170]);
      ['sword', 'chestplate'].forEach((pc, row) => {
         const m = built.models[st.key + '_' + pc];
         for (let k = 0; k < 6; k++) {
            const fr = Math.round(k * m.tex.N / 6);
            const T = new Target(96, 96, 3);
            const x = ax + k * 100, y = by + row * 104;
            img.card(x, y, 96, 96, st.card, st.accent, 0.2);
            draw(T, itemQuads(m, M4.chain(displayM(m.display.gui, false), MODEL), fr), {view: M4.id(), scale: 92, cx: 48, cy: 48, light: guiLight(m)});
            blit(img, T, x, y);
         }
      });
   });
   fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
   fs.writeFileSync(out, img.png());
}

// ---- models from the pack files (the written JSON + PNG, or an older copy of them) ---------------------------------------

function decodePng(buf) {
   let pos = 8, w = 0, h = 0, type = 0;
   const idat = [];
   while (pos < buf.length) {
      const len = buf.readUInt32BE(pos), t = buf.toString('ascii', pos + 4, pos + 8);
      const d = buf.subarray(pos + 8, pos + 8 + len);
      if (t === 'IHDR') {
         w = d.readUInt32BE(0);
         h = d.readUInt32BE(4);
         type = d[9];
         if (d[8] !== 8 || (type !== 6 && type !== 2)) {
            throw new Error('png ' + d[8] + '/' + type);
         }
      } else if (t === 'IDAT') {
         idat.push(d);
      }

      pos += 12 + len;
   }

   const bpp = type === 6 ? 4 : 3, stride = w * bpp;
   const raw = require('zlib').inflateSync(Buffer.concat(idat));
   const out = new Uint8Array(w * h * 4);
   let prev = new Uint8Array(stride), cur = new Uint8Array(stride);
   for (let y = 0; y < h; y++) {
      const ft = raw[y * (stride + 1)];
      for (let i = 0; i < stride; i++) {
         const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
         let v = raw[y * (stride + 1) + 1 + i];
         if (ft === 1) {
            v += a;
         } else if (ft === 2) {
            v += b;
         } else if (ft === 3) {
            v += (a + b) >> 1;
         } else if (ft === 4) {
            const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
            v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
         }

         cur[i] = v & 255;
      }

      for (let x = 0; x < w; x++) {
         out.set([cur[x * bpp], cur[x * bpp + 1], cur[x * bpp + 2], bpp === 4 ? cur[x * bpp + 3] : 255], (y * w + x) * 4);
      }

      [prev, cur] = [cur, prev];
   }

   return {w, h, data: out};
}

/** A vortex:item/set model read from a pack root: elements, face UVs and frame 0..n of its texture, as itemQuads wants. */
function loadModel(root, id) {
   const j = JSON.parse(fs.readFileSync(path.join(root, 'assets/vortex/models/item/set', id + '.json'), 'utf8'));
   const png = decodePng(fs.readFileSync(path.join(root, 'assets/vortex/textures/item/set', id + '.png')));
   const F = png.w, N = png.h / png.w;
   const els = j.elements.map(e => ({from: e.from, to: e.to, glow: e.light_emission || 0,
      rot: e.rotation ? {axis: e.rotation.axis, angle: e.rotation.angle, origin: e.rotation.origin} : null}));
   const faces = [];
   j.elements.forEach((e, k) => {
      for (const [dir, fc] of Object.entries(e.faces)) {
         const [u0, v0, u1, v1] = fc.uv.map(u => u / 16 * F);
         faces.push({k, dir, gm: faceGeom(els[k], dir), x: u0, y: v0, w: u1 - u0, h: v1 - v0});
      }
   });
   return {id, els, lay: {F, faces}, tex: {F, N, data: png.data}, display: j.display, json: j};
}

// ---- the tool sheet: icon, three-quarter views, edge-on (new and before), in hand -------------------------------------

function toolSheet(built, out, beforeRoot) {
   const TOOLS = ['sword', 'pickaxe', 'axe'];
   const T0 = 168, GAP = 8, PAD = 24;
   const cols = [
      {key: 'gui', label: 'INVENTORY'},
      {key: 'q1', label: 'THREE-QUARTER'},
      {key: 'q2', label: 'FROM BEHIND'},
      {key: 'edge', label: 'EDGE-ON (NEW)'},
      {key: 'top', label: 'FROM ABOVE THE EDGE'},
   ];
   if (beforeRoot) {
      cols.push({key: 'old', label: 'EDGE-ON (BEFORE)'});
   }

   const gridW = cols.length * (T0 + GAP);
   const handW = 1800 - PAD * 2 - gridW - 16;
   const panelH = 52 + 3 * (T0 + GAP) + 6;
   const W = 1800, H = 64 + 2 * panelH + 8;
   const img = new Image(W, H, [13, 12, 20]);
   img.rainbowText('RAINBOW', PAD, 20, 4, 0);
   let tx = img.text(' AND ', PAD + 7 * 24, 20, 4, [235, 230, 245]);
   tx = img.text('VORTEX', tx, 20, 4, [176, 110, 255]);
   img.text(' TOOLS - THICKER, STEPPED CROSS-SECTION (DEPTH 0.8-1 PX BEFORE, NOW 1.4 / 2.4 / 2.8 PX)', tx, 28, 2, [170, 165, 190]);
   const sets = [
      {key: 'rainbow', base: [24, 22, 36], card: [34, 31, 50], accent: [255, 214, 255], fr: 9},
      {key: 'vortex', base: [16, 12, 22], card: [24, 19, 32], accent: [150, 70, 255], fr: 4},
   ];
   sets.forEach((st, si) => {
      const y0 = 64 + si * panelH;
      img.fill(0, y0, W, panelH - 6, st.base);
      if (st.key === 'rainbow') {
         img.rainbowText('RAINBOW', PAD, y0 + 14, 3, 0.1);
      } else {
         img.text('VORTEX', PAD, y0 + 14, 3, [190, 130, 255]);
      }

      cols.forEach((c, ci) => img.text(c.label, PAD + ci * (T0 + GAP) + 2, y0 + 40, 1, c.key === 'old' ? [130, 125, 145] : [205, 200, 225]));
      TOOLS.forEach((pc, r) => {
         const m = built.models[st.key + '_' + pc];
         const y = y0 + 52 + r * (T0 + GAP);
         cols.forEach((c, ci) => {
            const x = PAD + ci * (T0 + GAP);
            img.card(x, y, T0, T0, c.key === 'old' ? [22, 20, 28] : st.card, st.accent, c.key === 'old' ? 0.08 : 0.25);
            const T = new Target(T0, T0, 3);
            let quads, cam;
            if (c.key === 'gui') {
               slot(img, x + 16, y + 16, T0 - 32);
               quads = itemQuads(m, M4.chain(displayM(m.display.gui, false), MODEL), st.fr);
               cam = {view: M4.id(), scale: T0 - 38, cx: T0 / 2, cy: T0 / 2, light: LIGHT_GUI};
            } else {
               const rot = {q1: M4.chain(M4.Rx(14), M4.Ry(48), M4.Rz(-45)), q2: M4.chain(M4.Rx(-16), M4.Ry(-132), M4.Rz(-45)),
                  edge: M4.chain(M4.Rz(-45), M4.Ry(90)), top: M4.chain(M4.Rx(40), M4.Rz(-45), M4.Ry(80)),
                  old: M4.chain(M4.Rz(-45), M4.Ry(90))}[c.key];
               const mm = c.key === 'old' ? loadModel(beforeRoot, st.key + '_' + pc) : m;
               quads = itemQuads(mm, M4.chain(rot, MODEL), st.fr + ci * 2);
               // edge-on views share the new model's framing so before / after are to scale
               const ref = c.key === 'old' || c.key === 'edge' ? itemQuads(m, M4.chain(M4.Rz(-45), M4.Ry(90), MODEL), 0) : quads;
               cam = frameOrtho(ref, M4.id(), T0, T0, 14, LIGHT_GUI);
               if (c.key === 'old' || c.key === 'edge') {
                  const q2 = itemQuads(m, M4.chain(M4.Rz(-45), MODEL), 0);
                  const c2 = frameOrtho(q2, M4.id(), T0, T0, 14, LIGHT_GUI);
                  cam = {...cam, scale: c2.scale, view: M4.chain(M4.T(cam.view[3], cam.view[7], 0), M4.id())};
               }
            }

            draw(T, quads, cam);
            blit(img, T, x, y);
         });
      });

      // in hand: the player seen from the side holding the sword (right) and the axe (left); first person with the pickaxe
      const hx = PAD + gridW + 8, hy = y0 + 52, hh = 3 * (T0 + GAP) - GAP;
      const pw = Math.floor(handW * 0.42);
      img.text('THIRD PERSON', hx + 2, y0 + 40, 1, [205, 200, 225]);
      img.card(hx, hy, pw, hh, st.card, st.accent, 0.3);
      const Tp = new Target(pw, hh, 2);
      const qp = playerQuads(built.worn[st.key], {right: built.models[st.key + '_sword'], left: built.models[st.key + '_axe']}, st.fr);
      draw(Tp, qp, frameOrtho(qp, lookAt([-3.6, 1.6, 2.6], [0, 0.98, 0.3]), pw, hh - 10, 10, LIGHT_WORLD));
      blit(img, Tp, hx, hy);
      const fx = hx + pw + GAP, fw = handW - pw - GAP, fh = Math.floor((hh - GAP) / 2);
      img.text('FIRST PERSON (FOV 70)', fx + 2, y0 + 40, 1, [205, 200, 225]);
      ['pickaxe', 'sword'].forEach((pc, k) => {
         const fy = hy + k * (fh + GAP);
         for (let yy = 0; yy < fh; yy++) {
            const t = yy / fh;
            img.fill(fx, fy + yy, fw, 1, st.key === 'rainbow' ? [120 - 40 * t, 160 - 50 * t, 210 - 40 * t] : [40 - 20 * t, 26 - 14 * t, 60 - 30 * t]);
         }

         const m = built.models[st.key + '_' + pc];
         const T = new Target(fw, fh, 2);
         const q = itemQuads(m, M4.chain(M4.T(0.56, -0.52, -0.72), displayM(m.display.firstperson_righthand, false), MODEL), st.fr);
         draw(T, q, {view: M4.id(), persp: true, f: (fh / 2) / Math.tan(35 * Math.PI / 180), cx: fw / 2, cy: fh / 2, light: LIGHT_WORLD});
         blit(img, T, fx, fy);
         img.fill(fx + fw / 2 - 5, fy + fh / 2, 11, 1, [240, 240, 240]);
         img.fill(fx + fw / 2, fy + fh / 2 - 5, 1, 11, [240, 240, 240]);
      });
   });
   fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
   fs.writeFileSync(out, img.png());
}

// ---- the shards' sheet: inventory icon through a cycle, three-quarter views, GUI scale 2 / 3, in hand, first person, dropped

function shardSheet(built, out) {
   const PAD = 24, W = 1500, PANEL = 430;
   const img = new Image(W, 70 + 2 * PANEL, [12, 11, 18]);
   img.rainbowText('RAINBOW', PAD, 20, 4, 0);
   let tx = img.text(' AND ', PAD + 7 * 24, 20, 4, [235, 230, 245]);
   tx = img.text('VORTEX', tx, 20, 4, [176, 110, 255]);
   img.text(' SHARDS - 3D, GLOWING (LIGHT EMISSION), ANIMATED', tx, 28, 2, [170, 165, 190]);
   const sets = [
      {key: 'rainbow', name: 'RAINBOW SHARD (PRISMARINE SHARD, VORTEX:SHARD/RAINBOW)', base: [22, 20, 32], card: [32, 29, 46], accent: [255, 214, 255]},
      {key: 'vortex', name: 'VORTEX SHARD (ECHO SHARD, VORTEX:SHARD/VORTEX)', base: [14, 10, 20], card: [22, 17, 30], accent: [150, 70, 255]},
   ];
   sets.forEach((st, si) => {
      const m = built.models[st.key + '_shard'], y0 = 70 + si * PANEL;
      img.fill(0, y0, W, PANEL - 8, st.base);
      if (st.key === 'rainbow') {
         img.rainbowText(st.name, PAD, y0 + 12, 2, 0.1);
      } else {
         img.text(st.name, PAD, y0 + 12, 2, [190, 130, 255]);
      }

      const y = y0 + 44, T0 = 160, N = m.tex.N;
      // the inventory icon across one cycle
      img.text('INVENTORY ICON, ONE CYCLE', PAD, y - 10, 1, [150, 145, 170]);
      for (let k = 0; k < 4; k++) {
         const x = PAD + k * (T0 + 8);
         img.card(x, y, T0, T0, st.card, st.accent, 0.22);
         slot(img, x + 14, y + 14, T0 - 28);
         const T = new Target(T0, T0, 3);
         draw(T, itemQuads(m, M4.chain(displayM(m.display.gui, false), MODEL), Math.round(k * N / 4)), {view: M4.id(), scale: T0 - 34, cx: T0 / 2, cy: T0 / 2, light: LIGHT_GUI});
         blit(img, T, x, y);
      }

      // three-quarter views
      const qx = PAD + 4 * (T0 + 8) + 16;
      img.text('THREE-QUARTER VIEWS', qx, y - 10, 1, [150, 145, 170]);
      [M4.chain(M4.Rx(16), M4.Ry(40)), M4.chain(M4.Rx(-12), M4.Ry(-130))].forEach((rot, k) => {
         const x = qx + k * (T0 + 8);
         img.card(x, y, T0, T0, st.card, st.accent, 0.3);
         const q = itemQuads(m, M4.chain(rot, MODEL), 3 + k * 5);
         const T = new Target(T0, T0, 3);
         draw(T, q, frameOrtho(q, M4.id(), T0, T0, 14, LIGHT_WORLD));
         blit(img, T, x, y);
      });

      // held in third person and first person, and dropped
      const hx = qx + 2 * (T0 + 8) + 16, hw = 190, hh = T0 * 2 + 8;
      img.text('HELD', hx, y - 10, 1, [150, 145, 170]);
      img.card(hx, y, hw, hh, st.card, st.accent, 0.3);
      const Tp = new Target(hw, hh, 2), qp = playerQuads(built.worn[st.key], {right: m}, 2);
      draw(Tp, qp, frameOrtho(qp, lookAt([-3.4, 1.7, 3.2], [0, 1.0, 0.2]), hw, hh - 10, 10, LIGHT_WORLD));
      blit(img, Tp, hx, y);
      const fx = hx + hw + 8, fw = W - PAD - fx, fh = T0;
      img.text('FIRST PERSON (FOV 70) / DROPPED', fx, y - 10, 1, [150, 145, 170]);
      for (let yy = 0; yy < fh; yy++) {
         img.fill(fx, y + yy, fw, 1, st.key === 'rainbow' ? [110 - 30 * yy / fh, 150 - 40 * yy / fh, 200 - 30 * yy / fh] : [36, 24, 54]);
      }

      const Tf = new Target(fw, fh, 2);
      draw(Tf, itemQuads(m, M4.chain(M4.T(0.56, -0.52, -0.72), displayM(m.display.firstperson_righthand, false), MODEL), 2),
         {view: M4.id(), persp: true, f: (fh / 2) / Math.tan(35 * Math.PI / 180), cx: fw / 2, cy: fh / 2, light: LIGHT_WORLD});
      blit(img, Tf, fx, y);
      // dropped: the ground transform, a block below it, seen from a player's eye height
      const dy = y + fh + 8, dh = T0;
      img.fill(fx, dy, fw, dh, [20, 18, 26]);
      const Td = new Target(fw, dh, 2);
      const dq = itemQuads(m, M4.chain(M4.T(0, 0.25, 0), displayM(m.display.ground, false), MODEL), 6);
      draw(Td, dq, {view: lookAt([1.1, 0.9, 1.4], [0, 0.25, 0]), persp: true, f: (dh / 2) / Math.tan(20 * Math.PI / 180), cx: fw / 2, cy: dh / 2,
         light: LIGHT_WORLD});
      blit(img, Td, fx, dy);

      // GUI scale 2 and 3 next to a plain slot row
      const gy = y + T0 + 28;
      [2, 3].forEach((sc, k) => {
         const sz = 20 * sc, x = PAD + k * (5 * 20 * 2 + 40);
         img.text('GUI SCALE ' + sc, x, gy - 10, 1, [150, 145, 170]);
         for (let i = 0; i < 3; i++) {
            img.fill(x + i * sz, gy, sz, sz, [70, 70, 76]);
            img.fill(x + i * sz + sc, gy + sc, sz - 2 * sc, sz - 2 * sc, [40, 40, 46]);
         }

         const T = new Target(16 * sc, 16 * sc, 4);
         draw(T, itemQuads(m, M4.chain(displayM(m.display.gui, false), MODEL), 2), {view: M4.id(), scale: 16 * sc, cx: 8 * sc, cy: 8 * sc, light: LIGHT_GUI});
         blit(img, T, x + sz + 2 * sc, gy + 2 * sc);
      });
   });
   fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
   fs.writeFileSync(out, img.png());
}

module.exports = {preview, toolSheet, shardSheet, loadModel, itemQuads, playerQuads, displayM, MODEL, Target, draw, blit, Image, LIGHT_GUI, LIGHT_WORLD, frameOrtho, lookAt};
