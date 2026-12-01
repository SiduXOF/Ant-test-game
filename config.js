(function () {
  "use strict";

  var WORLD_SIZE = 8000;
  var TILE_SIZE = 100;

  var ZONES = [
    {
      id: "meadow",
      name: "Pradera del Nido",
      danger: 1,
      baseColor: "#4f7a2c",
      detailColor: "#7fbf47",
      center: { x: 1800, y: 1800 },
      radius: 1500
    },
    {
      id: "spiderNest",
      name: "Nido de Arañas",
      danger: 3,
      baseColor: "#3a2f45",
      detailColor: "#8f7aa8",
      center: { x: 5600, y: 2000 },
      radius: 1300,
      slowFactor: 0.45
    },
    {
      id: "caves",
      name: "Cuevas Subterráneas",
      danger: 3,
      baseColor: "#2e2822",
      detailColor: "#7a6652",
      center: { x: 2200, y: 5800 },
      radius: 1400
    },
    {
      id: "lavaLake",
      name: "Lago de Lava",
      danger: 5,
      baseColor: "#4a1608",
      detailColor: "#ff6a2a",
      center: { x: 6000, y: 6000 },
      radius: 1250,
      lavaDps: 25
    },
    {
      id: "rockyShore",
      name: "Orilla Pedregosa",
      danger: 4,
      baseColor: "#4a4d55",
      detailColor: "#a9adb8",
      center: { x: 4000, y: 4000 },
      radius: 1000
    }
  ];

  var ZONES_BY_ID = {};
  for (var i = 0; i < ZONES.length; i++) {
    ZONES_BY_ID[ZONES[i].id] = ZONES[i];
  }

  window.GAME_CONFIG = {
    WORLD_SIZE: WORLD_SIZE,
    TILE_SIZE: TILE_SIZE,
    TILES_PER_SIDE: WORLD_SIZE / TILE_SIZE,

    INITIAL_RESOURCES: {
      food: 150,
      chitin: 50,
      acid: 20,
      pop: 1,
      maxPop: 30
    },

    DEFAULT_ZONE: {
      id: "wilds",
      name: "Tierras Salvajes",
      danger: 2,
      baseColor: "#3b4a26",
      detailColor: "#5f7a3a"
    },

    ZONES: ZONES,
    ZONES_BY_ID: ZONES_BY_ID
  };
})();
