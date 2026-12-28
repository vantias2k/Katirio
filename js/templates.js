/* ================================================================
 * templates.js — 建筑模板：选区存模板、旋转、镜像、缩略图、本地库
 * 模板结构：
 *   { id, name, size:{x,y,z}, palette:[stateString], blocks:[[x,y,z,pidx]] }
 * ================================================================ */
(function (global) {
  'use strict';

  const STORE_KEY = 'mcb.templates.v1';

  /* ---------------- 状态旋转 ---------------- */
  const FACE_CW = { north: 'east', east: 'south', south: 'west', west: 'north' };

  function splitState(s) {
    const lb = s.indexOf('[');
    if (lb < 0) return { name: s, props: {}, keys: [] };
    const props = {};
    const inner = s.slice(lb + 1, s.lastIndexOf(']'));
    for (const kv of inner.split(',')) {
      const eq = kv.indexOf('=');
      if (eq > 0) props[kv.slice(0, eq)] = kv.slice(eq + 1);
    }
    return { name: s.slice(0, lb), props, keys: Object.keys(props) };
  }

  function joinState(name, props) {
    const keys = Object.keys(props).sort();
    if (!keys.length) return name;
    return name + '[' + keys.map(k => k + '=' + props[k]).join(',') + ']';
  }

  function rotateState(stateStr, k) {
    k = ((k % 4) + 4) % 4;
    if (!k) return stateStr;
    const { name, props } = splitState(stateStr);
    const out = Object.assign({}, props);
    if (props.facing) {
      let f = props.facing;
      for (let i = 0; i < k; i++) f = FACE_CW[f] || f;
      out.facing = f;
    }
    if (props.axis && k % 2 === 1) {
      out.axis = props.axis === 'x' ? 'z' : (props.axis === 'z' ? 'x' : 'y');
    }
    if (props.shape && k % 2 === 1) {
      out.shape = ({ inner_left: 'inner_right', inner_right: 'inner_left', outer_left: 'outer_right', outer_right: 'outer_left' })[props.shape] || props.shape;
    }
    return joinState(name, out);
  }

  function mirrorState(stateStr, axis) {
    const { name, props } = splitState(stateStr);
    const out = Object.assign({}, props);
    if (axis === 'y') {
      // 上下翻转：半砖 / 楼梯 / 门 / 活板门的上下半互换
      if (props.half && (props.half === 'bottom' || props.half === 'top')) {
        out.half = props.half === 'bottom' ? 'top' : 'bottom';
      }
      if (props.type && (props.type === 'bottom' || props.type === 'top')) {
        out.type = props.type === 'bottom' ? 'top' : 'bottom';
      }
      return joinState(name, out);
    }
    if (props.facing) {
      const f = props.facing;
      if (axis === 'x') out.facing = ({ east: 'west', west: 'east' })[f] || f;
      else out.facing = ({ north: 'south', south: 'north' })[f] || f;
    }
    if (props.hinge) out.hinge = props.hinge === 'left' ? 'right' : 'left';
    if (props.shape) {
      out.shape = ({ inner_left: 'inner_right', inner_right: 'inner_left', outer_left: 'outer_right', outer_right: 'outer_left' })[props.shape] || props.shape;
    }
    return joinState(name, out);
  }

  /* ---------------- 调色板去重 ---------------- */
  function rebuild(palette, blocks) {
    const map = new Map();
    const newPal = [];
    const out = blocks.map(([x, y, z, p]) => {
      const s = palette[p];
      let np = map.get(s);
      if (np === undefined) { np = newPal.length; newPal.push(s); map.set(s, np); }
      return [x, y, z, np];
    });
    return { palette: newPal, blocks: out };
  }

  /* ---------------- 模板操作 ---------------- */
  function fromRegion(region, name) {
    const { sx, sy, sz, palette, data } = region;
    const airIdx = palette.indexOf('minecraft:air');   // 没有空气时是 -1，不能当成 0
    const blocks = [];
    let p = 0;
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        for (let x = 0; x < sx; x++) {
          const idx = data[p++];
          if (idx === airIdx) continue;
          blocks.push([x, y, z, idx]);
        }
      }
    }
    return {
      id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: name || '未命名模板',
      size: { x: sx, y: sy, z: sz },
      palette: palette.slice(),
      blocks,
      created: Date.now()
    };
  }

  function rotate(tpl, k) {
    k = ((k % 4) + 4) % 4;
    if (!k) return tpl;
    const sx = tpl.size.x, sz = tpl.size.z;
    const palette = tpl.palette.map(s => rotateState(s, k));
    const blocks = tpl.blocks.map(([x, y, z, p]) => {
      let nx, nz;
      if (k === 1) { nx = sz - 1 - z; nz = x; }
      else if (k === 2) { nx = sx - 1 - x; nz = sz - 1 - z; }
      else { nx = z; nz = sx - 1 - x; }
      return [nx, y, nz, p];
    });
    const size = k % 2 === 1 ? { x: sz, y: tpl.size.y, z: sx } : { x: sx, y: tpl.size.y, z: sz };
    const fixed = rebuild(palette, blocks);
    return Object.assign({}, tpl, { size, palette: fixed.palette, blocks: fixed.blocks });
  }

  function mirror(tpl, axis) {
    const sx = tpl.size.x, sy = tpl.size.y, sz = tpl.size.z;
    const palette = tpl.palette.map(s => mirrorState(s, axis));
    const blocks = tpl.blocks.map(([x, y, z, p]) => {
      const nx = axis === 'x' ? sx - 1 - x : x;
      const ny = axis === 'y' ? sy - 1 - y : y;
      const nz = axis === 'z' ? sz - 1 - z : z;
      return [nx, ny, nz, p];
    });
    const fixed = rebuild(palette, blocks);
    return Object.assign({}, tpl, { palette: fixed.palette, blocks: fixed.blocks });
  }

  /** 展开成 [{x,y,z,state}]，origin 为粘贴的基准角 */
  function cells(tpl, origin) {
    const ox = origin ? origin[0] : 0, oy = origin ? origin[1] : 0, oz = origin ? origin[2] : 0;
    const out = new Array(tpl.blocks.length);
    for (let i = 0; i < tpl.blocks.length; i++) {
      const b = tpl.blocks[i];
      out[i] = { x: ox + b[0], y: oy + b[1], z: oz + b[2], state: tpl.palette[b[3]] };
    }
    return out;
  }

  function blocksOf(tpl, origin) {
    return tpl.blocks.map(([x, y, z, p]) => ({
      x: (origin ? origin[0] : 0) + x,
      y: (origin ? origin[1] : 0) + y,
      z: (origin ? origin[2] : 0) + z,
      state: tpl.palette[p]
    }));
  }

  function toJson(tpl) {
    return JSON.stringify({
      format: 'mcb-template',
      version: 1,
      name: tpl.name,
      size: tpl.size,
      palette: tpl.palette,
      blocks: tpl.blocks
    });
  }

  function fromJson(obj) {
    return {
      id: obj.id || 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: obj.name || '模板',
      size: obj.size,
      palette: obj.palette,
      blocks: obj.blocks,
      created: Date.now()
    };
  }

  /* ---------------- 缩略图 ---------------- */
  function renderThumb(canvas, tpl, opts) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!tpl || !tpl.blocks.length) return;

    const { x: sx, y: sy, z: sz } = tpl.size;
    const a = 1, b = 0.5, c = 0.9;   // 投影系数（单位化，稍后缩放）

    // 先算出所有角的投影范围
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const cornersCache = (x, y, z) => {
      const pts = [
        [(x - z) * a, (x + z) * b - y * c],
        [((x + 1) - z) * a, ((x + 1) + z) * b - y * c],
        [(x - (z + 1)) * a, (x + (z + 1)) * b - y * c],
        [((x + 1) - (z + 1)) * a, ((x + 1) + (z + 1)) * b - y * c]
      ];
      for (const p of pts) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
    };
    for (const [x, y, z] of tpl.blocks) { cornersCache(x, y, z); cornersCache(x, y + 1, z); }

    const pad = 6;
    const bw = Math.max(0.0001, maxX - minX);
    const bh = Math.max(0.0001, (maxY - minY) - c);
    const scale = Math.min((W - pad * 2) / bw, (H - pad * 2) / (bh + c));
    const ox = W / 2 - ((minX + maxX) / 2) * scale;
    const oy = H / 2 - ((minY + maxY) / 2) * scale + (c * scale) / 2;

    const px = (x, y, z) => [ox + (x - z) * a * scale, oy + ((x + z) * b - y * c) * scale];

    const list = tpl.blocks.slice().sort((p, q) => (p[0] + p[1] + p[2]) - (q[0] + q[1] + q[2]));

    for (const [x, y, z, p] of list) {
      const state = tpl.palette[p];
      const info = global.MCWorld ? null : null;
      let col = '#9a9a9a';
      if (global.Blocks) {
        const def = global.Blocks.get(state.split('[')[0]);
        if (def) col = def.color;
        else col = rgbToHex(global.MCMesh ? global.MCMesh.hashColor(state) : [0.6, 0.6, 0.6]);
      }
      const shade = (f) => shadeHex(col, f);
      // 顶面
      drawPoly(ctx, [px(x, y + 1, z), px(x + 1, y + 1, z), px(x + 1, y + 1, z + 1), px(x, y + 1, z + 1)], shade(1.0));
      // 右面 (+X)
      drawPoly(ctx, [px(x + 1, y, z), px(x + 1, y, z + 1), px(x + 1, y + 1, z + 1), px(x + 1, y + 1, z)], shade(0.78));
      // 左面 (+Z)
      drawPoly(ctx, [px(x, y, z + 1), px(x + 1, y, z + 1), px(x + 1, y + 1, z + 1), px(x, y + 1, z + 1)], shade(0.62));
    }
  }

  function drawPoly(ctx, pts, fill) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function shadeHex(hex, f) {
    const h = hex.replace('#', '');
    const r = Math.min(255, Math.round(parseInt(h.slice(0, 2), 16) * f));
    const g = Math.min(255, Math.round(parseInt(h.slice(2, 4), 16) * f));
    const b = Math.min(255, Math.round(parseInt(h.slice(4, 6), 16) * f));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function rgbToHex(c) {
    const t = v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
    return '#' + t(c[0]) + t(c[1]) + t(c[2]);
  }

  /* ---------------- 本地存储 ---------------- */
  function loadAll() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function saveAll(arr) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(arr)); return true; }
    catch (e) { return false; }
  }

  const Templates = {
    fromRegion, rotate, mirror, cells, blocksOf, toJson, fromJson, renderThumb,
    loadAll, saveAll, rotateState, mirrorState, splitState, joinState, STORE_KEY
  };

  global.Templates = Templates;
  if (typeof module !== 'undefined' && module.exports) module.exports = Templates;
})(typeof window !== 'undefined' ? window : globalThis);
