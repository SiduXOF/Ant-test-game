(function () {
  'use strict';

  function HUD(config, world) {
    this.config = config || window.GAME_CONFIG || {};
    this.world = world || window.World;
    this.WORLD_SIZE = this.config.WORLD_SIZE || 8000;
    this.onSelectWorldPosition = null;
    this.isMapOpen = false;

    this.elFood = document.getElementById('resFood');
    this.elChitin = document.getElementById('resChitin');
    this.elAcid = document.getElementById('resAcid');
    this.elPop = document.getElementById('resPop');
    this.elZone = document.getElementById('zoneInfo');
    this.minimap = document.getElementById('minimap');
    this.modal = document.getElementById('worldMapModal');
    this.mapCanvas = document.getElementById('worldMapCanvas');
    this.closeBtn = document.getElementById('closeMapBtn');

    this.miniCtx = this.minimap ? this.minimap.getContext('2d') : null;
    this.mapCtx = this.mapCanvas ? this.mapCanvas.getContext('2d') : null;
    if (this.minimap && (!this.minimap.width || !this.minimap.height)) {
      this.minimap.width = 200;
      this.minimap.height = 200;
    }

    this._cache = { food: null, chitin: null, acid: null, pop: null, zone: null };
    this.fogCanvas = null;
    this.fogCtx = null;
    this.fogImage = null;
    this._fogTime = -1e9;
    this._bind();
  }

  HUD.prototype._bind = function () {
    var self = this;
    window.addEventListener('keydown', function (e) {
      var t = e.target;
      var tag = t && t.tagName ? t.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      if (e.code === 'KeyM' && !e.repeat) {
        self.toggleWorldMap();
      } else if (e.code === 'Escape' && self.isMapOpen) {
        self.closeWorldMap();
      }
    });
    if (this.closeBtn) {
      this.closeBtn.addEventListener('click', function () { self.closeWorldMap(); });
    }
    if (this.mapCanvas) {
      this.mapCanvas.addEventListener('click', function (e) {
        var r = self.mapCanvas.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var wx = ((e.clientX - r.left) / r.width) * self.WORLD_SIZE;
        var wy = ((e.clientY - r.top) / r.height) * self.WORLD_SIZE;
        wx = Math.max(0, Math.min(self.WORLD_SIZE, wx));
        wy = Math.max(0, Math.min(self.WORLD_SIZE, wy));
        if (typeof self.onSelectWorldPosition === 'function') self.onSelectWorldPosition(wx, wy);
        self.closeWorldMap();
      });
    }
  };

  HUD.prototype._setText = function (key, el, text) {
    if (!el || this._cache[key] === text) return;
    this._cache[key] = text;
    el.textContent = text;
  };

  HUD.prototype.updateResources = function (resources, activeZone) {
    var r = resources || {};
    this._setText('food', this.elFood, String(Math.floor(r.food || 0)));
    this._setText('chitin', this.elChitin, String(Math.floor(r.chitin || 0)));
    this._setText('acid', this.elAcid, String(Math.floor(r.acid || 0)));
    this._setText('pop', this.elPop, Math.floor(r.pop || 0) + ' / ' + Math.floor(r.maxPop || 0));
    var zt = 'Zona desconocida';
    if (activeZone) {
      var danger = activeZone.danger !== undefined ? activeZone.danger :
        (activeZone.dangerLevel !== undefined ? activeZone.dangerLevel :
          (activeZone.level !== undefined ? activeZone.level : 0));
      zt = (activeZone.name || activeZone.id || 'Zona') + ' · Peligro ' + danger;
    }
    this._setText('zone', this.elZone, zt);
  };

  HUD.prototype._shape = function (z) {
    var r = z.radius !== undefined ? z.radius : z.r;
    if (r) {
      return { circle: true, x: z.cx !== undefined ? z.cx : z.x, y: z.cy !== undefined ? z.cy : z.y, r: r };
    }
    var b = z.bounds || z;
    var w = b.w !== undefined ? b.w : b.width;
    var h = b.h !== undefined ? b.h : b.height;
    return { circle: false, x: b.x || 0, y: b.y || 0, w: w || 0, h: h || 0 };
  };

  HUD.prototype._zoneColor = function (z, alpha) {
    if (z.color && typeof z.color === 'string' && z.color.charAt(0) === '#' && z.color.length === 7) {
      var n = parseInt(z.color.slice(1), 16);
      return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
    }
    var d = z.danger !== undefined ? z.danger : (z.dangerLevel !== undefined ? z.dangerLevel : (z.level || 0));
    var t = Math.max(0, Math.min(1, d / 10));
    var rr = Math.round(60 + 170 * t);
    var gg = Math.round(170 - 120 * t);
    return 'rgba(' + rr + ',' + gg + ',70,' + alpha + ')';
  };

  // Dibuja zonas; scale convierte unidades de mundo a unidades del contexto.
  HUD.prototype.drawZones = function (ctx, scale, labels) {
    var zones = (this.world && this.world.zones) || [];
    for (var i = 0; i < zones.length; i++) {
      var z = zones[i];
      var s = this._shape(z);
      ctx.beginPath();
      if (s.circle) ctx.arc(s.x * scale, s.y * scale, s.r * scale, 0, Math.PI * 2);
      else ctx.rect(s.x * scale, s.y * scale, s.w * scale, s.h * scale);
      ctx.fillStyle = this._zoneColor(z, 0.35);
      ctx.fill();
      ctx.strokeStyle = this._zoneColor(z, 0.9);
      ctx.lineWidth = labels ? 2 : 1;
      ctx.stroke();
      if (labels && z.name) {
        var cx = s.circle ? s.x : s.x + s.w / 2;
        var cy = s.circle ? s.y : s.y + s.h / 2;
        ctx.fillStyle = '#f4f1e6';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.name, cx * scale, cy * scale);
      }
    }
  };

  HUD.prototype._fogValue = function (g, i, j, cols) {
    var v = Array.isArray(g[0]) || (g[0] && typeof g[0] === 'object' && g[0].length !== undefined) ? g[j][i] : g[j * cols + i];
    return v === true ? 1 : (v || 0);
  };

  // Devuelve un canvas (1 px por celda) con la niebla; se reconstruye como mucho cada 250 ms.
  HUD.prototype.getFogCanvas = function (force) {
    var g = this.world && this.world.fogGrid;
    if (!g || !g.length) return null;
    var now = performance.now();
    if (!force && this.fogCanvas && now - this._fogTime < 250) return this.fogCanvas;
    this._fogTime = now;
    var nested = Array.isArray(g[0]) || (g[0] && typeof g[0] === 'object' && g[0].length !== undefined);
    var cols, rows;
    if (nested) {
      rows = g.length;
      cols = g[0].length;
    } else {
      cols = this.world.fogCols || this.world.fogSize || Math.round(Math.sqrt(g.length));
      rows = Math.floor(g.length / cols);
    }
    if (!this.fogCanvas || this.fogCanvas.width !== cols || this.fogCanvas.height !== rows) {
      this.fogCanvas = document.createElement('canvas');
      this.fogCanvas.width = cols;
      this.fogCanvas.height = rows;
      this.fogCtx = this.fogCanvas.getContext('2d');
      this.fogImage = this.fogCtx.createImageData(cols, rows);
    }
    var d = this.fogImage.data;
    var p = 0;
    for (var j = 0; j < rows; j++) {
      for (var i = 0; i < cols; i++) {
        var v = this._fogValue(g, i, j, cols);
        d[p] = 6;
        d[p + 1] = 9;
        d[p + 2] = 7;
        d[p + 3] = v >= 2 ? 0 : (v > 0 ? 110 : 235);
        p += 4;
      }
    }
    this.fogCtx.putImageData(this.fogImage, 0, 0);
    return this.fogCanvas;
  };

  HUD.prototype._nest = function () {
    var n = this.config.NEST_POS || this.config.NEST || (this.world && this.world.nest) || { x: 1800, y: 1800 };
    return { x: n.x, y: n.y };
  };

  HUD.prototype._drawFog = function (ctx, size) {
    var fog = this.getFogCanvas();
    if (!fog) return;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(fog, 0, 0, size, size);
  };

  HUD.prototype._drawNest = function (ctx, scale, radius) {
    var n = this._nest();
    ctx.beginPath();
    ctx.arc(n.x * scale, n.y * scale, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#e0b040';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#3a2a08';
    ctx.stroke();
  };

  HUD.prototype._drawFocus = function (ctx, focusPos, scale, radius) {
    if (!focusPos) return;
    ctx.beginPath();
    ctx.arc(focusPos.x * scale, focusPos.y * scale, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#ff4040';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  };

  HUD.prototype._cameraRect = function (ctx, camera, scale) {
    if (!camera) return;
    var zoom = camera.zoom || 1;
    var w = camera.w || window.innerWidth / zoom;
    var h = camera.h || window.innerHeight / zoom;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.strokeRect((camera.x - w / 2) * scale, (camera.y - h / 2) * scale, w * scale, h * scale);
  };

  HUD.prototype.renderMinimap = function (camera, focusPos) {
    var ctx = this.miniCtx;
    if (!ctx) return;
    var size = this.minimap.width;
    var scale = size / this.WORLD_SIZE;
    ctx.clearRect(0, 0, size, this.minimap.height);
    ctx.fillStyle = '#1b2a1a';
    ctx.fillRect(0, 0, size, this.minimap.height);
    this.drawZones(ctx, scale, false);
    this._drawFog(ctx, size);
    this._drawNest(ctx, scale, 3);
    this._cameraRect(ctx, camera, scale);
    this._drawFocus(ctx, focusPos, scale, 3);
  };

  HUD.prototype.renderWorldMap = function (camera, focusPos) {
    var ctx = this.mapCtx;
    if (!ctx) return;
    var size = this.mapCanvas.width;
    var scale = size / this.WORLD_SIZE;
    ctx.clearRect(0, 0, size, this.mapCanvas.height);
    ctx.fillStyle = '#1b2a1a';
    ctx.fillRect(0, 0, size, this.mapCanvas.height);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var k = 1000; k < this.WORLD_SIZE; k += 1000) {
      ctx.moveTo(k * scale, 0);
      ctx.lineTo(k * scale, size);
      ctx.moveTo(0, k * scale);
      ctx.lineTo(size, k * scale);
    }
    ctx.stroke();
    this.drawZones(ctx, scale, true);
    this._drawFog(ctx, size);
    this._drawNest(ctx, scale, 7);
    var n = this._nest();
    ctx.fillStyle = '#ffe9a0';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Nido', n.x * scale + 10, n.y * scale - 6);
    this._cameraRect(ctx, camera, scale);
    this._drawFocus(ctx, focusPos, scale, 6);
  };

  HUD.prototype.openWorldMap = function (camera, focusPos) {
    if (!this.modal) return;
    this.isMapOpen = true;
    this.modal.hidden = false;
    this.modal.style.display = 'flex';
    this.modal.classList.add('open');
    if (this.mapCanvas) {
      var size = Math.floor(Math.min(window.innerWidth * 0.9, window.innerHeight * 0.8, 900));
      if (this.mapCanvas.width !== size) {
        this.mapCanvas.width = size;
        this.mapCanvas.height = size;
      }
    }
    this.getFogCanvas(true);
    this.renderWorldMap(camera || this._lastCamera, focusPos || this._lastFocus);
  };

  HUD.prototype.closeWorldMap = function () {
    if (!this.modal) return;
    this.isMapOpen = false;
    this.modal.style.display = 'none';
    this.modal.classList.remove('open');
    this.modal.hidden = true;
  };

  HUD.prototype.toggleWorldMap = function () {
    if (this.isMapOpen) this.closeWorldMap();
    else this.openWorldMap(this._lastCamera, this._lastFocus);
  };

  // main.js llama a esto cada frame para que M abra el mapa con datos actuales.
  HUD.prototype.setView = function (camera, focusPos) {
    this._lastCamera = camera;
    this._lastFocus = focusPos;
  };

  window.HUD = HUD;
})();
