/* ================================================================
 * resourcepack.js — 本地解析材质包 ZIP / 模组 JAR
 *
 *   解压（zip.js）→ 读
 *     assets/<modid>/blockstates/*.json
 *     assets/<modid>/models/**\/*.json
 *     assets/<modid>/textures/**\/*.png
 *   → 合并 parent 模型 → 注册方块（Blocks.add）→ 纹理进图集（MCTextures.addLayer）
 *
 *   支持：普通方块、楼梯、台阶、透明方块、十字植物、自定义模型（elements 盒体）
 *   缺模型 / 缺纹理 → 紫色黄色格子的占位块
 * ================================================================ */
(function (global) {
  'use strict';

  const PROPS = {
    stairs: {
      facing: ['north', 'east', 'south', 'west'],
      half: ['bottom', 'top'],
      shape: ['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right']
    },
    slab: { type: ['bottom', 'top', 'double'] },
    door: {
      facing: ['north', 'east', 'south', 'west'],
      half: ['lower', 'upper'],
      hinge: ['left', 'right'],
      open: ['false', 'true'],
      powered: ['false', 'true']
    },
    trapdoor: {
      facing: ['north', 'east', 'south', 'west'],
      half: ['top', 'bottom'],
      open: ['false', 'true'],
      powered: ['false', 'true']
    },
    fence_gate: {
      facing: ['north', 'east', 'south', 'west'],
      in_wall: ['false', 'true'],
      open: ['false', 'true'],
      powered: ['false', 'true']
    },
    log: { axis: ['y', 'x', 'z'] }
  };

  /* 原版常见 parent 模型 → 我们用形状来近似，不需要原版模型文件 */
  const TEMPLATES = {
    cube: { shape: 'cube' },
    cube_all: { shape: 'cube' },
    cube_column: { shape: 'log' },
    cube_column_horizontal: { shape: 'log' },
    cube_bottom_top: { shape: 'cube' },
    cube_top: { shape: 'cube' },
    orientable: { shape: 'cube' },
    orientable_with_bottom: { shape: 'cube' },
    leaves: { shape: 'cube', transparent: true },
    cross: { shape: 'cross' },
    tinted_cross: { shape: 'cross' },
    crop: { shape: 'cross' },
    flower_pot_cross: { shape: 'cross' },
    stairs: { shape: 'stairs' },
    slab: { shape: 'slab' },
    slab_top: { shape: 'slab' },
    fence_post: { shape: 'fence' },
    fence_side: { shape: 'fence' },
    fence_inventory: { shape: 'fence' },
    fence_gate: { shape: 'fence_gate' },
    fence_gate_open: { shape: 'fence_gate' },
    fence_gate_wall: { shape: 'fence_gate' },
    fence_gate_wall_open: { shape: 'fence_gate' },
    trapdoor_bottom: { shape: 'trapdoor' },
    trapdoor_top: { shape: 'trapdoor' },
    trapdoor_open: { shape: 'trapdoor' },
    door_bottom: { shape: 'door' },
    door_top: { shape: 'door' },
    pane_post: { shape: 'pane' },
    pane_side: { shape: 'pane' },
    pane_noside: { shape: 'pane' },
    pane_side_alt: { shape: 'pane' },
    pane_noside_alt: { shape: 'pane' },
    bars_post: { shape: 'bars' },
    bars_side: { shape: 'bars' },
    wall_post: { shape: 'wall' },
    wall_side: { shape: 'wall' },
    wall_inventory: { shape: 'wall' },
    carpet: { shape: 'carpet' }
  };

  let phLayer = null;
  const texCache = new Map();
  const chainCache = new Map();
  let textCache = new Map();
  let zipRef = null, MODELS = null, TEX = null;

  function placeholderPixels() {
    const px = new Uint8ClampedArray(16 * 16 * 4);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const c = ((x >> 2) + (y >> 2)) & 1;
        const p = (y * 16 + x) * 4;
        if (c) { px[p] = 192; px[p + 1] = 64; px[p + 2] = 224; }
        else { px[p] = 240; px[p + 1] = 208; px[p + 2] = 64; }
        px[p + 3] = 255;
      }
    }
    return px;
  }

  function placeholder() {
    if (phLayer == null) phLayer = global.MCTextures.addLayer(placeholderPixels());
    return { layer: phLayer, color: '#c040e0', missing: true, transparent: false };
  }

  async function decodePng(bytes) {
    let bmp;
    if (typeof createImageBitmap === 'function') {
      bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    } else {
      bmp = await new Promise((res, rej) => {
        const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); res(img); };
        img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('PNG 解码失败')); };
        img.src = url;
      });
    }
    const c = document.createElement('canvas');
    c.width = 16; c.height = 16;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.drawImage(bmp, 0, 0, 16, 16);
    if (bmp.close) { try { bmp.close(); } catch (e) { } }
    return g.getImageData(0, 0, 16, 16).data;
  }

  function avgColor(px) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 32) continue;
      r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
    }
    if (!n) return '#b040e0';
    r = Math.round(r / n); g = Math.round(g / n); b = Math.round(b / n);
    return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  }

  function mostlyTransparent(px) {
    let t = 0, n = 0;
    for (let i = 0; i < px.length; i += 4) { n++; if (px[i + 3] < 200) t++; }
    return n > 0 && t / n > 0.12;
  }

  function splitRef(ref, ns) {
    const s = String(ref || '');
    const i = s.indexOf(':');
    if (i < 0) return [ns, s];
    return [s.slice(0, i), s.slice(i + 1)];
  }

  /** 把 "#side" 这种变量引用解析成 "ns:block/xxx"，也接受直接写死的路径 */
  function texRef(textures, ns, key) {
    if (typeof key !== 'string' || !key) return null;
    let cur = key;
    let guard = 0;
    while (typeof cur === 'string' && cur.charAt(0) === '#' && guard++ < 8) {
      const k = cur.slice(1);
      if (!textures || typeof textures[k] !== 'string') return null;
      cur = textures[k];
    }
    if (typeof cur !== 'string' || !cur || cur.charAt(0) === '#') return null;
    if (cur.indexOf(':') < 0) cur = ns + ':' + cur;
    return cur;
  }

  function firstTex(textures, ns, keys) {
    for (const k of keys) {
      const r = texRef(textures, ns, k);
      if (r) return r;
    }
    for (const k of Object.keys(textures || {})) {
      const r = texRef(textures, ns, '#' + k);
      if (r) return r;
    }
    return null;
  }

  async function readText(path) {
    if (textCache.has(path)) return textCache.get(path);
    let t = null;
    try {
      const b = await zipRef.read(path);
      if (b) t = new TextDecoder('utf-8').decode(b);
    } catch (e) { }
    textCache.set(path, t);
    return t;
  }

  async function loadTex(ref) {
    const cached = texCache.get(ref);
    if (cached) return cached;
    const [tns, tpath] = splitRef(ref, 'minecraft');
    const path = TEX.get(tns + ':' + tpath);
    if (!path) {
      const ph = placeholder();
      texCache.set(ref, ph);
      return ph;
    }
    try {
      const px = await decodePng(await zipRef.read(path));
      const layer = global.MCTextures.addLayer(px);
      const r = { layer: layer, color: avgColor(px), missing: false, transparent: mostlyTransparent(px) };
      texCache.set(ref, r);
      return r;
    } catch (e) {
      const ph = placeholder();
      texCache.set(ref, ph);
      return ph;
    }
  }

  async function resolveModel(ns, ref, depth) {
    if (!ref || depth > 8) return { found: false, textures: {}, elements: null, shape: null, transparent: false, custom: false };
    const [rns, rpath] = splitRef(ref, ns);
    const key = rns + ':' + rpath;
    if (chainCache.has(key)) return chainCache.get(key);
    let out = { found: false, textures: {}, elements: null, shape: null, transparent: false, custom: false };
    const path = MODELS.get(key);
    if (path) {
      try {
        const json = JSON.parse((await readText(path)) || '{}');
        let parent = { found: false, textures: {}, elements: null, shape: null, transparent: false, custom: false };
        if (json.parent) parent = await resolveModel(rns, json.parent, depth + 1);
        out = {
          found: true,
          textures: Object.assign({}, parent.textures, json.textures || {}),
          elements: json.elements && json.elements.length ? json.elements : parent.elements,
          shape: parent.shape,
          transparent: !!(parent.transparent || json.transparent),
          custom: !!(json.elements && json.elements.length) || parent.custom
        };
      } catch (e) { out.found = false; }
    } else {
      const tmpl = TEMPLATES[String(rpath).replace(/^block\//, '').replace(/^.*\//, '')];
      if (tmpl) out = { found: true, textures: {}, elements: null, shape: tmpl.shape, transparent: !!tmpl.transparent, custom: false };
    }
    chainCache.set(key, out);
    return out;
  }

  function pickModelRef(json) {
    if (!json) return null;
    if (json.variants && typeof json.variants === 'object') {
      const keys = Object.keys(json.variants);
      if (!keys.length) return null;
      let key = keys[0];
      if (Object.prototype.hasOwnProperty.call(json.variants, '')) key = '';
      else {
        const plain = keys.find(k => k.indexOf('=') < 0);
        if (plain) key = plain;
      }
      const v = json.variants[key];
      const o = Array.isArray(v) ? v[0] : v;
      return o && o.model ? o.model : null;
    }
    if (json.multipart && Array.isArray(json.multipart)) {
      for (const part of json.multipart) {
        const ap = Array.isArray(part.apply) ? part.apply[0] : part.apply;
        if (ap && ap.model) return ap.model;
      }
    }
    return null;
  }

  async function buildBoxes(elements, textures, ns) {
    const boxes = [];
    for (const el of elements) {
      if (!el || !Array.isArray(el.from) || !Array.isArray(el.to)) continue;
      const box = {
        from: el.from.map(v => v / 16),
        to: el.to.map(v => v / 16),
        faces: {}
      };
      const faces = el.faces || {};
      for (const dir of ['north', 'south', 'east', 'west', 'up', 'down']) {
        const f = faces[dir];
        if (!f) continue;
        const ref = f.texture ? texRef(textures, ns, f.texture) : null;
        const t = ref ? await loadTex(ref) : placeholder();
        box.faces[dir] = {
          layer: t.layer,
          uv: Array.isArray(f.uv) && f.uv.length >= 4 ? f.uv.slice(0, 4) : [0, 0, 16, 16],
          rot: f.rotation || 0
        };
      }
      if (Object.keys(box.faces).length) boxes.push(box);
    }
    return boxes;
  }

  async function buildBlockDef(ns, name, id, modelRef) {
    let shape = 'cube';
    let missingModel = false;
    let elements = null;
    let textures = {};
    if (!modelRef) {
      missingModel = true;
    } else {
      const rm = await resolveModel(ns, modelRef, 0);
      if (!rm.found) missingModel = true;
      else {
        textures = rm.textures || {};
        if (rm.elements && rm.elements.length) { elements = rm.elements; shape = 'model'; }
        else shape = rm.shape || 'cube';
      }
    }

    const sideRef = firstTex(textures, ns, ['#side', '#all', '#texture', '#cross', '#particle', '#top', '#end']);
    const topRef = firstTex(textures, ns, ['#top', '#end', '#all', '#surface', '#side', '#texture', '#particle']) || sideRef;
    const side = sideRef ? await loadTex(sideRef) : placeholder();
    const top = topRef ? await loadTex(topRef) : side;

    const def = {
      id: id,
      short: id,
      name: name,
      color: side.color || '#b040e0',
      cat: '模组',
      shape: shape,
      props: PROPS[shape] || null,
      top: null,
      transparent: shape === 'cross' || !!side.transparent || !!top.transparent,
      alpha: 1,
      layer: side.layer,
      topLayer: top.layer,
      missing: missingModel || !sideRef || side.missing || top.missing
    };
    if (elements) {
      const boxes = await buildBoxes(elements, textures, ns);
      if (boxes.length) def.model = { boxes: boxes };
      else { def.shape = 'cube'; def.props = null; }
    }
    if (missingModel) def.missing = true;
    return def;
  }

  /**
   * 解析并应用一个材质包 ZIP / 模组 JAR
   * @param {Uint8Array} bytes
   * @param {string} fileName
   * @param {(msg: string) => void} [onProgress]
   */
  async function apply(bytes, fileName, onProgress) {
    const zip = global.MCZip.read(bytes);
    const names = zip.names();
    const BS = [], MODELS_ = new Map(), TEX_ = new Map();
    for (const n of names) {
      let m;
      if ((m = /^assets\/([^/]+)\/blockstates\/(.+)\.json$/.exec(n))) BS.push({ ns: m[1], name: m[2], path: n });
      else if ((m = /^assets\/([^/]+)\/models\/(.+)\.json$/.exec(n))) MODELS_.set(m[1] + ':' + m[2], n);
      else if ((m = /^assets\/([^/]+)\/textures\/(.+)\.png$/.exec(n))) TEX_.set(m[1] + ':' + m[2], n);
    }
    // 重置本次解析的缓存（图集层是追加的，不会回退）
    zipRef = zip; MODELS = MODELS_; TEX = TEX_;
    textCache = new Map();
    chainCache.clear();
    texCache.clear();

    const report = (msg) => { try { if (onProgress) onProgress(msg); } catch (e) { } };
    report('压缩包：' + (names.length) + ' 个文件（方块 ' + BS.length + ' · 模型 ' + MODELS_.size + ' · 纹理 ' + TEX_.size + '）');

    // 1) 原版方块的材质覆盖（材质包）
    let overridden = 0;
    const shorts = new Set((global.Blocks.list || []).map(d => d.short));
    for (const key of TEX_.keys()) {
      if (key.indexOf('minecraft:block/') !== 0) continue;
      const rest = key.slice('minecraft:block/'.length);
      const base = rest.replace(/^.*\//, '').replace(/\.png$/, '');
      if (!shorts.has(base) && base.indexOf('_top') < 0) continue;
      const target = global.MCTextures.resolveKey(base);
      if (!target) continue;
      try {
        const px = await decodePng(await zip.read(TEX_.get(key)));
        global.MCTextures.setPixels(target, px);
        overridden++;
      } catch (e) { }
      if (overridden >= 600) break;
    }
    report('原版方块材质覆盖：' + overridden + ' 张');

    // 2) 模组方块
    const added = [];
    const missing = [];
    const blocks = BS.filter(b => b.ns !== 'minecraft');
    for (let i = 0; i < blocks.length; i++) {
      const bs = blocks[i];
      if (i % 10 === 0 || i === blocks.length - 1) {
        report('解析方块 ' + (i + 1) + ' / ' + blocks.length + '：' + bs.ns + ':' + bs.name);
      }
      const id = bs.ns + ':' + bs.name;
      try {
        const t = await readText(bs.path);
        if (!t) { missing.push(id); continue; }
        const json = JSON.parse(t);
        const modelRef = pickModelRef(json);
        const def = await buildBlockDef(bs.ns, bs.name, id, modelRef);
        const reg = global.Blocks.add(def);
        if (reg) {
          if (reg !== def) Object.assign(reg, def);   // 重复导入时更新模型/纹理
          added.push(id);
        }
        if (def.missing) missing.push(id);
      } catch (e) {
        missing.push(id);
      }
    }
    report('注册模组方块：' + added.length + ' 个' + (missing.length ? '，缺失 ' + missing.length : ''));

    return {
      fileName: fileName,
      added: added,
      missing: missing,
      overridden: overridden,
      blockstates: BS.length,
      models: MODELS_.size,
      textures: TEX_.size
    };
  }

  global.MCResourcePack = { apply: apply };
})(typeof window !== 'undefined' ? window : globalThis);
