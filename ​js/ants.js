(function () {
  'use strict';

  var TYPE_WORKER = 0;
  var TYPE_SOLDIER = 1;
  var RES_KEYS = ['food', 'chitin', 'acid'];
  var RES_COLORS = ['#7ddc4a', '#c9a24a', '#c04ae0'];
  var RES_DARK = ['#2f6b17', '#6b5318', '#5e1c70'];

  var S_SEEK = 0, S_TO_NODE = 1, S_EXTRACT = 2, S_RETURN = 3, S_IDLE = 4, S_PATROL = 5, S_PAUSE = 6;
  var TWO_PI = Math.PI * 2;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function readSpeed(e) {
    if (!e) return 1;
    var v = e.speedMultiplier !== undefined ? e.speedMultiplier :
      (e.speedMult !== undefined ? e.speedMult : (e.speed !== undefined ? e.speed : 1));
    return typeof v === 'number' && v > 0 ? v : 1;
  }

  function readDamage(e) {
    if (!e) return 0;
    var v = e.damagePerSecond !== undefined ? e.damagePerSecond :
      (e.dps !== undefined ? e.dps : (e.damage !== undefined ? e.damage : 0));
    return typeof v === 'number' && v > 0 ? v : 0;
  }

  function zoneShape(z) {
    var r = z.radius !== undefined ? z.radius : z.r;
    if (r) return { circle: true, x: z.cx !== undefined ? z.cx : z.x, y: z.cy !== undefined ? z.cy : z.y, r: r };
    var b = z.bounds || z;
    var w = b.w !== undefined ? b.w : b.width;
    var h = b.h !== undefined ? b.h : b.height;
    return { circle: false, x: b.x || 0, y: b.y || 0, w: w || 0, h: h || 0 };
  }

  function AntSystem(config, world) {
    var c = this.config = config || window.GAME_CONFIG || {};
    this.world = world || window.World;
    this.worldSize = c.WORLD_SIZE || 8000;
    var n = c.NEST_POS || c.NEST || (this.world && this.world.nest) || { x: 1800, y: 1800 };
    this.nestX = n.x;
    this.nestY = n.y;
    this.nestRadius = c.NEST_RADIUS || 70;
    this.max = Math.max(1, c.MAX_ANTS || 5000);

    this.workerSpeed = c.WORKER_SPEED || 95;
    this.soldierSpeed = c.SOLDIER_SPEED || 110;
    this.workerCapacity = c.WORKER_CAPACITY || 8;
    this.extractTime = c.EXTRACT_TIME || 1.2;
    this.nodeRespawn = c.NODE_RESPAWN_TIME || 45;
    this.patrolRadius = c.SOLDIER_PATROL_RADIUS || 260;
    this.workerHp = c.WORKER_HP || 10;
    this.soldierHp = c.SOLDIER_HP || 40;
    this.rallyX = this.nestX;
    this.rallyY = this.nestY;

    var M = this.max;
    this.x = new Float32Array(M);
    this.y = new Float32Array(M);
    this.angle = new Float32Array(M);
    this.hp = new Float32Array(M);
    this.carryAmt = new Float32Array(M);
    this.timer = new Float32Array(M);
    this.speedMult = new Float32Array(M);
    this.tx = new Float32Array(M);
    this.ty = new Float32Array(M);
    this.okX = new Float32Array(M);
    this.okY = new Float32Array(M);
    this.stuck = new Float32Array(M);
    this.detour = new Float32Array(M);
    this.detourAng = new Float32Array(M);
    this.type = new Uint8Array(M);
    this.state = new Uint8Array(M);
    this.pref = new Uint8Array(M);
    this.carryType = new Int8Array(M);
    this.node = new Int16Array(M);
    this._arrays = [this.x, this.y, this.angle, this.hp, this.carryAmt, this.timer, this.speedMult,
      this.tx, this.ty, this.okX, this.okY, this.stuck, this.detour, this.detourAng,
      this.type, this.state, this.pref, this.carryType, this.node];
    this._vis = new Int32Array(M);

    this.count = 0;
    this.workers = 0;
    this.soldiers = 0;
    this.frame = 0;
    this._counts = { total: 0, obreras: 0, tropas: 0, workers: 0, soldiers: 0 };

    var NM = c.MAX_RESOURCE_NODES || 600;
    this.nodeMax = NM;
    this.nodeCount = 0;
    this.nX = new Float32Array(NM);
    this.nY = new Float32Array(NM);
    this.nType = new Uint8Array(NM);
    this.nAmt = new Float32Array(NM);
    this.nCap = new Float32Array(NM);
    this.nRespawn = new Float32Array(NM);

    this._rng = mulberry32(c.SEED || 1337);
    this._generateNodes();
  }

  AntSystem.prototype._isHazard = function (x, y) {
    var w = this.world;
    if (!w || typeof w.getTerrainEffects !== 'function') return false;
    return readDamage(w.getTerrainEffects(x, y)) > 0;
  };

  AntSystem.prototype._addNode = function (x, y, type, cap) {
    if (this.nodeCount >= this.nodeMax) return false;
    var s = this.worldSize;
    if (x < 20 || y < 20 || x > s - 20 || y > s - 20) return false;
    if (this._isHazard(x, y)) return false;
    var i = this.nodeCount++;
    this.nX[i] = x;
    this.nY[i] = y;
    this.nType[i] = type;
    this.nCap[i] = cap;
    this.nAmt[i] = cap;
    this.nRespawn[i] = 0;
    return true;
  };

  AntSystem.prototype._generateNodes = function () {
    var rng = this._rng;
    var c = this.config;
    var perZone = c.NODES_PER_ZONE || 22;
    var zones = (this.world && this.world.zones) || [];
    var t, k, tries, a, r;

    // Nodos iniciales cerca del nido para que la economía arranque.
    for (t = 0; t < 3; t++) {
      for (k = 0; k < 3; k++) {
        for (tries = 0; tries < 8; tries++) {
          a = rng() * TWO_PI;
          r = 350 + rng() * 550;
          if (this._addNode(this.nestX + Math.cos(a) * r, this.nestY + Math.sin(a) * r, t, 100 + rng() * 60)) break;
        }
      }
    }

    for (var zi = 0; zi < zones.length; zi++) {
      var z = zones[zi];
      var s = zoneShape(z);
      var danger = z.danger !== undefined ? z.danger : (z.dangerLevel !== undefined ? z.dangerLevel : (z.level || 0));
      var d = Math.max(0, Math.min(1, danger / 10));
      var wFood = 0.6 - 0.4 * d;
      var wChit = 0.28 + 0.05 * d;
      var wAcid = 0.12 + 0.35 * d;
      var total = wFood + wChit + wAcid;
      for (k = 0; k < perZone; k++) {
        var roll = rng() * total;
        t = roll < wFood ? 0 : (roll < wFood + wChit ? 1 : 2);
        for (tries = 0; tries < 6; tries++) {
          var px, py;
          if (s.circle) {
            a = rng() * TWO_PI;
            r = Math.sqrt(rng()) * s.r * 0.95;
            px = s.x + Math.cos(a) * r;
            py = s.y + Math.sin(a) * r;
          } else {
            px = s.x + rng() * s.w;
            py = s.y + rng() * s.h;
          }
          if (this._addNode(px, py, t, 90 + danger * 25 + rng() * 80)) break;
        }
      }
    }

    if (zones.length === 0) {
      for (k = 0; k < 120; k++) {
        this._addNode(rng() * this.worldSize, rng() * this.worldSize, k % 3, 100 + rng() * 100);
      }
    }
  };

  AntSystem.prototype.spawnAnt = function (type, x, y) {
    if (this.count >= this.max) return -1;
    var i = this.count++;
    var isWorker = type === TYPE_WORKER;
    if (x === undefined || y === undefined) {
      var a = Math.random() * TWO_PI;
      var r = Math.random() * this.nestRadius;
      x = this.nestX + Math.cos(a) * r;
      y = this.nestY + Math.sin(a) * r;
    }
    this.x[i] = x;
    this.y[i] = y;
    this.okX[i] = x;
    this.okY[i] = y;
    this.angle[i] = Math.random() * TWO_PI;
    this.type[i] = isWorker ? TYPE_WORKER : TYPE_SOLDIER;
    this.hp[i] = isWorker ? this.workerHp : this.soldierHp;
    this.carryAmt[i] = 0;
    this.carryType[i] = -1;
    this.timer[i] = Math.random() * 1.5;
    this.speedMult[i] = 1;
    this.stuck[i] = 0;
    this.detour[i] = 0;
    this.detourAng[i] = 0;
    this.node[i] = -1;
    this.tx[i] = x;
    this.ty[i] = y;
    if (isWorker) {
      var p = Math.random();
      this.pref[i] = p < 0.5 ? 0 : (p < 0.8 ? 1 : 2);
      this.state[i] = S_IDLE;
      this.workers++;
    } else {
      this.pref[i] = 0;
      this.state[i] = S_PAUSE;
      this.soldiers++;
    }
    return i;
  };

  AntSystem.prototype.spawnInitial = function (workers, soldiers) {
    var c = this.config;
    var w = workers !== undefined ? workers : (c.INITIAL_WORKERS || 60);
    var s = soldiers !== undefined ? soldiers : (c.INITIAL_SOLDIERS || 12);
    var i;
    for (i = 0; i < w; i++) this.spawnAnt(TYPE_WORKER);
    for (i = 0; i < s; i++) this.spawnAnt(TYPE_SOLDIER);
  };

  AntSystem.prototype.setRallyPoint = function (x, y) {
    this.rallyX = x;
    this.rallyY = y;
  };

  // Para el módulo de combate: resta vida; la hormiga se elimina en el siguiente update.
  AntSystem.prototype.damageAnt = function (i, amount) {
    if (i >= 0 && i < this.count) this.hp[i] -= amount;
  };

  AntSystem.prototype._remove = function (i) {
    if (this.type[i] === TYPE_WORKER) this.workers--;
    else this.soldiers--;
    var last = --this.count;
    if (i !== last) {
      var arrs = this._arrays;
      for (var k = 0; k < arrs.length; k++) arrs[k][i] = arrs[k][last];
    }
  };

  AntSystem.prototype._findNode = function (pref, x, y) {
    var nT = this.nType, nA = this.nAmt, nX = this.nX, nY = this.nY;
    for (var o = 0; o < 3; o++) {
      var t = (pref + o) % 3;
      var best = -1;
      var bestD = 1e18;
      for (var n = 0; n < this.nodeCount; n++) {
        if (nT[n] !== t || nA[n] <= 0) continue;
        var dx = nX[n] - x, dy = nY[n] - y;
        var d = (dx * dx + dy * dy) * (0.7 + Math.random() * 0.6);
        if (d < bestD) {
          bestD = d;
          best = n;
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  };

  // Mueve la hormiga hacia (tx,ty). Devuelve true si llegó a 'arrive' unidades.
  AntSystem.prototype._moveTo = function (i, tx, ty, speed, dt, arrive) {
    var x = this.x[i], y = this.y[i];
    var dx = tx - x, dy = ty - y;
    var d = Math.sqrt(dx * dx + dy * dy);
    if (d <= arrive) return true;
    var want = Math.atan2(dy, dx);
    var det = this.detour[i];
    if (det > 0) {
      want += this.detourAng[i];
      this.detour[i] = det - dt;
    }
    var a = this.angle[i];
    var da = want - a;
    da -= TWO_PI * Math.floor((da + Math.PI) / TWO_PI);
    a += da * Math.min(1, 10 * dt);
    this.angle[i] = a;
    var step = speed * this.speedMult[i] * dt;
    if (step >= d - arrive && det <= 0) {
      this.x[i] = tx;
      this.y[i] = ty;
      return true;
    }
    this.x[i] = x + Math.cos(a) * step;
    this.y[i] = y + Math.sin(a) * step;
    return false;
  };

  AntSystem.prototype._resolve = function (i, dt) {
    var w = this.world;
    var x = this.x[i], y = this.y[i];
    var ox = this.okX[i], oy = this.okY[i];
    var ax = x - ox, ay = y - oy;
    var att = Math.sqrt(ax * ax + ay * ay);
    if (att < 0.01) return;
    if (w && typeof w.resolveMovement === 'function') {
      var r = w.resolveMovement(ox, oy, x, y);
      if (r) {
        var rx = r.x !== undefined ? r.x : r[0];
        var ry = r.y !== undefined ? r.y : r[1];
        if (typeof rx === 'number' && typeof ry === 'number') {
          x = rx;
          y = ry;
        }
      }
    }
    var s = this.worldSize;
    x = x < 0 ? 0 : (x > s ? s : x);
    y = y < 0 ? 0 : (y > s ? s : y);
    this.x[i] = x;
    this.y[i] = y;
    var mx = x - ox, my = y - oy;
    var moved = Math.sqrt(mx * mx + my * my);
    if (att > 1 && moved < att * 0.3) {
      this.stuck[i] += dt * 2;
      if (this.stuck[i] > 1) {
        this.detour[i] = 0.7;
        this.detourAng[i] = (Math.random() < 0.5 ? -1 : 1) * (1 + Math.random() * 0.8);
        this.stuck[i] = 0;
      }
    } else if (this.stuck[i] > 0) {
      this.stuck[i] = Math.max(0, this.stuck[i] - dt * 2);
    }
    this.okX[i] = x;
    this.okY[i] = y;
  };

  AntSystem.prototype.update = function (dt, resources, onResourceGathered) {
    if (!(dt > 0)) return;
    this.frame++;
    var frame = this.frame;
    var world = this.world;
    var hasTerrain = world && typeof world.getTerrainEffects === 'function';
    var i, n;

    for (n = 0; n < this.nodeCount; n++) {
      if (this.nAmt[n] <= 0 && this.nRespawn[n] > 0) {
        this.nRespawn[n] -= dt;
        if (this.nRespawn[n] <= 0) this.nAmt[n] = this.nCap[n];
      }
    }

    var nestX = this.nestX, nestY = this.nestY;
    var nestArrive = this.nestRadius * 0.6;

    for (i = this.count - 1; i >= 0; i--) {
      if (this.hp[i] <= 0) {
        this._remove(i);
        continue;
      }

      if (hasTerrain && ((frame + i) & 7) === 0) {
        var e = world.getTerrainEffects(this.x[i], this.y[i]);
        this.speedMult[i] = readSpeed(e);
        var dmg = readDamage(e);
        if (dmg > 0) {
          this.hp[i] -= dmg * dt * 8;
          if (this.hp[i] <= 0) {
            this._remove(i);
            continue;
          }
        }
      }

      var st = this.state[i];
      if (this.type[i] === TYPE_WORKER) {
        var carrying = this.carryAmt[i] > 0;
        var spd = this.workerSpeed * (carrying ? 0.85 : 1);
        if (st === S_SEEK) {
          n = this._findNode(this.pref[i], this.x[i], this.y[i]);
          if (n < 0) {
            this.state[i] = S_IDLE;
            this.timer[i] = 1;
          } else {
            this.node[i] = n;
            this.state[i] = S_TO_NODE;
          }
        } else if (st === S_TO_NODE) {
          n = this.node[i];
          if (n < 0 || this.nAmt[n] <= 0) {
            this.state[i] = S_SEEK;
          } else if (this._moveTo(i, this.nX[n], this.nY[n], spd, dt, 8)) {
            this.state[i] = S_EXTRACT;
            this.timer[i] = this.extractTime;
          }
        } else if (st === S_EXTRACT) {
          this.timer[i] -= dt;
          if (this.timer[i] <= 0) {
            n = this.node[i];
            var take = n >= 0 ? Math.min(this.workerCapacity, this.nAmt[n]) : 0;
            if (take <= 0) {
              this.state[i] = S_SEEK;
            } else {
              this.nAmt[n] -= take;
              if (this.nAmt[n] <= 0) this.nRespawn[n] = this.nodeRespawn;
              this.carryAmt[i] = take;
              this.carryType[i] = this.nType[n];
              this.state[i] = S_RETURN;
            }
          }
        } else if (st === S_RETURN) {
          if (this._moveTo(i, nestX, nestY, spd, dt, nestArrive)) {
            var ct = this.carryType[i];
            var amt = this.carryAmt[i];
            if (ct >= 0 && amt > 0) {
              var key = RES_KEYS[ct];
              if (resources) resources[key] = (resources[key] || 0) + amt;
              if (typeof onResourceGathered === 'function') onResourceGathered(key, amt, i);
            }
            this.carryAmt[i] = 0;
            this.carryType[i] = -1;
            this.state[i] = S_SEEK;
          }
        } else {
          this.timer[i] -= dt;
          if (this.timer[i] <= 0) this.state[i] = S_SEEK;
        }
      } else {
        if (st === S_PATROL) {
          if (this._moveTo(i, this.tx[i], this.ty[i], this.soldierSpeed * 0.6, dt, 8)) {
            this.state[i] = S_PAUSE;
            this.timer[i] = 0.5 + Math.random() * 1.5;
          }
        } else {
          this.timer[i] -= dt;
          if (this.timer[i] <= 0) {
            var a = Math.random() * TWO_PI;
            var r = Math.sqrt(Math.random()) * this.patrolRadius;
            this.tx[i] = this.rallyX + Math.cos(a) * r;
            this.ty[i] = this.rallyY + Math.sin(a) * r;
            this.state[i] = S_PATROL;
          }
        }
      }

      if (((frame + i) & 1) === 0) this._resolve(i, dt);
    }

    if (resources) resources.pop = this.count;
  };

  AntSystem.prototype.getCounts = function () {
    var c = this._counts;
    c.total = this.count;
    c.obreras = c.workers = this.workers;
    c.tropas = c.soldiers = this.soldiers;
    return c;
  };

  AntSystem.prototype._drawNodes = function (ctx, minX, minY, maxX, maxY) {
    var nX = this.nX, nY = this.nY, nA = this.nAmt, nC = this.nCap, nT = this.nType;
    var cnt = this.nodeCount;
    var t, n, r;
    for (t = 0; t < 3; t++) {
      ctx.beginPath();
      for (n = 0; n < cnt; n++) {
        if (nT[n] !== t || nA[n] <= 0) continue;
        var x = nX[n], y = nY[n];
        if (x < minX || x > maxX || y < minY || y > maxY) continue;
        r = 7 + 13 * (nA[n] / nC[n]);
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TWO_PI);
      }
      ctx.fillStyle = RES_COLORS[t];
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = RES_DARK[t];
      ctx.stroke();
    }
    ctx.beginPath();
    for (n = 0; n < cnt; n++) {
      if (nA[n] > 0) continue;
      var dx = nX[n], dy = nY[n];
      if (dx < minX || dx > maxX || dy < minY || dy > maxY) continue;
      ctx.moveTo(dx + 4, dy);
      ctx.arc(dx, dy, 4, 0, TWO_PI);
    }
    ctx.fillStyle = 'rgba(80,80,80,0.5)';
    ctx.fill();
  };

  // El contexto debe llegar ya con la transformación de cámara (unidades de mundo).
  AntSystem.prototype.render = function (ctx, camera, time) {
    var zoom = camera.zoom || 1;
    var vw = camera.w || ctx.canvas.clientWidth / zoom;
    var vh = camera.h || ctx.canvas.clientHeight / zoom;
    var m = 30;
    var minX = camera.x - vw / 2 - m, maxX = camera.x + vw / 2 + m;
    var minY = camera.y - vh / 2 - m, maxY = camera.y + vh / 2 + m;

    this._drawNodes(ctx, minX, minY, maxX, maxY);

    var X = this.x, Y = this.y, TY = this.type, vis = this._vis;
    var vc = 0, i;
    for (i = 0; i < this.count; i++) {
      var px = X[i], py = Y[i];
      if (px < minX || px > maxX || py < minY || py > maxY) continue;
      vis[vc++] = i;
    }
    if (vc === 0) return;

    var k, idx;
    if (zoom < 0.55) {
      var s = 2.5 / zoom;
      var h = s / 2;
      for (var t = 0; t < 2; t++) {
        ctx.beginPath();
        for (k = 0; k < vc; k++) {
          idx = vis[k];
          if (TY[idx] !== t) continue;
          ctx.rect(X[idx] - h, Y[idx] - h, s, s);
        }
        ctx.fillStyle = t === 0 ? '#3a2616' : '#b02a1a';
        ctx.fill();
      }
      return;
    }

    var A = this.angle;
    var cos = Math.cos, sin = Math.sin;
    ctx.lineCap = 'round';

    if (zoom >= 0.9) {
      ctx.beginPath();
      for (k = 0; k < vc; k++) {
        idx = vis[k];
        var ca = cos(A[idx]), sa = sin(A[idx]);
        var len = TY[idx] === TYPE_WORKER ? 5 : 8;
        for (var q = -1; q <= 1; q += 2) {
          var bx = X[idx] + ca * len * 0.3 * q;
          var by = Y[idx] + sa * len * 0.3 * q;
          var wig = sin(time * 16 + idx * 1.7 + q * 2.3) * 1.5;
          var lx = -sa, ly = ca;
          var reach = TY[idx] === TYPE_WORKER ? 4.5 : 6.5;
          ctx.moveTo(bx + lx * 1.5, by + ly * 1.5);
          ctx.lineTo(bx + lx * reach + ca * wig, by + ly * reach + sa * wig);
          ctx.moveTo(bx - lx * 1.5, by - ly * 1.5);
          ctx.lineTo(bx - lx * reach - ca * wig, by - ly * reach - sa * wig);
        }
      }
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(20,12,6,0.85)';
      ctx.stroke();
    }

    for (var ty = 0; ty < 2; ty++) {
      var half = ty === 0 ? 2.5 : 4;
      ctx.beginPath();
      for (k = 0; k < vc; k++) {
        idx = vis[k];
        if (TY[idx] !== ty) continue;
        var cx = cos(A[idx]) * half, cy = sin(A[idx]) * half;
        ctx.moveTo(X[idx] - cx, Y[idx] - cy);
        ctx.lineTo(X[idx] + cx, Y[idx] + cy);
      }
      ctx.lineWidth = ty === 0 ? 3.6 : 5.5;
      ctx.strokeStyle = ty === 0 ? '#2a1a10' : '#7a1f14';
      ctx.stroke();
    }

    var CT = this.carryType;
    for (var rt = 0; rt < 3; rt++) {
      ctx.beginPath();
      var any = false;
      for (k = 0; k < vc; k++) {
        idx = vis[k];
        if (CT[idx] !== rt || TY[idx] !== TYPE_WORKER) continue;
        ctx.rect(X[idx] + cos(A[idx]) * 4 - 2, Y[idx] + sin(A[idx]) * 4 - 2, 4, 4);
        any = true;
      }
      if (any) {
        ctx.fillStyle = RES_COLORS[rt];
        ctx.fill();
      }
    }
  };

  window.AntSystem = AntSystem;
})();
