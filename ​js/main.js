window.addEventListener('error', function (e) {
  var box = document.getElementById('errBox');
  if (!box) {
    box = document.createElement('pre');
    box.id = 'errBox';
    box.style.cssText = 'position:fixed;bottom:160px;left:10px;right:10px;max-height:30vh;overflow:auto;background:#1a0000;color:#ff6b6b;border:1px solid #f66;padding:8px;font-size:12px;z-index:999999;';
    document.body.appendChild(box);
  }
  box.textContent += (e.message || 'Error') + ' (' + (e.filename || '') + ':' + (e.lineno || '') + ')\n';
});

(function () {
  'use strict';

  function start() {
    var config = window.GAME_CONFIG || {};
    var world = typeof window.World === 'function' ? new window.World(config) : window.World;
    var WORLD_SIZE = config.WORLD_SIZE || (world && world.size) || 8000;
    var MIN_ZOOM = 0.35;
    var MAX_ZOOM = 2.0;

    var canvas = document.getElementById('gameCanvas');
    var ctx = canvas.getContext('2d', { alpha: false });
    var hud = new window.HUD(config, world);
    var ants = typeof window.AntSystem === 'function' ? new window.AntSystem(config, world) : null;
    if (ants && typeof ants.spawnInitial === 'function') ants.spawnInitial();

    var init = config.INITIAL_RESOURCES || {};
    var resources = {
      food: init.food || 0,
      chitin: init.chitin || 0,
      acid: init.acid || 0,
      pop: init.pop || 0,
      maxPop: init.maxPop || 100
    };

    var nest = config.NEST_POS || config.NEST || (world && world.nest) || { x: 1800, y: 1800 };
    var focus = { x: nest.x, y: nest.y };
    var revealRadius = config.FOG_REVEAL_RADIUS || 450;
    var lastReveal = { x: -1e9, y: -1e9 };
    var revealTimer = 0;

    var viewW = window.innerWidth;
    var viewH = window.innerHeight;
    var dpr = 1;

    var camera = {
      x: nest.x,
      y: nest.y,
      zoom: 1,
      w: viewW,
      h: viewH,
      width: viewW,
      height: viewH,
      tx: nest.x,
      ty: nest.y,
      tz: 1
    };
    var vel = { x: 0, y: 0 };

    function resize() {
      viewW = window.innerWidth;
      viewH = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewW * dpr);
      canvas.height = Math.floor(viewH * dpr);
      canvas.style.width = viewW + 'px';
      canvas.style.height = viewH + 'px';
      camera.width = viewW;
      camera.height = viewH;
    }
    window.addEventListener('resize', resize);
    resize();

    function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

    function revealFog(force) {
      var dx = focus.x - lastReveal.x;
      var dy = focus.y - lastReveal.y;
      if (!force && dx * dx + dy * dy < 1600) return;
      lastReveal.x = focus.x;
      lastReveal.y = focus.y;
      if (world && typeof world.updateFog === 'function') world.updateFog(focus.x, focus.y, revealRadius);
    }
    revealFog(true);

    // Teclado
    var keys = Object.create(null);
    function isTyping(e) {
      var t = e.target;
      var tag = t && t.tagName ? t.tagName.toUpperCase() : '';
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable);
    }
    window.addEventListener('keydown', function (e) {
      if (isTyping(e)) return;
      keys[e.code] = true;
      if (e.code.indexOf('Arrow') === 0) e.preventDefault();
    });
    window.addEventListener('keyup', function (e) { keys[e.code] = false; });
    window.addEventListener('blur', function () { keys = Object.create(null); });

    // Arrastre táctil y con ratón
    var dragging = false;
    var lastX = 0;
    var lastY = 0;
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    canvas.addEventListener('mousedown', function (e) {
      if (e.button === 0 || e.button === 1 || e.button === 2) {
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        if (e.button !== 0) e.preventDefault();
      }
    });
    window.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      var dx = e.clientX - lastX;
      var dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      camera.tx = clamp(camera.tx - dx / camera.zoom, 0, WORLD_SIZE);
      camera.ty = clamp(camera.ty - dy / camera.zoom, 0, WORLD_SIZE);
      camera.x = camera.tx;
      camera.y = camera.ty;
      vel.x = 0;
      vel.y = 0;
    });
    window.addEventListener('mouseup', function () {
      dragging = false;
    });

    canvas.addEventListener('touchstart', function (e) {
      if (e.touches.length === 1) {
        dragging = true;
        lastX = e.touches[0].clientX;
        lastY = e.touches[0].clientY;
        vel.x = 0;
        vel.y = 0;
      }
    }, { passive: true });

    canvas.addEventListener('touchmove', function (e) {
      if (!dragging || e.touches.length !== 1) return;
      var tx = e.touches[0].clientX;
      var ty = e.touches[0].clientY;
      var dx = tx - lastX;
      var dy = ty - lastY;
      lastX = tx;
      lastY = ty;
      camera.tx = clamp(camera.tx - dx / camera.zoom, 0, WORLD_SIZE);
      camera.ty = clamp(camera.ty - dy / camera.zoom, 0, WORLD_SIZE);
      camera.x = camera.tx;
      camera.y = camera.ty;
    }, { passive: true });

    canvas.addEventListener('touchend', function () {
      dragging = false;
    }, { passive: true });

    // Zoom con rueda, anclado al cursor
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      var factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      var newZoom = clamp(camera.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      if (newZoom === camera.zoom) return;
      var mx = e.clientX - viewW / 2;
      var my = e.clientY - viewH / 2;
      var wx = camera.x + mx / camera.zoom;
      var wy = camera.y + my / camera.zoom;
      camera.zoom = newZoom;
      camera.x = clamp(wx - mx / newZoom, 0, WORLD_SIZE);
      camera.y = clamp(wy - my / newZoom, 0, WORLD_SIZE);
      camera.tx = camera.x;
      camera.ty = camera.y;
    }, { passive: false });

    // Botón de mapa en móvil/táctil
    var openMapBtn = document.getElementById('openMapBtn');
    if (openMapBtn && hud && typeof hud.toggleWorldMap === 'function') {
      openMapBtn.addEventListener('click', function () {
        hud.toggleWorldMap();
      });
    }

    // Selección desde el mapa completo
    hud.onSelectWorldPosition = function (wx, wy) {
      camera.tx = clamp(wx, 0, WORLD_SIZE);
      camera.ty = clamp(wy, 0, WORLD_SIZE);
      focus.x = camera.tx;
      focus.y = camera.ty;
      revealFog(true);
    };

    function update(dt) {
      var ix = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
      var iy = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0);
      if (ix && iy) {
        ix *= 0.7071;
        iy *= 0.7071;
      }
      var speed = 900 / camera.zoom;
      var k = Math.min(1, 10 * dt);
      vel.x += (ix * speed - vel.x) * k;
      vel.y += (iy * speed - vel.y) * k;
      if (Math.abs(vel.x) < 0.5) vel.x = 0;
      if (Math.abs(vel.y) < 0.5) vel.y = 0;
      camera.tx = clamp(camera.tx + vel.x * dt, 0, WORLD_SIZE);
      camera.ty = clamp(camera.ty + vel.y * dt, 0, WORLD_SIZE);
      var s = Math.min(1, 12 * dt);
      camera.x += (camera.tx - camera.x) * s;
      camera.y += (camera.ty - camera.y) * s;
      camera.w = viewW / camera.zoom;
      camera.h = viewH / camera.zoom;
      camera.width = viewW;
      camera.height = viewH;

      focus.x = camera.tx;
      focus.y = camera.ty;
      revealTimer += dt;
      if (revealTimer >= 0.25) {
        revealTimer = 0;
        revealFog(false);
      }

      if (ants) ants.update(dt, resources, null);
    }

    function render(nowSec) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#0b100b';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      if (world && typeof world.renderTerrain === 'function' && typeof world.renderFog === 'function') {
        world.renderTerrain(ctx, camera, nowSec);
        ctx.save();
        ctx.translate(viewW * 0.5, viewH * 0.5);
        ctx.scale(camera.zoom, camera.zoom);
        ctx.translate(-camera.x, -camera.y);
        if (ants) ants.render(ctx, camera, nowSec);
        ctx.beginPath();
        ctx.arc(focus.x, focus.y, 10 / camera.zoom, 0, Math.PI * 2);
        ctx.fillStyle = '#ff4040';
        ctx.fill();
        ctx.lineWidth = 2 / camera.zoom;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.restore();
        world.renderFog(ctx, camera);
      } else if (world && typeof world.render === 'function') {
        world.render(ctx, camera, nowSec);
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    var last = performance.now();
    var mapTimer = 0;

    function frame(now) {
      var dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (dt < 0) dt = 0;

      update(dt);
      render(now / 1000);

      var zone = world && typeof world.getZoneAt === 'function' ? world.getZoneAt(focus.x, focus.y) : null;
      hud.updateResources(resources, zone);
      hud.setView(camera, focus);
      hud.renderMinimap(camera, focus);

      if (hud.isMapOpen) {
        mapTimer += dt;
        if (mapTimer >= 0.25) {
          mapTimer = 0;
          hud.renderWorldMap(camera, focus);
        }
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(function (t) {
      last = t;
      frame(t);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
