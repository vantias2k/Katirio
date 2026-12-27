/* ================================================================
 * legacy.js — 旧版 .schematic（MCEdit/WorldEdit 数字 ID）映射
 *
 * 旧格式用 "数字 ID + 数据值"（如 17:4 = 橡木原木·X轴）表示方块，
 * 这些数字在 MC 1.13 之后废弃了。这里只映射常见建筑方块：
 * 映射不了的方块（深板岩、樱花、凝灰岩等现代方块）会被跳过，
 * 由调用方统计数量并提示。
 * ================================================================ */
(function (global) {
  'use strict';

  const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
    'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
  const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'];

  const STAIR_FACING = ['east', 'west', 'south', 'north'];   // 旧数据值 0..3
  const GATE_FACING = ['south', 'west', 'north', 'east'];
  const TRAP_FACING = ['south', 'north', 'east', 'west'];
  const DOOR_FACING = ['east', 'south', 'west', 'north'];
  const LADDER_FACING = { 2: 'north', 3: 'south', 4: 'west', 5: 'east' };

  function st(name, props) {
    const keys = props ? Object.keys(props).filter(k => props[k] !== undefined) : [];
    if (!keys.length) return 'minecraft:' + name;
    return 'minecraft:' + name + '[' + keys.map(k => k + '=' + props[k]).join(',') + ']';
  }

  function parse(stateStr) {
    const lb = stateStr.indexOf('[');
    if (lb < 0) return { name: stateStr.replace(/^minecraft:/, ''), props: {} };
    const name = stateStr.slice(0, lb).replace(/^minecraft:/, '');
    const props = {};
    const inner = stateStr.slice(lb + 1, stateStr.lastIndexOf(']'));
    for (const kv of inner.split(',')) {
      const eq = kv.indexOf('=');
      if (eq > 0) props[kv.slice(0, eq)] = kv.slice(eq + 1);
    }
    return { name, props };
  }

  /* ---------------- 表 ---------------- */
  const STAIRS = {
    53: 'oak', 67: 'cobblestone', 108: 'brick', 109: 'stone_brick', 114: 'nether_brick',
    128: 'sandstone', 134: 'spruce', 135: 'birch', 136: 'jungle', 156: 'quartz',
    163: 'acacia', 164: 'dark_oak', 180: 'red_sandstone', 203: 'purpur'
  };
  const FENCES = { 85: 'oak', 188: 'spruce', 189: 'birch', 190: 'jungle', 191: 'acacia', 192: 'dark_oak' };
  const GATES = { 107: 'oak', 183: 'spruce', 184: 'birch', 185: 'jungle', 186: 'acacia', 187: 'dark_oak' };
  const DOORS = { 64: 'oak', 193: 'spruce', 194: 'birch', 195: 'jungle', 196: 'acacia', 197: 'dark_oak' };
  const STONE_SLAB_NAMES = ['stone_slab', 'sandstone_slab', 'petrified_oak_slab', 'cobblestone_slab',
    'brick_slab', 'stone_brick_slab', 'nether_brick_slab', 'quartz_slab'];

  const REV_STAIRS = {}, REV_FENCES = {}, REV_GATES = {}, REV_DOORS = {};
  for (const k in STAIRS) REV_STAIRS[STAIRS[k]] = +k;
  for (const k in FENCES) REV_FENCES[FENCES[k]] = +k;
  for (const k in GATES) REV_GATES[GATES[k]] = +k;
  for (const k in DOORS) REV_DOORS[DOORS[k]] = +k;

  /* ---------------- 旧 ID → 现代状态 ---------------- */
  function idToState(id, meta) {
    meta = meta & 15;

    if (STAIRS[id] !== undefined) {
      return st(STAIRS[id] + '_stairs', {
        facing: STAIR_FACING[meta & 3],
        half: (meta & 4) ? 'top' : 'bottom'
      });
    }
    if (FENCES[id] !== undefined) return st(FENCES[id] + '_fence', {});
    if (GATES[id] !== undefined) {
      return st(GATES[id] + '_fence_gate', {
        facing: GATE_FACING[meta & 3],
        open: (meta & 4) ? 'true' : 'false',
        in_wall: (meta & 8) ? 'true' : 'false'
      });
    }
    if (DOORS[id] !== undefined) {
      const upper = (meta & 8) !== 0;
      return st(DOORS[id] + '_door', {
        facing: DOOR_FACING[meta & 3],
        half: upper ? 'upper' : 'lower',
        hinge: 'left',
        open: (meta & 4) ? 'true' : 'false'
      });
    }

    switch (id) {
      case 0: return null;
      case 1: {
        const n = ['stone', 'granite', 'polished_granite', 'diorite', 'polished_diorite', 'andesite', 'polished_andesite'];
        return 'minecraft:' + (n[meta & 7] || 'stone');
      }
      case 2: return 'minecraft:grass_block';
      case 3: return meta === 1 ? 'minecraft:coarse_dirt' : meta === 2 ? 'minecraft:podzol' : 'minecraft:dirt';
      case 4: return 'minecraft:cobblestone';
      case 5: return WOODS[meta & 7] !== undefined ? 'minecraft:' + WOODS[meta & 7] + '_planks' : null;
      case 7: return 'minecraft:bedrock';
      case 12: return meta === 1 ? 'minecraft:red_sand' : 'minecraft:sand';
      case 13: return 'minecraft:gravel';
      case 14: return 'minecraft:gold_ore';
      case 15: return 'minecraft:iron_ore';
      case 16: return 'minecraft:coal_ore';
      case 17: {
        const sp = WOODS[meta & 3];
        if (sp === undefined) return null;
        const axis = (meta & 4) ? 'x' : (meta & 8) ? 'z' : 'y';
        return st(sp + '_log', { axis });
      }
      case 18: {
        const sp = WOODS[meta & 3];
        return sp === undefined ? null : st(sp + '_leaves', {});
      }
      case 19: return meta === 1 ? 'minecraft:wet_sponge' : 'minecraft:sponge';
      case 20: return 'minecraft:glass';
      case 24: return 'minecraft:' + (['sandstone', 'chiseled_sandstone', 'cut_sandstone'][meta & 3] || 'sandstone');
      case 31: return 'minecraft:short_grass';
      case 32: return 'minecraft:dead_bush';
      case 35: return st(COLORS[meta] + '_wool', {});
      case 37: return 'minecraft:dandelion';
      case 38: {
        const f = ['poppy', 'blue_orchid', 'allium', 'azure_bluet', 'red_tulip', 'orange_tulip',
          'white_tulip', 'pink_tulip', 'oxeye_daisy'];
        return 'minecraft:' + (f[meta] || 'poppy');
      }
      case 39: return 'minecraft:brown_mushroom';
      case 40: return 'minecraft:red_mushroom';
      case 41: return 'minecraft:gold_block';
      case 42: return 'minecraft:iron_block';
      case 43: return st(STONE_SLAB_NAMES[meta & 7] || 'stone_slab', { type: 'double' });
      case 44: return st(STONE_SLAB_NAMES[meta & 7] || 'stone_slab', { type: (meta & 8) ? 'top' : 'bottom' });
      case 45: return 'minecraft:bricks';
      case 47: return 'minecraft:bookshelf';
      case 48: return 'minecraft:mossy_cobblestone';
      case 49: return 'minecraft:obsidian';
      case 54: return 'minecraft:chest';
      case 57: return 'minecraft:diamond_block';
      case 58: return 'minecraft:crafting_table';
      case 61: case 62: return 'minecraft:furnace';
      case 65: return LADDER_FACING[meta] ? st('ladder', { facing: LADDER_FACING[meta] }) : 'minecraft:ladder';
      case 78: return 'minecraft:snow';
      case 79: return 'minecraft:ice';
      case 80: return 'minecraft:snow_block';
      case 81: return 'minecraft:cactus';
      case 82: return 'minecraft:clay';
      case 83: return 'minecraft:sugar_cane';
      case 87: return 'minecraft:netherrack';
      case 88: return 'minecraft:soul_sand';
      case 89: return 'minecraft:glowstone';
      case 95: return st(COLORS[meta] + '_stained_glass', {});
      case 96: {
        return st('oak_trapdoor', {
          facing: TRAP_FACING[meta & 3],
          half: (meta & 8) ? 'top' : 'bottom',
          open: (meta & 4) ? 'true' : 'false'
        });
      }
      case 98: {
        const b = ['stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks'];
        return 'minecraft:' + (b[meta & 3] || 'stone_bricks');
      }
      case 101: return 'minecraft:iron_bars';
      case 102: return 'minecraft:glass_pane';
      case 112: return 'minecraft:nether_bricks';
      case 121: return 'minecraft:end_stone';
      case 123: return 'minecraft:redstone_lamp';
      case 125: {
        const sp = WOODS[meta & 7];
        return sp === undefined ? null : st(sp + '_slab', { type: 'double' });
      }
      case 126: {
        const sp = WOODS[meta & 7];
        return sp === undefined ? null : st(sp + '_slab', { type: (meta & 8) ? 'top' : 'bottom' });
      }
      case 133: return 'minecraft:emerald_block';
      case 152: return 'minecraft:redstone_block';
      case 155: {
        const q = ['quartz_block', 'chiseled_quartz_block', 'quartz_pillar', 'smooth_quartz'];
        return 'minecraft:' + (q[meta & 3] || 'quartz_block');
      }
      case 159: return st(COLORS[meta] + '_terracotta', {});
      case 160: return st(COLORS[meta] + '_stained_glass_pane', {});
      case 165: return 'minecraft:slime_block';
      case 168: {
        const p = ['prismarine', 'prismarine_bricks', 'dark_prismarine'];
        return 'minecraft:' + (p[meta & 3] || 'prismarine');
      }
      case 169: return 'minecraft:sea_lantern';
      case 170: return st('hay_block', { axis: (meta & 4) ? 'x' : (meta & 8) ? 'z' : 'y' });
      case 171: return st(COLORS[meta] + '_carpet', {});
      case 172: return 'minecraft:terracotta';
      case 173: return 'minecraft:coal_block';
      case 174: return 'minecraft:packed_ice';
      case 179: return 'minecraft:' + (['red_sandstone', 'chiseled_red_sandstone', 'cut_red_sandstone'][meta & 3] || 'red_sandstone');
      case 181: return st('red_sandstone_slab', { type: 'double' });
      case 182: return st('red_sandstone_slab', { type: (meta & 8) ? 'top' : 'bottom' });
      case 201: return 'minecraft:purpur_block';
      case 202: return st('purpur_pillar', { axis: (meta & 4) ? 'x' : (meta & 8) ? 'z' : 'y' });
      case 204: return st('purpur_slab', { type: 'double' });
      case 205: return st('purpur_slab', { type: (meta & 8) ? 'top' : 'bottom' });
      case 206: return 'minecraft:end_stone_bricks';
      case 213: return 'minecraft:magma_block';
      case 215: return 'minecraft:red_nether_bricks';
      case 216: return st('bone_block', { axis: (meta & 4) ? 'x' : (meta & 8) ? 'z' : 'y' });
      case 251: return st(COLORS[meta] + '_concrete', {});
      case 252: return st(COLORS[meta] + '_concrete_powder', {});
      default: return null;
    }
  }

  /* ---------------- 现代状态 → 旧 ID:数据 ---------------- */
  function colorIndex(color) {
    const i = COLORS.indexOf(color);
    return i < 0 ? -1 : i;
  }

  function stateToId(stateStr) {
    const { name, props } = parse(stateStr);

    // 台阶
    if (/_slab$/.test(name)) {
      const base = name.slice(0, -5);
      const type = props.type || 'bottom';
      const top = type === 'top' ? 8 : 0;
      const dbl = type === 'double';
      const wi = WOODS.indexOf(base);
      if (wi >= 0) return [dbl ? 125 : 126, wi + top];
      const si = STONE_SLAB_NAMES.indexOf(name);
      if (si >= 0) return [dbl ? 43 : 44, si + top];
      if (base === 'red_sandstone') return [dbl ? 181 : 182, top];
      if (base === 'purpur') return [dbl ? 204 : 205, top];
      return null;
    }

    // 楼梯
    if (/_stairs$/.test(name)) {
      const base = name.slice(0, -7);
      const id = REV_STAIRS[base];
      if (id === undefined) return null;
      const fi = STAIR_FACING.indexOf(props.facing || 'east');
      return [id, (fi < 0 ? 0 : fi) + (props.half === 'top' ? 4 : 0)];
    }

    // 栅栏 / 栅栏门 / 门 / 活板门
    if (/_fence_gate$/.test(name)) {
      const id = REV_GATES[name.slice(0, -10)];
      if (id === undefined) return null;
      const fi = GATE_FACING.indexOf(props.facing || 'south');
      return [id, (fi < 0 ? 0 : fi) + (props.open === 'true' ? 4 : 0)];
    }
    if (/_fence$/.test(name)) {
      const id = REV_FENCES[name.slice(0, -6)];
      return id === undefined ? null : [id, 0];
    }
    if (/_door$/.test(name)) {
      const id = REV_DOORS[name.slice(0, -5)];
      if (id === undefined) return null;
      const fi = DOOR_FACING.indexOf(props.facing || 'east');
      return [id, (fi < 0 ? 0 : fi) + (props.open === 'true' ? 4 : 0) + (props.half === 'upper' ? 8 : 0)];
    }
    if (name === 'oak_trapdoor') {
      const fi = TRAP_FACING.indexOf(props.facing || 'south');
      return [96, (fi < 0 ? 0 : fi) + (props.open === 'true' ? 4 : 0) + (props.half === 'top' ? 8 : 0)];
    }

    // 原木 / 树叶 / 木板
    if (/_log$/.test(name)) {
      const sp = WOODS.indexOf(name.slice(0, -4));
      if (sp < 0) return null;
      const axis = props.axis || 'y';
      return [17, sp + (axis === 'x' ? 4 : axis === 'z' ? 8 : 0)];
    }
    if (/_leaves$/.test(name)) {
      const sp = WOODS.indexOf(name.slice(0, -7));
      return sp < 0 ? null : [18, sp];
    }
    if (/_planks$/.test(name)) {
      const sp = WOODS.indexOf(name.slice(0, -7));
      return sp < 0 ? null : [5, sp];
    }

    // 染色族
    if (/_wool$/.test(name)) {
      const c = colorIndex(name.slice(0, -5));
      return c < 0 ? null : [35, c];
    }
    if (/_stained_glass_pane$/.test(name)) {
      const c = colorIndex(name.slice(0, -18));
      return c < 0 ? null : [160, c];
    }
    if (/_stained_glass$/.test(name)) {
      const c = colorIndex(name.slice(0, -14));
      return c < 0 ? null : [95, c];
    }
    if (/_terracotta$/.test(name) && name !== 'terracotta') {
      const c = colorIndex(name.slice(0, -11));
      return c < 0 ? null : [159, c];
    }
    if (/_concrete_powder$/.test(name)) {
      const c = colorIndex(name.slice(0, -16));
      return c < 0 ? null : [252, c];
    }
    if (/_concrete$/.test(name)) {
      const c = colorIndex(name.slice(0, -9));
      return c < 0 ? null : [251, c];
    }
    if (/_carpet$/.test(name)) {
      const c = colorIndex(name.slice(0, -7));
      return c < 0 ? null : [171, c];
    }

    // 单一项
    switch (name) {
      case 'stone': return [1, 0];
      case 'granite': return [1, 1];
      case 'polished_granite': return [1, 2];
      case 'diorite': return [1, 3];
      case 'polished_diorite': return [1, 4];
      case 'andesite': return [1, 5];
      case 'polished_andesite': return [1, 6];
      case 'grass_block': return [2, 0];
      case 'dirt': return [3, 0];
      case 'coarse_dirt': return [3, 1];
      case 'podzol': return [3, 2];
      case 'cobblestone': return [4, 0];
      case 'bedrock': return [7, 0];
      case 'sand': return [12, 0];
      case 'red_sand': return [12, 1];
      case 'gravel': return [13, 0];
      case 'gold_ore': return [14, 0];
      case 'iron_ore': return [15, 0];
      case 'coal_ore': return [16, 0];
      case 'sponge': return [19, 0];
      case 'wet_sponge': return [19, 1];
      case 'glass': return [20, 0];
      case 'sandstone': return [24, 0];
      case 'chiseled_sandstone': return [24, 1];
      case 'cut_sandstone': return [24, 2];
      case 'short_grass': return [31, 0];
      case 'dead_bush': return [32, 0];
      case 'dandelion': return [37, 0];
      case 'poppy': return [38, 0];
      case 'blue_orchid': return [38, 1];
      case 'allium': return [38, 2];
      case 'azure_bluet': return [38, 3];
      case 'red_tulip': return [38, 4];
      case 'orange_tulip': return [38, 5];
      case 'white_tulip': return [38, 6];
      case 'pink_tulip': return [38, 7];
      case 'oxeye_daisy': return [38, 8];
      case 'brown_mushroom': return [39, 0];
      case 'red_mushroom': return [40, 0];
      case 'gold_block': return [41, 0];
      case 'iron_block': return [42, 0];
      case 'bricks': return [45, 0];
      case 'bookshelf': return [47, 0];
      case 'mossy_cobblestone': return [48, 0];
      case 'obsidian': return [49, 0];
      case 'chest': return [54, 0];
      case 'diamond_block': return [57, 0];
      case 'crafting_table': return [58, 0];
      case 'furnace': return [61, 0];
      case 'ladder': {
        let meta = 2;
        for (const k in LADDER_FACING) if (LADDER_FACING[k] === (props.facing || 'north')) meta = +k;
        return [65, meta];
      }
      case 'snow': return [78, 0];
      case 'ice': return [79, 0];
      case 'snow_block': return [80, 0];
      case 'cactus': return [81, 0];
      case 'clay': return [82, 0];
      case 'sugar_cane': return [83, 0];
      case 'netherrack': return [87, 0];
      case 'soul_sand': return [88, 0];
      case 'glowstone': return [89, 0];
      case 'stone_bricks': return [98, 0];
      case 'mossy_stone_bricks': return [98, 1];
      case 'cracked_stone_bricks': return [98, 2];
      case 'chiseled_stone_bricks': return [98, 3];
      case 'iron_bars': return [101, 0];
      case 'glass_pane': return [102, 0];
      case 'nether_bricks': return [112, 0];
      case 'end_stone': return [121, 0];
      case 'redstone_lamp': return [123, 0];
      case 'emerald_block': return [133, 0];
      case 'redstone_block': return [152, 0];
      case 'quartz_block': return [155, 0];
      case 'chiseled_quartz_block': return [155, 1];
      case 'quartz_pillar': return [155, 2];
      case 'smooth_quartz': return [155, 3];
      case 'terracotta': return [172, 0];
      case 'slime_block': return [165, 0];
      case 'prismarine': return [168, 0];
      case 'prismarine_bricks': return [168, 1];
      case 'dark_prismarine': return [168, 2];
      case 'sea_lantern': return [169, 0];
      case 'hay_block': return [170, props.axis === 'x' ? 4 : props.axis === 'z' ? 8 : 0];
      case 'coal_block': return [173, 0];
      case 'packed_ice': return [174, 0];
      case 'red_sandstone': return [179, 0];
      case 'chiseled_red_sandstone': return [179, 1];
      case 'cut_red_sandstone': return [179, 2];
      case 'purpur_block': return [201, 0];
      case 'purpur_pillar': return [202, props.axis === 'x' ? 4 : props.axis === 'z' ? 8 : 0];
      case 'end_stone_bricks': return [206, 0];
      case 'magma_block': return [213, 0];
      case 'red_nether_bricks': return [215, 0];
      case 'bone_block': return [216, props.axis === 'x' ? 4 : props.axis === 'z' ? 8 : 0];
      default: return null;
    }
  }

  /** 这个方块在旧格式里有没有对应（用于界面提示） */
  function supported(stateStr) {
    return stateToId(stateStr) !== null;
  }

  global.LegacySchem = { idToState, stateToId, supported, COLORS };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.LegacySchem;
})(typeof window !== 'undefined' ? window : globalThis);
