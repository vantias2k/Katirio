/* ================================================================
 * presets.js — 内置建筑框架库
 * 全部用代码程序化生成，不依赖外部文件；结果就是普通模板，
 * 可以像自己的模板一样旋转、镜像、贴到建筑上。
 * ================================================================ */
(function (global) {
  'use strict';

  const S = 'stripped_oak_log[axis=y]';

  /* ---------------- 生成器 ---------------- */
  function make(name, cat, fn) {
    const map = new Map();       // "x,y,z" -> state（后写的覆盖先写的）
    const put = (x, y, z, state) => { map.set(x + ',' + y + ',' + z, { x, y, z, state }); };
    fn(put);
    return toTemplate(name, cat, Array.from(map.values()));
  }

  function toTemplate(name, cat, cells) {
    if (!cells.length) throw new Error('空预设');
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const c of cells) {
      if (c.x < x0) x0 = c.x; if (c.x > x1) x1 = c.x;
      if (c.y < y0) y0 = c.y; if (c.y > y1) y1 = c.y;
      if (c.z < z0) z0 = c.z; if (c.z > z1) z1 = c.z;
    }
    const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1;
    const palette = ['minecraft:air'];
    const index = new Map([['minecraft:air', 0]]);
    const blocks = [];
    for (const c of cells) {
      let p = index.get(c.state);
      if (p === undefined) { p = palette.length; palette.push(c.state); index.set(c.state, p); }
      blocks.push([c.x - x0, c.y - y0, c.z - z0, p]);
    }
    return {
      id: 'preset_' + name,
      name,
      cat,
      size: { x: sx, y: sy, z: sz },
      palette,
      blocks,
      created: 0,
      preset: true
    };
  }

  /* ---------------- 预设清单 ---------------- */
  const BUILDERS = [
    /* ---- 门窗 ---- */
    ['石拱门', '门窗', (put) => {
      for (let y = 0; y <= 3; y++) { put(0, y, 0, 'minecraft:stone_bricks'); put(4, y, 0, 'minecraft:stone_bricks'); }
      for (let x = 0; x <= 4; x++) put(x, 4, 0, 'minecraft:stone_bricks');
      for (let x = 1; x <= 3; x++) put(x, 5, 0, 'minecraft:stone_bricks');
    }],

    ['单扇窗框', '门窗', (put) => {
      for (let x = 0; x <= 4; x++) { put(x, 0, 0, 'minecraft:oak_planks'); put(x, 3, 0, 'minecraft:oak_planks'); }
      for (let y = 1; y <= 2; y++) { put(0, y, 0, 'minecraft:oak_planks'); put(4, y, 0, 'minecraft:oak_planks'); }
      for (let x = 1; x <= 3; x++) for (let y = 1; y <= 2; y++) put(x, y, 0, 'minecraft:glass');
    }],

    ['双扇窗框', '门窗', (put) => {
      for (let x = 0; x <= 6; x++) { put(x, 0, 0, 'minecraft:oak_planks'); put(x, 3, 0, 'minecraft:oak_planks'); }
      for (let y = 1; y <= 2; y++) { put(0, y, 0, 'minecraft:oak_planks'); put(6, y, 0, 'minecraft:oak_planks'); put(3, y, 0, 'minecraft:oak_planks'); }
      for (const xs of [[1, 2], [4, 5]]) for (const x of xs) for (let y = 1; y <= 2; y++) put(x, y, 0, 'minecraft:glass');
    }],

    ['经典门框', '门窗', (put) => {
      for (let y = 0; y <= 4; y++) { put(0, y, 0, 'minecraft:oak_planks'); put(4, y, 0, 'minecraft:oak_planks'); }
      for (let x = 0; x <= 4; x++) put(x, 5, 0, 'minecraft:oak_slab[type=bottom]');
      for (let y = 0; y <= 1; y++) {
        put(1, y, 0, 'minecraft:oak_door[facing=north,half=' + (y === 0 ? 'lower' : 'upper') + ',hinge=left,open=false]');
        put(2, y, 0, 'minecraft:oak_door[facing=north,half=' + (y === 0 ? 'lower' : 'upper') + ',hinge=right,open=false]');
      }
    }],

    /* ---- 结构 ---- */
    ['塔楼框架', '结构', (put) => {
      for (const [x, z] of [[0, 0], [4, 0], [0, 4], [4, 4]]) {
        for (let y = 0; y <= 12; y++) put(x, y, z, S);
      }
      for (const y of [4, 8]) {
        for (let x = 0; x <= 4; x++) for (let z = 0; z <= 4; z++) {
          if ((x === 0 || x === 4) && (z === 0 || z === 4)) continue;
          put(x, y, z, 'minecraft:oak_slab[type=bottom]');
        }
      }
      for (let x = 0; x <= 4; x++) { put(x, 12, 0, 'minecraft:oak_planks'); put(x, 12, 4, 'minecraft:oak_planks'); }
      for (let z = 1; z <= 3; z++) { put(0, 12, z, 'minecraft:oak_planks'); put(4, 12, z, 'minecraft:oak_planks'); }
    }],

    ['小屋骨架', '结构', (put) => {
      for (const [x, z] of [[0, 0], [8, 0], [0, 6], [8, 6]]) {
        for (let y = 0; y <= 5; y++) put(x, y, z, S);
      }
      for (let z = 0; z <= 6; z += 2) for (let x = 1; x <= 7; x++) put(x, 0, z, 'minecraft:oak_log[axis=x]');
      for (let x = 1; x <= 7; x++) { put(x, 5, 0, 'minecraft:oak_planks'); put(x, 5, 6, 'minecraft:oak_planks'); }
      for (let z = 1; z <= 5; z++) { put(0, 5, z, 'minecraft:oak_planks'); put(8, 5, z, 'minecraft:oak_planks'); }
    }],

    ['梁架单元', '结构', (put) => {
      for (let y = 0; y <= 3; y++) { put(0, y, 0, 'minecraft:stripped_oak_log[axis=y]'); put(4, y, 0, 'minecraft:stripped_oak_log[axis=y]'); }
      for (let x = 0; x <= 4; x++) put(x, 4, 0, 'minecraft:oak_planks');
      put(1, 3, 0, 'minecraft:oak_stairs[facing=west,half=bottom]');
      put(3, 3, 0, 'minecraft:oak_stairs[facing=east,half=bottom]');
    }],

    ['柱式门廊', '结构', (put) => {
      for (const x of [0, 4, 8]) {
        for (let y = 0; y <= 4; y++) put(x, y, 0, 'minecraft:quartz_pillar[axis=y]');
        put(x, 0, 0, 'minecraft:quartz_block');
      }
      for (let x = 0; x <= 8; x++) { put(x, 5, 0, 'minecraft:quartz_block'); put(x, 5, 4, 'minecraft:quartz_block'); }
      for (const x of [0, 4, 8]) for (let z = 1; z <= 3; z++) put(x, 5, z, 'minecraft:quartz_block');
      for (let x = 0; x <= 8; x++) for (let z = 0; z <= 4; z++) put(x, 6, z, 'minecraft:quartz_slab[type=bottom]');
    }],

    /* ---- 屋顶 ---- */
    ['尖顶屋架', '屋顶', (put) => {
      for (let i = 0; i <= 3; i++) {
        put(i, 1 + i, 0, 'minecraft:oak_stairs[facing=east,half=bottom]');
        put(8 - i, 1 + i, 0, 'minecraft:oak_stairs[facing=west,half=bottom]');
      }
      put(4, 5, 0, 'minecraft:oak_slab[type=bottom]');
      for (let y = 0; y <= 4; y++) put(4, y, 0, 'minecraft:oak_log[axis=y]');
      for (let y = 0; y <= 3; y++) { put(0, y, 0, S); put(8, y, 0, S); }
    }],

    ['四坡屋顶框', '屋顶', (put) => {
      for (let y = 0; y <= 3; y++) {
        const a = y, b = 6 - y;
        for (let x = a; x <= b; x++) { put(x, y, a, 'minecraft:oak_slab[type=bottom]'); put(x, y, b, 'minecraft:oak_slab[type=bottom]'); }
        for (let z = a + 1; z < b; z++) { put(a, y, z, 'minecraft:oak_slab[type=bottom]'); put(b, y, z, 'minecraft:oak_slab[type=bottom]'); }
      }
    }],

    ['屋脊横梁', '屋顶', (put) => {
      for (let x = 0; x <= 10; x++) put(x, 0, 0, 'minecraft:stripped_oak_log[axis=x]');
      for (const x of [0, 5, 10]) {
        put(x, 1, 0, 'minecraft:oak_fence');
        put(x, 2, 0, 'minecraft:oak_fence');
      }
      for (let x = 0; x <= 10; x++) put(x, 3, 0, 'minecraft:oak_slab[type=top]');
    }],

    /* ---- 其他 ---- */
    ['阳台栏杆', '其他', (put) => {
      for (let x = 0; x <= 6; x++) put(x, 0, 0, 'minecraft:oak_slab[type=bottom]');
      for (let x = 0; x <= 6; x++) put(x, 1, 0, 'minecraft:oak_fence');
      for (let x = 0; x <= 6; x++) put(x, 2, 0, 'minecraft:oak_slab[type=bottom]');
      put(0, 2, 0, 'minecraft:lantern');
      put(6, 2, 0, 'minecraft:lantern');
    }],

    ['楼梯扶手', '其他', (put) => {
      for (let i = 0; i <= 3; i++) {
        for (let y = 0; y <= i; y++) put(i, y, 0, 'minecraft:oak_planks');
        put(i, i + 1, 0, 'minecraft:oak_stairs[facing=east,half=bottom]');
        put(i, i + 2, 0, 'minecraft:oak_fence');
      }
      for (let i = 0; i <= 3; i++) put(i, i + 3, 0, 'minecraft:oak_slab[type=bottom]');
    }],
  ];

  let cache = null;
  function list() {
    if (cache) return cache;
    cache = [];
    for (const [name, cat, fn] of BUILDERS) {
      try { cache.push(make(name, cat, fn)); }
      catch (e) { /* 单个预设坏了不影响其它 */ }
    }
    return cache;
  }

  const Presets = { list, make };
  global.Presets = Presets;
  if (typeof module !== 'undefined' && module.exports) module.exports = Presets;
})(typeof window !== 'undefined' ? window : globalThis);
