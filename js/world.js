/* ================================================================
 * world.js — 体素世界数据（16³ 分块稀疏存储）+ 方块状态表
 * 坐标与 Minecraft 一致：X 东、Y 上、Z 南
 * 方块以 state 字符串存储：minecraft:oak_stairs[facing=north,half=bottom]
 * ================================================================ */
(function (global) {
  'use strict';

  const CH = 16;
  const CH_MASK = 15;
  const OFFSET = 512;                       // 区块索引偏移，坐标范围 ±8192
  const GRID = 1024;

  function chunkKey(cx, cy, cz) {
    return ((cy + OFFSET) * GRID + (cz + OFFSET)) * GRID + (cx + OFFSET);
  }
  function keyParts(k) {
    const cx = (k % GRID) - OFFSET;
    const rest = Math.floor(k / GRID);
    const cz = (rest % GRID) - OFFSET;
    const cy = Math.floor(rest / GRID) - OFFSET;
    return [cx, cz, cy];
  }

  function parseState(str) {
    let name = str, props = {};
    const lb = str.indexOf('[');
    if (lb >= 0) {
      name = str.slice(0, lb);
      const inner = str.slice(lb + 1, str.lastIndexOf(']'));
      if (inner) {
        for (const kv of inner.split(',')) {
          const eq = kv.indexOf('=');
          if (eq > 0) props[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
        }
      }
    }
    if (name.indexOf(':') < 0) name = 'minecraft:' + name;
    return { name, props };
  }

  function canonState(name, props) {
    const keys = Object.keys(props || {}).sort();
    if (!keys.length) return name;
    return name + '[' + keys.map(k => k + '=' + props[k]).join(',') + ']';
  }

  /* ---------------- 世界 ---------------- */
  class World {
    constructor() {
      this.chunks = new Map();      // chunkKey -> Map(localKey -> stateId)
      this.states = [];             // stateId -> state string
      this.ids = new Map();         // state string -> stateId
      this.info = [];               // stateId -> {name, props, def}
      this.airId = this.intern('minecraft:air');
      this.dirty = new Set();       // 需要重建网格的区块
      this.signature = 0;           // 任何改动 +1
    }

    intern(str) {
      let id = this.ids.get(str);
      if (id !== undefined) return id;
      let parsed = parseState(str);
      // 空气家族 / 结构空位 统一按空气处理（导入时不占方块、导出时自动跳过）
      if (parsed.name === 'minecraft:cave_air' || parsed.name === 'minecraft:void_air' ||
        parsed.name === 'minecraft:structure_void') {
        parsed = { name: 'minecraft:air', props: {} };
      }
      const canon = canonState(parsed.name, parsed.props);
      id = this.ids.get(canon);
      if (id !== undefined) return id;
      id = this.states.length;
      this.states.push(canon);
      this.ids.set(canon, id);
      const def = (global.Blocks && global.Blocks.get(parsed.name)) || null;
      this.info.push({ name: parsed.name, props: parsed.props, def });
      return id;
    }

    stateOf(id) { return this.states[id]; }
    infoOf(id) { return this.info[id]; }

    /** 世界坐标 -> 局部坐标 */
    get(x, y, z) {
      const cx = Math.floor(x / CH), cy = Math.floor(y / CH), cz = Math.floor(z / CH);
      const ck = chunkKey(cx, cy, cz);
      const ch = this.chunks.get(ck);
      if (!ch) return 0;
      const lx = x - cx * CH, ly = y - cy * CH, lz = z - cz * CH;
      return ch.get((ly << 8) | (lz << 4) | lx) || 0;
    }

    has(x, y, z) { return this.get(x, y, z) !== 0; }

    set(x, y, z, id) {
      const cx = Math.floor(x / CH), cy = Math.floor(y / CH), cz = Math.floor(z / CH);
      const lx = x - cx * CH, ly = y - cy * CH, lz = z - cz * CH;
      const lk = (ly << 8) | (lz << 4) | lx;
      const ck = chunkKey(cx, cy, cz);
      let ch = this.chunks.get(ck);

      if (id === 0) {
        if (!ch) return;
        ch.delete(lk);
        if (ch.size === 0) this.chunks.delete(ck);
      } else {
        if (!ch) { ch = new Map(); this.chunks.set(ck, ch); }
        ch.set(lk, id);
      }
      this.signature++;
      this.touchAround(x, y, z);
    }

    /** 标记受影响的区块（含相邻区块，因为边界方块影响邻居网格） */
    touchAround(x, y, z) {
      const cx = Math.floor(x / CH), cy = Math.floor(y / CH), cz = Math.floor(z / CH);
      const lx = x - cx * CH, ly = y - cy * CH, lz = z - cz * CH;
      const xs = [cx], ys = [cy], zs = [cz];
      if (lx === 0) xs.push(cx - 1); else if (lx === CH_MASK) xs.push(cx + 1);
      if (ly === 0) ys.push(cy - 1); else if (ly === CH_MASK) ys.push(cy + 1);
      if (lz === 0) zs.push(cz - 1); else if (lz === CH_MASK) zs.push(cz + 1);
      for (const a of ys) for (const b of zs) for (const c of xs) this.dirty.add(chunkKey(c, a, b));
    }

    markAllDirty() {
      this.chunks.forEach((_, k) => this.dirty.add(k));
    }

    clear() {
      this.chunks.clear();
      this.dirty.clear();
      this.signature++;
    }

    isEmpty() { return this.chunks.size === 0; }

    blockCount() {
      let n = 0;
      this.chunks.forEach(ch => { n += ch.size; });
      return n;
    }

    /** 遍历所有方块：cb(x,y,z,stateId) */
    forEach(cb) {
      this.chunks.forEach((ch, ck) => {
        const [cx, cz, cy] = keyParts(ck);
        const bx = cx * CH, by = cy * CH, bz = cz * CH;
        ch.forEach((id, lk) => {
          const lx = lk & 15, lz = (lk >> 4) & 15, ly = (lk >> 8) & 15;
          cb(bx + lx, by + ly, bz + lz, id);
        });
      });
    }

    bounds() {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      this.forEach((x, y, z) => {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      });
      if (x0 === Infinity) return null;
      return { x0, y0, z0, x1, y1, z1 };
    }

    /** 导出为 {min, size, palette[], data:Int32Array} — 用于选区/模板/导出 */
    extract(x0, y0, z0, x1, y1, z1) {
      const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1;
      const idx = new Map();
      const palette = [];
      const data = new Int32Array(sx * sy * sz);
      let p = 0;
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          for (let x = x0; x <= x1; x++) {
            const id = this.get(x, y, z);
            let pi = idx.get(id);
            if (pi === undefined) {
              pi = palette.length;
              palette.push(this.stateOf(id));
              idx.set(id, pi);
            }
            data[p++] = pi;
          }
        }
      }
      return { x0, y0, z0, sx, sy, sz, palette, data };
    }

    /** 把 extract 的结果写回世界，offset 为平移 */
    apply(region, ox, oy, oz) {
      const edits = [];
      let p = 0;
      for (let y = 0; y < region.sy; y++) {
        for (let z = 0; z < region.sz; z++) {
          for (let x = 0; x < region.sx; x++) {
            const id = this.intern(region.palette[region.data[p++]]);
            if (id === 0) continue;
            const wx = region.x0 + x + ox, wy = region.y0 + y + oy, wz = region.z0 + z + oz;
            const before = this.get(wx, wy, wz);
            if (before === id) continue;
            edits.push({ x: wx, y: wy, z: wz, before, after: id });
            this.set(wx, wy, wz, id);
          }
        }
      }
      return edits;
    }
  }

  const API = { World, CH, parseState, canonState, chunkKey, keyParts };
  global.MCWorld = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
