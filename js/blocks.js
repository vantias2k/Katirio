/* ================================================================
 * blocks.js — Minecraft Java 1.21 建筑常用方块库
 * 只收录适合建筑使用的方块；每个条目带渲染所需信息：
 *   id / short / name(中文) / color / top / cat / shape / props / transparent
 * shape: cube | stairs | slab | log | door | trapdoor | pane | fence |
 *        fence_gate | wall | carpet | cross | bars | glass
 * props: 该方块的朝向等状态键，值为可选值列表（第一个为默认值）
 * ================================================================ */
(function (global) {
  'use strict';

  const CATS = ['全部', '石材', '木材', '砖瓦', '玻璃', '羊毛', '混凝土', '自然', '金属', '装饰', '植物', '模组'];

  const list = [];
  const byId = new Map();

  /** 注册材质包 / 模组 JAR 里解析出来的方块（id 用完整命名空间形式，如 farmersdelight:cooking_pot） */
  function addExternal(def) {
    if (!def || !def.id) return null;
    if (byId.has(def.id)) return byId.get(def.id);
    const e = Object.assign({
      id: def.id,
      short: def.id,
      name: def.id.replace(/^.*:/, ''),
      color: '#b040e0',
      cat: '模组',
      shape: 'cube',
      props: null,
      top: null,
      transparent: false,
      alpha: 1
    }, def);
    list.push(e);
    byId.set(e.id, e);
    byId.set(e.short, e);
    return e;
  }

  function add(short, name, color, opt) {
    const o = opt || {};
    const e = {
      id: 'minecraft:' + short,
      short,
      name,
      color,
      cat: o.cat || '装饰',
      shape: o.shape || 'cube',
      props: o.props || null,
      top: o.top || null,
      transparent: !!o.transparent,
      alpha: o.alpha == null ? 1 : o.alpha
    };
    list.push(e);
    byId.set(e.id, e);
    byId.set(short, e);
    return e;
  }

  /* ---------------- 状态属性模板 ---------------- */
  const P = {
    facing: { facing: ['north', 'east', 'south', 'west'] },
    stairs: {
      facing: ['north', 'east', 'south', 'west'],
      half: ['bottom', 'top'],
      shape: ['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right']
    },
    slab: { type: ['bottom', 'top', 'double'] },
    log: { axis: ['y', 'x', 'z'] },
    door: {
      facing: ['north', 'east', 'south', 'west'],
      half: ['lower', 'upper'],
      hinge: ['left', 'right'],
      open: ['false', 'true']
    },
    trapdoor: {
      facing: ['north', 'east', 'south', 'west'],
      half: ['bottom', 'top'],
      open: ['false', 'true']
    },
    gate: { facing: ['north', 'east', 'south', 'west'], open: ['false', 'true'] },
    bars: { north: ['false', 'true'], east: ['false', 'true'], south: ['false', 'true'], west: ['false', 'true'], waterlogged: ['false', 'true'] }
  };

  /* ================= 石材 ================= */
  const S = '石材';
  add('stone', '石头', '#7f7f7f', { cat: S });
  add('smooth_stone', '平滑石头', '#9a9a9a', { cat: S });
  add('cobblestone', '圆石', '#7d7d7d', { cat: S });
  add('mossy_cobblestone', '苔石', '#6d7a5c', { cat: S });
  add('stone_bricks', '石砖', '#7c7c7c', { cat: S });
  add('mossy_stone_bricks', '苔石砖', '#6d7a5f', { cat: S });
  add('cracked_stone_bricks', '裂纹石砖', '#767676', { cat: S });
  add('chiseled_stone_bricks', '錾制石砖', '#7a7a7a', { cat: S });
  add('granite', '花岗岩', '#9a6a55', { cat: S });
  add('polished_granite', '磨制花岗岩', '#a06d58', { cat: S });
  add('diorite', '闪长岩', '#bfbfbf', { cat: S });
  add('polished_diorite', '磨制闪长岩', '#cfcfcf', { cat: S });
  add('andesite', '安山岩', '#8c8c8c', { cat: S });
  add('polished_andesite', '磨制安山岩', '#9d9d9d', { cat: S });
  add('deepslate', '深板岩', '#4f4f52', { cat: S, props: P.log, shape: 'log' });
  add('cobbled_deepslate', '深板岩圆石', '#57575a', { cat: S });
  add('polished_deepslate', '磨制深板岩', '#4a4a4d', { cat: S });
  add('deepslate_bricks', '深板岩砖', '#4b4b4e', { cat: S });
  add('deepslate_tiles', '深板岩瓦', '#3f3f42', { cat: S });
  add('tuff', '凝灰岩', '#6f6f63', { cat: S });
  add('tuff_bricks', '凝灰岩砖', '#75756a', { cat: S });
  add('calcite', '方解石', '#dcdcd6', { cat: S });
  add('dripstone_block', '滴水石块', '#8a6c5a', { cat: S });
  add('bedrock', '基岩', '#555555', { cat: S });
  add('obsidian', '黑曜石', '#1a0f2b', { cat: S });
  add('crying_obsidian', '哭泣的黑曜石', '#2a1240', { cat: S });
  add('basalt', '玄武岩', '#4d4d55', { cat: S, props: P.log, shape: 'log' });
  add('polished_basalt', '磨制玄武岩', '#6a6a72', { cat: S, props: P.log, shape: 'log' });
  add('blackstone', '黑石', '#2c252b', { cat: S });
  add('polished_blackstone', '磨制黑石', '#35303a', { cat: S });
  add('polished_blackstone_bricks', '磨制黑石砖', '#302b33', { cat: S });
  add('gilded_blackstone', '镶金黑石', '#4b3a2a', { cat: S });
  add('netherrack', '下界岩', '#6a2d2d', { cat: S });
  add('soul_sand', '灵魂沙', '#54402f', { cat: S });
  add('soul_soil', '灵魂土', '#4a3a2c', { cat: S });
  add('magma_block', '岩浆块', '#8e3f1c', { cat: S });
  add('glowstone', '荧石', '#e0c76a', { cat: S });
  add('shroomlight', '菌光体', '#e39250', { cat: S });
  add('nether_bricks', '下界砖块', '#2d1a1c', { cat: S });
  add('red_nether_bricks', '红色下界砖块', '#4a1717', { cat: S });
  add('quartz_block', '石英块', '#e8e4dc', { cat: S });
  add('chiseled_quartz_block', '錾制石英块', '#eae6de', { cat: S });
  add('quartz_pillar', '石英柱', '#e6e2da', { cat: S, props: P.log, shape: 'log', top: '#efebe3' });
  add('smooth_quartz', '平滑石英块', '#e9e5dd', { cat: S });
  add('purpur_block', '紫珀块', '#a97ba9', { cat: S });
  add('purpur_pillar', '紫珀柱', '#ab7faa', { cat: S, props: P.log, shape: 'log' });
  add('prismarine', '海晶石', '#5f8f7f', { cat: S });
  add('prismarine_bricks', '海晶石砖', '#5f9a88', { cat: S });
  add('dark_prismarine', '暗海晶石', '#33594f', { cat: S });
  add('end_stone', '末地石', '#dbe0a4', { cat: S });
  add('end_stone_bricks', '末地石砖', '#d9dfa1', { cat: S });
  add('sandstone', '砂岩', '#d8cf9c', { cat: S });
  add('chiseled_sandstone', '錾制砂岩', '#d5cc98', { cat: S });
  add('cut_sandstone', '切制砂岩', '#d2c996', { cat: S });
  add('smooth_sandstone', '平滑砂岩', '#d7cf9d', { cat: S });
  add('red_sandstone', '红砂岩', '#b8651c', { cat: S });
  add('chiseled_red_sandstone', '錾制红砂岩', '#b25f1a', { cat: S });
  add('cut_red_sandstone', '切制红砂岩', '#b56319', { cat: S });
  add('smooth_red_sandstone', '平滑红砂岩', '#b96a1e', { cat: S });
  add('stone_stairs', '石头楼梯', '#7f7f7f', { cat: S, shape: 'stairs', props: P.stairs });
  add('cobblestone_stairs', '圆石楼梯', '#7d7d7d', { cat: S, shape: 'stairs', props: P.stairs });
  add('stone_brick_stairs', '石砖楼梯', '#7c7c7c', { cat: S, shape: 'stairs', props: P.stairs });
  add('smooth_stone_slab', '平滑石头台阶', '#9a9a9a', { cat: S, shape: 'slab', props: P.slab });
  add('stone_slab', '石头台阶', '#7f7f7f', { cat: S, shape: 'slab', props: P.slab });
  add('quartz_stairs', '石英楼梯', '#e8e4dc', { cat: S, shape: 'stairs', props: P.stairs });
  add('quartz_slab', '石英台阶', '#e8e4dc', { cat: S, shape: 'slab', props: P.slab });
  add('sandstone_stairs', '砂岩楼梯', '#d8cf9c', { cat: S, shape: 'stairs', props: P.stairs });
  add('sandstone_slab', '砂岩台阶', '#d8cf9c', { cat: S, shape: 'slab', props: P.slab });
  add('deepslate_tile_stairs', '深板岩瓦楼梯', '#3f3f42', { cat: S, shape: 'stairs', props: P.stairs });
  add('polished_deepslate_stairs', '磨制深板岩楼梯', '#4a4a4d', { cat: S, shape: 'stairs', props: P.stairs });
  add('blackstone_stairs', '黑石楼梯', '#2c252b', { cat: S, shape: 'stairs', props: P.stairs });

  /* ================= 砖瓦 / 陶瓦 ================= */
  const BB = '砖瓦';
  add('bricks', '红砖块', '#985e4b', { cat: BB });
  add('mud_bricks', '泥砖', '#8a6a4b', { cat: BB });
  add('packed_mud', '泥坯', '#8f6c4e', { cat: BB });
  add('terracotta', '陶瓦', '#9a5a43', { cat: BB });
  add('brick_stairs', '红砖楼梯', '#985e4b', { cat: BB, shape: 'stairs', props: P.stairs });
  add('brick_slab', '红砖台阶', '#985e4b', { cat: BB, shape: 'slab', props: P.slab });

  const DYE = [
    ['white', '白色', '#e9ecec'], ['orange', '橙色', '#f07613'], ['magenta', '品红色', '#bd44b3'],
    ['light_blue', '淡蓝色', '#3aafd9'], ['yellow', '黄色', '#f8c627'], ['lime', '黄绿色', '#70b919'],
    ['pink', '粉红色', '#ed8dac'], ['gray', '灰色', '#3e4447'], ['light_gray', '淡灰色', '#8e8e86'],
    ['cyan', '青色', '#158991'], ['purple', '紫色', '#792aac'], ['blue', '蓝色', '#35399d'],
    ['brown', '棕色', '#724728'], ['green', '绿色', '#546d1b'], ['red', '红色', '#a12722'],
    ['black', '黑色', '#141519']
  ];
  for (const [id, cn, col] of DYE) add(id + '_terracotta', cn + '陶瓦', col, { cat: BB });

  /* ================= 木材 ================= */
  const W = '木材';
  const WOODS = [
    ['oak', '橡木', '#b98d5f', '#6b5334', '#b1935f'],
    ['spruce', '云杉木', '#7a5c37', '#3b2d1c', '#6b5236'],
    ['birch', '白桦木', '#d8c88c', '#d7d2c8', '#e0d8b8'],
    ['jungle', '丛林木', '#a8754a', '#584a2c', '#ab8f62'],
    ['acacia', '金合欢木', '#b05b2a', '#6a3c1c', '#a9702f'],
    ['dark_oak', '深色橡木', '#4a3018', '#2f1f10', '#5a3a1e'],
    ['mangrove', '红树木', '#773a2c', '#4a2a22', '#8a4a34'],
    ['cherry', '樱花木', '#e6a8a8', '#4a2a30', '#e8b8b0'],
    ['bamboo', '竹木', '#c5b96a', '#8a7a3a', '#d8cc84'],
    ['crimson', '绯红木', '#8e3a5a', '#4a1a2a', '#a05070'],
    ['warped', '诡异木', '#3a8e8a', '#1a3a38', '#4a9a94']
  ];
  for (const [id, cn, plank, bark, core] of WOODS) {
    add(id + '_planks', cn + '木板', plank, { cat: W });
    add(id + '_log', cn + '原木', bark, { cat: W, shape: 'log', props: P.log, top: core });
    add(id + '_wood', cn + '木头', bark, { cat: W, shape: 'log', props: P.log, top: bark });
    add('stripped_' + id + '_log', '去皮' + cn + '原木', plank, { cat: W, shape: 'log', props: P.log, top: core });
    add(id + '_stairs', cn + '楼梯', plank, { cat: W, shape: 'stairs', props: P.stairs });
    add(id + '_slab', cn + '台阶', plank, { cat: W, shape: 'slab', props: P.slab });
    add(id + '_fence', cn + '栅栏', plank, { cat: W, shape: 'fence' });
    add(id + '_fence_gate', cn + '栅栏门', plank, { cat: W, shape: 'fence_gate', props: P.gate });
    add(id + '_door', cn + '门', plank, { cat: W, shape: 'door', props: P.door });
    add(id + '_trapdoor', cn + '活板门', plank, { cat: W, shape: 'trapdoor', props: P.trapdoor });
  }
  add('bamboo_block', '竹块', '#c8b96a', { cat: W, shape: 'log', props: P.log, top: '#d8cc84' });
  add('stripped_bamboo_block', '去皮竹块', '#d8cc84', { cat: W, shape: 'log', props: P.log });

  /* ================= 玻璃 ================= */
  const G = '玻璃';
  add('glass', '玻璃', '#cfe8f0', { cat: G, shape: 'glass', transparent: true, alpha: 0.42 });
  add('tinted_glass', '遮光玻璃', '#2a2a2a', { cat: G, shape: 'glass', transparent: true, alpha: 0.7 });
  add('glass_pane', '玻璃板', '#cfe8f0', { cat: G, shape: 'pane', transparent: true, alpha: 0.42, props: P.bars });
  for (const [id, cn, col] of DYE) {
    add(id + '_stained_glass', cn + '染色玻璃', col, { cat: G, shape: 'glass', transparent: true, alpha: 0.45 });
    add(id + '_stained_glass_pane', cn + '染色玻璃板', col, { cat: G, shape: 'pane', transparent: true, alpha: 0.45, props: P.bars });
  }

  /* ================= 羊毛 / 混凝土 ================= */
  for (const [id, cn, col] of DYE) add(id + '_wool', cn + '羊毛', col, { cat: '羊毛' });
  const CONCRETE = [
    ['white', '白色', '#cfd5d6'], ['orange', '橙色', '#e06101'], ['magenta', '品红色', '#a9309f'],
    ['light_blue', '淡蓝色', '#2389c6'], ['yellow', '黄色', '#f1af15'], ['lime', '黄绿色', '#5ea918'],
    ['pink', '粉红色', '#d5658e'], ['gray', '灰色', '#36393d'], ['light_gray', '淡灰色', '#7d7d73'],
    ['cyan', '青色', '#157788'], ['purple', '紫色', '#64209c'], ['blue', '蓝色', '#2d2e8f'],
    ['brown', '棕色', '#603c20'], ['green', '绿色', '#495b24'], ['red', '红色', '#8e2121'],
    ['black', '黑色', '#080a0f']
  ];
  for (const [id, cn, col] of CONCRETE) add(id + '_concrete', cn + '混凝土', col, { cat: '混凝土' });

  /* ================= 自然 ================= */
  const N = '自然';
  add('grass_block', '草方块', '#8b6d4a', { cat: N, top: '#79c05a' });
  add('dirt', '泥土', '#8b6f4e', { cat: N });
  add('coarse_dirt', '砂土', '#7c6244', { cat: N });
  add('rooted_dirt', '缠根泥土', '#8a6a4a', { cat: N });
  add('podzol', '灰化土', '#6a5030', { cat: N, top: '#7a5a2c' });
  add('mycelium', '菌丝体', '#6f6265', { cat: N, top: '#8a7f86' });
  add('sand', '沙子', '#e0d7a8', { cat: N });
  add('red_sand', '红沙', '#b86420', { cat: N });
  add('gravel', '砂砾', '#8a8a8a', { cat: N });
  add('water', '水', '#3a78c8', { cat: N, shape: 'glass', transparent: true, alpha: 0.62 });
  add('clay', '黏土', '#a0a6b0', { cat: N });
  add('mud', '泥巴', '#5c4a3a', { cat: N });
  add('snow_block', '雪块', '#f2f8f8', { cat: N });
  add('snow', '雪', '#f2f8f8', { cat: N, shape: 'carpet' });
  add('ice', '冰', '#a5c8f0', { cat: N, shape: 'glass', transparent: true, alpha: 0.55 });
  add('packed_ice', '浮冰', '#a0c4ea', { cat: N, shape: 'glass', transparent: true, alpha: 0.75 });
  add('blue_ice', '蓝冰', '#74a3e6', { cat: N, shape: 'glass', transparent: true, alpha: 0.75 });
  add('moss_block', '苔藓块', '#5b8a3a', { cat: N });
  add('moss_carpet', '苔藓地毯', '#5b8a3a', { cat: N, shape: 'carpet' });
  add('hay_block', '干草捆', '#c8a02a', { cat: N, shape: 'log', props: P.log, top: '#d8b03a' });
  add('cactus', '仙人掌', '#4a7a2a', { cat: N });
  add('sponge', '海绵', '#c8c85a', { cat: N });
  add('wet_sponge', '湿海绵', '#9aa84a', { cat: N });
  add('pointed_dripstone', '滴水石锥', '#8a6c5a', { cat: N, shape: 'cross' });

  for (const [id, cn, bark, plank, core] of WOODS) {
    add(id + '_leaves', cn + '树叶', leafColor(id), { cat: N, shape: 'glass', transparent: true, alpha: 0.88 });
  }
  function leafColor(id) {
    const m = {
      oak: '#6a9e46', spruce: '#4e6f3a', birch: '#7d9c5c', jungle: '#4f8a35', acacia: '#5b8a3c',
      dark_oak: '#3f6a2c', mangrove: '#5f8a46', cherry: '#e8a7bd', bamboo: '#a8b85a',
      crimson: '#8a3a4a', warped: '#3a7a6a'
    };
    return m[id] || '#6a9e46';
  }

  /* ================= 金属 ================= */
  const M = '金属';
  add('iron_block', '铁块', '#d8d8d8', { cat: M });
  add('gold_block', '金块', '#f6d84a', { cat: M });
  add('emerald_block', '绿宝石块', '#36d17c', { cat: M });
  add('diamond_block', '钻石块', '#5ce0da', { cat: M });
  add('lapis_block', '青金石块', '#2b4c9e', { cat: M });
  add('netherite_block', '下界合金块', '#3d3336', { cat: M });
  add('copper_block', '铜块', '#c06f4f', { cat: M });
  add('exposed_copper', '斑驳的铜块', '#9e7a63', { cat: M });
  add('weathered_copper', '风化的铜块', '#6a9a7a', { cat: M });
  add('oxidized_copper', '氧化的铜块', '#4f9e83', { cat: M });
  add('cut_copper', '切制铜块', '#c06f4f', { cat: M });
  add('copper_grate', '铜格栅', '#c06f4f', { cat: M, shape: 'glass', transparent: true, alpha: 0.6 });
  add('iron_bars', '铁栏杆', '#6a6a6a', { cat: M, shape: 'bars', props: P.bars, transparent: true, alpha: 0.95 });
  add('chain', '锁链', '#4a4a4a', { cat: M, shape: 'fence' });
  add('lantern', '灯笼', '#c8862f', { cat: M, shape: 'fence' });
  add('soul_lantern', '灵魂灯笼', '#3a8a9a', { cat: M, shape: 'fence' });

  /* ================= 装饰 ================= */
  const D = '装饰';
  add('crafting_table', '工作台', '#a0764a', { cat: D, top: '#8a5f38' });
  add('furnace', '熔炉', '#6b6b6b', { cat: D, props: P.facing });
  add('blast_furnace', '高炉', '#5a5a5a', { cat: D, props: P.facing });
  add('smoker', '烟熏炉', '#6a5a4a', { cat: D, props: P.facing });
  add('bookshelf', '书架', '#a8814f', { cat: D, top: '#c8a878' });
  add('chiseled_bookshelf', '錾制书架', '#a8814f', { cat: D, props: P.facing });
  add('barrel', '木桶', '#8a6a3f', { cat: D, top: '#9a7a4f' });
  add('chest', '箱子', '#a8762f', { cat: D, props: P.facing });
  add('anvil', '铁砧', '#4a4a4a', { cat: D, props: P.facing });
  add('cauldron', '炼药锅', '#444444', { cat: D });
  add('bell', '钟', '#d9b44a', { cat: D });
  add('campfire', '营火', '#a06a3a', { cat: D, props: P.facing });
  add('soul_campfire', '灵魂营火', '#3a7a8a', { cat: D, props: P.facing });
  add('redstone_lamp', '红石灯', '#7a5a2a', { cat: D });
  add('note_block', '音符盒', '#6b4a2f', { cat: D });
  add('jukebox', '唱片机', '#6b4a2f', { cat: D, top: '#3a2a1a' });
  add('lectern', '讲台', '#a0764a', { cat: D, props: P.facing });
  add('smithing_table', '锻造台', '#5f7a8a', { cat: D });
  add('fletching_table', '制箭台', '#c8b46a', { cat: D });
  add('cartography_table', '制图台', '#6b5a3a', { cat: D });
  add('loom', '织布机', '#c8b48a', { cat: D });
  add('stonecutter', '切石机', '#a0a0a0', { cat: D, props: P.facing });
  add('grindstone', '砂轮', '#8a8a8a', { cat: D, props: P.facing });
  add('composter', '堆肥桶', '#8a6a3f', { cat: D });
  add('beacon', '信标', '#6ac8c8', { cat: D, shape: 'glass', transparent: true, alpha: 0.7 });
  add('enchanting_table', '附魔台', '#a02a2a', { cat: D });
  add('brewing_stand', '酿造台', '#a08050', { cat: D });
  add('end_rod', '末地烛', '#f0ecd0', { cat: D, shape: 'fence' });
  add('ladder', '梯子', '#a8814f', { cat: D, shape: 'pane', props: P.facing });
  add('scaffolding', '脚手架', '#c8b46a', { cat: D, shape: 'fence' });
  add('target', '标靶', '#d8c8a8', { cat: D });
  add('daylight_detector', '阳光探测器', '#8a7a5a', { cat: D });
  add('observer', '侦测器', '#6a6a6a', { cat: D, props: P.facing });
  add('piston', '活塞', '#8a7a5a', { cat: D, props: P.facing });
  add('sticky_piston', '黏性活塞', '#7a8a4a', { cat: D, props: P.facing });
  add('dispenser', '发射器', '#6a6a6a', { cat: D, props: P.facing });
  add('dropper', '投掷器', '#6a6a6a', { cat: D, props: P.facing });
  add('hopper', '漏斗', '#4a4a4a', { cat: D });
  add('amethyst_block', '紫水晶块', '#8a6ac8', { cat: D });
  add('copper_bulb', '铜灯', '#c89a6a', { cat: D });

  /* ================= 植物 ================= */
  const PL = '植物';
  const FLOWERS = [
    ['short_grass', '矮草', '#6a9e46'], ['fern', '蕨', '#5a8a3a'], ['dead_bush', '枯萎的灌木', '#8a6a3a'],
    ['dandelion', '蒲公英', '#e8d84a'], ['poppy', '虞美人', '#c83a3a'], ['blue_orchid', '兰花', '#3a9ad8'],
    ['allium', '绒球葱', '#a86ac8'], ['azure_bluet', '茜草花', '#e8e8e8'], ['oxeye_daisy', '雏菊', '#f0f0e0'],
    ['cornflower', '矢车菊', '#3a5ac8'], ['lily_of_the_valley', '铃兰', '#e8f0e8'], ['red_tulip', '红色郁金香', '#c83a3a'],
    ['orange_tulip', '橙色郁金香', '#e08a2a'], ['white_tulip', '白色郁金香', '#f0f0f0'], ['pink_tulip', '粉色郁金香', '#e88aa8'],
    ['sunflower', '向日葵', '#e8c83a'], ['lilac', '丁香', '#b88ac8'], ['rose_bush', '玫瑰丛', '#b83a3a'],
    ['peony', '牡丹', '#e8a8c8'], ['lily_pad', '睡莲', '#4a8a3a'], ['sugar_cane', '甘蔗', '#9ac87a'],
    ['bamboo', '竹子', '#8ab84a'], ['sweet_berry_bush', '甜浆果丛', '#8a4a4a'], ['vine', '藤蔓', '#3a7a2a'],
    ['brown_mushroom', '棕色蘑菇', '#a88a6a'], ['red_mushroom', '红色蘑菇', '#c83a3a'],
    ['crimson_roots', '绯红菌索', '#8a2a4a'], ['warped_roots', '诡异菌索', '#2a7a6a']
  ];
  for (const [id, cn, col] of FLOWERS) add(id, cn, col, { cat: PL, shape: 'cross' });

  /* ================= 索引与工具 ================= */
  function defaultProps(e) {
    const out = {};
    if (!e.props) return out;
    for (const k of Object.keys(e.props)) out[k] = e.props[k][0];
    return out;
  }

  const Blocks = {
    CATS,
    list,
    get(idOrShort) { return byId.get(idOrShort) || null; },
    defaultProps,
    add: addExternal,
    /** 规范化：把 short id 补全为带命名空间的形式 */
    fullId(id) { return id.indexOf(':') >= 0 ? id : 'minecraft:' + id; }
  };

  global.Blocks = Blocks;
  if (typeof module !== 'undefined' && module.exports) module.exports = Blocks;
})(typeof window !== 'undefined' ? window : globalThis);
