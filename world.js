/*
 * world.js — Mundo 8000x8000: zonas conectadas, terreno, colisiones, niebla y render con culling.
 * Cámara esperada: { x, y, zoom, width, height } (x,y = centro de la vista en mundo; width/height en px CSS).
 * time en segundos. render() dibuja terreno + niebla; renderTerrain() y renderFog() permiten intercalar entidades.
 */
(function () {
  "use strict";

  var SEED = 20260607;
  var TAU = Math.PI * 2;
  var BS = 250;          // tamaño de bucket espacial
  var GRID = 200;        // rejilla de zonas / color de suelo (40 u por celda)
  var CAVE_CELL = 260;   // celda del laberinto de cuevas
  var WALL_R = 30;       // grosor (radio) de muros de cueva

  var GRASS = ["#5d9632", "#79b648", "#487a27"];
  var FLOWER = ["#f2e27a", "#f4f1ea", "#e48aa8"];
  var PEBBLE = ["#9a9484", "#7c7668", "#8c9096", "#686c74", "#6a5d4e", "#4f463b"];
  var VEIN = ["#ffc95e", "#62ead6"];
  var SOLID = [
    { edge: "#211a14", top: "#6b5745", hi: "rgba(255,235,200,0.17)" },
    { edge: "#2a2d33", top: "#81858e", hi: "rgba(255,255,255,0.22)" }
  ];

  /* ---------- utilidades ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash2(ix, iy, seed) {
    var h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function vnoise(x, y, seed) {
    var x0 = Math.floor(x), y0 = Math.floor(y);
    var fx = x - x0, fy = y - y0;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    var a = hash2(x0, y0, seed), b = hash2(x0 + 1, y0, seed);
    var c = hash2(x0, y0 + 1, seed), d = hash2(x0 + 1, y0 + 1, seed);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }

  function fbm(x, y, seed) {
    return (vnoise(x, y, seed) + 0.5 * vnoise(x * 2.03, y * 2.03, seed + 13) +
      0.25 * vnoise(x * 4.1, y * 4.1, seed + 29)) / 1.75;
  }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function hexToRgb(h) {
    var n = parseInt(h.charAt(0) === "#" ? h.slice(1) : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function makeCanvas(w, h) {
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  function segDist2(px, py, x1, y1, dx, dy, len2) {
    var t = 0;
    if (len2 > 0) {
      t = ((px - x1) * dx + (py - y1) * dy) / len2;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
    }
    var vx = px - (x1 + dx * t), vy = py - (y1 + dy * t);
    return vx * vx + vy * vy;
  }

  // Traza un blob orgánico cerrado sobre un Path2D o un contexto 2D.
  function traceBlob(p, cx, cy, r, jit, n, rng, flat) {
    var pts = new Array(n * 2), i, a, rr, j;
    for (i = 0; i < n; i++) {
      a = i / n * TAU;
      rr = r * (1 - jit + jit * rng());
      pts[i * 2] = cx + Math.cos(a) * rr;
      pts[i * 2 + 1] = cy + Math.sin(a) * rr * flat;
    }
    p.moveTo((pts[0] + pts[(n - 1) * 2]) / 2, (pts[1] + pts[(n - 1) * 2 + 1]) / 2);
    for (i = 0; i < n; i++) {
      j = (i + 1) % n;
      p.quadraticCurveTo(pts[i * 2], pts[i * 2 + 1], (pts[i * 2] + pts[j * 2]) / 2, (pts[i * 2 + 1] + pts[j * 2 + 1]) / 2);
    }
    p.closePath();
  }

  /* ---------- capa espacial por buckets ---------- */
  function Layer(bn) {
    this.bn = bn;
    this.cells = new Array(bn * bn);
  }

  Layer.prototype.add = function (it, x0, y0, x1, y1) {
    var bn = this.bn;
    var i0 = clamp(Math.floor(x0 / BS), 0, bn - 1), i1 = clamp(Math.floor(x1 / BS), 0, bn - 1);
    var j0 = clamp(Math.floor(y0 / BS), 0, bn - 1), j1 = clamp(Math.floor(y1 / BS), 0, bn - 1);
    for (var j = j0; j <= j1; j++) {
      for (var i = i0; i <= i1; i++) {
        var k = j * bn + i;
        (this.cells[k] || (this.cells[k] = [])).push(it);
      }
    }
  };

  Layer.prototype.collect = function (x0, y0, x1, y1, out, stamp) {
    var bn = this.bn;
    var i0 = clamp(Math.floor(x0 / BS), 0, bn - 1), i1 = clamp(Math.floor(x1 / BS), 0, bn - 1);
    var j0 = clamp(Math.floor(y0 / BS), 0, bn - 1), j1 = clamp(Math.floor(y1 / BS), 0, bn - 1);
    out.length = 0;
    for (var j = j0; j <= j1; j++) {
      for (var i = i0; i <= i1; i++) {
        var arr = this.cells[j * bn + i];
        if (!arr) continue;
        for (var m = 0; m < arr.length; m++) {
          var it = arr[m];
          if (it._s !== stamp) { it._s = stamp; out.push(it); }
        }
      }
    }
    return out;
  };

  /* ---------- telaraña ---------- */
  function makeWeb(x, y, r, rng) {
    var n = 9 + ((rng() * 6) | 0), rot = rng() * TAU, ang = [], len = [], i, j, sum = 0;
    for (i = 0; i < n; i++) {
      ang.push(rot + (i + (rng() - 0.5) * 0.5) / n * TAU);
      len.push(r * (0.72 + 0.28 * rng()));
      sum += len[i];
    }
    ang.push(ang[0] + TAU);
    len.push(len[0]);

    var fillPath = new Path2D(), strokePath = new Path2D(), am, lm;
    fillPath.moveTo(x + Math.cos(ang[0]) * len[0], y + Math.sin(ang[0]) * len[0]);
    for (i = 0; i < n; i++) {
      am = (ang[i] + ang[i + 1]) / 2;
      lm = (len[i] + len[i + 1]) / 2 * 0.82;
      fillPath.quadraticCurveTo(x + Math.cos(am) * lm, y + Math.sin(am) * lm,
        x + Math.cos(ang[i + 1]) * len[i + 1], y + Math.sin(ang[i + 1]) * len[i + 1]);
    }
    fillPath.closePath();

    for (i = 0; i < n; i++) {
      strokePath.moveTo(x, y);
      strokePath.lineTo(x + Math.cos(ang[i]) * len[i], y + Math.sin(ang[i]) * len[i]);
    }
    var m = 4 + ((rng() * 3) | 0), f;
    for (j = 1; j <= m; j++) {
      f = (j / m) * 0.94;
      strokePath.moveTo(x + Math.cos(ang[0]) * len[0] * f, y + Math.sin(ang[0]) * len[0] * f);
      for (i = 0; i < n; i++) {
        am = (ang[i] + ang[i + 1]) / 2;
        lm = (len[i] + len[i + 1]) / 2 * f * 0.82;
        strokePath.quadraticCurveTo(x + Math.cos(am) * lm, y + Math.sin(am) * lm,
          x + Math.cos(ang[i + 1]) * len[i + 1] * f, y + Math.sin(ang[i + 1]) * len[i + 1] * f);
      }
    }
    for (i = 0; i < 5; i++) {
      var k = (rng() * n) | 0;
      var sx = x + Math.cos(ang[k]) * len[k], sy = y + Math.sin(ang[k]) * len[k];
      var a2 = ang[k] + (rng() - 0.5) * 0.6, ext = 18 + rng() * 40;
      strokePath.moveTo(sx, sy);
      strokePath.lineTo(sx + Math.cos(a2) * ext, sy + Math.sin(a2) * ext);
    }
    var hit = (sum / n) * 0.85;
    return { x: x, y: y, r: r, hit2: hit * hit, fillPath: fillPath, strokePath: strokePath, ph: rng() * TAU, _s: 0 };
  }

  /* ---------- World ---------- */
  function World(config) {
    config = config || window.GAME_CONFIG;
    var i;
    this.config = config;
    this.size = config.WORLD_SIZE;
    this.tile = config.TILE_SIZE;
    this.tiles = Math.round(this.size / this.tile);
    this.zones = config.ZONES.slice();
    this.zoneIndexById = {};
    for (i = 0; i < this.zones.length; i++) this.zoneIndexById[this.zones[i].id] = i;
    this.defaultZoneIndex = this.zoneIndexById.meadow !== undefined ? this.zoneIndexById.meadow : 0;

    var meadow = this.zones[this.defaultZoneIndex];
    this.nest = { x: meadow.center.x, y: meadow.center.y, safeRadius: 220 };

    var wi = this.zoneIndexById.spiderNest, li = this.zoneIndexById.lavaLake;
    this.webSlow = (wi !== undefined && this.zones[wi].slowFactor) || 0.45;
    this.lavaDps = (li !== undefined && this.zones[li].lavaDps) || 25;

    this.bn = Math.ceil(this.size / BS);
    this.cell = this.size / GRID;
    this.zoneGrid = new Uint8Array(GRID * GRID);
    this.fogGrid = new Uint8Array(this.tiles * this.tiles);
    this.grain = true;

    this.L = {
      grass: new Layer(this.bn), pebbles: new Layer(this.bn), webs: new Layer(this.bn),
      veins: new Layer(this.bn), solids: new Layer(this.bn), lava: new Layer(this.bn), water: new Layer(this.bn)
    };

    this._stamp = 0;
    this._vis = [];
    this._visSolid = [];
    this._v = { zoom: 1, vw: 0, vh: 0, cx: 0, cy: 0, x0: 0, y0: 0, x1: 0, y1: 0 };
    this._grainPat = null;
    this._grainCtx = null;
    this.overviewCanvas = null;

    this._buildGround();
    this._genMeadow();
    this._genSpider();
    this._genCaves();
    this._genLava();
    this._genShore();
    this._buildNestSprite();
    this._buildGrain();
    this._buildFogCanvas();
    this._reveal(this.nest.x, this.nest.y, 600, 1);
    this._fogDirty = true;
  }

  /* ---------- zonas ---------- */
  World.prototype._scores = function (x, y, out) {
    for (var i = 0; i < this.zones.length; i++) {
      var z = this.zones[i];
      var dx = x - z.center.x, dy = y - z.center.y;
      var n = fbm(x * 0.0011, y * 0.0011, 101 + i * 37);
      var s = Math.sqrt(dx * dx + dy * dy) / z.radius * (1 + 0.5 * (n - 0.5));
      if (i === this.defaultZoneIndex) s *= 0.92;
      out[i] = s;
    }
  };

  World.prototype._zoneIdxAt = function (x, y) {
    var gx = clamp((x / this.cell) | 0, 0, GRID - 1), gy = clamp((y / this.cell) | 0, 0, GRID - 1);
    return this.zoneGrid[gy * GRID + gx];
  };

  World.prototype.getZoneAt = function (x, y) {
    return this.zones[this._zoneIdxAt(x, y)];
  };

  World.prototype._buildGround = function () {
    var cv = makeCanvas(GRID, GRID), g = cv.getContext("2d");
    var img = g.createImageData(GRID, GRID), d = img.data;
    var nz = this.zones.length, sc = new Float32Array(nz), base = [], det = [], i, gx, gy;
    for (i = 0; i < nz; i++) { base.push(hexToRgb(this.zones[i].baseColor)); det.push(hexToRgb(this.zones[i].detailColor)); }
    for (gy = 0; gy < GRID; gy++) {
      for (gx = 0; gx < GRID; gx++) {
        var x = (gx + 0.5) * this.cell, y = (gy + 0.5) * this.cell;
        this._scores(x, y, sc);
        var mi = 0, min = sc[0];
        for (i = 1; i < nz; i++) if (sc[i] < min) { min = sc[i]; mi = i; }
        this.zoneGrid[gy * GRID + gx] = mi;
        var mix = clamp((fbm(x * 0.004, y * 0.004, 777) - 0.35) * 0.9, 0, 0.45);
        var bright = 0.9 + 0.2 * fbm(x * 0.0017, y * 0.0017, 555);
        var r = 0, gg = 0, b = 0, sw = 0;
        for (i = 0; i < nz; i++) {
          var w = Math.exp(-(sc[i] - min) * 7);
          r += (base[i][0] + (det[i][0] - base[i][0]) * mix) * w;
          gg += (base[i][1] + (det[i][1] - base[i][1]) * mix) * w;
          b += (base[i][2] + (det[i][2] - base[i][2]) * mix) * w;
          sw += w;
        }
        var o = (gy * GRID + gx) * 4;
        d[o] = clamp(r / sw * bright, 0, 255);
        d[o + 1] = clamp(gg / sw * bright, 0, 255);
        d[o + 2] = clamp(b / sw * bright, 0, 255);
        d[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    this.groundCanvas = cv;
  };

  World.prototype._pick = function (rng, zi, margin) {
    var z = this.zones[zi], S = this.size;
    for (var t = 0; t < 40; t++) {
      var a = rng() * TAU, dd = z.radius * 1.25 * Math.sqrt(rng());
      var x = z.center.x + Math.cos(a) * dd, y = z.center.y + Math.sin(a) * dd;
      if (x < margin || y < margin || x > S - margin || y > S - margin) continue;
      if (this._zoneIdxAt(x, y) === zi) return { x: x, y: y };
    }
    return null;
  };

  World.prototype._addSolid = function (x1, y1, x2, y2, r, kind) {
    var dx = x2 - x1, dy = y2 - y1;
    var it = { x1: x1, y1: y1, x2: x2, y2: y2, r: r, dx: dx, dy: dy, len2: dx * dx + dy * dy, kind: kind, t: 0, _s: 0 };
    this.L.solids.add(it, Math.min(x1, x2) - r, Math.min(y1, y2) - r, Math.max(x1, x2) + r, Math.max(y1, y2) + r);
    return it;
  };

  World.prototype._overlapsSolid = function (x, y, rad) {
    var arr = this.L.solids.collect(x - rad - 40, y - rad - 40, x + rad + 40, y + rad + 40, [], ++this._stamp);
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i], m = it.r + rad;
      if (segDist2(x, y, it.x1, it.y1, it.dx, it.dy, it.len2) < m * m) return true;
    }
    return false;
  };

  World.prototype._addPebbles = function (zi, rng, count, k0) {
    for (var i = 0; i < count; i++) {
      var p = this._pick(rng, zi, 10);
      if (!p) continue;
      var rx = 2 + rng() * 4.5, ry = rx * (0.6 + rng() * 0.4), rot = rng() * Math.PI;
      var it = { x: p.x, y: p.y, rx: rx, ry: ry, rot: rot, cr: Math.cos(rot), sr: Math.sin(rot), k: k0 + (rng() < 0.5 ? 0 : 1), _s: 0 };
      this.L.pebbles.add(it, p.x - rx - 3, p.y - rx - 3, p.x + rx + 3, p.y + rx + 3);
    }
  };

  /* ---------- generación: Pradera ---------- */
  World.prototype._genMeadow = function () {
    var zi = this.defaultZoneIndex, rng = mulberry32(SEED + 1), i, p;
    var sr2 = this.nest.safeRadius * this.nest.safeRadius;
    for (i = 0; i < 2600; i++) {
      p = this._pick(rng, zi, 10);
      if (!p) continue;
      var dx = p.x - this.nest.x, dy = p.y - this.nest.y;
      if (dx * dx + dy * dy < sr2) continue;
      var it = {
        x: p.x, y: p.y, h: 6 + rng() * 9, l: (rng() - 0.5) * 7, c: (rng() * 3) | 0,
        f: rng() < 0.07 ? 1 + ((rng() * 3) | 0) : 0, _s: 0
      };
      this.L.grass.add(it, p.x - 10, p.y - 20, p.x + 10, p.y + 4);
    }
    for (i = 0; i < 520; i++) {
      p = this._pick(rng, zi, 10);
      if (!p) continue;
      var ex = p.x - this.nest.x, ey = p.y - this.nest.y;
      if (ex * ex + ey * ey < sr2) continue;
      var rx = 2 + rng() * 4.5, ry = rx * (0.6 + rng() * 0.4), rot = rng() * Math.PI;
      var pb = { x: p.x, y: p.y, rx: rx, ry: ry, rot: rot, cr: Math.cos(rot), sr: Math.sin(rot), k: rng() < 0.5 ? 0 : 1, _s: 0 };
      this.L.pebbles.add(pb, p.x - rx - 3, p.y - rx - 3, p.x + rx + 3, p.y + rx + 3);
    }
  };

  /* ---------- generación: Nido de Arañas ---------- */
  World.prototype._genSpider = function () {
    var zi = this.zoneIndexById.spiderNest;
    if (zi === undefined) return;
    var z = this.zones[zi], rng = mulberry32(SEED + 2), webs = [], tries = 0, i;
    var add = function (self, w) {
      webs.push(w);
      self.L.webs.add(w, w.x - w.r - 70, w.y - w.r - 70, w.x + w.r + 70, w.y + w.r + 70);
    };
    add(this, makeWeb(z.center.x, z.center.y, 260, rng));
    while (webs.length < 48 && tries < 700) {
      tries++;
      var p = this._pick(rng, zi, 80);
      if (!p) continue;
      var r = 70 + rng() * 100, ok = true;
      for (i = 0; i < webs.length; i++) {
        var dx = p.x - webs[i].x, dy = p.y - webs[i].y, m = (r + webs[i].r) * 0.55;
        if (dx * dx + dy * dy < m * m) { ok = false; break; }
      }
      if (ok) add(this, makeWeb(p.x, p.y, r, rng));
    }
  };

  /* ---------- generación: Cuevas (laberinto con pasillos y cámaras) ---------- */
  World.prototype._genCaves = function () {
    var zi = this.zoneIndexById.caves;
    if (zi === undefined) return;
    var rng = mulberry32(SEED + 3), S = this.size, CS = CAVE_CELL, cols = Math.ceil(S / CS);
    var total = cols * cols, isCave = new Uint8Array(total), carveE = new Uint8Array(total), carveS = new Uint8Array(total);
    var visited = new Uint8Array(total), openB = {}, dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    var i, j, d, s;

    function inWorld(ci, cj) { return ci >= 0 && cj >= 0 && ci < cols && cj < cols && (ci + 0.5) * CS <= S - 40 && (cj + 0.5) * CS <= S - 40; }
    function cave(ci, cj) { return inWorld(ci, cj) && isCave[cj * cols + ci] === 1; }
    function carve(ci, cj, dir) {
      if (dir === 0) carveE[cj * cols + ci] = 1;
      else if (dir === 1) carveS[cj * cols + ci] = 1;
      else if (dir === 2) carveE[cj * cols + ci - 1] = 1;
      else carveS[(cj - 1) * cols + ci] = 1;
    }

    for (j = 0; j < cols; j++) {
      for (i = 0; i < cols; i++) {
        if (inWorld(i, j) && this._zoneIdxAt((i + 0.5) * CS, (j + 0.5) * CS) === zi) isCave[j * cols + i] = 1;
      }
    }

    for (s = 0; s < total; s++) {
      if (!isCave[s] || visited[s]) continue;
      var comp = [], stack = [s];
      visited[s] = 1;
      while (stack.length) {
        var cur = stack[stack.length - 1], ci = cur % cols, cj = (cur / cols) | 0, opts = [];
        for (d = 0; d < 4; d++) {
          var ni = ci + dirs[d][0], nj = cj + dirs[d][1];
          if (cave(ni, nj) && !visited[nj * cols + ni]) opts.push(d);
        }
        if (opts.length) {
          d = opts[(rng() * opts.length) | 0];
          carve(ci, cj, d);
          var nx = (cj + dirs[d][1]) * cols + ci + dirs[d][0];
          visited[nx] = 1;
          stack.push(nx);
        } else {
          comp.push(cur);
          stack.pop();
        }
      }
      var bnd = [], opened = 0;
      for (i = 0; i < comp.length; i++) {
        var bi = comp[i] % cols, bj = (comp[i] / cols) | 0;
        for (d = 0; d < 4; d++) {
          var mi = bi + dirs[d][0], mj = bj + dirs[d][1];
          if (inWorld(mi, mj) && !cave(mi, mj)) {
            var key = bi + "," + bj + "," + d;
            bnd.push(key);
            if (rng() < 0.38) { openB[key] = 1; opened++; }
          }
        }
      }
      if (!opened && bnd.length) openB[bnd[(rng() * bnd.length) | 0]] = 1;
    }

    // bucles extra
    for (j = 0; j < cols; j++) {
      for (i = 0; i < cols; i++) {
        if (!cave(i, j)) continue;
        if (cave(i + 1, j) && !carveE[j * cols + i] && rng() < 0.28) carveE[j * cols + i] = 1;
        if (cave(i, j + 1) && !carveS[j * cols + i] && rng() < 0.28) carveS[j * cols + i] = 1;
      }
    }
    // cámaras amplias (bloques 2x2 sin muros internos)
    var chambers = 0;
    for (var c = 0; c < 400 && chambers < 10; c++) {
      var ri = (rng() * cols) | 0, rj = (rng() * cols) | 0;
      if (cave(ri, rj) && cave(ri + 1, rj) && cave(ri, rj + 1) && cave(ri + 1, rj + 1)) {
        carveE[rj * cols + ri] = 1; carveE[(rj + 1) * cols + ri] = 1;
        carveS[rj * cols + ri] = 1; carveS[rj * cols + ri + 1] = 1;
        chambers++;
      }
    }

    // muros
    for (j = 0; j < cols; j++) {
      for (i = 0; i < cols; i++) {
        if (!cave(i, j)) continue;
        for (d = 0; d < 4; d++) {
          var wi = i + dirs[d][0], wj = j + dirs[d][1], wall;
          if (cave(wi, wj)) {
            if (d === 0) wall = !carveE[j * cols + i];
            else if (d === 1) wall = !carveS[j * cols + i];
            else continue;
          } else if (inWorld(wi, wj)) {
            wall = !openB[i + "," + j + "," + d];
          } else {
            wall = true;
          }
          if (!wall) continue;
          var x1, y1, x2, y2;
          if (d === 0) { x1 = x2 = (i + 1) * CS; y1 = j * CS; y2 = (j + 1) * CS; }
          else if (d === 2) { x1 = x2 = i * CS; y1 = j * CS; y2 = (j + 1) * CS; }
          else if (d === 1) { y1 = y2 = (j + 1) * CS; x1 = i * CS; x2 = (i + 1) * CS; }
          else { y1 = y2 = j * CS; x1 = i * CS; x2 = (i + 1) * CS; }
          this._addSolid(clamp(x1, 0, S), clamp(y1, 0, S), clamp(x2, 0, S), clamp(y2, 0, S), WALL_R, 0);
        }
      }
    }

    // vetas brillantes y guijarros
    var v, tries = 0, made = 0;
    while (made < 170 && tries < 900) {
      tries++;
      var p = this._pick(rng, zi, 40);
      if (!p || this._overlapsSolid(p.x, p.y, 16)) continue;
      var path = new Path2D(), px = p.x, py = p.y, a = rng() * TAU, segs = 3 + ((rng() * 3) | 0);
      path.moveTo(px, py);
      for (v = 0; v < segs; v++) {
        a += (rng() - 0.5) * 1.1;
        var l = 20 + rng() * 26;
        px += Math.cos(a) * l; py += Math.sin(a) * l;
        path.lineTo(px, py);
      }
      var vein = { path: path, k: rng() < 0.7 ? 0 : 1, ph: rng() * TAU, _s: 0 };
      this.L.veins.add(vein, Math.min(p.x, px) - 12, Math.min(p.y, py) - 12, Math.max(p.x, px) + 12, Math.max(p.y, py) + 12);
      made++;
    }
    this._addPebbles(zi, rng, 280, 4);
  };

  /* ---------- generación: Lago de Lava ---------- */
  World.prototype._genLava = function () {
    var zi = this.zoneIndexById.lavaLake;
    if (zi === undefined) return;
    var rng = mulberry32(SEED + 4), centers = [], tries = 0, i, j;
    var addLava = function (self, x1, y1, x2, y2, r, k) {
      var it = { x1: x1, y1: y1, x2: x2, y2: y2, r: r, dx: x2 - x1, dy: y2 - y1, len2: (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1), k: k, ph: rng() * TAU, _s: 0 };
      self.L.lava.add(it, Math.min(x1, x2) - r - 20, Math.min(y1, y2) - r - 20, Math.max(x1, x2) + r + 20, Math.max(y1, y2) + r + 20);
    };
    while (centers.length < 8 && tries < 300) {
      tries++;
      var p = this._pick(rng, zi, 160);
      if (!p) continue;
      var ok = true;
      for (i = 0; i < centers.length; i++) {
        var dx = p.x - centers[i].x, dy = p.y - centers[i].y;
        if (dx * dx + dy * dy < 420 * 420) { ok = false; break; }
      }
      if (!ok) continue;
      centers.push(p);
      var n = 4 + ((rng() * 4) | 0), rb = 70 + rng() * 60;
      for (j = 0; j < n; j++) {
        var a = rng() * TAU, dd = rng() * rb * 0.9;
        var cx = p.x + Math.cos(a) * dd, cy = p.y + Math.sin(a) * dd, r = rb * (0.55 + rng() * 0.6);
        addLava(this, cx, cy, cx, cy, r, 0);
      }
    }
    for (i = 0; i < 26; i++) {
      var q = this._pick(rng, zi, 80);
      if (!q) continue;
      var x = q.x, y = q.y, ang = rng() * TAU, segs = 5 + ((rng() * 6) | 0), cr = 9 + rng() * 6;
      for (j = 0; j < segs; j++) {
        ang += (rng() - 0.5) * 0.9;
        var l = 80 + rng() * 60, nx = x + Math.cos(ang) * l, ny = y + Math.sin(ang) * l;
        if (this._zoneIdxAt(nx, ny) !== zi) break;
        addLava(this, x, y, nx, ny, cr, 1);
        x = nx; y = ny;
      }
    }
  };

  /* ---------- generación: Orilla Pedregosa ---------- */
  World.prototype._genShore = function () {
    var zi = this.zoneIndexById.rockyShore;
    if (zi === undefined) return;
    var rng = mulberry32(SEED + 5), i, tries = 0;
    var puddles = 0;
    while (puddles < 22 && tries < 200) {
      tries++;
      var p = this._pick(rng, zi, 120);
      if (!p) continue;
      var r = 70 + rng() * 120, path = new Path2D();
      traceBlob(path, p.x, p.y, r, 0.3, 14, rng, 0.78);
      var w = { x: p.x, y: p.y, rx: r * 0.9, ry: r * 0.7, path: path, ph: rng(), _s: 0 };
      this.L.water.add(w, p.x - r * 1.1, p.y - r * 1.1, p.x + r * 1.1, p.y + r * 1.1);
      puddles++;
    }
    var rocks = [];
    tries = 0;
    while (rocks.length < 150 && tries < 1200) {
      tries++;
      var q = this._pick(rng, zi, 60);
      if (!q) continue;
      var rr = 16 + rng() * rng() * 42, ok = true;
      for (i = 0; i < rocks.length; i++) {
        var dx = q.x - rocks[i].x, dy = q.y - rocks[i].y, m = rr + rocks[i].r + 44;
        if (dx * dx + dy * dy < m * m) { ok = false; break; }
      }
      if (!ok) continue;
      var rock = this._addSolid(q.x, q.y, q.x, q.y, rr, 1);
      rock.t = rng();
      rocks.push({ x: q.x, y: q.y, r: rr });
    }
    this._addPebbles(zi, rng, 700, 2);
  };

  /* ---------- sprites estáticos ---------- */
  World.prototype._buildNestSprite = function () {
    var S = 380, h = S / 2, c = makeCanvas(S, S), g = c.getContext("2d"), rng = mulberry32(SEED + 9), i, gr;
    g.fillStyle = "rgba(0,0,0,0.28)";
    g.beginPath(); traceBlob(g, h + 8, h + 12, 150, 0.12, 18, rng, 0.9); g.fill();

    gr = g.createRadialGradient(h, h, 40, h, h, 150);
    gr.addColorStop(0, "#8b673f"); gr.addColorStop(0.7, "#5a4228"); gr.addColorStop(1, "#3f2e1b");
    g.fillStyle = gr;
    g.beginPath(); traceBlob(g, h, h, 146, 0.1, 20, rng, 0.95); g.fill();
    g.strokeStyle = "rgba(0,0,0,0.25)"; g.lineWidth = 3; g.stroke();

    gr = g.createRadialGradient(h - 15, h - 18, 10, h, h, 100);
    gr.addColorStop(0, "#b48552"); gr.addColorStop(1, "#7a5834");
    g.fillStyle = gr;
    g.beginPath(); traceBlob(g, h, h, 98, 0.08, 18, rng, 0.95); g.fill();

    for (i = 0; i < 70; i++) {
      var a = rng() * TAU, d = 62 + rng() * 80, r = 3 + rng() * 6;
      g.fillStyle = rng() < 0.5 ? "#6b4c2e" : "#9a7448";
      g.beginPath(); g.arc(h + Math.cos(a) * d, h + Math.sin(a) * d * 0.95, r, 0, TAU); g.fill();
    }

    gr = g.createRadialGradient(h, h, 2, h, h, 40);
    gr.addColorStop(0, "#000000"); gr.addColorStop(1, "#1d130a");
    g.fillStyle = gr;
    g.beginPath(); g.ellipse(h, h + 2, 37, 31, 0, 0, TAU); g.fill();
    g.strokeStyle = "rgba(210,165,105,0.55)"; g.lineWidth = 2.5;
    g.beginPath(); g.ellipse(h, h + 2, 37, 31, 0, Math.PI * 1.05, Math.PI * 1.95); g.stroke();
    this.nestSprite = c;
    this.nestHalf = h;
  };

  World.prototype._buildGrain = function () {
    var c = makeCanvas(128, 128), g = c.getContext("2d"), img = g.createImageData(128, 128), d = img.data;
    var rng = mulberry32(SEED + 11);
    for (var i = 0; i < 16384; i++) {
      var v = rng(), o = i * 4;
      if (v > 0.5) { d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = (v - 0.5) * 2 * 22; }
      else { d[o] = d[o + 1] = d[o + 2] = 0; d[o + 3] = (0.5 - v) * 2 * 30; }
    }
    g.putImageData(img, 0, 0);
    this._grainCanvas = c;
  };

  /* ---------- niebla de guerra ---------- */
  World.prototype._buildFogCanvas = function () {
    var n = this.tiles;
    this.fogCanvas = makeCanvas(n, n);
    this._fogCtx = this.fogCanvas.getContext("2d");
    this._fogImg = this._fogCtx.createImageData(n, n);
    var d = this._fogImg.data;
    for (var i = 0; i < n * n; i++) { d[i * 4] = 5; d[i * 4 + 1] = 7; d[i * 4 + 2] = 4; d[i * 4 + 3] = 246; }
    this._fogDirty = true;
  };

  World.prototype._rebuildFog = function () {
    var d = this._fogImg.data, g = this.fogGrid, n = g.length;
    for (var i = 0; i < n; i++) {
      var s = g[i];
      d[i * 4 + 3] = s === 2 ? 0 : (s === 1 ? 128 : 246);
    }
    this._fogCtx.putImageData(this._fogImg, 0, 0);
    this._fogDirty = false;
  };

  World.prototype._reveal = function (x, y, r, state) {
    var T = this.tile, n = this.tiles, g = this.fogGrid, r2 = r * r;
    var tx0 = Math.max(0, Math.floor((x - r) / T)), tx1 = Math.min(n - 1, Math.floor((x + r) / T));
    var ty0 = Math.max(0, Math.floor((y - r) / T)), ty1 = Math.min(n - 1, Math.floor((y + r) / T));
    for (var ty = ty0; ty <= ty1; ty++) {
      var dy = (ty + 0.5) * T - y;
      for (var tx = tx0; tx <= tx1; tx++) {
        var dx = (tx + 0.5) * T - x;
        if (dx * dx + dy * dy <= r2 && g[ty * n + tx] < state) g[ty * n + tx] = state;
      }
    }
  };

  // Primera llamada del frame (additive falsy): degrada lo visible a explorado y revela. Fuentes extra: additive = true.
  World.prototype.updateFog = function (x, y, visionRadius, additive) {
    var g = this.fogGrid, i, n = g.length;
    if (!additive) {
      for (i = 0; i < n; i++) if (g[i] === 2) g[i] = 1;
    }
    this._reveal(x, y, visionRadius > 0 ? visionRadius : 400, 2);
    this._fogDirty = true;
  };

  World.prototype._fogIdx = function (x, y) {
    var n = this.tiles, tx = Math.floor(x / this.tile), ty = Math.floor(y / this.tile);
    if (tx < 0 || ty < 0 || tx >= n || ty >= n) return -1;
    return ty * n + tx;
  };

  World.prototype.isExplored = function (x, y) {
    var i = this._fogIdx(x, y);
    return i >= 0 && this.fogGrid[i] >= 1;
  };

  World.prototype.isVisible = function (x, y) {
    var i = this._fogIdx(x, y);
    return i >= 0 && this.fogGrid[i] === 2;
  };

  /* ---------- colisiones y efectos ---------- */
  World.prototype.resolveMovement = function (x, y, radius, out) {
    var S = this.size, bn = this.bn, cells = this.L.solids.cells;
    var lo = radius, hi = S - radius;
    var px = x < lo ? lo : (x > hi ? hi : x), py = y < lo ? lo : (y > hi ? hi : y);
    for (var iter = 0; iter < 8; iter++) {
      var moved = false;
      var i0 = clamp(Math.floor((px - radius) / BS), 0, bn - 1), i1 = clamp(Math.floor((px + radius) / BS), 0, bn - 1);
      var j0 = clamp(Math.floor((py - radius) / BS), 0, bn - 1), j1 = clamp(Math.floor((py + radius) / BS), 0, bn - 1);
      for (var j = j0; j <= j1; j++) {
        for (var i = i0; i <= i1; i++) {
          var arr = cells[j * bn + i];
          if (!arr) continue;
          for (var m = 0; m < arr.length; m++) {
            var o = arr[m], t = 0;
            if (o.len2 > 0) {
              t = ((px - o.x1) * o.dx + (py - o.y1) * o.dy) / o.len2;
              t = t < 0 ? 0 : (t > 1 ? 1 : t);
            }
            var vx = px - (o.x1 + o.dx * t), vy = py - (o.y1 + o.dy * t);
            var d2 = vx * vx + vy * vy, minD = o.r + radius;
            if (d2 < minD * minD) {
              var dist = Math.sqrt(d2);
              if (dist > 1e-6) {
                var k = (minD - dist + 0.01) / dist;
                px += vx * k; py += vy * k;
              } else if (o.len2 > 0) {
                var l = Math.sqrt(o.len2);
                px += (-o.dy / l) * (minD + 0.01); py += (o.dx / l) * (minD + 0.01);
              } else {
                px += minD + 0.01;
              }
              moved = true;
            }
          }
        }
      }
      if (!moved) break;
    }
    px = px < lo ? lo : (px > hi ? hi : px);
    py = py < lo ? lo : (py > hi ? hi : py);
    if (out) { out.x = px; out.y = py; return out; }
    return { x: px, y: py };
  };

  World.prototype.getTerrainEffects = function (x, y, out) {
    var res = out || { speedMultiplier: 1, lavaDps: 0, zone: null };
    var bn = this.bn, bx = clamp(Math.floor(x / BS), 0, bn - 1), by = clamp(Math.floor(y / BS), 0, bn - 1);
    var k = by * bn + bx, sp = 1, lava = 0, arr, i;
    arr = this.L.webs.cells[k];
    if (arr) {
      for (i = 0; i < arr.length; i++) {
        var w = arr[i], dx = x - w.x, dy = y - w.y;
        if (dx * dx + dy * dy < w.hit2) { sp = this.webSlow; break; }
      }
    }
    arr = this.L.lava.cells[k];
    if (arr) {
      for (i = 0; i < arr.length; i++) {
        var l = arr[i], rr = l.r * 0.95;
        if (segDist2(x, y, l.x1, l.y1, l.dx, l.dy, l.len2) < rr * rr) { lava = this.lavaDps; break; }
      }
    }
    res.speedMultiplier = sp;
    res.lavaDps = lava;
    res.zone = this.getZoneAt(x, y);
    return res;
  };

  /* ---------- render ---------- */
  World.prototype._viewFor = function (ctx, camera) {
    var v = this._v, zoom = camera.zoom > 0 ? camera.zoom : 1;
    var vw = camera.width || ctx.canvas.clientWidth || ctx.canvas.width;
    var vh = camera.height || ctx.canvas.clientHeight || ctx.canvas.height;
    var hw = vw / (2 * zoom), hh = vh / (2 * zoom);
    v.zoom = zoom; v.vw = vw; v.vh = vh; v.cx = camera.x; v.cy = camera.y;
    v.x0 = camera.x - hw; v.y0 = camera.y - hh; v.x1 = camera.x + hw; v.y1 = camera.y + hh;
    return v;
  };

  World.prototype._enter = function (ctx, v) {
    ctx.save();
    ctx.translate(v.vw * 0.5, v.vh * 0.5);
    ctx.scale(v.zoom, v.zoom);
    ctx.translate(-v.cx, -v.cy);
    ctx.imageSmoothingEnabled = true;
  };

  World.prototype.render = function (ctx, camera, time) {
    var v = this._viewFor(ctx, camera);
    this._enter(ctx, v);
    this._terrain(ctx, v, time || 0);
    this._fog(ctx, v);
    ctx.restore();
  };

  World.prototype.renderTerrain = function (ctx, camera, time) {
    var v = this._viewFor(ctx, camera);
    this._enter(ctx, v);
    this._terrain(ctx, v, time || 0);
    ctx.restore();
  };

  World.prototype.renderFog = function (ctx, camera) {
    var v = this._viewFor(ctx, camera);
    this._enter(ctx, v);
    this._fog(ctx, v);
    ctx.restore();
  };

  World.prototype._terrain = function (ctx, v, t) {
    var S = this.size, zoom = v.zoom, L = this.L, arr = this._vis, n, i, j, it;
    ctx.fillStyle = "#070905";
    ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);

    var gx0 = Math.max(0, v.x0), gy0 = Math.max(0, v.y0), gx1 = Math.min(S, v.x1), gy1 = Math.min(S, v.y1);
    if (gx1 <= gx0 || gy1 <= gy0) return;
    var cell = this.cell;
    ctx.drawImage(this.groundCanvas, gx0 / cell, gy0 / cell, (gx1 - gx0) / cell, (gy1 - gy0) / cell, gx0, gy0, gx1 - gx0, gy1 - gy0);

    if (this.grain && zoom >= 0.3) {
      if (!this._grainPat || this._grainCtx !== ctx) {
        this._grainPat = ctx.createPattern(this._grainCanvas, "repeat");
        this._grainCtx = ctx;
      }
      if (this._grainPat) {
        ctx.fillStyle = this._grainPat;
        ctx.fillRect(gx0, gy0, gx1 - gx0, gy1 - gy0);
      }
    }

    var qx0 = gx0 - 90, qy0 = gy0 - 90, qx1 = gx1 + 90, qy1 = gy1 + 90;
    var fine = zoom >= 0.25;

    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // hierba y flores
    if (fine) {
      L.grass.collect(qx0, qy0, qx1, qy1, arr, ++this._stamp);
      n = arr.length;
      if (n) {
        ctx.lineWidth = 1.7;
        for (j = 0; j < 3; j++) {
          ctx.strokeStyle = GRASS[j];
          ctx.beginPath();
          for (i = 0; i < n; i++) {
            it = arr[i];
            if (it.c !== j) continue;
            ctx.moveTo(it.x - 3, it.y); ctx.lineTo(it.x - 3 + it.l - 2, it.y - it.h * 0.8);
            ctx.moveTo(it.x, it.y); ctx.lineTo(it.x + it.l, it.y - it.h);
            ctx.moveTo(it.x + 3, it.y); ctx.lineTo(it.x + 3 + it.l + 2, it.y - it.h * 0.75);
          }
          ctx.stroke();
        }
        for (i = 0; i < n; i++) {
          it = arr[i];
          if (!it.f) continue;
          ctx.fillStyle = FLOWER[it.f - 1];
          ctx.beginPath(); ctx.arc(it.x + it.l, it.y - it.h - 1, 2.3, 0, TAU); ctx.fill();
        }
      }

      // guijarros
      L.pebbles.collect(qx0, qy0, qx1, qy1, arr, ++this._stamp);
      n = arr.length;
      if (n) {
        ctx.fillStyle = "rgba(0,0,0,0.22)";
        ctx.beginPath();
        for (i = 0; i < n; i++) {
          it = arr[i];
          ctx.moveTo(it.x + 1.5 + it.rx * it.cr, it.y + 2 + it.rx * it.sr);
          ctx.ellipse(it.x + 1.5, it.y + 2, it.rx, it.ry, it.rot, 0, TAU);
        }
        ctx.fill();
        for (j = 0; j < 6; j++) {
          ctx.fillStyle = PEBBLE[j];
          ctx.beginPath();
          for (i = 0; i < n; i++) {
            it = arr[i];
            if (it.k !== j) continue;
            ctx.moveTo(it.x + it.rx * it.cr, it.y + it.rx * it.sr);
            ctx.ellipse(it.x, it.y, it.rx, it.ry, it.rot, 0, TAU);
          }
          ctx.fill();
        }
        ctx.fillStyle = "rgba(255,255,255,0.16)";
        ctx.beginPath();
        for (i = 0; i < n; i++) {
          it = arr[i];
          ctx.moveTo(it.x - it.rx * 0.25 + it.rx * 0.5, it.y - it.ry * 0.3);
          ctx.ellipse(it.x - it.rx * 0.25, it.y - it.ry * 0.3, it.rx * 0.5, it.ry * 0.4, it.rot, 0, TAU);
        }
        ctx.fill();
      }
    }

    // nido principal
    var nh = this.nestHalf;
    if (this.nest.x + nh > gx0 && this.nest.x - nh < gx1 && this.nest.y + nh > gy0 && this.nest.y - nh < gy1) {
      ctx.drawImage(this.nestSprite, this.nest.x - nh, this.nest.y - nh);
    }

    // charcos
    L.water.collect(qx0, qy0, qx1, qy1, arr, ++this._stamp);
    n = arr.length;
    for (i = 0; i < n; i++) {
      it = arr[i];
      ctx.fillStyle = "rgba(38,92,118,0.93)";
      ctx.fill(it.path);
      ctx.lineWidth = 8; ctx.strokeStyle = "rgba(150,205,225,0.2)";
      ctx.stroke(it.path);
      ctx.lineWidth = 2;
      for (j = 0; j < 2; j++) {
        var p = (t * 0.22 + it.ph + j * 0.5) % 1;
        ctx.strokeStyle = "rgba(215,240,250," + (0.34 * (1 - p)).toFixed(3) + ")";
        ctx.beginPath();
        ctx.ellipse(it.x, it.y, it.rx * (0.12 + 0.55 * p), it.ry * (0.12 + 0.55 * p), 0, 0, TAU);
        ctx.stroke();
      }
    }

    // vetas brillantes
    L.veins.collect(qx0, qy0, qx1, qy1, arr, ++this._stamp);
    n = arr.length;
    for (i = 0; i < n; i++) {
      it = arr[i];
      var pulse = 0.55 + 0.45 * Math.sin(t * 1.7 + it.ph);
      ctx.strokeStyle = VEIN[it.k];
      ctx.lineWidth = 8; ctx.globalAlpha = 0.17 * pulse;
      ctx.stroke(it.path);
      ctx.lineWidth = 2.2; ctx.globalAlpha = 0.5 + 0.45 * pulse;
      ctx.stroke(it.path);
    }
    ctx.globalAlpha = 1;

    // lava animada
    L.lava.collect(qx0, qy0, qx1, qy1, arr, ++this._stamp);
    n = arr.length;
    if (n) {
      ctx.strokeStyle = "rgba(255,90,20,0.13)";
      for (i = 0; i < n; i++) {
        it = arr[i]; ctx.lineWidth = it.r * 2 + 28;
        ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2 + 0.01, it.y2); ctx.stroke();
      }
      ctx.strokeStyle = "#2e0c04";
      for (i = 0; i < n; i++) {
        it = arr[i]; ctx.lineWidth = it.r * 2 + 8;
        ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2 + 0.01, it.y2); ctx.stroke();
      }
      for (i = 0; i < n; i++) {
        it = arr[i];
        var pb = 0.5 + 0.5 * Math.sin(t * 1.9 + it.ph);
        ctx.strokeStyle = "rgb(" + ((196 + 44 * pb) | 0) + "," + ((52 + 34 * pb) | 0) + ",14)";
        ctx.lineWidth = it.r * 2;
        ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2 + 0.01, it.y2); ctx.stroke();
      }
      for (i = 0; i < n; i++) {
        it = arr[i];
        var pc = 0.5 + 0.5 * Math.sin(t * 2.4 + it.ph * 1.7);
        ctx.strokeStyle = "rgb(255," + ((140 + 70 * pc) | 0) + ",48)";
        ctx.lineWidth = it.r * 1.0 + 2;
        ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2 + 0.01, it.y2); ctx.stroke();
      }
      for (i = 0; i < n; i++) {
        it = arr[i];
        if (it.k !== 0 || it.r < 60) continue;
        for (j = 0; j < 2; j++) {
          var bp = (t * 0.3 + it.ph * 0.159 + j * 0.5) % 1, ba = it.ph * 3 + j * 2.4;
          ctx.fillStyle = "rgba(255,226,140," + (0.8 * (1 - bp)).toFixed(2) + ")";
          ctx.beginPath();
          ctx.arc(it.x1 + Math.cos(ba) * it.r * 0.5, it.y1 + Math.sin(ba) * it.r * 0.5, 2 + 6 * bp, 0, TAU);
          ctx.fill();
        }
      }
    }

    // telarañas
    L.webs.collect(qx0, qy0, qx1, qy1, arr, ++this._stamp);
    n = arr.length;
    if (n) {
      ctx.lineWidth = Math.max(1.3, 1 / zoom);
      for (i = 0; i < n; i++) {
        it = arr[i];
        ctx.globalAlpha = 1;
        ctx.fillStyle = "rgba(205,208,232,0.07)";
        ctx.fill(it.fillPath);
        ctx.globalAlpha = 0.8 + 0.2 * Math.sin(t * 1.3 + it.ph);
        ctx.strokeStyle = "rgba(236,238,252,0.65)";
        ctx.stroke(it.strokePath);
      }
      ctx.globalAlpha = 1;
    }

    // sólidos: muros de cueva y rocas
    var sol = this._visSolid;
    L.solids.collect(qx0, qy0, qx1, qy1, sol, ++this._stamp);
    n = sol.length;
    if (n) {
      for (var kind = 0; kind < 2; kind++) {
        var st = SOLID[kind];
        ctx.strokeStyle = "rgba(0,0,0,0.3)";
        for (i = 0; i < n; i++) {
          it = sol[i]; if (it.kind !== kind) continue;
          ctx.lineWidth = it.r * 2 + 2;
          ctx.beginPath(); ctx.moveTo(it.x1 + 6, it.y1 + 9); ctx.lineTo(it.x2 + 6.01, it.y2 + 9); ctx.stroke();
        }
        ctx.strokeStyle = st.edge;
        for (i = 0; i < n; i++) {
          it = sol[i]; if (it.kind !== kind) continue;
          ctx.lineWidth = it.r * 2;
          ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2 + 0.01, it.y2); ctx.stroke();
        }
        ctx.strokeStyle = st.top;
        for (i = 0; i < n; i++) {
          it = sol[i]; if (it.kind !== kind) continue;
          ctx.lineWidth = Math.max(2, it.r * 2 - 7 - it.t * 4);
          ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2 + 0.01, it.y2); ctx.stroke();
        }
        ctx.strokeStyle = st.hi;
        for (i = 0; i < n; i++) {
          it = sol[i]; if (it.kind !== kind) continue;
          ctx.lineWidth = Math.max(1.5, (it.r * 2 - 7) * 0.45);
          ctx.beginPath(); ctx.moveTo(it.x1 - 3, it.y1 - 4); ctx.lineTo(it.x2 - 2.99, it.y2 - 4); ctx.stroke();
        }
      }
    }
  };

  World.prototype._fog = function (ctx, v) {
    var S = this.size, T = this.tile;
    if (this._fogDirty) this._rebuildFog();
    var gx0 = Math.max(0, v.x0), gy0 = Math.max(0, v.y0), gx1 = Math.min(S, v.x1), gy1 = Math.min(S, v.y1);
    if (gx1 <= gx0 || gy1 <= gy0) return;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fogCanvas, gx0 / T, gy0 / T, (gx1 - gx0) / T, (gy1 - gy0) / T, gx0, gy0, gx1 - gx0, gy1 - gy0);
  };

  /* ---------- vista general (minimapa / mapa del mundo) ---------- */
  World.prototype._buildOverview = function () {
    var N = 720, k = N / this.size, c = makeCanvas(N, N), g = c.getContext("2d"), L = this.L, arr = [], i, it;
    g.imageSmoothingEnabled = true;
    g.drawImage(this.groundCanvas, 0, 0, N, N);
    g.save();
    g.scale(k, k);
    g.lineCap = "round";

    L.water.collect(0, 0, this.size, this.size, arr, ++this._stamp);
    g.fillStyle = "rgba(44,100,128,0.9)";
    for (i = 0; i < arr.length; i++) g.fill(arr[i].path);

    L.lava.collect(0, 0, this.size, this.size, arr, ++this._stamp);
    g.strokeStyle = "#ff6a2a";
    for (i = 0; i < arr.length; i++) {
      it = arr[i]; g.lineWidth = it.r * 2;
      g.beginPath(); g.moveTo(it.x1, it.y1); g.lineTo(it.x2 + 0.01, it.y2); g.stroke();
    }

    L.webs.collect(0, 0, this.size, this.size, arr, ++this._stamp);
    g.fillStyle = "rgba(201,201,232,0.3)";
    for (i = 0; i < arr.length; i++) g.fill(arr[i].fillPath);

    L.solids.collect(0, 0, this.size, this.size, arr, ++this._stamp);
    for (i = 0; i < arr.length; i++) {
      it = arr[i];
      g.strokeStyle = it.kind === 0 ? "#17110c" : "#8a8e97";
      g.lineWidth = it.r * 2;
      g.beginPath(); g.moveTo(it.x1, it.y1); g.lineTo(it.x2 + 0.01, it.y2); g.stroke();
    }

    g.fillStyle = "#a07848";
    g.beginPath(); g.arc(this.nest.x, this.nest.y, 110, 0, TAU); g.fill();
    g.restore();
    this.overviewCanvas = c;
  };

  World.prototype.drawOverview = function (ctx, x, y, size, withFog) {
    if (!this.overviewCanvas) this._buildOverview();
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.overviewCanvas, x, y, size, size);
    if (withFog !== false) {
      if (this._fogDirty) this._rebuildFog();
      ctx.drawImage(this.fogCanvas, x, y, size, size);
    }
    ctx.restore();
  };

  window.World = World;
})();
