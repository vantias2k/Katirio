/* ================================================================
 * schem.js — 存档格式读写
 *   读：.litematic / .schem(v2,v3) / .nbt(结构方块) / .json(本工程)
 *   写：.litematic（投影模组 Litematica）/ .schem（WorldEdit）/ .nbt
 *
 * 统一中间表示 Region：
 *   { x0,y0,z0, sx,sy,sz, palette:[stateString...], data:Int32Array }
 *   索引顺序统一为 idx = (y*sz + z)*sx + x
 * ================================================================ */
(function (global) {
  'use strict';

  const NBT = global.NBT;
  const T = NBT.TAG;

  const DATA_VERSION = 3955;   // Minecraft 1.21.1
  const LITEMATIC_VERSION = 6;

  /* ---------------- 位打包（Litematica 格式） ---------------- */
  function bitsPerEntry(paletteLen) {
    let bits = 2;
    while ((1 << bits) < paletteLen) bits++;
    return bits;
  }

  function packLongs(indices, bits) {
    const count = indices.length;
    const nLongs = Math.ceil((count * bits) / 64);
    const arr = new Array(nLongs).fill(0n);
    const mask = (1n << 64n) - 1n;
    for (let i = 0; i < count; i++) {
      const v = BigInt(indices[i]);
      const start = i * bits;
      const w = (start / 64) | 0;
      const off = start % 64;
      arr[w] = (arr[w] | (v << BigInt(off))) & mask;
      if (off + bits > 64) {
        arr[w + 1] = (arr[w + 1] | (v >> BigInt(64 - off))) & mask;
      }
    }
    const out = new BigInt64Array(nLongs);
    for (let i = 0; i < nLongs; i++) out[i] = BigInt.asIntN(64, arr[i]);
    return out;
  }

  function unpackLongs(longs, bits, count) {
    const out = new Int32Array(count);
    const mask = (1n << BigInt(bits)) - 1n;
    for (let i = 0; i < count; i++) {
      const start = i * bits;
      const w = (start / 64) | 0;
      const off = start % 64;
      let v = BigInt.asUintN(64, longs[w]) >> BigInt(off);
      if (off + bits > 64) {
        v |= BigInt.asUintN(64, longs[w + 1]) << BigInt(64 - off);
      }
      out[i] = Number(v & mask);
    }
    return out;
  }

  /* ---------------- VarInt ---------------- */
  function encodeVarints(indices) {
    const out = new Uint8Array(indices.length * 2);
    let p = 0;
    for (let i = 0; i < indices.length; i++) {
      let v = indices[i] >>> 0;
      for (;;) {
        const b = v & 0x7f;
        v >>>= 7;
        if (v) out[p++] = b | 0x80;
        else { out[p++] = b; break; }
      }
    }
    return out.slice(0, p);
  }

  function decodeVarints(bytes, count) {
    const out = new Int32Array(count);
    let p = 0;
    for (let i = 0; i < count; i++) {
      let v = 0, sh = 0, b;
      do {
        b = bytes[p++];
        v |= (b & 0x7f) << sh;
        sh += 7;
      } while (b & 0x80);
      out[i] = v;
    }
    return out;
  }

  /* ---------------- 规范化：空气必须在调色板 0 号位 ---------------- */
  function normalizeRegion(region) {
    if (region.palette[0] === 'minecraft:air') return region;
    const airAt = region.palette.indexOf('minecraft:air');
    const map = new Int32Array(region.palette.length);
    const palette = ['minecraft:air'];
    if (airAt >= 0) map[airAt] = 0;
    for (let i = 0; i < region.palette.length; i++) {
      if (i === airAt) continue;
      map[i] = palette.length;
      palette.push(region.palette[i]);
    }
    const data = new Int32Array(region.data.length);
    for (let i = 0; i < data.length; i++) data[i] = map[region.data[i]];
    return { x0: region.x0, y0: region.y0, z0: region.z0, sx: region.sx, sy: region.sy, sz: region.sz, palette, data };
  }

  /* ---------------- 状态字符串 <-> NBT ---------------- */
  function stateToNbt(stateStr, props) {
    let name = stateStr, p = props;
    if (!p) {
      const lb = stateStr.indexOf('[');
      if (lb >= 0) {
        name = stateStr.slice(0, lb);
        p = {};
        const inner = stateStr.slice(lb + 1, stateStr.lastIndexOf(']'));
        for (const kv of inner.split(',')) {
          const eq = kv.indexOf('=');
          if (eq > 0) p[kv.slice(0, eq)] = kv.slice(eq + 1);
        }
      } else p = {};
    }
    const c = { Name: NBT.str(name) };
    const keys = Object.keys(p);
    if (keys.length) {
      const propsNbt = {};
      for (const k of keys) propsNbt[k] = NBT.str(p[k]);
      c.Properties = NBT.compound(propsNbt);
    }
    return NBT.compound(c);
  }

  function nbtToState(compoundTag) {
    const c = NBT.compoundOf(compoundTag);
    const name = NBT.strOf(c.Name, 'minecraft:air');
    const propsTag = c.Properties;
    if (!propsTag || propsTag.t !== T.COMPOUND) return name;
    const keys = Object.keys(propsTag.v).sort();
    if (!keys.length) return name;
    return name + '[' + keys.map(k => k + '=' + propsTag.v[k].v).join(',') + ']';
  }

  /**
   * 坐标三元组。Litematica 用 NbtUtils 写的是小写 x/y/z，
   * 而原版 NbtUtils 用的是大写 X/Y/Z，不同版本/分支读取的键名并不统一。
   * 两种键都写进去，任何一版都能读到同样的值（多出来的键会被忽略）。
   */
  function vec3iTag(x, y, z) {
    return NBT.compound({
      x: NBT.int(x), y: NBT.int(y), z: NBT.int(z),
      X: NBT.int(x), Y: NBT.int(y), Z: NBT.int(z)
    });
  }

  /* ---------------- 导出：.litematic ---------------- */
  function buildLitematic(regionIn, meta) {
    const region = normalizeRegion(regionIn);
    const sx = region.sx, sy = region.sy, sz = region.sz;
    const palette = region.palette.slice();
    const bits = bitsPerEntry(palette.length);
    const blocks = packLongs(region.data, bits);

    const paletteItems = palette.map(s => stateToNbt(s));
    const emptyList = NBT.listOf(T.COMPOUND, []);

    let totalBlocks = 0;
    for (let i = 0; i < region.data.length; i++) if (region.data[i] !== 0) totalBlocks++;

    const now = Date.now();
    const metadata = NBT.compound({
      Name: NBT.str((meta && meta.name) || '未命名建筑'),
      Author: NBT.str((meta && meta.author) || 'Katirio'),
      Description: NBT.str((meta && meta.description) || ''),
      EnclosingSize: vec3iTag(sx, sy, sz),
      RegionCount: NBT.int(1),
      TotalBlocks: NBT.long(BigInt(totalBlocks)),
      TotalVolume: NBT.long(BigInt(sx * sy * sz)),
      TimeCreated: NBT.long(BigInt(now)),
      TimeModified: NBT.long(BigInt(now))
    });

    const regionTag = NBT.compound({
      Position: vec3iTag(0, 0, 0),
      Size: vec3iTag(sx, sy, sz),
      BlockStatePalette: NBT.listOf(T.COMPOUND, paletteItems),
      BlockStates: NBT.longArray(blocks),
      TileEntities: emptyList,
      Entities: emptyList,
      PendingBlockTicks: NBT.listOf(T.COMPOUND, []),
      PendingFluidTicks: NBT.listOf(T.COMPOUND, [])
    });

    const root = NBT.compound({
      Version: NBT.int(LITEMATIC_VERSION),
      SubVersion: NBT.int(1),
      MinecraftDataVersion: NBT.int((meta && meta.dataVersion) || DATA_VERSION),
      Metadata: metadata,
      Regions: NBT.compound({ Main: regionTag })
    });

    return NBT.serialize(root, '');
  }

  /* ---------------- 导出：.schem (Sponge v2) ---------------- */
  function buildSchem(regionIn, meta) {
    const region = normalizeRegion(regionIn);
    const { sx, sy, sz } = region;
    const paletteObj = {};
    for (let i = 0; i < region.palette.length; i++) paletteObj[region.palette[i]] = NBT.int(i);

    const blockData = encodeVarints(region.data);

    const metaCompound = {
      Name: NBT.str((meta && meta.name) || '未命名建筑'),
      Author: NBT.str((meta && meta.author) || 'Katirio')
    };
    if (meta && meta.description) metaCompound.Description = NBT.str(meta.description);

    const root = NBT.compound({
      Version: NBT.int(2),
      DataVersion: NBT.int((meta && meta.dataVersion) || DATA_VERSION),
      Metadata: NBT.compound(metaCompound),
      Width: NBT.short(sx),
      Height: NBT.short(sy),
      Length: NBT.short(sz),
      Offset: NBT.intArray([0, 0, 0]),
      PaletteMax: NBT.int(region.palette.length),
      Palette: NBT.compound(paletteObj),
      BlockData: NBT.bytes(blockData),
      BlockEntities: NBT.listOf(T.COMPOUND, [])
    });

    return NBT.serialize(root, 'Schematic');
  }

  /* ---------------- 导出：.nbt（结构方块） ---------------- */
  function buildStructure(regionIn, meta) {
    const region = normalizeRegion(regionIn);
    const { sx, sy, sz } = region;
    const paletteItems = region.palette.map(s => stateToNbt(s));
    const blocksList = [];
    let p = 0;
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        for (let x = 0; x < sx; x++) {
          const idx = region.data[p++];
          if (idx === 0) continue;
          blocksList.push(NBT.compound({
            pos: NBT.listOf(T.INT, [NBT.int(x), NBT.int(y), NBT.int(z)]),
            state: NBT.int(idx)
          }));
        }
      }
    }
    const root = NBT.compound({
      DataVersion: NBT.int((meta && meta.dataVersion) || DATA_VERSION),
      size: NBT.listOf(T.INT, [NBT.int(sx), NBT.int(sy), NBT.int(sz)]),
      palette: NBT.listOf(T.COMPOUND, paletteItems),
      blocks: NBT.listOf(T.COMPOUND, blocksList),
      entities: NBT.listOf(T.COMPOUND, [])
    });
    return NBT.serialize(root, '');
  }

  /* ---------------- 旧版 .schematic（数字 ID） ---------------- */
  function readLegacySchematic(root) {
    const W = (root.Width && root.Width.v) | 0;
    const H = (root.Height && root.Height.v) | 0;
    const L = (root.Length && root.Length.v) | 0;
    const blocks = root.Blocks && root.Blocks.v;
    if (!W || !H || !L || !blocks) throw new Error('旧版 schematic 缺少尺寸或方块数据');
    const dataArr = root.Data && root.Data.v;
    const add = root.AddBlocks && root.AddBlocks.v;            // 高位 4 位（高半字节）
    const addShort = root.Add && root.Add.v;                   // 新一点的 WorldEdit 用 short
    const n = W * H * L;
    const palette = ['minecraft:air'];
    const pmap = new Map([['minecraft:air', 0]]);
    const out = new Int32Array(n);
    let skipped = 0;

    for (let i = 0; i < n; i++) {
      let id = blocks[i] || 0;
      if (addShort) id |= ((addShort[i] & 0x0f) << 8);
      else if (add) {
        const b = add[i >> 1] || 0;
        id |= (((i & 1) ? (b & 0x0f) : (b >> 4)) & 0x0f) << 8;
      }
      if (id === 0) continue;
      const meta = dataArr ? (dataArr[i] & 15) : 0;
      const s = global.LegacySchem.idToState(id, meta);
      if (!s) { skipped++; continue; }
      let pi = pmap.get(s);
      if (pi === undefined) {
        pi = palette.length;
        palette.push(s);
        pmap.set(s, pi);
      }
      out[i] = pi;
    }

    // 旧格式把门的朝向放在下半格，上半格只有「上半 / 铰链」信息；
    // 这里给上半格补上和下半格一致的朝向，免得整扇门反了
    for (let y = 1; y < H; y++) {
      for (let z = 0; z < L; z++) {
        for (let x = 0; x < W; x++) {
          const i = (y * L + z) * W + x;
          if (!out[i]) continue;
          const s = palette[out[i]];
          if (!/_door\[/.test(s) || s.indexOf('half=upper') < 0) continue;
          const below = out[(y - 1) * L * W + z * W + x];
          if (!below) continue;
          const sb = palette[below];
          const m = /^minecraft:(\w+_door)\[facing=(\w+),/.exec(sb);
          if (m && s.indexOf('minecraft:' + m[1]) === 0) {
            palette[out[i]] = s.replace(/facing=\w+/, 'facing=' + m[2]);
          }
        }
      }
    }

    return {
      x0: 0, y0: 0, z0: 0, sx: W, sy: H, sz: L, palette, data: out,
      meta: { name: '', author: '', description: '', format: 'schematic（旧版）', skipped: skipped }
    };
  }

  /** 导出旧版 .schematic，返回 { bytes, skipped, skippedNames } */
  function buildLegacySchematic(regionIn, meta) {
    const region = normalizeRegion(regionIn);
    const W = region.sx, H = region.sy, L = region.sz;
    const n = W * H * L;
    const blocks = new Uint8Array(n);
    const data = new Uint8Array(n);
    const skippedNames = new Map();
    let skipped = 0;

    for (let i = 0; i < n; i++) {
      const pi = region.data[i];
      if (pi === 0) continue;
      const state = region.palette[pi];
      const m = global.LegacySchem.stateToId(state);
      if (!m) {
        skipped++;
        const nm = state.split('[')[0].replace('minecraft:', '');
        skippedNames.set(nm, (skippedNames.get(nm) || 0) + 1);
        continue;
      }
      blocks[i] = m[0] & 0xff;
      data[i] = m[1] & 0x0f;
    }

    const root = NBT.compound({
      Height: NBT.short(H),
      Length: NBT.short(L),
      Width: NBT.short(W),
      Materials: NBT.str('Alpha'),
      Entities: NBT.listOf(T.COMPOUND, []),
      TileEntities: NBT.listOf(T.COMPOUND, []),
      Blocks: NBT.bytes(blocks),
      Data: NBT.bytes(data)
    });
    return {
      bytes: NBT.serialize(root, 'Schematic'),
      skipped: skipped,
      skippedNames: skippedNames
    };
  }

  /* ---------------- 读取 ---------------- */
  function emptyPaletteFirst(palette) {
    const idx = palette.indexOf('minecraft:air');
    if (idx === 0) return { palette, remap: null };
    const remap = new Int32Array(palette.length);
    const out = ['minecraft:air'];
    for (let i = 0; i < palette.length; i++) {
      if (palette[i] === 'minecraft:air') { remap[i] = 0; continue; }
      remap[i] = out.length;
      out.push(palette[i]);
    }
    return { palette: out, remap };
  }

  /** 把若干 region 合并成一个整体体积 */
  function mergeRegions(regions) {
    if (!regions.length) throw new Error('文件中没有可用的方块数据');
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const r of regions) {
      x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); z0 = Math.min(z0, r.z);
      x1 = Math.max(x1, r.x + r.sx - 1);
      y1 = Math.max(y1, r.y + r.sy - 1);
      z1 = Math.max(z1, r.z + r.sz - 1);
    }
    const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1;
    const palette = ['minecraft:air'];
    const paletteIdx = new Map([['minecraft:air', 0]]);
    const data = new Int32Array(sx * sy * sz);

    for (const r of regions) {
      const { palette: rp, remap } = emptyPaletteFirst(r.palette);
      const localMap = new Int32Array(r.palette.length);
      // 先把全局 palette 建好
      for (let i = 0; i < r.palette.length; i++) {
        const mapped = remap ? remap[i] : i;
        const state = rp[mapped];
        let gi = paletteIdx.get(state);
        if (gi === undefined) {
          gi = palette.length;
          palette.push(state);
          paletteIdx.set(state, gi);
        }
        localMap[mapped] = gi;
      }
      let p = 0;
      const ox = r.x - x0, oy = r.y - y0, oz = r.z - z0;
      for (let y = 0; y < r.sy; y++) {
        for (let z = 0; z < r.sz; z++) {
          for (let x = 0; x < r.sx; x++) {
            const li = r.data[p++];
            const mapped = remap ? remap[li] : li;
            if (mapped === 0) continue;
            const gi = localMap[mapped];
            if (gi === 0) continue;
            const tx = ox + x, ty = oy + y, tz = oz + z;
            data[(ty * sz + tz) * sx + tx] = gi;
          }
        }
      }
    }
    return { x0, y0, z0, sx, sy, sz, palette, data };
  }

  function readVec3(tag) {
    const c = NBT.compoundOf(tag);
    const pick = (lo, up) => (c[lo] !== undefined ? NBT.numOf(c[lo], 0) : NBT.numOf(c[up], 0));
    return { x: pick('x', 'X'), y: pick('y', 'Y'), z: pick('z', 'Z') };
  }

  function readLitematic(rootTag) {
    const regionsTag = NBT.compoundOf(rootTag.Regions);
    const parts = [];
    for (const name of Object.keys(regionsTag)) {
      const r = NBT.compoundOf(regionsTag[name]);
      const pos = readVec3(r.Position);
      const size = readVec3(r.Size);
      const px = pos.x, py = pos.y, pz = pos.z;
      const rawSx = size.x, rawSy = size.y, rawSz = size.z;
      const sx = Math.abs(rawSx), sy = Math.abs(rawSy), sz = Math.abs(rawSz);
      if (!sx || !sy || !sz) continue;
      // 负尺寸表示从 position 向负方向延伸
      const ox = rawSx < 0 ? px + rawSx + 1 : px;
      const oy = rawSy < 0 ? py + rawSy + 1 : py;
      const oz = rawSz < 0 ? pz + rawSz + 1 : pz;

      const paletteItems = NBT.listItems(r.BlockStatePalette);
      const palette = paletteItems.map(t => nbtToState(t));
      if (!palette.length) continue;
      const blockStatesTag = r.BlockStates;
      if (!blockStatesTag || blockStatesTag.t !== T.LONG_ARRAY) continue;
      const bits = bitsPerEntry(palette.length);
      const count = sx * sy * sz;
      const data = unpackLongs(blockStatesTag.v, bits, count);
      parts.push({ x: ox, y: oy, z: oz, sx, sy, sz, palette, data });
    }
    const merged = mergeRegions(parts);
    const md = NBT.compoundOf(rootTag.Metadata);
    merged.meta = {
      name: NBT.strOf(md.Name, ''),
      author: NBT.strOf(md.Author, ''),
      description: NBT.strOf(md.Description, ''),
      format: 'litematic'
    };
    return merged;
  }

  function readSchem(rootTag) {
    let width, height, length, paletteTag, dataTag;

    if (rootTag.Blocks) {
      // v3
      const b = NBT.compoundOf(rootTag.Blocks);
      width = NBT.numOf(rootTag.Width, 0);
      height = NBT.numOf(rootTag.Height, 0);
      length = NBT.numOf(rootTag.Length, 0);
      paletteTag = b.Palette;
      dataTag = b.Data;
    } else {
      width = NBT.numOf(rootTag.Width, 0);
      height = NBT.numOf(rootTag.Height, 0);
      length = NBT.numOf(rootTag.Length, 0);
      paletteTag = rootTag.Palette;
      dataTag = rootTag.BlockData;
    }
    if (!width || !height || !length) throw new Error('schem 尺寸无效');
    const pal = NBT.compoundOf(paletteTag);
    const maxIdx = Math.max(...Object.values(pal).map(t => NBT.numOf(t, 0)));
    const palette = new Array(maxIdx + 1).fill('minecraft:air');
    for (const k of Object.keys(pal)) palette[NBT.numOf(pal[k], 0)] = k;
    const count = width * height * length;
    if (!dataTag || dataTag.t !== T.BYTE_ARRAY) throw new Error('schem 缺少 BlockData');
    const data = decodeVarints(dataTag.v, count);
    const merged = mergeRegions([{ x: 0, y: 0, z: 0, sx: width, sy: height, sz: length, palette, data }]);
    const md = NBT.compoundOf(rootTag.Metadata);
    merged.meta = {
      name: NBT.strOf(md.Name, ''),
      author: NBT.strOf(md.Author, ''),
      description: NBT.strOf(md.Description, ''),
      format: 'schem'
    };
    return merged;
  }

  function readStructure(rootTag) {
    const sizeTag = NBT.listItems(rootTag.size);
    if (sizeTag.length < 3) throw new Error('结构文件缺少 size');
    const sx = NBT.numOf(sizeTag[0], 0), sy = NBT.numOf(sizeTag[1], 0), sz = NBT.numOf(sizeTag[2], 0);
    if (!sx || !sy || !sz) throw new Error('结构尺寸无效');
    const palette = NBT.listItems(rootTag.palette).map(t => nbtToState(t));
    const data = new Int32Array(sx * sy * sz);
    for (const bTag of NBT.listItems(rootTag.blocks)) {
      const b = NBT.compoundOf(bTag);
      const pos = NBT.listItems(b.pos);
      if (pos.length < 3) continue;
      const x = NBT.numOf(pos[0], 0), y = NBT.numOf(pos[1], 0), z = NBT.numOf(pos[2], 0);
      const st = NBT.numOf(b.state, 0);
      if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) continue;
      data[(y * sz + z) * sx + x] = st;
    }
    const merged = mergeRegions([{ x: 0, y: 0, z: 0, sx, sy, sz, palette, data }]);
    merged.meta = { name: '', author: '', description: '', format: 'nbt' };
    return merged;
  }

  /** 解析任意建筑文件，返回统一 Region */
  async function parseAny(fileName, bytes) {
    const name = (fileName || '').toLowerCase();

    // 本工程 / 模板 JSON
    if (name.endsWith('.json') || (bytes[0] === 0x7b /* { */)) {
      const text = new TextDecoder('utf-8').decode(bytes);
      const obj = JSON.parse(text);
      return fromJson(obj);
    }

    const raw = await NBT.gunzip(bytes);
    const parsed = NBT.deserialize(raw);
    const root = parsed.tag.v;

    if (root.Regions) return readLitematic(root);
    if (root.Blocks && root.Blocks.t === T.BYTE_ARRAY && (root.Width || root.width)) {
      return readLegacySchematic(root);
    }
    if (root.Blocks) return readSchem(root);
    if (root.Palette || root.BlockData) return readSchem(root);
    if (root.palette && root.blocks) return readStructure(root);
    throw new Error('无法识别的文件格式');
  }

  function fromJson(obj) {
    if (obj && obj.format === 'mcb-project') {
      const size = obj.size || { x: 0, y: 0, z: 0 };
      const sx = size.x, sy = size.y, sz = size.z;
      const org = obj.origin || { x: 0, y: 0, z: 0 };
      const data = new Int32Array(sx * sy * sz);
      for (const b of obj.blocks) data[(b[1] * sz + b[2]) * sx + b[0]] = b[3];
      return {
        x0: org.x || 0, y0: org.y || 0, z0: org.z || 0,
        sx: sx, sy: sy, sz: sz, palette: obj.palette, data,
        meta: { name: obj.name || '', format: 'project' }
      };
    }
    if (obj && obj.format === 'mcb-template') {
      const sx = obj.size.x, sy = obj.size.y, sz = obj.size.z;
      const data = new Int32Array(sx * sy * sz);
      for (const b of obj.blocks) data[(b[1] * sz + b[2]) * sx + b[0]] = b[3];
      return { x0: 0, y0: 0, z0: 0, sx, sy, sz, palette: obj.palette, data, meta: { name: obj.name || '', format: 'template' } };
    }
    // 纯方块数组格式（兼容手工数据）
    if (obj && obj.blocks && obj.palette) {
      const size = obj.size || { x: 0, y: 0, z: 0 };
      const sx = size.x, sy = size.y, sz = size.z;
      const data = new Int32Array(sx * sy * sz);
      for (const b of obj.blocks) data[(b[1] * sz + b[2]) * sx + b[0]] = b[3];
      return { x0: 0, y0: 0, z0: 0, sx, sy, sz, palette: obj.palette, data, meta: { name: obj.name || '', format: 'json' } };
    }
    throw new Error('不是可识别的建筑数据');
  }

  /* ---------------- 工程 JSON ---------------- */
  function projectToJson(regionIn, name) {
    const region = normalizeRegion(regionIn);
    const blocks = [];
    let p = 0;
    for (let y = 0; y < region.sy; y++) {
      for (let z = 0; z < region.sz; z++) {
        for (let x = 0; x < region.sx; x++) {
          const idx = region.data[p++];
          if (idx === 0) continue;
          blocks.push([x, y, z, idx]);
        }
      }
    }
    return JSON.stringify({
      format: 'mcb-project',
      version: 1,
      name: name || '未命名建筑',
      origin: { x: region.x0, y: region.y0, z: region.z0 },
      size: { x: region.sx, y: region.sy, z: region.sz },
      palette: region.palette,
      blocks
    });
  }

  const Schem = {
    DATA_VERSION,
    bitsPerEntry,
    packLongs,
    unpackLongs,
    encodeVarints,
    decodeVarints,
    buildLitematic,
    buildSchem,
    buildStructure,
    buildLegacySchematic,
    readLegacySchematic,
    parseAny,
    projectToJson,
    fromJson,
    mergeRegions
  };

  global.Schem = Schem;
  if (typeof module !== 'undefined' && module.exports) module.exports = Schem;
})(typeof window !== 'undefined' ? window : globalThis);
