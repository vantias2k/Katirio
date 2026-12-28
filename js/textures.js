/* ================================================================
 * textures.js — 高画质模式的像素纹理
 *   · 每个方块 16×16 程序化纹理（按方块类型生成：木板纹、原木纹、砖缝…）
 *   · 用户可以上传 PNG 覆盖某个方块的纹理（按方块名匹配，如 stone.png）
 *   · 材质包 / 模组 JAR 解析出来的纹理会用 addLayer 追加到图集末尾
 *   · 所有纹理拼成一张图集（atlas），按 layer 编号在着色器里采样
 * ================================================================ */
(function (global) {
  'use strict';

  const TILE = 16;
  let grid = 1;
  let atlasSize = TILE;
  let atlasData = null;
  let builtinCount = 0;
  const extraPixels = [];        // 追加层（材质包 / 模组）
  const layers = new Map();      // short -> layer
  const topLayers = new Map();   // short -> top layer（有顶面异色的方块）
  const layerDefs = [];          // layer -> { def, top }
  const overrides = new Map();   // 'stone' / 'grass_block:top' -> 16×16 RGBA

  function strHash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  function hexRgb(hex) {
    const h = String(hex || '').replace('#', '');
    if (h.length < 6) return [128, 128, 128];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  /* ---------------- 程序化纹理 ---------------- */
  function makeTile(def, isTop) {
    const rand = rng(strHash(def.short + (isTop ? '#top' : '#side')));
    const base = hexRgb(isTop && def.top ? def.top : def.color);
    const short = def.short;
    const isPlanks = short.endsWith('_planks');
    const isLog = def.shape === 'log';
    const isBricks = short.includes('brick');
    const isGlass = !!(def.transparent && (short.includes('glass') || short.includes('ice') || short === 'beacon'));
    const isWater = short === 'water';
    const isLeaves = short.includes('leaves');
    const isSoft = short.includes('wool') || short.includes('concrete') || short.includes('terracotta') || short.includes('carpet');

    const px = new Uint8ClampedArray(TILE * TILE * 4);
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        let r = base[0], g = base[1], b = base[2], a = 255;
        const n1 = rand() * 2 - 1;
        if (isWater) {
          a = 215;
          const wave = Math.sin((x * 0.8 + y * 1.6) + Math.sin(y * 0.7) * 1.2) * 0.5 + 0.5;
          const t = 0.72 + wave * 0.42 + n1 * 0.05;
          r *= t; g *= t; b = Math.min(255, b * (0.86 + wave * 0.3));
        } else if (isGlass) {
          a = 96;
          if (x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1) {
            r = Math.min(255, r + 34); g = Math.min(255, g + 34); b = Math.min(255, b + 34); a = 150;
          } else if ((x + y * 2) % 9 === 0) {
            r = Math.min(255, r + 42); g = Math.min(255, g + 42); b = Math.min(255, b + 42); a = 130;
          }
        } else if (isLeaves) {
          const t = 1 + n1 * 0.30;
          r *= t; g *= t; b *= t;
          if (rand() < 0.16) a = 0;
        } else if (isPlanks) {
          const board = y >> 2;
          let t = 0.94 + (board % 2) * 0.07 + n1 * 0.05;
          if (y % 4 === 3) t *= 0.72;
          r *= t; g *= t; b *= t;
        } else if (isLog && isTop) {
          const dx = x - 7.5, dy = y - 7.5;
          const ring = Math.sin(Math.sqrt(dx * dx + dy * dy) * 1.7) * 0.5 + 0.5;
          const t = 0.80 + ring * 0.26;
          r *= t; g *= t; b *= t;
        } else if (isLog) {
          const streak = 0.84 + ((x * 37) % 7) / 7 * 0.26;
          const t = streak + n1 * 0.05;
          r *= t; g *= t; b *= t;
        } else if (isBricks) {
          const row = y >> 2;
          const off = (row & 1) ? 4 : 0;
          const mortar = (y % 4 === 3) || ((x + off) % 8 === 7);
          const t = mortar ? 0.62 : 0.95 + n1 * 0.06;
          r *= t; g *= t; b *= t;
        } else if (isSoft) {
          const t = 1 + n1 * 0.035;
          r *= t; g *= t; b *= t;
        } else {
          const t = 1 + n1 * 0.09;
          r *= t; g *= t; b *= t;
        }
        const p = (y * TILE + x) * 4;
        px[p] = clamp255(r); px[p + 1] = clamp255(g); px[p + 2] = clamp255(b); px[p + 3] = a;
      }
    }
    return px;
  }

  /* ---------------- 图集 ---------------- */
  function buildLayers() {
    layers.clear(); topLayers.clear(); layerDefs.length = 0;
    const list = (global.Blocks && global.Blocks.list) || [];
    let n = 0;
    for (const d of list) {
      // 材质包/模组方块自带 layer，不走这里
      if (d.layer != null) continue;
      if (!layers.has(d.short)) {
        layers.set(d.short, n);
        layerDefs[n] = { def: d, top: false };
        n++;
      }
      if (d.top && !topLayers.has(d.short)) {
        topLayers.set(d.short, n);
        layerDefs[n] = { def: d, top: true };
        n++;
      }
    }
    return n;
  }

  function paintPixels(index, px) {
    const col = index % grid, row = (index / grid) | 0;
    const ox = col * TILE, oy = row * TILE;
    for (let y = 0; y < TILE; y++) {
      const src = y * TILE * 4;
      const dst = ((oy + y) * atlasSize + ox) * 4;
      atlasData.set(px.subarray(src, src + TILE * 4), dst);
    }
  }

  function paintBuiltin(i) {
    const ld = layerDefs[i];
    if (!ld) return;
    const key = ld.def.short + (ld.top ? ':top' : '');
    paintPixels(i, overrides.get(key) || makeTile(ld.def, ld.top));
  }

  function ensure() {
    if (atlasData) return;
    const n = buildLayers();
    builtinCount = n;
    grid = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, n + extraPixels.length))));
    atlasSize = grid * TILE;
    atlasData = new Uint8Array(atlasSize * atlasSize * 4);
    for (let i = 0; i < builtinCount; i++) paintBuiltin(i);
    for (let j = 0; j < extraPixels.length; j++) paintPixels(builtinCount + j, extraPixels[j]);
  }

  /** 追加一层纹理（材质包 / 模组），返回层号；层号只增不变 */
  function addLayer(px) {
    ensure();
    extraPixels.push(px);
    const total = builtinCount + extraPixels.length;
    const g = Math.max(1, Math.ceil(Math.sqrt(total)));
    if (g !== grid) {
      grid = g;
      atlasSize = grid * TILE;
      atlasData = new Uint8Array(atlasSize * atlasSize * 4);
      for (let i = 0; i < builtinCount; i++) paintBuiltin(i);
      for (let j = 0; j < extraPixels.length; j++) paintPixels(builtinCount + j, extraPixels[j]);
    } else {
      paintPixels(total - 1, px);
    }
    return total - 1;
  }

  /** 方块（完整名或短名）对应的纹理层；isTop 取顶面纹理（没有就同侧面） */
  function layerFor(name, isTop) {
    ensure();
    const short = String(name || '').replace(/^minecraft:/, '');
    if (isTop) {
      const t = topLayers.get(short);
      if (t !== undefined) return t;
    }
    const l = layers.get(short);
    return l === undefined ? -1 : l;
  }

  /** 把上传的文件名（去掉扩展名）解析成图集里的键；匹配不到返回 null */
  function resolveKey(fileBase) {
    ensure();
    let s = String(fileBase || '').toLowerCase()
      .replace(/\.[a-z0-9]+$/, '')
      .replace(/[\s-]+/g, '_')
      .replace(/^minecraft_/, '');
    if (s.startsWith('block_')) s = s.slice(6);
    let isTop = false;
    if (s.endsWith('_top')) { s = s.slice(0, -4); isTop = true; }
    if (isTop && topLayers.has(s)) return s + ':top';
    if (layers.has(s)) return s;
    return null;
  }

  /** 设置某层纹理（16×16 RGBA），并立即重绘图集 */
  function setPixels(key, px) {
    ensure();
    overrides.set(key, px);
    let idx;
    if (key.endsWith(':top')) idx = topLayers.get(key.slice(0, -4));
    else idx = layers.get(key);
    if (idx !== undefined) paintBuiltin(idx);
    return idx !== undefined;
  }

  function hasOverride(key) { return overrides.has(key); }
  function overrideCount() { return overrides.size; }

  /** 清掉所有上传的材质，重绘成程序化纹理（追加层不动） */
  function clearOverrides() {
    ensure();
    overrides.clear();
    for (let i = 0; i < builtinCount; i++) paintBuiltin(i);
  }

  const MCTextures = {
    TILE,
    ensure,
    addLayer,
    layerFor,
    resolveKey,
    setPixels,
    clearOverrides,
    hasOverride,
    overrideCount,
    builtinLayers() { ensure(); return builtinCount; },
    totalLayers() { ensure(); return builtinCount + extraPixels.length; },
    atlas() {
      ensure();
      return { size: TILE, grid: grid, width: atlasSize, height: atlasSize, data: atlasData };
    }
  };

  global.MCTextures = MCTextures;
  if (typeof module !== 'undefined' && module.exports) module.exports = MCTextures;
})(typeof window !== 'undefined' ? window : globalThis);
