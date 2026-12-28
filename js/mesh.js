/* ================================================================
 * mesh.js — 把世界数据转成三角网格（顶点：pos3 + normal3 + color3 + ao1）
 * 支持方块形状：cube / stairs / slab / log / door / trapdoor / pane /
 *              fence / fence_gate / wall / carpet / cross / bars / glass
 * ================================================================ */
(function (global) {
  'use strict';

  const CH = 16;

  /* 单位立方体内的基准几何（朝向 north = -Z 方向） */
  function baseBoxes(shape, props) {
    switch (shape) {
      case 'slab': {
        if (props.type === 'top') return [[0, 0.5, 0, 1, 1, 1]];
        if (props.type === 'double') return [[0, 0, 0, 1, 1, 1]];
        return [[0, 0, 0, 1, 0.5, 1]];
      }
      case 'stairs': {
        const top = props.half === 'top';
        if (!top) return [[0, 0, 0, 1, 0.5, 1], [0, 0.5, 0, 1, 1, 0.5]];
        return [[0, 0.5, 0, 1, 1, 1], [0, 0, 0, 1, 0.5, 0.5]];
      }
      case 'door':
        return [[0, 0, 0, 1, 1, 0.1875]];
      case 'trapdoor': {
        // 关着时是水平的薄板
        if (props.open === 'true') return [[0, 0, 0, 1, 1, 0.1875]];
        return props.half === 'top' ? [[0, 0.8125, 0, 1, 1, 1]] : [[0, 0, 0, 1, 0.1875, 1]];
      }
      case 'pane':
        return [[0, 0, 0.4375, 1, 1, 0.5625]];
      case 'fence':
        return [[0.375, 0, 0.375, 0.625, 1, 0.625]];
      case 'wall':
        return [[0.25, 0, 0.25, 0.75, 1, 0.75]];
      case 'bars':
        return [[0.375, 0, 0.375, 0.625, 1, 0.625]];
      case 'fence_gate':
        return [[0, 0, 0.375, 1, 1, 0.625]];
      case 'carpet':
        return [[0, 0, 0, 1, 0.0625, 1]];
      case 'cross':
        return null; // 特殊处理
      default:
        return [[0, 0, 0, 1, 1, 1]];
    }
  }

  /* 朝向 -> 旋转次数（0=north,1=east,2=south,3=west） */
  const FACING_K = { north: 0, east: 1, south: 2, west: 3 };

  function rotPoint(x, z, k) {
    const dx = x - 0.5, dz = z - 0.5;
    switch (k) {
      case 1: return [0.5 - dz, 0.5 + dx];
      case 2: return [0.5 - dx, 0.5 - dz];
      case 3: return [0.5 + dz, 0.5 - dx];
      default: return [x, z];
    }
  }

  function rotateBox(b, k) {
    if (!k) return b;
    const pts = [
      rotPoint(b[0], b[2], k), rotPoint(b[3], b[2], k),
      rotPoint(b[0], b[5], k), rotPoint(b[3], b[5], k)
    ];
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of pts) {
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
      if (p[1] < z0) z0 = p[1]; if (p[1] > z1) z1 = p[1];
    }
    return [x0, b[1], z0, x1, b[4], z1];
  }

  function boxesFor(def, props) {
    const shape = def ? def.shape : 'cube';
    const boxes = baseBoxes(shape, props || {});
    if (!boxes) return null;
    const k = def && def.shape !== 'cube' && def.props && def.props.facing
      ? (FACING_K[props.facing] || 0) : 0;
    if (!k) return boxes;
    return boxes.map(b => rotateBox(b, k));
  }

  /* ---------------- 颜色 ---------------- */
  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }
  const colorCache = new Map();
  function rgbOf(hex, seed) {
    let c = colorCache.get(hex);
    if (!c) { c = hexToRgb(hex); colorCache.set(hex, c); }
    return c;
  }
  function hashColor(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    const hue = ((h >>> 0) % 360) / 360;
    // HSL -> RGB，饱和度/亮度压低，避免过于刺眼
    return hslToRgb(hue, 0.22, 0.55);
  }
  function hslToRgb(h, s, l) {
    const f = n => {
      const k = (n + h * 12) % 12;
      const a = s * Math.min(l, 1 - l);
      return l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    };
    return [f(0), f(8), f(4)];
  }

  /* ---------------- 网格缓冲 ----------------
   * 顶点格式（14 floats = 56 bytes）：
   *   pos3 + normal3 + color3 + ao1 + blockY1 + uv2 + layer1
   * blockY 是该方块所在的整数 Y，用于 2D 分层模式的实时裁剪。
   * uv 是面内 0..1 的纹理坐标；layer 是纹理图集里的层号（-1 = 没有纹理，用纯色）。
   */
  const VERT = 14;
  class QuadBuf {
    constructor(cap) {
      this.a = new Float32Array((cap || 4096) * VERT);
      this.n = 0;
    }
    _need(k) {
      if (this.n + k * VERT <= this.a.length) return;
      let cap = this.a.length * 2;
      while (cap < this.n + k * VERT) cap *= 2;
      const nb = new Float32Array(cap);
      nb.set(this.a.subarray(0, this.n));
      this.a = nb;
    }
    vertex(x, y, z, nx, ny, nz, r, g, b, ao, by, u, v, layer) {
      const a = this.a, i = this.n;
      a[i] = x; a[i + 1] = y; a[i + 2] = z;
      a[i + 3] = nx; a[i + 4] = ny; a[i + 5] = nz;
      a[i + 6] = r; a[i + 7] = g; a[i + 8] = b;
      a[i + 9] = ao;
      a[i + 10] = by;
      a[i + 11] = u || 0; a[i + 12] = v || 0;
      a[i + 13] = (layer === undefined || layer === null) ? -1 : layer;
      this.n = i + VERT;
    }
    finish() {
      return this.n ? this.a.slice(0, this.n) : null;
    }
  }

  /** 面内 UV（0..1）：竖直面 v 朝上，顶/底面水平铺开 */
  function faceUV(axis, b, p) {
    const ex = Math.max(1e-6, b[3] - b[0]);
    const ey = Math.max(1e-6, b[4] - b[1]);
    const ez = Math.max(1e-6, b[5] - b[2]);
    if (axis === 0) return [(p[2] - b[2]) / ez, 1 - (p[1] - b[1]) / ey];
    if (axis === 2) return [(p[0] - b[0]) / ex, 1 - (p[1] - b[1]) / ey];
    return [(p[0] - b[0]) / ex, (p[2] - b[2]) / ez];
  }

  /* ---------------- 邻接查询 ---------------- */
  function makeSampler(world) {
    const opaqueCache = new Map();
    return function opaqueAt(x, y, z) {
      // 用字符串无法做 key（性能），这里直接查询（Map 查找很快）
      const id = world.get(x, y, z);
      if (id === 0) return 0;
      let v = opaqueCache.get(id);
      if (v === undefined) {
        const info = world.infoOf(id);
        v = info && info.def && info.def.transparent ? 0 : 1;
        opaqueCache.set(id, v);
      }
      return v;
    };
  }

  /* 面定义：轴 0=X 1=Y 2=Z，sign 正负 */
  function faceCorners(axis, sign, b) {
    const o = [b[0], b[1], b[2]], e = [b[3], b[4], b[5]];
    const ua = (axis + 1) % 3, va = (axis + 2) % 3;
    const fixed = sign > 0 ? e[axis] : o[axis];
    const combos = [[o[ua], o[va]], [e[ua], o[va]], [e[ua], e[va]], [o[ua], e[va]]];
    const out = [];
    for (let i = 0; i < 4; i++) {
      const p = [0, 0, 0];
      p[axis] = fixed;
      p[ua] = combos[i][0];
      p[va] = combos[i][1];
      out.push(p);
    }
    return out;
  }

  const AO_CURVE = [0.55, 0.72, 0.87, 1.0];

  /**
   * 生成一个区块的网格
   * @returns {{opaque: Float32Array|null, transparent: Float32Array|null}}
   */
  function buildChunk(world, ck) {
    const ch = world.chunks.get(ck);
    if (!ch) return { opaque: null, transparent: null };

    const parts = global.MCWorld.keyParts(ck);
    const cx = parts[0], cz = parts[1], cy = parts[2];
    const bx = cx * CH, by = cy * CH, bz = cz * CH;

    const opaqueAt = makeSampler(world);
    const opaqueBuf = new QuadBuf(2048);
    const transBuf = new QuadBuf(256);

    ch.forEach((id, lk) => {
      const lx = lk & 15, lz = (lk >> 4) & 15, ly = (lk >> 8) & 15;
      const x = bx + lx, y = by + ly, z = bz + lz;
      const info = world.infoOf(id);
      const def = info ? info.def : null;
      const props = info ? info.props : {};

      const transparent = !!(def && def.transparent);
      const alpha = def && def.alpha != null ? def.alpha : 1;
      const buf = transparent ? transBuf : opaqueBuf;

      let col = def ? rgbOf(def.color) : hashColor(info ? info.name : 'unknown');
      let topCol = def && def.top ? rgbOf(def.top) : col;

      // 纹理层（高画质模式用；没加载 textures.js 时保持 -1 = 纯色）
      let layer = -1, topLayer = -1;
      if (def && def.layer != null) {
        layer = def.layer;
        topLayer = def.topLayer != null ? def.topLayer : def.layer;
      } else {
        const tex = global.MCTextures;
        if (tex && info) {
          layer = tex.layerFor(info.name, false);
          topLayer = tex.layerFor(info.name, true);
        }
      }

      /* 材质包 / 模组的自定义模型（elements 盒体） */
      if (def && def.model && def.model.boxes && def.model.boxes.length) {
        emitModelBoxes(buf, x, y, z, def.model, col);
        return;
      }

      /* 交叠植物：两面交叉的贴片 */
      if (def && def.shape === 'cross') {
        emitCross(buf, x, y, z, col, layer);
        return;
      }

      const boxes = boxesFor(def, props);
      if (!boxes) return;

      for (const b of boxes) {
        for (let axis = 0; axis < 3; axis++) {
          for (let s = -1; s <= 1; s += 2) {
            const lo = axis === 0 ? b[0] : axis === 1 ? b[1] : b[2];
            const hi = axis === 0 ? b[3] : axis === 1 ? b[4] : b[5];
            // 只有贴在单位立方体边界上的面才可能被相邻方块遮挡
            const onEdge = s > 0 ? hi >= 0.9999 : lo <= 0.0001;
            const nx = x + (axis === 0 ? s : 0);
            const ny = y + (axis === 1 ? s : 0);
            const nz = z + (axis === 2 ? s : 0);

            if (onEdge) {
              if (opaqueAt(nx, ny, nz)) continue;
              // 同种透明方块之间不画内部面（玻璃墙更通透）
              if (transparent && world.get(nx, ny, nz) === id) continue;
            }

            // 每面颜色（原木/草方块顶面）
            const topFace = !!(def && def.top && axisIsTop(def, props, axis, s));
            let c = col;
            if (topFace) c = topCol;
            const useLayer = topFace ? topLayer : layer;

            const corners = faceCorners(axis, s, b);
            const aoVals = [];
            for (const p of corners) {
              const du = (p[(axis + 1) % 3] > 0.5) ? 1 : -1;
              const dv = (p[(axis + 2) % 3] > 0.5) ? 1 : -1;
              let s1 = 0, s2 = 0, cr = 0;
              const ux = axis === 0 ? 0 : (axis === 1 ? du : 0);
              const uy = axis === 0 ? du : (axis === 1 ? 0 : du);
              const uz = axis === 0 ? 0 : (axis === 1 ? 0 : du);
              // 沿两个切向轴取邻接
              const o1 = [0, 0, 0], o2 = [0, 0, 0], o3 = [0, 0, 0];
              o1[axis] = s;
              o2[axis] = s;
              o3[axis] = s;
              const ua = (axis + 1) % 3, va = (axis + 2) % 3;
              o1[ua] = du;
              o2[va] = dv;
              o3[ua] = du; o3[va] = dv;
              s1 = opaqueAt(x + o1[0], y + o1[1], z + o1[2]);
              s2 = opaqueAt(x + o2[0], y + o2[1], z + o2[2]);
              cr = opaqueAt(x + o3[0], y + o3[1], z + o3[2]);
              const lvl = (s1 && s2) ? 0 : (3 - (s1 + s2 + cr));
              aoVals.push(AO_CURVE[lvl]);
            }

            const nx2 = axis === 0 ? s : 0, ny2 = axis === 1 ? s : 0, nz2 = axis === 2 ? s : 0;
            const order = [0, 1, 2, 0, 2, 3];
            for (const oi of order) {
              const p = corners[oi];
              const uv = faceUV(axis, b, p);
              buf.vertex(x + p[0], y + p[1], z + p[2], nx2, ny2, nz2,
                c[0], c[1], c[2], aoVals[oi], y, uv[0], uv[1], useLayer);
            }
          }
        }
      }
    });

    return { opaque: opaqueBuf.finish(), transparent: transBuf.finish() };
  }

  function axisIsTop(def, props, axis, s) {
    if (!def.top) return false;
    const shape = def.shape;
    if (shape === 'log') {
      const a = props.axis || 'y';
      if (a === 'y') return axis === 1;
      if (a === 'x') return axis === 0;
      if (a === 'z') return axis === 2;
      return false;
    }
    return axis === 1 && s > 0;
  }

  /* 自定义模型（材质包 / 模组 elements 盒体） */
  const MODEL_DIRS = [
    { key: 'west', axis: 0, sign: -1 },
    { key: 'east', axis: 0, sign: 1 },
    { key: 'down', axis: 1, sign: -1 },
    { key: 'up', axis: 1, sign: 1 },
    { key: 'north', axis: 2, sign: -1 },
    { key: 'south', axis: 2, sign: 1 }
  ];

  function emitModelBoxes(buf, x, y, z, model, col) {
    for (const box of model.boxes) {
      const b = [box.from[0], box.from[1], box.from[2], box.to[0], box.to[1], box.to[2]];
      for (const tpl of MODEL_DIRS) {
        const f = box.faces && box.faces[tpl.key];
        if (!f) continue;
        const corners = faceCorners(tpl.axis, tpl.sign, b);
        const nx = tpl.axis === 0 ? tpl.sign : 0;
        const ny = tpl.axis === 1 ? tpl.sign : 0;
        const nz = tpl.axis === 2 ? tpl.sign : 0;
        const uv = f.uv || [0, 0, 16, 16];
        const rot = ((f.rot || 0) % 360 + 360) % 360;
        const order = [0, 1, 2, 0, 2, 3];
        for (const oi of order) {
          const p = corners[oi];
          const fuv = faceUV(tpl.axis, b, p);
          let fu = fuv[0], fv = fuv[1];
          if (rot === 90) { const t = fu; fu = fv; fv = 1 - t; }
          else if (rot === 180) { fu = 1 - fu; fv = 1 - fv; }
          else if (rot === 270) { const t = fu; fu = 1 - fv; fv = t; }
          const u = (uv[0] + fu * (uv[2] - uv[0])) / 16;
          const v = (uv[3] - fv * (uv[3] - uv[1])) / 16;
          buf.vertex(x + p[0], y + p[1], z + p[2], nx, ny, nz,
            col[0], col[1], col[2], 1, y, u, v, f.layer === undefined ? -1 : f.layer);
        }
      }
    }
  }

  function emitCross(buf, x, y, z, col, layer) {
    const a = 0.146, b = 0.854;
    const quads = [
      [[a, 0, a], [b, 0, b], [b, 1, b], [a, 1, a]],
      [[b, 0, a], [a, 0, b], [a, 1, b], [b, 1, a]]
    ];
    for (const q of quads) {
      const order = [0, 1, 2, 0, 2, 3];
      for (const i of order) {
        const p = q[i];
        buf.vertex(x + p[0], y + p[1], z + p[2], 0, 1, 0, col[0], col[1], col[2], 1, y,
          p[0] > 0.5 ? 1 : 0, p[1], layer);
      }
    }
  }

  /**
   * 通用几何生成：给定方块列表 [{x,y,z,stateId}]，返回单个 Float32Array
   * 用于模板幽灵预览
   */
  function buildList(world, items) {
    const buf = new QuadBuf(1024);
    for (const it of items) {
      const info = world.infoOf(it.stateId);
      const def = info ? info.def : null;
      const props = info ? info.props : {};
      const col = def ? rgbOf(def.color) : hashColor(info ? info.name : 'x');
      const boxes = boxesFor(def, props);
      if (!boxes) { emitCross(buf, it.x, it.y, it.z, col, -1); continue; }
      for (const b of boxes) {
        for (let axis = 0; axis < 3; axis++) {
          for (let s = -1; s <= 1; s += 2) {
            const corners = faceCorners(axis, s, b);
            const nx = axis === 0 ? s : 0, ny = axis === 1 ? s : 0, nz = axis === 2 ? s : 0;
            const order = [0, 1, 2, 0, 2, 3];
            for (const oi of order) {
              const p = corners[oi];
              buf.vertex(it.x + p[0], it.y + p[1], it.z + p[2], nx, ny, nz, col[0], col[1], col[2], 1, it.y,
                0, 0, -1);
            }
          }
        }
      }
    }
    return buf.finish();
  }

  const Mesh = { buildChunk, buildList, boxesFor, baseBoxes, rotPoint, rgbOf, hashColor };

  global.MCMesh = Mesh;
  if (typeof module !== 'undefined' && module.exports) module.exports = Mesh;
})(typeof window !== 'undefined' ? window : globalThis);
