/* ================================================================
 * brush.js — 笔刷形状计算
 * 形状：cube 方块 / sphere 球形 / cylinder 圆柱 / irregular 不规则 /
 *        custom 自定义（用选区定义形状）
 * 所有函数返回世界坐标数组 [[x,y,z], ...]，不修改世界
 * ================================================================ */
(function (global) {
  'use strict';

  /** 稳定的三维哈希（0..1），保证同一位置的不规则笔刷结果固定 */
  function hash3(x, y, z) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  const SHAPES = ['cube', 'sphere', 'cylinder', 'irregular', 'custom'];
  const SHAPE_NAMES = {
    cube: '方块', sphere: '球形', cylinder: '圆柱', irregular: '不规则', custom: '自定义'
  };

  function normalize(b) {
    const src = b || {};
    let size = Math.round(Number(src.size) || 1);
    if (size < 1) size = 1;
    if (size > 31) size = 31;
    if (size % 2 === 0) size += 1;
    let density = src.density == null ? 0.5 : Number(src.density);
    density = Math.max(0.05, Math.min(1, density));
    return {
      shape: SHAPES.indexOf(src.shape) >= 0 ? src.shape : 'cube',
      size: size,
      density: density,
      hollow: !!src.hollow,
      offsets: src.offsets || null
    };
  }

  const RADIUS_BIAS = 0.35;   // 半径偏移：小尺寸时收成圆润的加号形，而不是直接退化成方块

  function insideShape(shape, dx, dy, dz, r) {
    const rr = (r + RADIUS_BIAS) * (r + RADIUS_BIAS);
    switch (shape) {
      case 'sphere':
      case 'irregular':
        return dx * dx + dy * dy + dz * dz <= rr;
      case 'cylinder':
        return (dx * dx + dz * dz <= rr) && Math.abs(dy) <= r;
      default:
        return true;
    }
  }

  function cellsFor(brushIn, cx, cy, cz) {
    const b = normalize(brushIn);

    if (b.shape === 'custom') {
      if (!b.offsets || !b.offsets.length) return [];
      return b.offsets.map(o => [cx + o[0], cy + o[1], cz + o[2]]);
    }

    const r = (b.size - 1) / 2;
    const seen = new Set();
    const list = [];
    for (let dy = -r; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (!insideShape(b.shape, dx, dy, dz, r)) continue;
          if (b.shape === 'irregular' && hash3(cx + dx, cy + dy, cz + dz) > b.density) continue;
          seen.add(dx + ',' + dy + ',' + dz);
          list.push([cx + dx, cy + dy, cz + dz]);
        }
      }
    }

    if (!b.hollow || list.length <= 1) return list;

    const N6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    return list.filter(([x, y, z]) => {
      const dx = x - cx, dy = y - cy, dz = z - cz;
      for (let i = 0; i < 6; i++) {
        const n = N6[i];
        if (!seen.has((dx + n[0]) + ',' + (dy + n[1]) + ',' + (dz + n[2]))) return true;
      }
      return false;
    });
  }

  /** 用一堆方块位置生成自定义笔刷的偏移（以包围盒中心为原点） */
  function offsetsFromBlocks(blocks) {
    if (!blocks || !blocks.length) return [];
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const b of blocks) {
      if (b.x < x0) x0 = b.x; if (b.x > x1) x1 = b.x;
      if (b.y < y0) y0 = b.y; if (b.y > y1) y1 = b.y;
      if (b.z < z0) z0 = b.z; if (b.z > z1) z1 = b.z;
    }
    const cx = Math.floor((x0 + x1) / 2);
    const cy = Math.floor((y0 + y1) / 2);
    const cz = Math.floor((z0 + z1) / 2);
    const seen = new Set();
    const out = [];
    for (const b of blocks) {
      const key = (b.x - cx) + ',' + (b.y - cy) + ',' + (b.z - cz);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([b.x - cx, b.y - cy, b.z - cz]);
    }
    return out;
  }

  function describe(brush, customName) {
    const b = normalize(brush);
    if (b.shape === 'custom') return (customName || '自定义') + ' ' + (b.offsets ? b.offsets.length : 0);
    const base = SHAPE_NAMES[b.shape] + ' ' + b.size;
    if (b.shape === 'irregular') return base + ' ' + Math.round(b.density * 100) + '%';
    return base + (b.hollow ? ' 空' : '');
  }

  const Brush = {
    SHAPES, SHAPE_NAMES, normalize, cellsFor, offsetsFromBlocks, describe, hash3
  };

  global.MCBrush = Brush;
  if (typeof module !== 'undefined' && module.exports) module.exports = Brush;
})(typeof window !== 'undefined' ? window : globalThis);
