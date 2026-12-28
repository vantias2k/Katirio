/* ================================================================
 * app.js — 编辑器主体：相机、编辑、选区、模板、导入导出、界面
 * ================================================================ */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.prototype.slice.call(document.querySelectorAll(s));

  const World = MCWorld.World;
  const Mesh = MCMesh;
  const GL = MCGL;
  const Tpl = Templates;

  const AUTOSAVE_KEY = 'mcb.autosave.v1';
  const TEMPLATE_KEY = Tpl.STORE_KEY;

  /* ---------------- 全局状态 ---------------- */
  const S = {
    world: new World(),
    cam: { eye: [12, 10, 12], yaw: -Math.PI * 0.75, pitch: -0.62, fov: 70, speed: 14 },
    keys: new Set(),
    mouse: { x: 0, y: 0, inside: false },
    hover: null,
    active: null,
    props: {},
    autoFacing: true,
    mode: 'build',              // build | select | 2d | view
    display: { high: false, wire: false, xray: false },   // 逻辑编辑 / 高画质 / 线框 / 半透明
    edit: { fillSrc: [], replaceSrc: [], protect: [], protectOn: false },   // 编辑面板状态
    fx: null,                    // 光影参数（init 时 loadFx）
    show: { rotate: false, walk: false },   // 展示：自动旋转 / 第一人称漫游
    layer: { anchor: 'bottom', pos: 0, count: 1 },
    joystick: { active: false, x: 0, y: 0, mode: 'lr' },   // lr = 左右/前后，ud = 左右/上下
    brush: { shape: 'cube', size: 3, density: 0.5, hollow: false, customId: null },
    customBrushes: [],
    brushGhostSig: '',
    sel: { a: null, b: null },
    stamp: null,
    stampBase: null,
    clipboard: null,
    undo: [],
    redo: [],
    curOp: null,
    tpls: [],
    official: { brushes: [], templates: [] },   // 自带内容：official.js + 本地草稿
    staging: { brushes: [], templates: [] },     // 开发模式草稿（localStorage）
    projectName: '未命名建筑',
    savedSignature: -1,
    overlaySig: '',
    lastHoverKey: '',
    dragging: null
  };

  let renderer = null;
  let canvas = null;
  let needsGhostRebuild = false;

  /* ---------------- 工具 ---------------- */
  function norm(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function camDir() {
    const { yaw, pitch } = S.cam;
    return [Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)];
  }
  function cameraFacing() {
    const d = camDir();
    if (Math.abs(d[0]) > Math.abs(d[2])) return d[0] > 0 ? 'east' : 'west';
    return d[2] > 0 ? 'south' : 'north';
  }

  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  function download(data, filename, mime) {
    const parts = typeof data === 'string' ? [data] : [data];
    const blob = new Blob(parts, { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function timestamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  /* ---------------- 射线与拾取 ---------------- */
  /** 俯视时世界"上"方向不能用 +Y（会退化），改成 -Z，保证 2D 视图里东=右、北=上 */
  function cameraUp() {
    return S.cam.pitch < -1.45 ? [0, 0, -1] : [0, 1, 0];
  }

  function camBasis() {
    const dir = camDir();
    const upW = cameraUp();
    const right = norm(cross(dir, upW));
    const up = cross(right, dir);
    return { dir, right, up };
  }

  /* ---------------- 相机：聚焦 / 平移 ---------------- */
  function focusTarget() {
    const sb = selBounds();
    if (sb) {
      return {
        x: (sb.x0 + sb.x1 + 1) / 2, y: (sb.y0 + sb.y1 + 1) / 2, z: (sb.z0 + sb.z1 + 1) / 2,
        radius: Math.max(sb.x1 - sb.x0 + 1, sb.y1 - sb.y0 + 1, sb.z1 - sb.z0 + 1) / 2, sel: true
      };
    }
    const st = worldStats();
    if (!st.bounds) return null;
    const b = st.bounds;
    return {
      x: (b.x0 + b.x1 + 1) / 2, y: (b.y0 + b.y1 + 1) / 2, z: (b.z0 + b.z1 + 1) / 2,
      radius: Math.max(b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, b.z1 - b.z0 + 1) / 2, sel: false
    };
  }

  function focusCamera() {
    const t = focusTarget();
    if (!t) { toast('还没有内容可以聚焦'); return; }
    if (S.mode === '2d') {
      S.cam.eye[0] = t.x;
      S.cam.eye[2] = t.z;
      S.cam.eye[1] = Math.max(6, t.radius * 2.4 + 6);
    } else {
      const dir = camDir();
      const dist = Math.max(8, t.radius * 1.9 + 4);
      S.cam.eye[0] = t.x - dir[0] * dist;
      S.cam.eye[1] = t.y - dir[1] * dist;
      S.cam.eye[2] = t.z - dir[2] * dist;
    }
    updateHover();
    markDirtyUI();
    toast('已聚焦' + (t.sel ? '选区' : '建筑') + '中心');
  }

  /** 浏览模式右键拖动 = 平移视图（抓取世界拖动） */
  function panCamera(dx, dy) {
    const b = camBasis();
    const k = 0.05;
    S.cam.eye[0] -= b.right[0] * dx * k;
    S.cam.eye[1] -= b.right[1] * dx * k;
    S.cam.eye[2] -= b.right[2] * dx * k;
    S.cam.eye[0] += b.up[0] * dy * k;
    S.cam.eye[1] += b.up[1] * dy * k;
    S.cam.eye[2] += b.up[2] * dy * k;
  }

  function screenRay(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const nx = ((clientX - r.left) / r.width) * 2 - 1;
    const ny = 1 - ((clientY - r.top) / r.height) * 2;
    const basis = camBasis();
    const dir = basis.dir, right = basis.right, up = basis.up;
    const tf = Math.tan(S.cam.fov * Math.PI / 360);
    const aspect = r.width / Math.max(1, r.height);
    const d = [
      dir[0] + right[0] * nx * tf * aspect + up[0] * ny * tf,
      dir[1] + right[1] * nx * tf * aspect + up[1] * ny * tf,
      dir[2] + right[2] * nx * tf * aspect + up[2] * ny * tf
    ];
    return { origin: S.cam.eye.slice(), dir: norm(d) };
  }

  function raycast(origin, dir, maxDist) {
    const eps = 1e-8;
    let ix = Math.floor(origin[0]), iy = Math.floor(origin[1]), iz = Math.floor(origin[2]);
    const sx = dir[0] > 0 ? 1 : -1, sy = dir[1] > 0 ? 1 : -1, sz = dir[2] > 0 ? 1 : -1;
    const dtx = Math.abs(dir[0]) < eps ? Infinity : Math.abs(1 / dir[0]);
    const dty = Math.abs(dir[1]) < eps ? Infinity : Math.abs(1 / dir[1]);
    const dtz = Math.abs(dir[2]) < eps ? Infinity : Math.abs(1 / dir[2]);

    let tmx = Math.abs(dir[0]) < eps ? Infinity : ((dir[0] > 0 ? (ix + 1 - origin[0]) : (origin[0] - ix)) * dtx);
    let tmy = Math.abs(dir[1]) < eps ? Infinity : ((dir[1] > 0 ? (iy + 1 - origin[1]) : (origin[1] - iy)) * dty);
    let tmz = Math.abs(dir[2]) < eps ? Infinity : ((dir[2] > 0 ? (iz + 1 - origin[2]) : (origin[2] - iz)) * dtz);

    let nx = 0, ny = 0, nz = 0;
    let t = 0;

    for (let guard = 0; guard < 512; guard++) {
      if (S.world.get(ix, iy, iz) !== 0) {
        return { x: ix, y: iy, z: iz, nx, ny, nz, dist: t };
      }
      if (tmx < tmy && tmx < tmz) {
        if (tmx > maxDist) break;
        ix += sx; t = tmx; tmx += dtx; nx = -sx; ny = 0; nz = 0;
      } else if (tmy < tmz) {
        if (tmy > maxDist) break;
        iy += sy; t = tmy; tmy += dty; nx = 0; ny = -sy; nz = 0;
      } else {
        if (tmz > maxDist) break;
        iz += sz; t = tmz; tmz += dtz; nx = 0; ny = 0; nz = -sz;
      }
    }
    return null;
  }

  function groundHover(origin, dir) {
    if (Math.abs(dir[1]) < 1e-6) return null;
    const t = -origin[1] / dir[1];
    if (t <= 0 || t > 200) return null;
    const x = Math.floor(origin[0] + dir[0] * t);
    const z = Math.floor(origin[2] + dir[2] * t);
    return { x, y: -1, z, nx: 0, ny: 1, nz: 0, dist: t, ground: true };
  }

  /* ---------------- 2D 分层 ---------------- */
  function layerRange() {
    const b = selBounds();
    if (!b) return null;
    const H = b.y1 - b.y0 + 1;
    const count = Math.max(1, Math.min(S.layer.count | 0, H));
    const pos = Math.max(0, Math.min(S.layer.pos | 0, H - count));
    let y0, y1;
    if (S.layer.anchor === 'top') {
      y1 = b.y1 - pos;
      y0 = y1 - count + 1;
    } else {
      y0 = b.y0 + pos;
      y1 = y0 + count - 1;
    }
    return { y0, y1, count, pos, total: H, sel: b };
  }

  function clampLayer() {
    const b = selBounds();
    if (!b) return;
    const H = b.y1 - b.y0 + 1;
    S.layer.count = Math.max(1, Math.min(S.layer.count | 0, H));
    S.layer.pos = Math.max(0, Math.min(S.layer.pos | 0, H - S.layer.count));
  }

  /** 2D 模式下把射线投到当前层顶面，返回格子 */
  function pick2D() {
    const lr = layerRange();
    if (!lr) return null;
    const ray = screenRay(S.mouse.x, S.mouse.y);
    const planeY = lr.y1 + 1;
    if (Math.abs(ray.dir[1]) < 1e-6) return null;
    const t = (planeY - ray.origin[1]) / ray.dir[1];
    if (t <= 0 || t > 500) return null;
    const x = Math.floor(ray.origin[0] + ray.dir[0] * t);
    const z = Math.floor(ray.origin[2] + ray.dir[2] * t);
    const b = lr.sel;
    if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) return null;
    return { x, y: lr.y1, z, nx: 0, ny: 1, nz: 0, dist: t, flat: true };
  }

  function updateHover() {
    if (!S.mouse.inside) { S.hover = null; return; }
    let hit;
    if (S.mode === '2d') {
      hit = pick2D();
    } else {
      const ray = screenRay(S.mouse.x, S.mouse.y);
      hit = raycast(ray.origin, ray.dir, 220);
      if (!hit) hit = groundHover(ray.origin, ray.dir);
      if (!hit && S.mode === 'select') {
        // 选区模式下看向天空：取射线前方 40 格处的空气格
        const t = 40;
        hit = {
          x: Math.floor(ray.origin[0] + ray.dir[0] * t),
          y: Math.floor(ray.origin[1] + ray.dir[1] * t),
          z: Math.floor(ray.origin[2] + ray.dir[2] * t),
          nx: 0, ny: 1, nz: 0, dist: t, air: true
        };
      }
    }
    S.hover = hit;

    const key = hit ? hit.x + ',' + hit.y + ',' + hit.z + ',' + (hit.nx + ',' + hit.ny + ',' + hit.nz) : '';
    if (key !== S.lastHoverKey) {
      S.lastHoverKey = key;
      updateHud();
      if (S.stamp) updateStampBase();
    }
  }

  /* ---------------- 编辑操作 ---------------- */
  function startOp() { S.curOp = []; }

  function endOp(label) {
    if (!S.curOp || !S.curOp.length) { S.curOp = null; return; }
    S.undo.push({ label: label || '', edits: S.curOp });
    if (S.undo.length > 300) S.undo.shift();
    S.redo.length = 0;
    S.curOp = null;
    markDirtyUI();
  }

  function setBlock(x, y, z, stateStr) {
    const id = stateStr === null ? 0 : S.world.intern(stateStr);
    const before = S.world.get(x, y, z);
    if (before === id) return false;
    S.world.set(x, y, z, id);
    if (S.curOp) S.curOp.push({ x, y, z, before, after: id });
    return true;
  }

  function stateFor(def, props) {
    const keys = Object.keys(props || {}).sort();
    if (!keys.length) return def.id;
    return def.id + '[' + keys.map(k => k + '=' + props[k]).join(',') + ']';
  }

  function activePropsForPlacement(def) {
    const props = Object.assign({}, S.props);
    if (def.props && def.props.facing && S.autoFacing) {
      props.facing = cameraFacing();
    }
    return props;
  }

  function placeAt(hit) {
    if (!hit) { toast('准星没有指向任何位置'); return; }
    const def = S.active;
    if (!def) { toast('请先在左边选一个方块'); return; }
    const base = [hit.x + hit.nx, hit.y + hit.ny, hit.z + hit.nz];
    const props = activePropsForPlacement(def);
    const cells = MCBrush.cellsFor(currentBrush(), base[0], base[1], base[2]);

    startOp();
    let placed = 0;
    for (const [x, y, z] of cells) {
      if (y < -64 || y > 320) continue;
      if (S.world.get(x, y, z) !== 0) continue;
      if (def.shape === 'door') {
        const lower = Object.assign({}, props, { half: 'lower' });
        const upper = Object.assign({}, props, { half: 'upper' });
        if (S.world.get(x, y + 1, z) !== 0) continue;
        if (setBlock(x, y, z, stateFor(def, lower))) placed++;
        setBlock(x, y + 1, z, stateFor(def, upper));
      } else {
        if (setBlock(x, y, z, stateFor(def, props))) placed++;
      }
    }
    endOp('放置');
    if (!placed) toast('这里已经有方块了');
  }

  function breakAt(hit) {
    if (!hit || hit.ground) return;
    const cells = MCBrush.cellsFor(currentBrush(), hit.x, hit.y, hit.z);
    startOp();
    let removed = 0;
    for (const [x, y, z] of cells) {
      const id = S.world.get(x, y, z);
      if (!id) continue;
      const info = S.world.infoOf(id);
      setBlock(x, y, z, null);
      removed++;
      if (info && info.def && info.def.shape === 'door') {
        if (info.props.half === 'upper') setBlock(x, y - 1, z, null);
        else setBlock(x, y + 1, z, null);
      }
    }
    endOp('拆除');
    if (!removed) return;
  }

  function pickBlock(hit) {
    if (!hit || hit.ground) return;
    const id = S.world.get(hit.x, hit.y, hit.z);
    if (!id) return;
    const info = S.world.infoOf(id);
    if (!info || !info.def) { toast('这个方块不在方块库里，无法吸取'); return; }
    S.active = info.def;
    S.props = Object.assign({}, info.props);
    S.autoFacing = false;
    renderPalette();
    renderVariants();
    toast('已吸取：' + info.def.name);
  }

  function undo() {
    const op = S.undo.pop();
    if (!op) { toast('没有可撤销的操作'); return; }
    for (let i = op.edits.length - 1; i >= 0; i--) {
      const e = op.edits[i];
      S.world.set(e.x, e.y, e.z, e.before);
    }
    S.redo.push(op);
    markDirtyUI();
    toast('已撤销');
  }

  function redo() {
    const op = S.redo.pop();
    if (!op) { toast('没有可重做的操作'); return; }
    for (let i = 0; i < op.edits.length; i++) {
      const e = op.edits[i];
      S.world.set(e.x, e.y, e.z, e.after);
    }
    S.undo.push(op);
    markDirtyUI();
  }

  /* ---------------- 选区 ---------------- */
  function selBounds() {
    const a = S.sel.a, b = S.sel.b;
    if (!a || !b) return null;
    return {
      x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), z0: Math.min(a[2], b[2]),
      x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]), z1: Math.max(a[2], b[2])
    };
  }

  function setCorner(which) {
    if (!S.hover) { toast('把鼠标移到要选的方块上（空的地方也算空气方块）'); return; }
    // 选区可以选空气：地面上的格按 y+1 落点（地面之上的空气格），其余按实际格坐标
    const p = S.hover.ground
      ? [S.hover.x, S.hover.y + 1, S.hover.z]
      : [S.hover.x, S.hover.y, S.hover.z];
    S.sel[which] = p;
    // 选区变了：重新夹紧 2D 层范围，并更新「2D 编辑」按钮可用状态
    clampLayer();
    updateModeUI();
    markDirtyUI();
    updateOverlay(true);
    if (selBounds()) {
      const b = selBounds();
      toast((which === 'a' ? 'A' : 'B') + ' 点已设：' + (b.x1 - b.x0 + 1) + '×' + (b.y1 - b.y0 + 1) + '×' + (b.z1 - b.z0 + 1));
    }
  }

  function copySelection() {
    const b = selBounds();
    if (!b) { toast('请先用 1 / 2 设置选区两个角'); return; }
    const region = S.world.extract(b.x0, b.y0, b.z0, b.x1, b.y1, b.z1);
    S.clipboard = Tpl.fromRegion(region, '剪贴板');
    startStamp(S.clipboard);
    toast('已复制 ' + S.clipboard.blocks.length + ' 个方块，左键贴到目标位置');
  }

  function fillSelection(overwrite) {
    const b = selBounds();
    if (!b) { toast('请先设置选区'); return; }
    const def = S.active;
    if (!def) { toast('请先选方块'); return; }
    const props = activePropsForPlacement(def);
    const st = stateFor(def, props);
    startOp();
    let n = 0, skip = 0;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let z = b.z0; z <= b.z1; z++) {
        for (let x = b.x0; x <= b.x1; x++) {
          if (!overwrite && S.world.get(x, y, z) !== 0) continue;
          if (isProtectedBlockAt(x, y, z)) { skip++; continue; }
          if (setBlock(x, y, z, st)) n++;
        }
      }
    }
    endOp('填充');
    toast('填充了 ' + n + ' 个方块' + (skip ? '，跳过 ' + skip + ' 个受保护方块' : ''));
  }

  function clearSelection() {
    const b = selBounds();
    if (!b) { toast('请先设置选区'); return; }
    startOp();
    let n = 0, skip = 0;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let z = b.z0; z <= b.z1; z++) {
        for (let x = b.x0; x <= b.x1; x++) {
          if (S.world.get(x, y, z) !== 0) {
            if (isProtectedBlockAt(x, y, z)) { skip++; continue; }
            setBlock(x, y, z, null); n++;
          }
        }
      }
    }
    endOp('清空选区');
    toast('清除了 ' + n + ' 个方块' + (skip ? '，跳过 ' + skip + ' 个受保护方块' : ''));
  }

  /* ---------------- 选区扩展 / 坐标输入 / 保护过滤器 ---------------- */
  function clearSelPoints() {
    S.sel = { a: null, b: null };
    clampLayer();
    updateModeUI();
    markDirtyUI();
    updateOverlay(true);
    toast('已清空选区');
  }

  function applySelCoords() {
    const g = (id) => {
      const el = $('#' + id);
      const v = el ? parseInt(el.value, 10) : NaN;
      return Number.isFinite(v) ? v : null;
    };
    const a = [g('selAx'), g('selAy'), g('selAz')];
    const b = [g('selBx'), g('selBy'), g('selBz')];
    let changed = false;
    if (a.every(v => v !== null)) { S.sel.a = a; changed = true; }
    if (b.every(v => v !== null)) { S.sel.b = b; changed = true; }
    if (!changed) { toast('坐标要 x / y / z 三个都填'); return; }
    clampLayer();
    updateModeUI();
    markDirtyUI();
    updateOverlay(true);
    const bb = selBounds();
    if (bb) toast('选区：' + (bb.x1 - bb.x0 + 1) + '×' + (bb.y1 - bb.y0 + 1) + '×' + (bb.z1 - bb.z0 + 1));
  }

  function expandSelection(n) {
    const b = selBounds();
    if (!b) { toast('请先设置选区'); return; }
    n = Math.max(1, Math.min(64, n | 0));
    S.sel.a = [b.x0 - n, b.y0 - n, b.z0 - n];
    S.sel.b = [b.x1 + n, b.y1 + n, b.z1 + n];
    clampLayer(); updateModeUI(); markDirtyUI(); updateOverlay(true);
    toast('选区向外扩展 ' + n + ' 格');
  }

  function contractSelection(n) {
    const b = selBounds();
    if (!b) { toast('请先设置选区'); return; }
    n = Math.max(1, Math.min(64, n | 0));
    const nx0 = b.x0 + n, ny0 = b.y0 + n, nz0 = b.z0 + n;
    const nx1 = b.x1 - n, ny1 = b.y1 - n, nz1 = b.z1 - n;
    if (nx0 > nx1 || ny0 > ny1 || nz0 > nz1) { toast('选区太小，不能再收缩 ' + n + ' 格'); return; }
    S.sel.a = [nx0, ny0, nz0];
    S.sel.b = [nx1, ny1, nz1];
    clampLayer(); updateModeUI(); markDirtyUI(); updateOverlay(true);
    toast('选区向内收缩 ' + n + ' 格');
  }

  /* ---------------- 保护过滤器（所有批量操作都跳过受保护方块） ---------------- */
  const PROTECT_KEY = 'mcb.protect.v1';

  function loadProtect() {
    try {
      const o = JSON.parse(localStorage.getItem(PROTECT_KEY) || 'null');
      if (o) {
        S.edit.protect = Array.isArray(o.list) ? o.list : [];
        S.edit.protectOn = !!o.on;
      }
    } catch (e) { }
  }
  function persistProtect() {
    try { localStorage.setItem(PROTECT_KEY, JSON.stringify({ on: S.edit.protectOn, list: S.edit.protect })); } catch (e) { }
    updateEditSelInfo();
    markDirtyUI();
  }
  function isProtectedName(shortName) {
    const e = S.edit;
    if (!e || !e.protectOn || !e.protect.length) return false;
    return e.protect.indexOf(shortName) >= 0;
  }
  function isProtectedBlockAt(x, y, z) {
    const e = S.edit;
    if (!e || !e.protectOn || !e.protect.length) return false;
    const id = S.world.get(x, y, z);
    if (!id) return e.protect.indexOf('air') >= 0;
    const info = S.world.infoOf(id);
    if (!info) return false;
    return e.protect.indexOf(info.name.replace('minecraft:', '')) >= 0;
  }

  /* ---------------- 编辑面板：填充 / 替换 / 外壳 / 复制移动 ---------------- */
  function resolveBlockInput(str) {
    const s = String(str == null ? '' : str).trim();
    if (!s) return null;
    const low = s.toLowerCase();
    if (low === 'air' || low === 'minecraft:air' || low === 'cave_air' || low === 'void_air' || low === '结构空位') {
      return { short: 'air', id: 'minecraft:air', name: '空气' };
    }
    let d = Blocks.get(s);
    if (d) return d;
    d = Blocks.list.find(b => b.name === s || b.short === low || b.id === low || b.id === 'minecraft:' + low);
    return d || null;
  }

  function editTargetState(def) {
    return stateFor(def, Blocks.defaultProps(def));
  }

  function isExposedCell(x, y, z) {
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const id = S.world.get(x + d[0], y + d[1], z + d[2]);
      if (id === 0) return true;
      const info = S.world.infoOf(id);
      if (info && info.def && info.def.transparent) return true;
    }
    return false;
  }

  function hasSolidNeighbor(x, y, z) {
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const id = S.world.get(x + d[0], y + d[1], z + d[2]);
      if (id === 0) continue;
      const info = S.world.infoOf(id);
      if (info && info.def && info.def.transparent) continue;
      return true;
    }
    return false;
  }

  function editFill() {
    const b = selBounds();
    if (!b) { toast('请先在选区里设置两个角'); return; }
    const target = resolveBlockInput($('#fillBlock').value);
    if (!target) { toast('目标方块没找到：' + ($('#fillBlock').value || '空')); return; }
    const modeEl = document.querySelector('input[name="fillMode"]:checked');
    const mode = modeEl ? modeEl.value : 'all';
    const sources = S.edit.fillSrc.slice();
    if (mode === 'replace' && !sources.length) { toast('先添加要被替换的方块'); return; }
    const st = editTargetState(target);
    startOp();
    let n = 0, skip = 0;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let z = b.z0; z <= b.z1; z++) {
        for (let x = b.x0; x <= b.x1; x++) {
          const cur = S.world.get(x, y, z);
          const curName = cur ? S.world.infoOf(cur).name.replace('minecraft:', '') : 'air';
          if (isProtectedName(curName)) { skip++; continue; }
          if (mode === 'air' && cur !== 0) continue;
          if (mode === 'replace' && sources.indexOf(curName) < 0) continue;
          if (setBlock(x, y, z, st)) n++;
        }
      }
    }
    endOp('填充');
    toast('填充了 ' + n + ' 个方块' + (skip ? '，跳过 ' + skip + ' 个受保护方块' : ''));
  }

  function editReplace() {
    const b = selBounds();
    if (!b) { toast('请先在选区里设置两个角'); return; }
    const target = resolveBlockInput($('#replaceTarget').value);
    if (!target) { toast('目标方块没找到：' + ($('#replaceTarget').value || '空')); return; }
    const sources = S.edit.replaceSrc.slice();
    if (!sources.length) { toast('先添加要被替换的源方块'); return; }
    const surface = $('#chkSurface').checked;
    const st = editTargetState(target);
    startOp();
    let n = 0, skip = 0;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let z = b.z0; z <= b.z1; z++) {
        for (let x = b.x0; x <= b.x1; x++) {
          const cur = S.world.get(x, y, z);
          if (!cur) continue;
          const info = S.world.infoOf(cur);
          const name = info ? info.name.replace('minecraft:', '') : '';
          if (isProtectedName(name)) { skip++; continue; }
          if (sources.indexOf(name) < 0) continue;
          if (surface && !isExposedCell(x, y, z)) continue;
          if (setBlock(x, y, z, st)) n++;
        }
      }
    }
    endOp('替换');
    toast('替换了 ' + n + ' 个方块' + (skip ? '，跳过 ' + skip + ' 个受保护方块' : ''));
  }

  function editWrap() {
    const b = selBounds();
    if (!b) { toast('请先在选区里设置两个角'); return; }
    const target = resolveBlockInput($('#shellBlock').value);
    if (!target) { toast('外壳方块没找到：' + ($('#shellBlock').value || '空')); return; }
    const th = Math.max(1, Math.min(8, parseInt($('#shellThickness').value, 10) || 1));
    const st = editTargetState(target);
    startOp();
    let n = 0, skip = 0;
    for (let y = b.y0 - th; y <= b.y1 + th; y++) {
      for (let z = b.z0 - th; z <= b.z1 + th; z++) {
        for (let x = b.x0 - th; x <= b.x1 + th; x++) {
          const inside = x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && z >= b.z0 && z <= b.z1;
          if (inside) continue;
          if (isProtectedBlockAt(x, y, z)) { skip++; continue; }
          if (setBlock(x, y, z, st)) n++;
        }
      }
    }
    endOp('外包裹');
    toast('外包裹了 ' + n + ' 个方块（' + th + ' 层）' + (skip ? '，跳过 ' + skip + ' 个受保护方块' : ''));
  }

  function editLiner() {
    const b = selBounds();
    if (!b) { toast('请先在选区里设置两个角'); return; }
    const target = resolveBlockInput($('#shellBlock').value);
    if (!target) { toast('外壳方块没找到：' + ($('#shellBlock').value || '空')); return; }
    const st = editTargetState(target);
    // 先把要铺的格子找出来（按原始世界判断），再统一放置，避免铺上的方块影响后面的判定
    const cells = [];
    let skip = 0;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let z = b.z0; z <= b.z1; z++) {
        for (let x = b.x0; x <= b.x1; x++) {
          if (S.world.get(x, y, z) !== 0) continue;
          if (isProtectedBlockAt(x, y, z)) { skip++; continue; }
          if (!hasSolidNeighbor(x, y, z)) continue;
          cells.push([x, y, z]);
        }
      }
    }
    startOp();
    let n = 0;
    for (const c of cells) if (setBlock(c[0], c[1], c[2], st)) n++;
    endOp('内壁贴面');
    toast('内壁贴面 ' + n + ' 个方块' + (skip ? '，跳过 ' + skip + ' 个受保护方块' : ''));
  }

  function editHollow() {
    const b = selBounds();
    if (!b) { toast('请先在选区里设置两个角'); return; }
    // 先收集要删的内部方块（按原始世界判断），再统一删除
    const cells = [];
    let skip = 0;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let z = b.z0; z <= b.z1; z++) {
        for (let x = b.x0; x <= b.x1; x++) {
          const cur = S.world.get(x, y, z);
          if (!cur) continue;
          const info = S.world.infoOf(cur);
          const name = info ? info.name.replace('minecraft:', '') : '';
          if (isProtectedName(name)) { skip++; continue; }
          if (isExposedCell(x, y, z)) continue;
          cells.push([x, y, z]);
        }
      }
    }
    startOp();
    let n = 0;
    for (const c of cells) if (setBlock(c[0], c[1], c[2], null)) n++;
    endOp('仅保留外壳');
    toast('移除了 ' + n + ' 个内部方块' + (skip ? '，跳过 ' + skip + ' 个受保护方块' : ''));
  }

  function moveSelection() {
    const b = selBounds();
    if (!b) { toast('请先用 1 / 2 设置选区两个角'); return; }
    const region = S.world.extract(b.x0, b.y0, b.z0, b.x1, b.y1, b.z1);
    S.clipboard = Tpl.fromRegion(region, '剪贴板');
    startOp();
    let removed = 0, skip = 0;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let z = b.z0; z <= b.z1; z++) {
        for (let x = b.x0; x <= b.x1; x++) {
          const cur = S.world.get(x, y, z);
          if (!cur) continue;
          const info = S.world.infoOf(cur);
          const name = info ? info.name.replace('minecraft:', '') : '';
          if (isProtectedName(name)) { skip++; continue; }
          if (setBlock(x, y, z, null)) removed++;
        }
      }
    }
    endOp('剪切选区');
    startStamp(Tpl.fromJson(JSON.parse(Tpl.toJson(S.clipboard))), '剪贴板');
    toast('已剪切 ' + removed + ' 个方块' + (skip ? '（跳过 ' + skip + ' 个受保护方块）' : '') + '，左键贴到新位置');
  }

  function pasteClipboard() {
    if (!S.clipboard) { toast('剪贴板是空的，先复制选区'); return; }
    startStamp(Tpl.fromJson(JSON.parse(Tpl.toJson(S.clipboard))), S.clipboard.name || '剪贴板');
    toast('剪贴板已跟随准星，左键确认，R 旋转，Esc 取消');
  }

  /* ---------------- 模板 / 粘贴 ---------------- */
  function startStamp(tpl, name) {
    S.stamp = { tpl: tpl, yaw: 0, mirrored: null, name: name || tpl.name };
    needsGhostRebuild = true;
    updateStampBase();
    updateHud();
    markDirtyUI();
  }

  function cancelStamp() {
    S.stamp = null;
    S.stampBase = null;
    renderer.setGhost(null);
    S.brushGhostSig = '';
    updateHud();
    markDirtyUI();
  }

  /** 没在贴模板时，用半透明方块把笔刷形状画在准星处 */
  function updateBrushGhost() {
    if (!renderer) return;
    if (S.stamp) return;
    const hoverKey = S.hover ? [S.hover.x, S.hover.y, S.hover.z, S.hover.nx, S.hover.ny, S.hover.nz].join(',') : '';
    const sig = S.mode + '|' + hoverKey + '|' + S.brush.shape + '|' + S.brush.size + '|' + S.brush.density + '|' +
      S.brush.hollow + '|' + S.brush.customId + '|' + (S.active ? S.active.id : '') + '|' + JSON.stringify(S.props) +
      '|' + (S.mode === '2d' ? JSON.stringify(S.layer) : '');
    if (sig === S.brushGhostSig) return;
    S.brushGhostSig = sig;

    if (!S.hover || !S.active || S.mode === 'view') { renderer.setGhost(null); return; }

    let cells;
    if (S.mode === '2d') {
      // 2D：预览"这一次会画到哪一片格子"，含竖直方向按编辑层数拉伸的部分
      cells = brushCells2D(S.hover);
    } else {
      const base = [S.hover.x + S.hover.nx, S.hover.y + S.hover.ny, S.hover.z + S.hover.nz];
      cells = MCBrush.cellsFor(currentBrush(), base[0], base[1], base[2]);
    }
    if (!cells.length || cells.length > 3000) { renderer.setGhost(null); return; }
    const stateId = S.world.intern(stateFor(S.active, activePropsForPlacement(S.active)));
    const items = new Array(cells.length);
    for (let i = 0; i < cells.length; i++) {
      items[i] = { x: cells[i][0], y: cells[i][1], z: cells[i][2], stateId: stateId };
    }
    try { renderer.setGhost(Mesh.buildList(S.world, items)); }
    catch (e) { renderer.setGhost(null); }
  }

  function updateStampBase() {
    if (!S.stamp) return;
    if (S.hover) S.stampBase = [S.hover.x + S.hover.nx, S.hover.y + S.hover.ny, S.hover.z + S.hover.nz];
    else S.stampBase = [0, 0, 0];
    if (needsGhostRebuild) {
      needsGhostRebuild = false;
      buildGhost();
    }
  }

  function rotateStamp() {
    if (!S.stamp) { toast('先选一个模板或复制选区'); return; }
    S.stamp.tpl = Tpl.rotate(S.stamp.tpl, 1);
    S.stamp.yaw = (S.stamp.yaw + 1) % 4;
    needsGhostRebuild = true;
    updateStampBase();
    toast('旋转 90°');
  }

  function mirrorStamp(axis) {
    if (!S.stamp) { toast('先选一个模板或复制选区'); return; }
    axis = axis || 'x';
    S.stamp.tpl = Tpl.mirror(S.stamp.tpl, axis);
    S.stamp.mirrored = S.stamp.mirrored === axis ? null : axis;
    needsGhostRebuild = true;
    updateStampBase();
    const names = { x: '左右镜像 (X)', y: '上下翻转 (Y)', z: '前后镜像 (Z)' };
    toast(names[axis] || '镜像');
  }

  function buildGhost() {
    if (!S.stamp) { renderer.setGhost(null); return; }
    const tpl = S.stamp.tpl;
    const items = tpl.blocks.map(([x, y, z, p]) => ({ x, y, z, stateId: S.world.intern(tpl.palette[p]) }));
    renderer.setGhost(Mesh.buildList(S.world, items));
  }

  function commitStamp() {
    if (!S.stamp || !S.stampBase) return;
    const tpl = S.stamp.tpl;
    const o = S.stampBase;
    const keep = $('#keepExisting').checked;
    const ignoreAirEl = $('#ignoreAir');
    const ignoreAir = ignoreAirEl ? ignoreAirEl.checked : true;
    startOp();
    let n = 0;
    // 「忽略空气」没勾选时：模板包围盒里、模板本身是空气的格子也一起清掉（矩形粘贴）
    if (!ignoreAir && !keep) {
      const has = new Set(tpl.blocks.map(b => b[0] + ',' + b[1] + ',' + b[2]));
      for (let y = 0; y < tpl.size.y; y++) {
        for (let z = 0; z < tpl.size.z; z++) {
          for (let x = 0; x < tpl.size.x; x++) {
            if (has.has(x + ',' + y + ',' + z)) continue;
            const wx = o[0] + x, wy = o[1] + y, wz = o[2] + z;
            if (isProtectedBlockAt(wx, wy, wz)) continue;
            if (S.world.get(wx, wy, wz) !== 0) setBlock(wx, wy, wz, null);
          }
        }
      }
    }
    for (const b of Tpl.blocksOf(tpl, o)) {
      if (isProtectedBlockAt(b.x, b.y, b.z)) continue;
      if (keep && S.world.get(b.x, b.y, b.z) !== 0) continue;
      if (setBlock(b.x, b.y, b.z, b.state)) n++;
    }
    endOp('粘贴模板');
    toast('粘贴了 ' + n + ' 个方块');
    cancelStamp();
  }

  /* ---------------- 自带内容（官方） ---------------- */
  const OFFICIAL_STAGING_KEY = 'mcb.official.staging.v1';

  function isDevMode() {
    try {
      if (/[?&]dev=1(&|$)/.test(location.search)) return true;
      if (location.protocol === 'file:') return true;
      const h = location.hostname;
      if (h === 'localhost' || h === '127.0.0.1') return true;
    } catch (e) { }
    return false;
  }

  function officialId(prefix, data) {
    const s = JSON.stringify(data);
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return prefix + '_' + (h >>> 0).toString(36);
  }

  function loadOfficial() {
    const ship = (typeof KATIRIO_OFFICIAL !== 'undefined' && KATIRIO_OFFICIAL) || {};
    const shipBrushes = Array.isArray(ship.brushes)
      ? ship.brushes.filter(b => b && b.name && Array.isArray(b.offsets) && b.offsets.length) : [];
    const shipTemplates = Array.isArray(ship.templates)
      ? ship.templates.filter(t => t && t.size && Array.isArray(t.palette) && Array.isArray(t.blocks)) : [];
    let staging = { brushes: [], templates: [] };
    try {
      const raw = localStorage.getItem(OFFICIAL_STAGING_KEY);
      if (raw) staging = JSON.parse(raw) || staging;
    } catch (e) { }
    const merge = (a, b) => {
      const out = a.slice();
      for (const it of (b || [])) if (it && it.id && !out.some(x => x.id === it.id)) out.push(it);
      return out;
    };
    S.staging = { brushes: staging.brushes || [], templates: staging.templates || [] };
    S.official = {
      brushes: merge(shipBrushes, S.staging.brushes),
      templates: merge(shipTemplates, S.staging.templates)
    };
  }

  function persistStaging() {
    try { localStorage.setItem(OFFICIAL_STAGING_KEY, JSON.stringify(S.staging)); } catch (e) { }
  }

  function promoteBrush(c) {
    const item = { id: officialId('off_b', { name: c.name, offsets: c.offsets }), name: c.name, offsets: c.offsets };
    if (S.official.brushes.some(x => x.id === item.id)) { toast('这个笔刷已经是自带笔刷了'); return; }
    S.staging.brushes.push(item);
    S.official.brushes.push(item);
    persistStaging();
    renderBrushDialog();
    updateDevUI();
    toast('已加入自带笔刷：' + item.name);
  }

  function promoteTemplate(tpl) {
    const j = JSON.parse(Tpl.toJson(tpl));
    const item = {
      id: officialId('off_t', { name: j.name, size: j.size, blocks: j.blocks }),
      name: j.name, size: j.size, palette: j.palette, blocks: j.blocks
    };
    if (S.official.templates.some(x => x.id === item.id)) { toast('这个模板已经是自带模板了'); return; }
    S.staging.templates.push(item);
    S.official.templates.push(item);
    persistStaging();
    renderTemplates();
    updateDevUI();
    toast('已加入自带模板：' + item.name);
  }

  function officialData() {
    return {
      version: 1,
      brushes: S.official.brushes.map(b => ({ id: b.id, name: b.name, offsets: b.offsets })),
      templates: S.official.templates.map(t => ({ id: t.id, name: t.name, size: t.size, palette: t.palette, blocks: t.blocks }))
    };
  }

  function officialFileText() {
    return '/* Katirio 自带内容 —— 由开发模式导出，覆盖 js/official.js 后运行发布脚本。 */\n' +
      '(function (root) {\n  root.KATIRIO_OFFICIAL = ' + JSON.stringify(officialData(), null, 2) + ';\n})(typeof window !== \'undefined\' ? window : globalThis);\n';
  }

  function exportOfficialFile() {
    download(officialFileText(), 'official.js', 'text/javascript');
    toast('已导出 official.js：替换 mc-builder\\js\\official.js 后运行 发布.bat');
  }

  function clearOfficialStaging() {
    S.staging = { brushes: [], templates: [] };
    try { localStorage.removeItem(OFFICIAL_STAGING_KEY); } catch (e) { }
    loadOfficial();
    renderTemplates();
    renderBrushDialog();
    updateDevUI();
    toast('已清空自带草稿（official.js 里的内容还在）');
  }

  function updateDevUI() {
    const dev = isDevMode();
    const sec = $('#devSection');
    if (sec) sec.hidden = !dev;
    const badge = $('#devBadge');
    if (badge) badge.hidden = !dev;
    const info = $('#devInfo');
    if (info) {
      const staged = S.staging.brushes.length + S.staging.templates.length;
      info.textContent = '自带内容：' + S.official.brushes.length + ' 个笔刷、' + S.official.templates.length + ' 个模板' +
        (staged ? '（其中 ' + staged + ' 个是本机草稿）' : '');
    }
  }

  /* ---------------- 开发模式：选区 → 自带模板 ---------------- */
  function openSelTplDialog() {
    const b = selBounds();
    if (!b) { toast('请先框选一个区域（1 / 2 键或选区模式）'); return; }
    const nameEl = $('#selTplName');
    if (nameEl) nameEl.value = '';
    const info = $('#selTplInfo');
    if (info) info.textContent = '当前选区 ' + (b.x1 - b.x0 + 1) + ' × ' + (b.y1 - b.y0 + 1) + ' × ' + (b.z1 - b.z0 + 1);
    $('#selTplDlg').showModal();
  }

  function selectionBlocks() {
    const b = selBounds();
    if (!b) return null;
    const blocks = [];
    for (let y = b.y0; y <= b.y1; y++) {
      for (let z = b.z0; z <= b.z1; z++) {
        for (let x = b.x0; x <= b.x1; x++) {
          if (S.world.get(x, y, z) !== 0) blocks.push({ x: x, y: y, z: z });
        }
      }
    }
    return blocks;
  }

  function selToOfficialBrush() {
    const blocks = selectionBlocks();
    if (!blocks || !blocks.length) { toast('选区里没有方块'); return; }
    if (blocks.length > 4000) { toast('选区太大（' + blocks.length + ' 格），笔刷模板最多 4000 格'); return; }
    const offsets = MCBrush.offsetsFromBlocks(blocks);
    const nameEl = $('#selTplName');
    const name = ((nameEl && nameEl.value) || '').trim() || ('自带笔刷 ' + (S.official.brushes.length + 1));
    const item = { id: officialId('off_b', { name: name, offsets: offsets }), name: name, offsets: offsets };
    if (S.official.brushes.some(x => x.id === item.id)) { toast('已经有相同的自带笔刷了'); return; }
    S.staging.brushes.push(item);
    S.official.brushes.push(item);
    persistStaging();
    renderBrushDialog();
    updateDevUI();
    $('#selTplDlg').close();
    toast('已加入自带笔刷模板：' + name + '（' + offsets.length + ' 格）');
  }

  function selToOfficialTemplate() {
    const b = selBounds();
    if (!b) { toast('请先框选一个区域'); return; }
    const region = S.world.extract(b.x0, b.y0, b.z0, b.x1, b.y1, b.z1);
    const nameEl = $('#selTplName');
    const name = ((nameEl && nameEl.value) || '').trim() || ('自带模板 ' + (S.official.templates.length + 1));
    const tpl = Tpl.fromRegion(region, name);
    promoteTemplate(tpl);
    $('#selTplDlg').close();
  }

  /* ---------------- 模板库 ---------------- */
  function loadTemplates() {
    try {
      const raw = localStorage.getItem(TEMPLATE_KEY);
      S.tpls = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(S.tpls)) S.tpls = [];
    } catch (e) { S.tpls = []; }
  }

  function persistTemplates() {
    try { localStorage.setItem(TEMPLATE_KEY, JSON.stringify(S.tpls)); }
    catch (e) { toast('模板库保存失败（浏览器存储已满）'); }
  }

  function saveSelectionAsTemplate() {
    const b = selBounds();
    if (!b) { toast('请先设置选区，再把选区存成模板'); return; }
    const region = S.world.extract(b.x0, b.y0, b.z0, b.x1, b.y1, b.z1);
    const name = prompt('给这个模板起个名字（例如：窗-双扇、门框-拱形）', '新模板');
    if (name === null) return;
    const tpl = Tpl.fromRegion(region, name || '新模板');
    S.tpls.unshift(tpl);
    if (S.tpls.length > 60) S.tpls.length = 60;
    persistTemplates();
    renderTemplates();
    toast('已保存模板：' + tpl.name);
  }

  /* ---------------- 模板库导出 / 导入 ---------------- */
  function templatesToJSON() {
    return JSON.stringify({
      format: 'mcb-templates',
      version: 1,
      templates: S.tpls.map(t => JSON.parse(Tpl.toJson(t)))
    });
  }

  function mergeTemplates(obj) {
    if (!obj || obj.format !== 'mcb-templates' || !Array.isArray(obj.templates)) {
      throw new Error('不是模板库文件');
    }
    let added = 0;
    for (const item of obj.templates) {
      if (!item || !item.palette || !item.blocks || !item.size) continue;
      const tpl = Tpl.fromJson(item);
      tpl.id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + added;
      S.tpls.unshift(tpl);
      added++;
      if (S.tpls.length > 60) S.tpls.length = 60;
    }
    persistTemplates();
    renderTemplates();
    return added;
  }

  function exportTemplates() {
    if (!S.tpls.length) { toast('模板库是空的'); return; }
    download(templatesToJSON(), 'Katirio-模板库-' + timestamp() + '.json', 'application/json');
    toast('已导出 ' + S.tpls.length + ' 个模板');
  }

  async function importTemplatesFile(file) {
    try {
      const text = await file.text();
      const n = mergeTemplates(JSON.parse(text));
      toast('导入 ' + n + ' 个模板');
    } catch (e) {
      toast('模板库导入失败：' + e.message);
    }
  }

  function templateCard(tpl, isOfficial) {
    const el = document.createElement('div');
    el.className = 'tpl';
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 96;
    el.appendChild(cv);
    if (isOfficial) {
      const badge = document.createElement('span');
      badge.className = 'tbadge';
      badge.textContent = '自带';
      el.appendChild(badge);
    }
    const nm = document.createElement('div');
    nm.className = 'tname';
    nm.textContent = tpl.name + ' (' + tpl.size.x + '×' + tpl.size.y + '×' + tpl.size.z + ')';
    el.appendChild(nm);

    if (!isOfficial) {
      const del = document.createElement('button');
      del.className = 'tdel';
      del.textContent = '×';
      del.title = '删除模板';
      del.addEventListener('click', (ev) => {
        ev.stopPropagation();
        S.tpls = S.tpls.filter(t => t !== tpl);
        persistTemplates();
        renderTemplates();
      });
      el.appendChild(del);

      if (isDevMode()) {
        const star = document.createElement('button');
        star.className = 'tstar';
        star.textContent = '★';
        star.title = '设为自带模板（开发模式）';
        star.addEventListener('click', (ev) => {
          ev.stopPropagation();
          promoteTemplate(tpl);
        });
        el.appendChild(star);
      }
    }

    el.addEventListener('click', () => {
      startStamp(Tpl.fromJson(JSON.parse(Tpl.toJson(tpl))), tpl.name);
      toast('模板已跟随准星，左键确认，R 旋转，Esc 取消');
    });
    try { Tpl.renderThumb(cv, tpl); } catch (e) { /* 忽略缩略图错误 */ }
    return el;
  }

  function renderTemplates() {
    const box = $('#tplList');
    box.innerHTML = '';
    const official = S.official.templates;
    const mine = S.tpls;
    if (!official.length && !mine.length) {
      const d = document.createElement('div');
      d.className = 'tplEmpty';
      d.textContent = '还没有模板。框选一块区域后点「存选区为模板」，就能反复使用门框、窗之类的构件。';
      box.appendChild(d);
      return;
    }
    if (official.length) {
      const h = document.createElement('div');
      h.className = 'tplGroup';
      h.textContent = '自带模板';
      box.appendChild(h);
      for (const t of official) box.appendChild(templateCard(t, true));
    }
    if (mine.length) {
      const h = document.createElement('div');
      h.className = 'tplGroup';
      h.textContent = '我的模板';
      box.appendChild(h);
      for (const t of mine) box.appendChild(templateCard(t, false));
    }
  }

  /* ---------------- 笔刷 ---------------- */
  const CUSTOM_BRUSH_KEY = 'mcb.brushes.v1';

  function loadCustomBrushes() {
    try {
      const raw = localStorage.getItem(CUSTOM_BRUSH_KEY);
      S.customBrushes = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(S.customBrushes)) S.customBrushes = [];
    } catch (e) { S.customBrushes = []; }
  }

  function persistCustomBrushes() {
    try { localStorage.setItem(CUSTOM_BRUSH_KEY, JSON.stringify(S.customBrushes)); } catch (e) { }
  }

  function findBrushById(id) {
    return S.customBrushes.filter(x => x.id === id)[0] ||
      S.official.brushes.filter(x => x.id === id)[0] || null;
  }

  function currentBrush() {
    const b = S.brush;
    if (b.shape === 'custom') {
      const c = findBrushById(b.customId);
      return { shape: 'custom', offsets: c ? c.offsets : [], size: 1 };
    }
    return { shape: b.shape, size: b.size, density: b.density, hollow: b.hollow };
  }

  function customBrushName() {
    const c = findBrushById(S.brush.customId);
    return c ? c.name : '未选择';
  }

  function brushText() {
    if (S.brush.shape === 'custom') return '自定义 ' + customBrushName();
    return MCBrush.describe(S.brush);
  }

  function updateBrushLabel() {
    const el = $('#brushLabel');
    if (el) el.textContent = brushText();
  }

  function resetBrushGhost() { S.brushGhostSig = ''; }

  function setBrushShape(shape) {
    S.brush.shape = shape;
    if (shape === 'custom' && !S.brush.customId) {
      const first = S.customBrushes[0] || S.official.brushes[0];
      S.brush.customId = first ? first.id : null;
    }
    resetBrushGhost();
    updateBrushLabel();
    renderBrushDialog();
  }

  function renderBrushDialog() {
    if (!$('#brushDlg')) return;
    $$('#brushShapes button').forEach(b => b.classList.toggle('on', b.getAttribute('data-shape') === S.brush.shape));
    $('#brushSize').value = String(S.brush.size);
    $('#brushSizeVal').textContent = S.brush.size;
    $('#brushDensity').value = String(Math.round(S.brush.density * 100));
    $('#brushDensityVal').textContent = Math.round(S.brush.density * 100) + '%';
    $('#brushHollow').checked = !!S.brush.hollow;
    $('#densityField').hidden = S.brush.shape !== 'irregular';
    $('#customField').hidden = S.brush.shape !== 'custom';

    const tips = {
      cube: '方块笔刷：一次画一个立方体。',
      sphere: '球形笔刷：画球，立方体的角会被削掉。',
      cylinder: '圆柱笔刷：上下平齐的圆盘柱，适合做树冠、柱子。',
      irregular: '不规则笔刷：在球体内随机取点，密度越高越满，适合碎石堆、植被、自然地形。',
      custom: '自定义笔刷：形状取自你框选的那块区域，刷出来用什么方块由手上选的方块决定。'
    };
    $('#brushTip').textContent = tips[S.brush.shape] || '';
    renderBrushChips();
  }

  function brushChip(c, isOfficial) {
    const chip = document.createElement('span');
    chip.className = 'chip' + (c.id === S.brush.customId ? ' on' : '');
    const label = document.createElement('span');
    label.textContent = c.name + ' (' + c.offsets.length + ')';
    chip.appendChild(label);
    if (isOfficial) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = '自带';
      chip.appendChild(badge);
    }
    chip.addEventListener('click', () => {
      S.brush.shape = 'custom';
      S.brush.customId = c.id;
      resetBrushGhost();
      updateBrushLabel();
      renderBrushDialog();
    });

    if (!isOfficial) {
      if (isDevMode()) {
        const star = document.createElement('span');
        star.className = 'star';
        star.textContent = '★';
        star.title = '设为自带笔刷（开发模式）';
        star.addEventListener('click', (ev) => {
          ev.stopPropagation();
          promoteBrush(c);
        });
        chip.appendChild(star);
      }
      const del = document.createElement('span');
      del.className = 'x';
      del.textContent = '×';
      del.title = '删除这个笔刷';
      del.addEventListener('click', (ev) => {
        ev.stopPropagation();
        S.customBrushes = S.customBrushes.filter(x => x.id !== c.id);
        if (S.brush.customId === c.id) {
          const next = S.customBrushes[0] || S.official.brushes[0];
          S.brush.customId = next ? next.id : null;
        }
        persistCustomBrushes();
        resetBrushGhost();
        updateBrushLabel();
        renderBrushDialog();
      });
      chip.appendChild(del);
    }
    return chip;
  }

  function renderBrushChips() {
    const box = $('#brushList');
    if (!box) return;
    box.innerHTML = '';
    const official = S.official.brushes;
    const mine = S.customBrushes;
    if (!official.length && !mine.length) {
      const d = document.createElement('div');
      d.className = 'hint';
      d.textContent = '还没有自定义笔刷。';
      box.appendChild(d);
      return;
    }
    if (official.length) {
      const h = document.createElement('div');
      h.className = 'sub';
      h.textContent = '自带笔刷';
      box.appendChild(h);
      for (const c of official) box.appendChild(brushChip(c, true));
    }
    if (mine.length) {
      const h = document.createElement('div');
      h.className = 'sub';
      h.textContent = '我的笔刷';
      box.appendChild(h);
      for (const c of mine) box.appendChild(brushChip(c, false));
    }
  }

  function brushFromSelection() {
    const b = selBounds();
    if (!b) { toast('请先用 1 / 2 框选一块区域'); return; }
    const blocks = [];
    for (let y = b.y0; y <= b.y1; y++) {
      for (let z = b.z0; z <= b.z1; z++) {
        for (let x = b.x0; x <= b.x1; x++) {
          if (S.world.get(x, y, z) !== 0) blocks.push({ x: x, y: y, z: z });
        }
      }
    }
    if (!blocks.length) { toast('选区里没有方块'); return; }
    if (blocks.length > 4000) { toast('选区太大（' + blocks.length + ' 格），笔刷最多 4000 格'); return; }
    const offsets = MCBrush.offsetsFromBlocks(blocks);
    const nameEl = $('#brushName');
    const name = ((nameEl && nameEl.value) || '').trim() || ('笔刷 ' + (S.customBrushes.length + 1));
    const item = {
      id: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: name,
      offsets: offsets
    };
    S.customBrushes.unshift(item);
    if (S.customBrushes.length > 24) S.customBrushes.length = 24;
    persistCustomBrushes();
    S.brush.shape = 'custom';
    S.brush.customId = item.id;
    if (nameEl) nameEl.value = '';
    resetBrushGhost();
    updateBrushLabel();
    renderBrushDialog();
    toast('笔刷「' + name + '」已创建（' + offsets.length + ' 格）');
  }

  function adjustBrushSize(delta) {
    let size = S.brush.size + delta;
    if (size < 1) size = 1;
    if (size > 15) size = 15;
    if (size % 2 === 0) size += (delta > 0 ? 1 : -1);
    S.brush.size = Math.max(1, Math.min(15, size));
    resetBrushGhost();
    updateBrushLabel();
    renderBrushDialog();
    toast('笔刷大小 ' + S.brush.size);
  }

  /* ---------------- 建筑框架 / 分享码 ---------------- */
  function openFrameDialog() {
    renderPresetCards();
    $('#frameDlg').showModal();
  }

  function renderPresetCards() {
    const box = $('#presetList');
    if (!box || box.getAttribute('data-ready')) return;
    box.setAttribute('data-ready', '1');
    box.innerHTML = '';
    for (const tpl of Presets.list()) {
      const card = document.createElement('div');
      card.className = 'card';
      const cv = document.createElement('canvas');
      cv.width = 132;
      cv.height = 96;
      card.appendChild(cv);
      const nm = document.createElement('div');
      nm.className = 'cname';
      nm.textContent = tpl.name;
      card.appendChild(nm);
      const cat = document.createElement('div');
      cat.className = 'ccat';
      cat.textContent = tpl.cat + ' · ' + tpl.blocks.length + ' 格';
      card.appendChild(cat);
      card.addEventListener('click', () => {
        $('#frameDlg').close();
        startStamp(Tpl.fromJson(JSON.parse(Tpl.toJson(tpl))), tpl.name);
        toast('「' + tpl.name + '」跟着准星了，左键确认、R 旋转');
      });
      box.appendChild(card);
      try { Tpl.renderThumb(cv, tpl); } catch (e) { }
    }
  }

  async function generateShareCode() {
    const b = selBounds();
    const bounds = b || S.world.bounds();
    if (!bounds) { toast('世界还是空的，先搭点东西'); return; }
    const region = S.world.extract(bounds.x0, bounds.y0, bounds.z0, bounds.x1, bounds.y1, bounds.z1);
    const tpl = Tpl.fromRegion(region, S.projectName + (b ? ' 选区' : ' 整栋'));
    try {
      const code = await ShareCode.encodeTemplate(tpl);
      $('#shareText').value = code;
      $('#shareInfo').textContent =
        '尺寸 ' + tpl.size.x + '×' + tpl.size.y + '×' + tpl.size.z +
        '　方块 ' + tpl.blocks.length + ' 个　分享码 ' + code.length + ' 字符' +
        (b ? '' : '（没有选区，导出的是整栋建筑）');
    } catch (e) {
      toast('生成失败：' + e.message);
    }
  }

  async function importShareCode() {
    const code = ($('#shareText').value || '').trim();
    if (!code) { toast('先把分享码粘进框里'); return; }
    try {
      const tpl = await ShareCode.decodeTemplate(code);
      S.tpls.unshift(tpl);
      if (S.tpls.length > 60) S.tpls.length = 60;
      persistTemplates();
      renderTemplates();
      $('#frameDlg').close();
      startStamp(tpl, tpl.name);
      toast('已导入「' + tpl.name + '」，左键贴到建筑上');
    } catch (e) {
      $('#shareInfo').textContent = '导入失败：' + e.message;
    }
  }

  /* ---------------- 模式：建造 / 选区 / 2D 分层 ---------------- */
  function setMode(m) {
    if (m === '2d') {
      if (!selBounds()) { toast('先在「选区」里框选一个区域，再进 2D 编辑'); return; }
      enter2D();
    } else {
      if (S.mode === '2d') exit2D();
      S.mode = m;
    }
    updateModeUI();
    updateHud();
    updateOverlay(true);
  }

  function enter2D() {
    const b = selBounds();
    if (!b) return;
    S.mode = '2d';
    S.cam.pitch = -1.56;
    S.cam.yaw = 0;
    const span = Math.max(b.x1 - b.x0 + 1, b.z1 - b.z0 + 1);
    const cx = (b.x0 + b.x1 + 1) / 2;
    const cz = (b.z0 + b.z1 + 1) / 2;
    S.cam.eye = [cx, b.y1 + 2 + Math.max(8, span * 1.15), cz];
    S.layer.pos = 0;
    clampLayer();
    toast('2D 编辑：滚轮翻层，Ctrl+滚轮缩放，左键拆、右键放');
  }

  function exit2D() {
    S.mode = 'build';
    S.cam.pitch = -0.62;
    S.cam.yaw = -Math.PI * 0.75;
    const b = selBounds();
    if (b) {
      const span = Math.max(b.x1 - b.x0 + 1, b.z1 - b.z0 + 1);
      S.cam.eye = [b.x1 + span * 0.9 + 8, b.y1 + span * 0.7 + 8, b.z1 + span * 0.9 + 8];
    }
  }

  function updateModeUI() {
    const btn = { build: $('#btnModeBuild'), select: $('#btnModeSelect'), '2d': $('#btnMode2D'), view: $('#btnModeView') };
    if (!btn.build) return;
    Object.keys(btn).forEach(k => btn[k] && btn[k].classList.toggle('on', S.mode === k));
    if (btn['2d']) btn['2d'].disabled = !selBounds();
    $('#layerSection').hidden = S.mode !== '2d';
    updateLayerUI();
  }

  function updateLayerUI() {
    const info = $('#layerInfo');
    if (!info) return;
    const lr = layerRange();
    if (!lr) { info.textContent = '还没有选区'; return; }
    const from = lr.pos + 1, to = lr.pos + lr.count;
    info.innerHTML = (S.layer.anchor === 'top' ? '从顶往下 ' : '从底往上 ') +
      '第 <b>' + from + '~' + to + '</b> 层 / 共 ' + lr.total + ' 层　Y = <b>' + lr.y0 + '~' + lr.y1 + '</b>';
    const num = $('#layerCountNum');
    if (num) num.value = String(lr.count);
    const val = $('#layerCountVal');
    if (val) val.textContent = lr.count;
    $('#btnLayerFromBottom').classList.toggle('on', S.layer.anchor !== 'top');
    $('#btnLayerFromTop').classList.toggle('on', S.layer.anchor === 'top');
    updateOverlay(true);
  }

  function setLayerCount(n) {
    const b = selBounds();
    const H = b ? b.y1 - b.y0 + 1 : 1;
    S.layer.count = Math.max(1, Math.min(n | 0 || 1, H));
    clampLayer();
    updateLayerUI();
    updateHud();
  }

  /** delta > 0 表示往上一层（+Y），两种计数方向都按"世界高度"理解 */
  function moveLayer(delta) {
    const d = S.layer.anchor === 'top' ? -delta : delta;
    S.layer.pos = (S.layer.pos | 0) + d;
    clampLayer();
    updateLayerUI();
    updateHud();
    updateHover();
  }

  /** 切换从哪一端开始数：回到该端的第一层（滚轮/按钮都从这一端往里走） */
  function setLayerAnchor(a) {
    if (!selBounds()) return;
    S.layer.anchor = a === 'top' ? 'top' : 'bottom';
    S.layer.pos = 0;
    clampLayer();
    updateLayerUI();
    updateHud();
    updateHover();
  }

  /**
   * 2D 笔刷：先在水平面上取笔刷形状（footprint），
   * 再沿编辑层数竖直拉伸——即"画一层平面图，厚度 = 编辑层数"
   */
  function brushCells2D(cell) {
    const lr = layerRange();
    if (!lr) return [];
    const flat = MCBrush.cellsFor(currentBrush(), cell.x, cell.y, cell.z)
      .filter(([x, y, z]) => y === cell.y && x >= lr.sel.x0 && x <= lr.sel.x1 && z >= lr.sel.z0 && z <= lr.sel.z1);
    const out = [];
    for (const [x, , z] of flat) {
      for (let y = lr.y0; y <= lr.y1; y++) out.push([x, y, z]);
    }
    return out;
  }

  function placeAt2D() {
    const lr = layerRange();
    if (!lr) return;
    const def = S.active;
    if (!def) { toast('请先在左边选一个方块'); return; }
    const cell = pick2D();
    if (!cell) { toast('把光标移到选区上方'); return; }
    const props = activePropsForPlacement(def);
    startOp();
    let n = 0;
    for (const [x, y, z] of brushCells2D(cell)) {
      if (S.world.get(x, y, z) !== 0) continue;
      if (def.shape === 'door') {
        // 门要占两格：下半在当前位置，上半补在它上面
        if (setBlock(x, y, z, stateFor(def, Object.assign({}, props, { half: 'lower' })))) n++;
        const id2 = S.world.get(x, y + 1, z);
        if (!id2) setBlock(x, y + 1, z, stateFor(def, Object.assign({}, props, { half: 'upper' })));
      } else if (setBlock(x, y, z, stateFor(def, props))) {
        n++;
      }
    }
    endOp('2D 放置');
    if (!n) toast('当前层这里已经有方块了');
  }

  function breakAt2D() {
    const lr = layerRange();
    if (!lr) return;
    const cell = pick2D();
    if (!cell) return;
    startOp();
    let n = 0;
    for (const [x, y, z] of brushCells2D(cell)) {
      const id = S.world.get(x, y, z);
      if (id === 0) continue;
      const info = S.world.infoOf(id);
      setBlock(x, y, z, null);
      n++;
      if (info && info.def && info.def.shape === 'door') {
        if (info.props.half === 'upper') setBlock(x, y - 1, z, null);
        else setBlock(x, y + 1, z, null);
      }
    }
    endOp('2D 拆除');
  }

  /* ---------------- 导入导出 ---------------- */
  function currentRegion(useSelection) {
    const b = useSelection ? selBounds() : null;
    const bounds = b || S.world.bounds();
    if (!bounds) return null;
    return S.world.extract(bounds.x0, bounds.y0, bounds.z0, bounds.x1, bounds.y1, bounds.z1);
  }

  /* ---------------- 导出：OBJ / PNG ---------------- */
  const OBJ_FACES = [
    { n: [1, 0, 0], v: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], off: [1, 0, 0] },
    { n: [-1, 0, 0], v: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], off: [-1, 0, 0] },
    { n: [0, 1, 0], v: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], off: [0, 1, 0] },
    { n: [0, -1, 0], v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], off: [0, -1, 0] },
    { n: [0, 0, 1], v: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], off: [0, 0, 1] },
    { n: [0, 0, -1], v: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], off: [0, 0, -1] }
  ];

  function hexRgb(hex) {
    const h = String(hex || '').replace('#', '');
    if (h.length < 6) return [0.6, 0.6, 0.6];
    return [
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255
    ];
  }

  /** 把 region 导出成 OBJ 文本：外露面 + 顶点颜色（v 后三个数是 r g b） */
  function buildOBJ(region) {
    const { sx, sy, sz, palette, data } = region;
    const airIdx = palette.indexOf('minecraft:air');
    const colorCache = new Map();
    const transpCache = new Map();
    const colOf = (pi) => {
      let c = colorCache.get(pi);
      if (c) return c;
      const def = Blocks.get((palette[pi] || '').split('[')[0]);
      c = def && def.color ? hexRgb(def.color) : [0.6, 0.6, 0.6];
      colorCache.set(pi, c);
      return c;
    };
    const isTransp = (pi) => {
      let t = transpCache.get(pi);
      if (t !== undefined) return t;
      const def = Blocks.get((palette[pi] || '').split('[')[0]);
      t = !!(def && def.transparent);
      transpCache.set(pi, t);
      return t;
    };
    const get = (x, y, z) =>
      (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) ? -1 : data[(y * sz + z) * sx + x];

    const out = [
      '# Katirio OBJ export',
      '# 单位：格；顶点颜色写在 v 的 r g b（0-1）',
      'o Katirio'
    ];
    for (const F of OBJ_FACES) out.push('vn ' + F.n.join(' '));

    let vbase = 0, faces = 0;
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        for (let x = 0; x < sx; x++) {
          const pi = data[(y * sz + z) * sx + x];
          if (pi === airIdx || pi === undefined) continue;
          const c = colOf(pi);
          const cs = c[0].toFixed(3) + ' ' + c[1].toFixed(3) + ' ' + c[2].toFixed(3);
          for (let f = 0; f < 6; f++) {
            const F = OBJ_FACES[f];
            const nb = get(x + F.off[0], y + F.off[1], z + F.off[2]);
            if (nb !== -1 && nb !== airIdx) {
              if (nb === pi) continue;
              if (!isTransp(nb)) continue;
            }
            for (let k = 0; k < 4; k++) {
              const p = F.v[k];
              out.push('v ' + (x + p[0]) + ' ' + (y + p[1]) + ' ' + (z + p[2]) + ' ' + cs);
            }
            const ni = f + 1;
            out.push('f ' + (vbase + 1) + '//' + ni + ' ' + (vbase + 2) + '//' + ni + ' ' +
              (vbase + 3) + '//' + ni + ' ' + (vbase + 4) + '//' + ni);
            vbase += 4;
            faces++;
          }
        }
      }
    }
    return { text: out.join('\n') + '\n', faces: faces };
  }

  /** 当前画面 PNG（只含 3D 视图，不含界面） */
  function exportPNG(base) {
    try {
      const lr = S.mode === '2d' ? layerRange() : null;
      renderer.render({
        eye: S.cam.eye,
        dir: camDir(),
        up: cameraUp(),
        fov: S.cam.fov,
        ghostOffset: S.stamp ? S.stampBase : [0, 0, 0],
        layerOn: !!lr,
        layerRange: lr ? [lr.y0, lr.y1] : null
      });
      const url = canvas.toDataURL('image/png');
      const bin = atob(url.split(',')[1]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      download(bytes, base + '.png');
      toast('已保存当前画面 PNG（' + canvas.width + '×' + canvas.height + '）');
      return bytes.length;
    } catch (e) {
      console.error(e);
      toast('PNG 导出失败：' + e.message);
      return 0;
    }
  }

  async function doExport(kind) {
    const onlySel = $('#onlySel').checked;
    const base = (S.projectName || 'building').replace(/[\\/:*?"<>|]/g, '_') + '-' + timestamp();
    if (kind === 'png') { exportPNG(base); return; }
    if (onlySel && !selBounds()) { toast('勾选了「只导出选区」，但还没有选区'); return; }
    const region = currentRegion(onlySel);
    if (!region) { toast('这个世界还是空的，先搭点东西吧'); return; }
    const meta = {
      name: S.projectName,
      author: 'Katirio',
      description: '由Katirio生成',
      dataVersion: Schem.DATA_VERSION
    };
    try {
      if (kind === 'obj') {
        if (region.sx * region.sy * region.sz > 4000000) toast('模型有点大，正在生成，请稍等…');
        const obj = buildOBJ(region);
        download(obj.text, base + '.obj', 'text/plain');
        toast('已导出 .obj：' + obj.faces + ' 个面（带顶点颜色）');
        return;
      }
      if (kind === 'json') {
        const text = Schem.projectToJson(region, S.projectName);
        download(text, base + '.json', 'application/json');
        S.savedSignature = S.world.signature;
        toast('已导出工程 .json');
        return;
      }
      let bytes, ext, label, note = '';
      if (kind === 'litematic') {
        bytes = await NBT.gzip(Schem.buildLitematic(region, meta));
        ext = '.litematic'; label = '投影模组文件';
      } else if (kind === 'schem') {
        bytes = await NBT.gzip(Schem.buildSchem(region, meta));
        ext = '.schem'; label = 'WorldEdit 原理图';
      } else if (kind === 'schematic') {
        const res = Schem.buildLegacySchematic(region, meta);
        bytes = await NBT.gzip(res.bytes);
        ext = '.schematic'; label = '旧版 WorldEdit 原理图';
        if (res.skipped > 0) {
          const names = Array.from(res.skippedNames.keys()).slice(0, 5).join('、');
          note = '；旧格式不支持 ' + res.skipped + ' 个方块（' + names + (res.skippedNames.size > 5 ? ' 等' : '') + '），已跳过';
        }
      } else if (kind === 'nbt') {
        if (region.sx > 48 || region.sy > 48 || region.sz > 48) {
          toast('结构方块最多 48×48×48，当前 ' + region.sx + '×' + region.sy + '×' + region.sz);
        }
        bytes = await NBT.gzip(Schem.buildStructure(region, meta));
        ext = '.nbt'; label = '结构方块文件';
      }
      download(bytes, base + ext);
      toast('已导出' + label + '：' + region.sx + '×' + region.sy + '×' + region.sz + note);
    } catch (e) {
      console.error(e);
      toast('导出失败：' + e.message);
    }
  }

  async function importFile(file) {
    try {
      toast('正在读取 ' + file.name + ' …');
      const buf = new Uint8Array(await file.arrayBuffer());
      const region = await Schem.parseAny(file.name, buf);
      const volume = region.sx * region.sy * region.sz;
      if (volume > 8000000) {
        toast('这个文件太大了（' + volume + ' 格），可能会卡住');
      }
      const b = S.world.bounds();
      const ox = b ? b.x1 + 6 - region.x0 : -region.x0;
      const oy = -region.y0;
      const oz = -region.z0;
      const edits = S.world.apply(region, ox, oy, oz);
      S.undo.push({ label: '导入', edits });
      S.redo.length = 0;
      if (region.meta && region.meta.name && S.projectName === '未命名建筑') {
        S.projectName = region.meta.name;
      }
      markDirtyUI();
      // 把视角移到导入内容附近
      const cx = ox + region.x0 + region.sx / 2;
      const cz = oz + region.z0 + region.sz / 2;
      const cy = oy + region.y0 + region.sy / 2;
      S.cam.eye = [cx + region.sx * 0.9 + 6, cy + region.sy * 0.8 + 6, cz + region.sz * 0.9 + 6];
      const skippedNote = region.meta && region.meta.skipped ? '，跳过 ' + region.meta.skipped + ' 个旧格式不支持的方块' : '';
      toast('已导入：' + region.sx + '×' + region.sy + '×' + region.sz + '（' + (region.meta ? region.meta.format : '') + '）' + skippedNote);
    } catch (e) {
      console.error(e);
      toast('导入失败：' + e.message);
    }
  }

  async function openProject(file) {
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const region = await Schem.parseAny(file.name, buf);
      if (!confirm('打开工程会替换当前内容，继续吗？')) return;
      resetWorld();
      // 各格式的 region 已自带原点坐标（工程 JSON 会保存 origin），直接按原坐标落位
      const edits = S.world.apply(region, 0, 0, 0);
      S.undo = []; S.redo = [];
      S.projectName = (region.meta && region.meta.name) || '未命名建筑';
      markDirtyUI();
      const bounds = S.world.bounds();
      if (bounds) {
        S.cam.eye = [bounds.x1 + 8, Math.max(bounds.y1 + 6, 10), bounds.z1 + 8];
      }
      toast('工程已打开');
    } catch (e) {
      console.error(e);
      toast('打开失败：' + e.message);
    }
  }

  /* ---------------- 世界重置 ---------------- */
  function resetWorld() {
    // 清掉渲染缓存
    for (const ck of Array.from(renderer.chunks.keys())) renderer.removeChunk(ck);
    S.world = new World();
    S.world.markAllDirty();
    S.sel = { a: null, b: null };
    S.undo = []; S.redo = [];
    S.clipboard = null;
    cancelStamp();
    markDirtyUI();
  }

  /* ---------------- 相机 ---------------- */
  function updateCamera(dt) {
    const k = S.keys;
    const fast = k.has('Control') ? 3 : 1;
    const slow = k.has('Alt') ? 0.3 : 1;
    const walk = !!(S.show && S.show.walk);
    const speed = walk ? 5.2 : S.cam.speed * fast * slow;

    // 虚拟摇杆优先：左右/前后 或 左右/上下
    if (S.joystick.active) {
      const jx = S.joystick.x, jy = S.joystick.y;
      const sp = speed * dt;
      if (S.mode === '2d') {
        if (S.joystick.mode === 'lr') {
          S.cam.eye[0] += jx * sp;
          S.cam.eye[2] -= jy * sp;
        } else {
          S.cam.eye[1] = Math.max(3, Math.min(400, S.cam.eye[1] * Math.exp(-jy * dt * 1.6)));
        }
        updateHover();
        return;
      }
      const basis = camBasis();
      const flat = norm([basis.dir[0], 0, basis.dir[2]]);
      if (S.joystick.mode === 'lr') {
        S.cam.eye[0] += (basis.right[0] * jx + flat[0] * jy) * sp;
        S.cam.eye[2] += (basis.right[2] * jx + flat[2] * jy) * sp;
      } else {
        S.cam.eye[0] += basis.right[0] * jx * sp;
        S.cam.eye[2] += basis.right[2] * jx * sp;
        S.cam.eye[1] += jy * sp;
      }
      updateHover();
      return;
    }

    // 2D 俯视模式：WASD 平移地图（东=右、北=上），Space/Shift 调高度
    // 「上下」模式里 W/S 改为调高度（和摇杆的上下模式一致）
    if (S.mode === '2d') {
      const udMode = S.joystick.mode === 'ud';
      let mx = 0, mz = 0, my = 0;
      if (k.has('w') || k.has('W') || k.has('ArrowUp')) { if (udMode) my += 1; else mz -= 1; }
      if (k.has('s') || k.has('S') || k.has('ArrowDown')) { if (udMode) my -= 1; else mz += 1; }
      if (k.has('d') || k.has('D') || k.has('ArrowRight')) mx += 1;
      if (k.has('a') || k.has('A') || k.has('ArrowLeft')) mx -= 1;
      if (k.has(' ')) my += 1;
      if (k.has('Shift')) my -= 1;
      if (!mx && !mz && !my) return;
      const s = speed * dt;
      S.cam.eye[0] += mx * s;
      S.cam.eye[2] += mz * s;
      S.cam.eye[1] = Math.max(2, S.cam.eye[1] + my * s * 1.5);
      updateHover();
      return;
    }

    const dir = camDir();
    let fx = dir[0], fz = dir[2];
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl; fz /= fl;
    const rx = -fz, rz = fx;

    const udMode = S.joystick.mode === 'ud';
    let mx = 0, my = 0, mz = 0;
    if (k.has('w') || k.has('W') || k.has('ArrowUp')) { if (udMode) my += 1; else { mx += fx; mz += fz; } }
    if (k.has('s') || k.has('S') || k.has('ArrowDown')) { if (udMode) my -= 1; else { mx -= fx; mz -= fz; } }
    if (k.has('d') || k.has('D') || k.has('ArrowRight')) { mx += rx; mz += rz; }
    if (k.has('a') || k.has('A') || k.has('ArrowLeft')) { mx -= rx; mz -= rz; }
    if (k.has(' ')) my += 1;
    if (k.has('Shift')) my -= 1;
    if (walk) my = 0;   // 第一人称漫游：只在地面走，不上下飞

    const l = Math.hypot(mx, my, mz);
    if (l > 0) {
      const s = (speed * dt) / l;
      S.cam.eye[0] += mx * s;
      S.cam.eye[1] += my * s;
      S.cam.eye[2] += mz * s;
      updateHover();
    }
  }

  /* ---------------- 叠层线框 ---------------- */
  function pushBox(arr, x0, y0, z0, x1, y1, z1, c) {
    const p = [
      [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
      [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]
    ];
    const e = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    for (const [a, b] of e) {
      arr.push(p[a][0], p[a][1], p[a][2], c[0], c[1], c[2]);
      arr.push(p[b][0], p[b][1], p[b][2], c[0], c[1], c[2]);
    }
  }

  function updateOverlay(force) {
    const lrSig = S.mode === '2d' ? (function () {
      const lr = layerRange();
      return lr ? lr.y0 + ',' + lr.y1 : '';
    })() : '';
    const sig = [
      S.mode, lrSig,
      S.hover ? [S.hover.x, S.hover.y, S.hover.z, S.hover.nx, S.hover.ny, S.hover.nz].join(',') : '',
      S.sel.a ? S.sel.a.join(',') : '', S.sel.b ? S.sel.b.join(',') : '',
      S.stampBase ? S.stampBase.join(',') : '',
      S.stamp ? (S.stamp.tpl.size.x + 'x' + S.stamp.tpl.size.y + 'x' + S.stamp.tpl.size.z) : ''
    ].join('|');
    if (!force && sig === S.overlaySig) return;
    S.overlaySig = sig;

    const arr = [];
    const b = selBounds();
    if (b) pushBox(arr, b.x0, b.y0, b.z0, b.x1 + 1, b.y1 + 1, b.z1 + 1, [0.35, 0.72, 1.0]);
    if (S.mode === '2d') {
      const lr = layerRange();
      if (lr) pushBox(arr, b.x0, lr.y0, b.z0, b.x1 + 1, lr.y1 + 1, b.z1 + 1, [0.95, 0.72, 0.32]);
    }
    if (S.hover && !S.stamp) {
      const h = S.hover;
      pushBox(arr, h.x + 0.002, h.y + 0.002, h.z + 0.002, h.x + 0.998, h.y + 0.998, h.z + 0.998, [1, 1, 1]);
    }
    if (S.stamp && S.stampBase) {
      const o = S.stampBase, sz = S.stamp.tpl.size;
      pushBox(arr, o[0], o[1], o[2], o[0] + sz.x, o[1] + sz.y, o[2] + sz.z, [0.95, 0.72, 0.32]);
    }
    renderer.setOverlay(new Float32Array(arr));
  }

  /* ---------------- 界面 ---------------- */
  let currentCat = '全部';
  let searchText = '';

  function renderCategories() {
    const box = $('#cats');
    box.innerHTML = '';
    for (const c of Blocks.CATS) {
      const b = document.createElement('button');
      b.textContent = c;
      if (c === currentCat) b.classList.add('on');
      b.addEventListener('click', () => { currentCat = c; renderCategories(); renderPalette(); });
      box.appendChild(b);
    }
  }

  function renderPalette() {
    const box = $('#palette');
    box.innerHTML = '';
    const q = searchText.trim().toLowerCase();
    const frag = document.createDocumentFragment();
    for (const e of Blocks.list) {
      if (currentCat !== '全部' && e.cat !== currentCat) continue;
      if (q && e.name.toLowerCase().indexOf(q) < 0 && e.short.toLowerCase().indexOf(q) < 0 &&
        e.id.toLowerCase().indexOf(q) < 0) continue;
      const el = document.createElement('div');
      el.className = 'blk';
      if (S.active === e) el.classList.add('on');
      const i = document.createElement('i');
      i.style.background = e.color;
      const sp = document.createElement('span');
      sp.textContent = e.name;
      el.appendChild(i); el.appendChild(sp);
      el.title = e.id;
      el.addEventListener('click', () => {
        S.active = e;
        S.props = Blocks.defaultProps(e);
        renderPalette();
        renderVariants();
        updateHud();
        if (isMobileLayout()) closeDrawers();
      });
      frag.appendChild(el);
    }
    box.appendChild(frag);
  }

  const PROP_LABELS = {
    facing: { north: '北', east: '东', south: '南', west: '西' },
    half: { bottom: '下', top: '上', lower: '下半', upper: '上半' },
    axis: { y: '竖向', x: 'X 向', z: 'Z 向' },
    type: { bottom: '下半', top: '上半', double: '满块' },
    hinge: { left: '左开', right: '右开' },
    open: { 'false': '关', 'true': '开' },
    shape: { straight: '直', inner_left: '内左', inner_right: '内右', outer_left: '外左', outer_right: '外右' },
    north: { 'false': '无', 'true': '连' }, east: { 'false': '无', 'true': '连' },
    south: { 'false': '无', 'true': '连' }, west: { 'false': '无', 'true': '连' },
    waterlogged: { 'false': '干', 'true': '含水' }
  };
  const PROP_NAMES = {
    facing: '朝向', half: '上下', axis: '轴向', type: '位置', hinge: '合页',
    open: '开合', shape: '形状', north: '北连', east: '东连', south: '南连',
    west: '西连', waterlogged: '含水'
  };

  function renderVariants() {
    const box = $('#variants');
    box.innerHTML = '';
    if (!S.active) {
      box.innerHTML = '<div class="empty">在左侧选择一个方块开始建造</div>';
      return;
    }
    const def = S.active;
    const head = document.createElement('div');
    head.className = 'vrow';
    head.innerHTML = '<span class="vlabel" style="width:auto;flex:1">' + def.name + '</span>';
    box.appendChild(head);

    if (!def.props) {
      const d = document.createElement('div');
      d.className = 'empty';
      d.textContent = '这个方块没有朝向选项';
      box.appendChild(d);
      return;
    }

    for (const key of Object.keys(def.props)) {
      if (key === 'waterlogged') continue;
      const opts = def.props[key];
      const row = document.createElement('div');
      row.className = 'vrow';
      const lab = document.createElement('span');
      lab.className = 'vlabel';
      lab.textContent = PROP_NAMES[key] || key;
      row.appendChild(lab);
      for (const v of opts) {
        const btn = document.createElement('button');
        btn.textContent = (PROP_LABELS[key] && PROP_LABELS[key][v]) || v;
        if (S.props[key] === v) btn.classList.add('on');
        btn.addEventListener('click', () => {
          S.props[key] = v;
          if (key === 'facing') S.autoFacing = false;
          renderVariants();
        });
        row.appendChild(btn);
      }
      box.appendChild(row);
    }

    if (def.props.facing) {
      const row = document.createElement('label');
      row.className = 'auto';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = S.autoFacing;
      cb.addEventListener('change', () => { S.autoFacing = cb.checked; });
      row.appendChild(cb);
      row.appendChild(document.createTextNode('放置时自动朝向视角方向'));
      box.appendChild(row);
    }
  }

  function markDirtyUI() {
    updateSelInfo();
    updateStatus();
    updateHud();
  }

  let statsCache = { sig: -1, blocks: 0, bounds: null, kinds: 0 };

  /** 世界统计（按 signature 缓存）：方块数 / 范围 / 种类数 */
  function worldStats() {
    if (statsCache.sig === S.world.signature) return statsCache;
    let blocks = 0;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    const names = new Set();
    S.world.forEach((x, y, z, id) => {
      blocks++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
      const info = S.world.infoOf(id);
      if (info) names.add(info.name);
    });
    statsCache = {
      sig: S.world.signature,
      blocks: blocks,
      bounds: blocks ? { x0: x0, y0: y0, z0: z0, x1: x1, y1: y1, z1: z1 } : null,
      kinds: names.size
    };
    return statsCache;
  }

  let selCountCache = { sig: -1, key: '', count: 0 };
  /** 选区里非空气方块的数量（按世界 signature + 选区缓存） */
  function countBlocksIn(b) {
    const key = [b.x0, b.y0, b.z0, b.x1, b.y1, b.z1].join(',');
    if (selCountCache.sig === S.world.signature && selCountCache.key === key) return selCountCache.count;
    let n = 0;
    S.world.forEach((x, y, z) => {
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && z >= b.z0 && z <= b.z1) n++;
    });
    selCountCache = { sig: S.world.signature, key: key, count: n };
    return n;
  }

  function updateSelInfo() {
    const box = $('#selInfo');
    const b = selBounds();
    if (!b) {
      box.innerHTML = '尚未选择区域<br><span style="color:#6c7a8c">把准星指向方块后按 <b>1</b> 设 A 点、<b>2</b> 设 B 点</span>';
    } else {
      const n = (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1) * (b.z1 - b.z0 + 1);
      box.innerHTML =
        'A <b>' + S.sel.a.join(', ') + '</b><br>' +
        'B <b>' + S.sel.b.join(', ') + '</b><br>' +
        '尺寸 <b>' + (b.x1 - b.x0 + 1) + ' × ' + (b.y1 - b.y0 + 1) + ' × ' + (b.z1 - b.z0 + 1) + '</b>　体积 <b>' + n + '</b> 格<br>' +
        '方块数 <b>' + countBlocksIn(b) + '</b>';
    }
    // 坐标输入框回填（正在输入的那个框不动）
    const setVal = (id, v) => {
      const el = $('#' + id);
      if (el && document.activeElement !== el) el.value = v;
    };
    setVal('selAx', S.sel.a ? S.sel.a[0] : '');
    setVal('selAy', S.sel.a ? S.sel.a[1] : '');
    setVal('selAz', S.sel.a ? S.sel.a[2] : '');
    setVal('selBx', S.sel.b ? S.sel.b[0] : '');
    setVal('selBy', S.sel.b ? S.sel.b[1] : '');
    setVal('selBz', S.sel.b ? S.sel.b[2] : '');
    const info = $('#exportInfo');
    const st = worldStats();
    if (!st.bounds) info.textContent = '世界为空';
    else {
      info.textContent = '整体范围 ' + (st.bounds.x1 - st.bounds.x0 + 1) + ' × ' + (st.bounds.y1 - st.bounds.y0 + 1) + ' × ' +
        (st.bounds.z1 - st.bounds.z0 + 1) + '，共 ' + st.blocks + ' 个方块';
    }
    updateEditSelInfo();
  }

  function updateStatus() {
    const pos = S.hover ? S.hover.x + ', ' + S.hover.y + ', ' + S.hover.z : '—';
    const st = worldStats();
    $('#stPos').textContent = '坐标 ' + pos;
    $('#stBlock').textContent = '方块 ' + st.blocks;
    const sb = (S.sel.a && S.sel.b) ? selBounds() : null;
    const selText = sb ? '选区 ' + (sb.x1 - sb.x0 + 1) + '×' + (sb.y1 - sb.y0 + 1) + '×' + (sb.z1 - sb.z0 + 1) : '未选区';
    $('#stStats').textContent = selText;
    const bar = $('#buildStats');
    if (bar) {
      const bb = st.bounds;
      const size = bb ? (bb.x1 - bb.x0 + 1) + '×' + (bb.y1 - bb.y0 + 1) + '×' + (bb.z1 - bb.z0 + 1) : '—';
      const sel = sb ? (sb.x1 - sb.x0 + 1) + '×' + (sb.y1 - sb.y0 + 1) + '×' + (sb.z1 - sb.z0 + 1) : '—';
      bar.innerHTML = '尺寸 <b>' + size + '</b> · 方块 <b>' + st.blocks + '</b> · 种类 <b>' + st.kinds +
        '</b> · 选区 <b>' + sel + '</b>' +
        (S.edit.protectOn && S.edit.protect.length ? ' · 保护 <b>' + S.edit.protect.length + '</b>' : '');
    }
    const btnU = $('#btnUndo'), btnR = $('#btnRedo');
    if (btnU) btnU.disabled = S.undo.length === 0;
    if (btnR) btnR.disabled = S.redo.length === 0;
  }

  function updateHud() {
    $('#hudPos').textContent = S.mouse.inside && S.hover ? S.hover.x + ', ' + S.hover.y + ', ' + S.hover.z : '—';
    let target = '—';
    if (S.hover && !S.hover.ground) {
      const id = S.world.get(S.hover.x, S.hover.y, S.hover.z);
      const info = id ? S.world.infoOf(id) : null;
      target = info && info.def ? info.def.name : (info ? info.name.replace('minecraft:', '') : '—');
    } else if (S.hover && S.hover.ground) target = '地面';
    $('#hudTarget').textContent = target;
    let mode = '放置 · ' + (S.active ? S.active.name : '未选');
    if (S.stamp) mode = '粘贴「' + S.stamp.name + '」' + (S.stamp.yaw ? ' 旋转' + S.stamp.yaw * 90 + '°' : '') + (S.stamp.mirrored ? ' 镜像' + String(S.stamp.mirrored).toUpperCase() : '');
    if (S.mode === 'select') mode = '选区：右键 = 1 点（A），左键 = 2 点（B）';
    if (S.mode === 'view') mode = '浏览：左键旋转 · 右键平移 · 滚轮缩放';
    if (S.mode === '2d') {
      const lr = layerRange();
      mode = lr ? ('2D 第 ' + (lr.y0 - lr.sel.y0 + 1) + '~' + (lr.y1 - lr.sel.y0 + 1) + ' 层（Y=' + lr.y0 + '~' + lr.y1 + '）') : '2D';
    }
    $('#hudMode').textContent = mode;
  }

  /* ---------------- 手机：抽屉面板 + 触屏手势 ---------------- */
  function isMobileLayout() {
    return window.matchMedia('(max-width: 860px)').matches;
  }

  function openDrawer(side) {
    const left = $('#left'), right = $('#right'), bd = $('#backdrop');
    if (!left || !right) return;
    if (side === 'left') { left.classList.add('open'); right.classList.remove('open'); }
    else { right.classList.add('open'); left.classList.remove('open'); }
    if (bd) bd.classList.add('show');
  }

  function closeDrawers() {
    const left = $('#left'), right = $('#right'), bd = $('#backdrop');
    if (left) left.classList.remove('open');
    if (right) right.classList.remove('open');
    if (bd) bd.classList.remove('show');
  }

  function toggleDrawer(side) {
    const el = $(side === 'left' ? '#left' : '#right');
    if (!el) return;
    if (el.classList.contains('open')) closeDrawers();
    else openDrawer(side);
  }

  /** 触屏动作：轻点 = 放 / 长按 = 拆；选区模式下双击 = B 点、长按 = A 点 */
  function doTouchAction(kind) {
    if (!S.mouse.inside) return;
    updateHover();
    if (S.mode === 'select') {
      if (kind === 'dbl') setCorner('b');
      else if (kind === 'long') setCorner('a');
      return;
    }
    if (S.mode === '2d') {
      if (kind === 'tap') placeAt2D(); else breakAt2D();
      return;
    }
    if (S.stamp && kind === 'tap') { commitStamp(); return; }
    if (kind === 'tap') placeAt(S.hover);
    else breakAt(S.hover);
  }

  function bindTouch() {
    let gesture = null;      // 'one' | 'two'
    let sx = 0, sy = 0, lx = 0, ly = 0, moved = 0, t0 = 0;
    let longTimer = null, consumed = false;
    let midX = 0, midY = 0, pinch = 0, pinchStartEye = 0;
    let lastTapAt = 0, lastTapX = 0, lastTapY = 0;

    const cancelLong = () => { if (longTimer) { clearTimeout(longTimer); longTimer = null; } };
    const panK = () => Math.max(0.02, Math.abs(S.cam.eye[1]) * 0.004);

    canvas.addEventListener('touchstart', (e) => {
      if (!e.touches.length) return;
      e.preventDefault();
      const t0p = e.touches[0];
      S.mouse.x = t0p.clientX;
      S.mouse.y = t0p.clientY;
      S.mouse.inside = true;
      updateHover();

      if (e.touches.length === 1) {
        gesture = 'one';
        sx = lx = t0p.clientX; sy = ly = t0p.clientY;
        moved = 0; t0 = Date.now(); consumed = false;
        cancelLong();
        longTimer = setTimeout(() => {
          longTimer = null;
          if (moved < 12 && gesture === 'one') {
            consumed = true;
            doTouchAction('long');
            if (navigator.vibrate) { try { navigator.vibrate(20); } catch (err) { } }
          }
        }, 450);
      } else if (e.touches.length >= 2) {
        cancelLong();
        consumed = true;
        gesture = 'two';
        midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        pinch = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        pinchStartEye = S.cam.eye[1];
      }
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
      if (!e.touches.length) return;
      e.preventDefault();

      if (e.touches.length === 1 && gesture === 'one') {
        const t = e.touches[0];
        const dx = t.clientX - lx, dy = t.clientY - ly;
        lx = t.clientX; ly = t.clientY;
        moved += Math.abs(dx) + Math.abs(dy);
        S.mouse.x = t.clientX; S.mouse.y = t.clientY;
        if (moved > 12) {
          cancelLong();
          if (S.mode === '2d') {
            const k = panK();
            S.cam.eye[0] -= dx * k;
            S.cam.eye[2] -= dy * k;
          } else {
            S.cam.yaw -= dx * 0.005;
            S.cam.pitch -= dy * 0.005;
            S.cam.pitch = Math.max(-1.5533, Math.min(1.5533, S.cam.pitch));
          }
        }
        updateHover();
        return;
      }

      if (e.touches.length >= 2) {
        const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        const dx = mx - midX, dy = my - midY;
        const dd = d - pinch;
        midX = mx; midY = my; pinch = d;
        const k = panK();

        if (S.mode === '2d') {
          S.cam.eye[0] -= dx * k;
          S.cam.eye[2] -= dy * k;
          if (Math.abs(dd) > 1) {
            S.cam.eye[1] = Math.max(3, Math.min(400, S.cam.eye[1] * (1 - dd * 0.004)));
          }
        } else {
          const basis = camBasis();
          const flat = norm([basis.dir[0], 0, basis.dir[2]]);
          S.cam.eye[0] += (-basis.right[0] * dx - flat[0] * dy) * k;
          S.cam.eye[2] += (-basis.right[2] * dx - flat[2] * dy) * k;
          if (Math.abs(dd) > 2) {
            const step = dd * k * 2;
            S.cam.eye[0] += flat[0] * step;
            S.cam.eye[2] += flat[2] * step;
          }
        }
        updateHover();
      }
    }, { passive: false });

    const end = (e) => {
      cancelLong();
      const now = Date.now();
      const tapLike = (gesture === 'one' && !consumed && moved < 12 && (now - t0) < 450);
      const tapX = lx, tapY = ly;
      gesture = null;
      if (tapLike) {
        if (S.mode === 'select') {
          // 选区模式：双击选点（防误触），单击只给提示
          if (now - lastTapAt < 380 && Math.abs(tapX - lastTapX) + Math.abs(tapY - lastTapY) < 40) {
            lastTapAt = 0;
            doTouchAction('dbl');
          } else {
            lastTapAt = now;
            lastTapX = tapX;
            lastTapY = tapY;
            toast('再点一次选中这个方块（双击选点）');
          }
        } else {
          doTouchAction('tap');
        }
      }
      if (!e.touches || e.touches.length === 0) S.mouse.inside = false;
      updateHud();
    };
    canvas.addEventListener('touchend', end, { passive: false });
    canvas.addEventListener('touchcancel', () => { cancelLong(); gesture = null; }, { passive: false });
  }

  /* ---------------- 虚拟摇杆（手机左下角） ---------------- */
  function bindJoystick() {
    const base = $('#joyBase');
    const knob = $('#joyKnob');
    const modeBtn = $('#joyMode');
    if (!base || !knob) return;

    let touchId = null;
    let cx = 0, cy = 0, radius = 40;

    const apply = (clientX, clientY) => {
      let dx = clientX - cx, dy = clientY - cy;
      const len = Math.hypot(dx, dy);
      if (len > radius) { dx = dx / len * radius; dy = dy / len * radius; }
      knob.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
      S.joystick.x = dx / radius;          // 右为正
      S.joystick.y = -dy / radius;         // 上为正
    };

    const reset = () => {
      touchId = null;
      S.joystick.active = false;
      S.joystick.x = 0;
      S.joystick.y = 0;
      knob.style.transform = 'translate(0px,0px)';
    };

    base.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const r = base.getBoundingClientRect();
      cx = r.left + r.width / 2;
      cy = r.top + r.height / 2;
      radius = Math.max(24, r.width / 2 - 20);
      const t = e.changedTouches[0];
      touchId = t.identifier;
      S.joystick.active = true;
      apply(t.clientX, t.clientY);
    }, { passive: false });

    base.addEventListener('touchmove', (e) => {
      e.preventDefault();
      e.stopPropagation();
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === touchId) {
          apply(e.changedTouches[i].clientX, e.changedTouches[i].clientY);
        }
      }
    }, { passive: false });

    const up = (e) => {
      e.preventDefault();
      reset();
    };
    base.addEventListener('touchend', up, { passive: false });
    base.addEventListener('touchcancel', up, { passive: false });

    // 鼠标也能用（方便电脑上快速检查摇杆）
    base.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const r = base.getBoundingClientRect();
      cx = r.left + r.width / 2;
      cy = r.top + r.height / 2;
      radius = Math.max(24, r.width / 2 - 20);
      S.joystick.active = true;
      apply(e.clientX, e.clientY);
    });
    window.addEventListener('mousemove', (e) => {
      if (S.joystick.active) apply(e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', () => {
      if (S.joystick.active) reset();
    });

    if (modeBtn) {
      modeBtn.addEventListener('click', toggleMoveMode);
    }
  }

  /** 同步「左右 / 上下」两种移动模式的所有 UI（手机摇杆按钮 + 电脑顶栏按钮） */
  function applyMoveModeUI() {
    const ud = S.joystick.mode === 'ud';
    const lbl = $('#moveModeLabel');
    if (lbl) lbl.textContent = ud ? '上下' : '左右';
    const top = $('#btnMoveMode');
    if (top) {
      top.classList.toggle('ud', ud);
      top.title = ud ? '当前：W 上升 / S 下降，点一下切回前后移动（快捷键 V）'
        : '当前：W 前进 / S 后退，点一下切成上下移动（快捷键 V）';
    }
    const joy = $('#joyMode');
    if (joy) {
      joy.textContent = ud ? '上下' : '左右';
      joy.classList.toggle('ud', ud);
      joy.title = ud ? '当前：上下升降，点一下切成左右' : '当前：左右 + 前后移动，点一下切成上下';
    }
  }

  function toggleMoveMode() {
    S.joystick.mode = S.joystick.mode === 'ud' ? 'lr' : 'ud';
    applyMoveModeUI();
    toast(S.joystick.mode === 'ud' ? '移动模式：上下（W 上升 / S 下降）' : '移动模式：左右前后（W 前进 / S 后退）');
  }

  /** 横屏按钮：全屏 + 锁定横屏（安卓 Chrome 支持；iOS 不支持自动旋转，需要手动横过来） */
  function toggleLandscape() {
    const el = document.documentElement;
    if (!document.fullscreenElement) {
      const req = el.requestFullscreen ? el.requestFullscreen() : Promise.reject(new Error('no fullscreen'));
      Promise.resolve(req).then(() => {
        if (screen.orientation && screen.orientation.lock) {
          return screen.orientation.lock('landscape').catch(() => { });
        }
      }).then(() => {
        toast('横屏模式：全屏显示，再点一次退出');
      }).catch(() => {
        toast('这个浏览器不支持自动横屏，请把手机横过来（或打开系统自动旋转）');
      });
    } else {
      try { screen.orientation && screen.orientation.unlock && screen.orientation.unlock(); } catch (e) { }
      if (document.exitFullscreen) document.exitFullscreen();
    }
  }

  /* ---------------- 输入 ---------------- */
  function bindInput() {
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('mousedown', (e) => {
      e.preventDefault();
      canvas.focus();
      // 第一人称漫游中不编辑方块（点击只用于锁定鼠标 / 看）
      if (S.show && S.show.walk) return;
      // 先同步鼠标位置，保证"右键单击但不移动"也能正确拾取
      S.mouse.x = e.clientX;
      S.mouse.y = e.clientY;
      S.mouse.inside = true;
      updateHover();

      if (e.button === 2) {
        S.dragging = { button: 2, x: e.clientX, y: e.clientY, moved: 0 };
        return;
      }
      if (e.button === 1) { pickBlock(S.hover); return; }
      if (e.button === 0 && S.mode === 'view') {
        // 浏览模式：左键拖动 = 旋转；右键拖动在 mousemove 里按平移处理
        S.dragging = { button: 0, x: e.clientX, y: e.clientY, moved: 0, view: true };
        return;
      }
      if (e.button === 0) {
        if (S.stamp) { commitStamp(); return; }
        if (S.mode === 'select') { setCorner('b'); return; }
        if (S.mode === '2d') { breakAt2D(); S.dragging = { button: 0, x: e.clientX, y: e.clientY, moved: 0 }; return; }
        breakAt(S.hover);
        S.dragging = { button: 0, x: e.clientX, y: e.clientY, moved: 0, breaking: true };
      }
    });

    window.addEventListener('mousemove', (e) => {
      const r = canvas.getBoundingClientRect();
      S.mouse.x = e.clientX;
      S.mouse.y = e.clientY;
      S.mouse.inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;

      const d = S.dragging;
      if (d) {
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        d.moved += Math.abs(dx) + Math.abs(dy);
        d.x = e.clientX; d.y = e.clientY;
        if (d.button === 2) {
          if (S.mode === '2d') {
            // 2D 里右键拖动 = 平移地图
            const k = S.cam.eye[1] * 0.0016;
            S.cam.eye[0] -= dx * k;
            S.cam.eye[2] -= dy * k;
          } else if (S.mode === 'view') {
            // 浏览模式：右键拖动 = 平移视图
            panCamera(dx, dy);
          } else {
            S.cam.yaw -= dx * 0.0045;
            S.cam.pitch -= dy * 0.0045;
            S.cam.pitch = Math.max(-1.5533, Math.min(1.5533, S.cam.pitch));
          }
        }
        if (d.button === 0 && d.moved > 8) {
          if (S.mode === 'view') {
            // 浏览模式：左键拖动 = 旋转
            S.cam.yaw -= dx * 0.0045;
            S.cam.pitch -= dy * 0.0045;
            S.cam.pitch = Math.max(-1.5533, Math.min(1.5533, S.cam.pitch));
          } else {
            updateHover();
            if (S.mode === '2d') breakAt2D();
            else if (S.mode !== 'select') breakAt(S.hover);
          }
        }
      }
      updateHover();
    });

    window.addEventListener('mouseup', (e) => {
      const d = S.dragging;
      S.dragging = null;
      if (!d) return;
      if (d.button === 2 && d.moved < 5 && S.mode !== 'view') {
        updateHover();
        if (S.mode === 'select') setCorner('a');
        else if (S.mode === '2d') placeAt2D();
        else placeAt(S.hover);
      }
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (S.mode === 'view') {
        // 浏览模式：滚轮缩放（沿视线方向前后移动）
        const t = focusTarget();
        const c = t ? [t.x, t.y, t.z] : S.cam.eye;
        const dist = Math.max(1, Math.hypot(S.cam.eye[0] - c[0], S.cam.eye[1] - c[1], S.cam.eye[2] - c[2]));
        const step = Math.max(0.8, Math.min(30, dist * 0.08)) * (e.deltaY > 0 ? -1 : 1);
        const dir = camDir();
        S.cam.eye[0] += dir[0] * step;
        S.cam.eye[1] += dir[1] * step;
        S.cam.eye[2] += dir[2] * step;
        updateHover();
        return;
      }
      if (S.mode === '2d') {
        if (e.ctrlKey || e.metaKey) {
          S.cam.eye[1] = Math.max(2, S.cam.eye[1] * (e.deltaY > 0 ? 1.12 : 0.89));
          updateHover();
          return;
        }
        // 向上滚 = 往上一层
        moveLayer(e.deltaY > 0 ? -1 : 1);
        return;
      }
      S.cam.speed = Math.max(2, Math.min(80, S.cam.speed * (e.deltaY > 0 ? 0.9 : 1.11)));
      toast('飞行速度 ' + S.cam.speed.toFixed(1) + ' 格/秒');
    }, { passive: false });

    window.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod) {
        const k = e.key.toLowerCase();
        if (k === 'z') { e.preventDefault(); undo(); return; }
        if (k === 'y') { e.preventDefault(); redo(); return; }
        if (k === 'c') { e.preventDefault(); copySelection(); return; }
        if (k === 'v') { e.preventDefault(); if (S.clipboard) startStamp(S.clipboard); return; }
        if (k === 's') { e.preventDefault(); doExport('json'); return; }
        if (k === 'a') { e.preventDefault(); return; }
        return;
      }
      if (e.key === 'Escape') {
        if (S.stamp) cancelStamp();
        else { S.sel = { a: null, b: null }; markDirtyUI(); updateOverlay(true); }
        return;
      }
      switch (e.key) {
        case '1': setCorner('a'); return;
        case '2': setCorner('b'); return;
        case 'r': case 'R': rotateStamp(); return;
        case 'm': case 'M': mirrorStamp(); return;
        case 'f': case 'F': fillSelection(false); return;
        case 'v': case 'V': toggleMoveMode(); return;
        case 'Delete': clearSelection(); return;
        case 'Home': focusCamera(); return;
        case '[': adjustBrushSize(-2); return;
        case ']': adjustBrushSize(2); return;
        case 'PageUp': if (S.mode === '2d') { moveLayer(1); return; } break;
        case 'PageDown': if (S.mode === '2d') { moveLayer(-1); return; } break;
      }
      // 小键盘 1 / 2 也用来设选区角（NumLock 关闭时 e.key 会变成 End/Down，所以看 e.code）
      if (e.code === 'Numpad1') { setCorner('a'); return; }
      if (e.code === 'Numpad2') { setCorner('b'); return; }
      S.keys.add(e.key);
    });

    window.addEventListener('keyup', (e) => { S.keys.delete(e.key); });
    window.addEventListener('blur', () => S.keys.clear());

    const search = $('#search');
    search.addEventListener('input', () => { searchText = search.value; renderPalette(); });
  }

  /* ---------------- 主循环 ---------------- */
  let lastTime = 0;

  function processDirty(limit, budgetMs) {
    const dirty = S.world.dirty;
    if (!dirty.size) return;
    let n = 0;
    const t0 = performance.now();
    for (const ck of dirty) {
      dirty.delete(ck);
      renderer.uploadChunk(ck, Mesh.buildChunk(S.world, ck));
      if (++n >= limit) break;
      if (performance.now() - t0 > budgetMs) break;
    }
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000 || 0);
    lastTime = now;

    if (S.show && S.show.rotate) updateShowcase(dt);
    else if (S.mouse.inside || S.keys.size || S.joystick.active || (S.show && S.show.walk)) updateCamera(dt);
    processDirty(16, 12);
    renderScene();
    autosaveTick();
    requestAnimationFrame(frame);
  }

  /* ---------------- 自动保存 ---------------- */
  let autosaveAccum = 0;
  function autosaveTick() {
    autosaveAccum += 1;
    if (autosaveAccum < 600) return;   // 约每 10 秒（60fps 下）
    autosaveAccum = 0;
    writeAutosave();
  }

  function writeAutosave() {
    if (S.world.signature === S.savedSignature) return false;
    if (S.world.blockCount() > 250000) return false;
    try {
      const region = currentRegion(false);
      if (!region) return false;
      const json = Schem.projectToJson(region, S.projectName);
      let ok = false;
      // 主存档：IndexedDB（容量比 localStorage 大得多）
      if (typeof MCStore !== 'undefined') {
        MCStore.set('autosave', { json: json, name: S.projectName, ts: Date.now() }).catch(() => { });
        ok = true;
      }
      // 兜底：体积不大的话同时写 localStorage（IndexedDB 不可用时还能恢复）
      if (json.length <= 6 * 1024 * 1024) {
        try { localStorage.setItem(AUTOSAVE_KEY, json); ok = true; } catch (e) { }
      }
      S.savedSignature = S.world.signature;
      return ok;
    } catch (e) { return false; }
  }

  /* ---------------- 编辑面板（填充 / 替换 / 外壳 / 保护 / 复制移动） ---------------- */
  function fillEditBlockList() {
    const dl = $('#editBlockList');
    if (!dl) return;
    if (dl.getAttribute('data-ready')) return;
    dl.setAttribute('data-ready', '1');
    dl.innerHTML = '';
    const air = document.createElement('option');
    air.value = 'air'; air.label = '空气'; air.textContent = '空气';
    dl.appendChild(air);
    for (const d of Blocks.list) {
      const o = document.createElement('option');
      o.value = d.short;
      o.label = d.name;
      o.textContent = d.name;
      dl.appendChild(o);
    }
  }

  function renderEditTagBox(containerId, list, onRemove) {
    const box = $('#' + containerId);
    if (!box) return;
    box.innerHTML = '';
    if (!list.length) {
      const h = document.createElement('span');
      h.className = 'hint';
      h.textContent = '（还没有）';
      box.appendChild(h);
      return;
    }
    for (const name of list) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      const label = document.createElement('span');
      const d = Blocks.get(name);
      label.textContent = d ? d.name + ' · ' + name : name;
      chip.appendChild(label);
      const x = document.createElement('span');
      x.className = 'x';
      x.textContent = '×';
      x.title = '移除';
      x.addEventListener('click', () => { onRemove(name); renderEditTags(); });
      chip.appendChild(x);
      box.appendChild(chip);
    }
  }

  function renderEditTags() {
    renderEditTagBox('fillSrcTags', S.edit.fillSrc, (n) => { S.edit.fillSrc = S.edit.fillSrc.filter(v => v !== n); });
    renderEditTagBox('replaceSrcTags', S.edit.replaceSrc, (n) => { S.edit.replaceSrc = S.edit.replaceSrc.filter(v => v !== n); });
    renderEditTagBox('protectTags', S.edit.protect, (n) => { S.edit.protect = S.edit.protect.filter(v => v !== n); persistProtect(); });
    updateEditSelInfo();
    const modeEl = document.querySelector('input[name="fillMode"]:checked');
    const fs = $('#fillSrcField');
    if (fs && modeEl) fs.hidden = modeEl.value !== 'replace';
  }

  function addEditTag(inputId, list) {
    const el = $('#' + inputId);
    if (!el) return;
    const d = resolveBlockInput(el.value);
    if (!d) { toast('没找到这个方块：' + (el.value || '空')); return; }
    if (list.indexOf(d.short) < 0) list.push(d.short);
    el.value = '';
    if (inputId === 'protectInput') persistProtect();
    renderEditTags();
  }

  function updateEditSelInfo() {
    const el = $('#editSelInfo');
    if (!el) return;
    const b = selBounds();
    if (!b) { el.textContent = '选区：未选择'; return; }
    const n = (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1) * (b.z1 - b.z0 + 1);
    el.textContent = '选区：' + (b.x1 - b.x0 + 1) + '×' + (b.y1 - b.y0 + 1) + '×' + (b.z1 - b.z0 + 1) +
      '（' + n + ' 格）' + (S.edit.protectOn && S.edit.protect.length ? ' · 保护 ' + S.edit.protect.length + ' 种' : '');
  }

  function openEditDialog() {
    fillEditBlockList();
    renderEditTags();
    updateEditSelInfo();
    const p = $('#chkProtect');
    if (p) p.checked = !!S.edit.protectOn;
    $('#editDlg').showModal();
  }

  function bindEditDialog() {
    fillEditBlockList();
    for (const id of ['#fillBlock', '#replaceTarget', '#shellBlock']) {
      const el = $(id);
      if (el && !el.value) el.value = 'stone';
    }
    $('#btnOpenEdit').addEventListener('click', openEditDialog);
    $('#btnOpenEdit2').addEventListener('click', openEditDialog);
    $('#btnCloseEdit').addEventListener('click', () => $('#editDlg').close());
    $$('#editDlg .tabs button').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-edit-tab');
        $$('#editDlg .tabs button').forEach(b => b.classList.toggle('on', b === btn));
        $$('#editDlg [data-edit-pane]').forEach(p => { p.hidden = p.getAttribute('data-edit-pane') !== tab; });
      });
    });
    $$('input[name="fillMode"]').forEach(r => r.addEventListener('change', () => {
      const fs = $('#fillSrcField');
      if (fs) fs.hidden = r.value !== 'replace' || !r.checked;
    }));
    $('#btnFillSrcAdd').addEventListener('click', () => addEditTag('fillSrc', S.edit.fillSrc));
    $('#btnReplaceSrcAdd').addEventListener('click', () => addEditTag('replaceSrc', S.edit.replaceSrc));
    $('#btnProtectAdd').addEventListener('click', () => addEditTag('protectInput', S.edit.protect));
    $('#btnFillApply').addEventListener('click', editFill);
    $('#btnReplaceApply').addEventListener('click', editReplace);
    $('#btnWrapApply').addEventListener('click', editWrap);
    $('#btnLinerApply').addEventListener('click', editLiner);
    $('#btnHollowApply').addEventListener('click', editHollow);
    $('#shellThickness').addEventListener('input', (e) => {
      const v = $('#shellThicknessVal');
      if (v) v.textContent = e.target.value;
    });
    $('#btnCopySel2').addEventListener('click', copySelection);
    $('#btnMoveSel').addEventListener('click', moveSelection);
    $('#btnPasteClip').addEventListener('click', pasteClipboard);
    $('#btnCancelStamp').addEventListener('click', cancelStamp);
    $('#btnRotateStamp').addEventListener('click', rotateStamp);
    $('#btnMirrorX').addEventListener('click', () => mirrorStamp('x'));
    $('#btnMirrorY').addEventListener('click', () => mirrorStamp('y'));
    $('#btnMirrorZ').addEventListener('click', () => mirrorStamp('z'));
    $('#chkProtect').addEventListener('change', (e) => {
      S.edit.protectOn = e.target.checked;
      persistProtect();
      updateEditSelInfo();
      toast(S.edit.protectOn ? '保护过滤器已开启（' + S.edit.protect.length + ' 种方块）' : '保护过滤器已关闭');
    });
    $('#btnProtectClear').addEventListener('click', () => {
      S.edit.protect = [];
      persistProtect();
      renderEditTags();
      toast('已清空保护列表');
    });
    const ka = $('#keepExisting'), kb = $('#keepExisting2');
    if (ka && kb) {
      ka.addEventListener('change', () => { kb.checked = ka.checked; });
      kb.addEventListener('change', () => { ka.checked = kb.checked; });
    }
  }

  /* ---------------- 显示模式：逻辑编辑 / 高画质 ---------------- */
  const DISPLAY_KEY = 'mcb.display.v1';
  const TEX_STORE_KEY = 'mcb.textures.v1';

  function loadDisplaySettings() {
    try {
      const d = JSON.parse(localStorage.getItem(DISPLAY_KEY) || 'null');
      if (d) {
        S.display.high = !!d.high;
        S.display.wire = !!d.wire;
        S.display.xray = !!d.xray;
      }
    } catch (e) { }
  }

  function persistDisplaySettings() {
    try { localStorage.setItem(DISPLAY_KEY, JSON.stringify(S.display)); } catch (e) { }
  }

  function updateDisplayUI() {
    const lb = $('#btnDispLogical'), hq = $('#btnDispHQ');
    if (lb) lb.classList.toggle('on', !S.display.high);
    if (hq) hq.classList.toggle('on', S.display.high);
    const w = $('#chkWire'), x = $('#chkXray');
    if (w) w.checked = S.display.wire;
    if (x) x.checked = S.display.xray;
    const info = $('#texInfo');
    if (info) {
      const n = (typeof MCTextures !== 'undefined') ? MCTextures.overrideCount() : 0;
      info.textContent = (S.display.high ? '当前：高画质（纹理）' : '当前：逻辑编辑（纯色）') +
        ' · 已上传材质 ' + n + ' 张' +
        (S.display.high && !n ? '（程序化纹理）' : '');
    }
  }

  function ensureTexture() {
    try {
      MCTextures.ensure();
      renderer.setTexture(MCTextures.atlas());
    } catch (e) { toast('纹理生成失败：' + e.message); }
  }

  function setDisplayMode(high) {
    S.display.high = !!high;
    if (S.display.high) ensureTexture();
    persistDisplaySettings();
    updateDisplayUI();
    markDirtyUI();
    toast(S.display.high ? '高画质模式：纹理' : '逻辑编辑模式：纯色');
  }

  function readTexStore() {
    try {
      const o = JSON.parse(localStorage.getItem(TEX_STORE_KEY) || 'null');
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }
  function writeTexStore(o) {
    try { localStorage.setItem(TEX_STORE_KEY, JSON.stringify(o)); } catch (e) { }
  }

  function loadImg(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
      img.src = url;
    });
  }
  function imgToPixels(img) {
    const c = document.createElement('canvas'); c.width = 16; c.height = 16;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.drawImage(img, 0, 0, 16, 16);
    return g.getImageData(0, 0, 16, 16).data;
  }
  function pixelsToDataUrl(px) {
    const c = document.createElement('canvas'); c.width = 16; c.height = 16;
    const g = c.getContext('2d');
    g.putImageData(new ImageData(new Uint8ClampedArray(px), 16, 16), 0, 0);
    return c.toDataURL('image/png');
  }
  function dataUrlToPixels(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => { try { resolve(imgToPixels(img)); } catch (e) { reject(e); } };
      img.onerror = () => reject(new Error('图片读取失败'));
      img.src = url;
    });
  }

  async function handleTextureFiles(files) {
    const list = Array.from(files || []).filter(f => /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name));
    if (!list.length) { toast('没有可用的图片文件（支持 PNG / JPG / WebP）'); return; }
    const store = readTexStore();
    let ok = 0;
    const miss = [];
    for (const file of list) {
      const base = file.name.replace(/\.[^.]+$/, '');
      const key = MCTextures.resolveKey(base);
      if (!key) { miss.push(file.name); continue; }
      try {
        const px = imgToPixels(await loadImg(file));
        MCTextures.setPixels(key, px);
        store[key] = pixelsToDataUrl(px);
        ok++;
      } catch (e) { miss.push(file.name); }
    }
    if (ok) {
      writeTexStore(store);
      ensureTexture();
      if (!S.display.high) setDisplayMode(true);
    }
    updateDisplayUI();
    toast('已应用 ' + ok + ' 张材质' + (miss.length ? '；没匹配到方块名：' + miss.slice(0, 3).join('、') + (miss.length > 3 ? ' 等 ' + miss.length + ' 个' : '') : ''));
  }

  async function loadSavedTextures() {
    const store = readTexStore();
    const keys = Object.keys(store);
    if (!keys.length) return;
    let n = 0;
    for (const k of keys) {
      try {
        const px = await dataUrlToPixels(store[k]);
        if (MCTextures.setPixels(k, px)) n++;
      } catch (e) { }
    }
    if (n) ensureTexture();
    updateDisplayUI();
  }

  function resetUserTextures() {
    try { localStorage.removeItem(TEX_STORE_KEY); } catch (e) { }
    if (typeof MCTextures !== 'undefined' && MCTextures.clearOverrides) MCTextures.clearOverrides();
    ensureTexture();
    updateDisplayUI();
    toast('已恢复程序化纹理');
  }

  function bindDisplay() {    $('#btnFocus').addEventListener('click', focusCamera);
    $('#btnDispLogical').addEventListener('click', () => setDisplayMode(false));
    $('#btnDispHQ').addEventListener('click', () => setDisplayMode(true));
    $('#chkWire').addEventListener('change', (e) => { S.display.wire = e.target.checked; persistDisplaySettings(); });
    $('#chkXray').addEventListener('change', (e) => { S.display.xray = e.target.checked; persistDisplaySettings(); });
    $('#btnTexUpload').addEventListener('click', () => {
      const input = $('#texFileInput');
      input.value = '';
      input.onchange = () => handleTextureFiles(input.files);
      input.click();
    });
    $('#btnTexReset').addEventListener('click', () => {
      if (!confirm('恢复程序化纹理？上传的材质会被清掉。')) return;
      resetUserTextures();
    });
  }

  /* ---------------- 材质包 / 模组 JAR ---------------- */
  async function importPackFile(file) {
    const info = $('#packInfo');
    const chips = $('#packBlocks');
    const miss = $('#packMissing');
    if (chips) chips.innerHTML = '';
    if (miss) miss.textContent = '';
    if (info) info.textContent = '正在解析 ' + file.name + ' …';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await MCResourcePack.apply(bytes, file.name, (msg) => {
        if (info) info.textContent = msg;
      });
      renderCategories();
      renderPalette();
      renderVariants();
      ensureTexture();
      if (!S.display.high) setDisplayMode(true);
      if (info) {
        info.textContent = '已解析 ' + file.name + '：模组方块 ' + res.added.length + ' 个 · 原版材质覆盖 ' +
          res.overridden + ' 张 · 模型 ' + res.models + ' 个 · 纹理 ' + res.textures + ' 张';
      }
      if (chips) {
        for (const id of res.added.slice(0, 120)) {
          const c = document.createElement('span');
          c.className = 'chip';
          c.textContent = id;
          chips.appendChild(c);
        }
        if (res.added.length > 120) {
          const c = document.createElement('span');
          c.className = 'hint';
          c.textContent = '…… 还有 ' + (res.added.length - 120) + ' 个';
          chips.appendChild(c);
        }
      }
      if (miss) {
        miss.textContent = res.missing.length
          ? '缺失模型 / 纹理（已用紫黄占位块）：' + res.missing.slice(0, 12).join('、') +
            (res.missing.length > 12 ? ' 等 ' + res.missing.length + ' 个' : '')
          : '';
      }
      toast('材质包解析完成：' + res.added.length + ' 个模组方块');
      return res;
    } catch (e) {
      console.error(e);
      if (info) info.textContent = '解析失败：' + e.message;
      toast('材质包解析失败：' + e.message);
      return null;
    }
  }

  function bindPack() {
    $('#btnPackImport').addEventListener('click', () => $('#packDlg').showModal());
    $('#btnClosePack').addEventListener('click', () => $('#packDlg').close());
    $('#btnPackPick').addEventListener('click', () => {
      const input = $('#packFileInput');
      input.value = '';
      input.onchange = () => { if (input.files[0]) importPackFile(input.files[0]); };
      input.click();
    });
  }

  /* ---------------- 光影与展示（内置 GLSL 管线参数 / 展示 / 漫游 / 高清截图） ---------------- */
  const FX_KEY = 'mcb.fx.v1';
  const FX_PRESETS = {
    day: {
      name: '清新日光', desc: '明亮通透的白天',
      sunAngle: 52, sunAzimuth: 38, sunColor: [1.0, 0.96, 0.88], sunStrength: 0.95, ambient: 0.46, fill: 0.18,
      skyTop: [0.24, 0.42, 0.70], skyBottom: [0.62, 0.76, 0.90], fogColor: [0.62, 0.74, 0.86],
      stars: 0, fogDensity: 0.0038, shadowStrength: 0.85, shadowSize: 2048,
      bloom: 0.42, godrays: 0.30, exposure: 1.0, saturation: 1.08, contrast: 1.04,
      tint: [1, 1, 1], vignette: 0.18
    },
    sunset: {
      name: '黄昏暖调', desc: '低角度暖阳 + 橙色天空',
      sunAngle: 13, sunAzimuth: 28, sunColor: [1.0, 0.56, 0.26], sunStrength: 1.05, ambient: 0.30, fill: 0.16,
      skyTop: [0.16, 0.22, 0.44], skyBottom: [0.95, 0.55, 0.30], fogColor: [0.82, 0.55, 0.42],
      stars: 0.15, fogDensity: 0.0065, shadowStrength: 0.9, shadowSize: 2048,
      bloom: 0.55, godrays: 0.55, exposure: 0.96, saturation: 1.12, contrast: 1.06,
      tint: [1.0, 0.98, 0.94], vignette: 0.22
    },
    drama: {
      name: '戏剧性体积光', desc: '强体积光 + 高对比',
      sunAngle: 20, sunAzimuth: 18, sunColor: [1.0, 0.82, 0.55], sunStrength: 1.15, ambient: 0.24, fill: 0.12,
      skyTop: [0.10, 0.15, 0.26], skyBottom: [0.72, 0.48, 0.28], fogColor: [0.52, 0.58, 0.68],
      stars: 0, fogDensity: 0.016, shadowStrength: 1.0, shadowSize: 2048,
      bloom: 0.68, godrays: 1.0, exposure: 0.9, saturation: 0.94, contrast: 1.18,
      tint: [1.0, 0.97, 0.92], vignette: 0.38
    },
    night: {
      name: '月夜', desc: '冷蓝月光 + 星空',
      sunAngle: 58, sunAzimuth: 40, sunColor: [0.55, 0.68, 1.0], sunStrength: 0.42, ambient: 0.22, fill: 0.14,
      skyTop: [0.02, 0.04, 0.10], skyBottom: [0.07, 0.12, 0.22], fogColor: [0.06, 0.10, 0.18],
      stars: 1.0, fogDensity: 0.006, shadowStrength: 0.6, shadowSize: 2048,
      bloom: 0.5, godrays: 0.15, exposure: 0.82, saturation: 0.9, contrast: 1.05,
      tint: [0.92, 0.96, 1.06], vignette: 0.3
    }
  };

  function loadFx() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(FX_KEY) || 'null'); } catch (e) { }
    const base = JSON.parse(JSON.stringify(FX_PRESETS.day));
    base.preset = 'day';
    base.on = true;
    if (saved && typeof saved === 'object') {
      for (const k of Object.keys(base)) {
        if (k === 'name' || k === 'desc') continue;
        if (saved[k] !== undefined) base[k] = saved[k];
      }
    }
    if (!FX_PRESETS[base.preset]) base.preset = 'day';
    S.fx = base;
  }

  function persistFx() {
    try {
      const o = {};
      for (const k of Object.keys(S.fx)) o[k] = S.fx[k];
      localStorage.setItem(FX_KEY, JSON.stringify(o));
    } catch (e) { }
  }

  function applyFxPreset(name) {
    const p = FX_PRESETS[name];
    if (!p) return;
    for (const k of Object.keys(S.fx)) {
      if (p[k] !== undefined) S.fx[k] = (Array.isArray(p[k]) ? p[k].slice() : p[k]);
    }
    S.fx.preset = name;
    S.fx.on = true;
    persistFx();
    updateFxUI();
    toast('光影预设：' + p.name);
  }

  function fillFxPresets() {
    const box = $('#fxPresets');
    if (!box || box.getAttribute('data-ready')) return;
    box.setAttribute('data-ready', '1');
    for (const key of Object.keys(FX_PRESETS)) {
      const p = FX_PRESETS[key];
      const b = document.createElement('button');
      b.className = 'fxCard';
      b.setAttribute('data-fx', key);
      b.innerHTML = '<b>' + p.name + '</b><span>' + p.desc + '</span>';
      b.addEventListener('click', () => applyFxPreset(key));
      box.appendChild(b);
    }
  }

  function updateFxUI() {
    if (!S.fx) return;
    const f = S.fx;
    const setEl = (id, v) => { const e = $('#' + id); if (e && document.activeElement !== e) e.value = String(v); };
    const setTxt = (id, v) => { const e = $('#' + id); if (e) e.textContent = String(v); };
    setEl('fxSun', Math.round(f.sunAngle)); setTxt('fxSunVal', Math.round(f.sunAngle));
    setEl('fxShadow', Math.round((f.shadowStrength || 0) * 100)); setTxt('fxShadowVal', Math.round((f.shadowStrength || 0) * 100));
    setEl('fxBloom', Math.round((f.bloom || 0) * 100)); setTxt('fxBloomVal', Math.round((f.bloom || 0) * 100));
    setEl('fxFog', Math.round((f.fogDensity || 0) * 10000)); setTxt('fxFogVal', Math.round((f.fogDensity || 0) * 10000));
    const on = $('#fxOn'); if (on) on.checked = !!f.on;
    const ss = $('#fxShadowSize'); if (ss) ss.value = String(f.shadowSize || 0);
    const rot = $('#fxRotate'); if (rot) rot.checked = !!(S.show && S.show.rotate);
    const walk = $('#fxWalk'); if (walk) walk.checked = !!(S.show && S.show.walk);
    const box = $('#fxPresets');
    if (box) Array.prototype.forEach.call(box.querySelectorAll('.fxCard'), c => c.classList.toggle('on', c.getAttribute('data-fx') === f.preset));
    const info = $('#fxInfo');
    if (info) {
      info.textContent = '当前：' + (f.on ? '光影已开' : '光影已关') +
        ' · 预设 ' + (FX_PRESETS[f.preset] ? FX_PRESETS[f.preset].name : '自定义') +
        ' · 阴影贴图 ' + (f.shadowSize || '关') +
        (S.show && S.show.rotate ? ' · 自动旋转' : '') + (S.show && S.show.walk ? ' · 漫游' : '');
    }
  }

  /* ---- 展示：自动旋转 / 第一人称漫游 ---- */
  let orbit = null;

  function perfTarget() {
    const sb = selBounds();
    const st = worldStats();
    const b = sb || st.bounds;
    if (!b) return { center: [0, 0, 0], radius: 26 };
    return {
      center: [(b.x0 + b.x1 + 1) / 2, (b.y0 + b.y1 + 1) / 2, (b.z0 + b.z1 + 1) / 2],
      radius: Math.max(12, Math.hypot(b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, b.z1 - b.z0 + 1) / 2 + 4)
    };
  }

  function setAutoRotate(on) {
    S.show.rotate = !!on;
    if (S.show.rotate) {
      const tgt = perfTarget();
      const eye = S.cam.eye;
      const dx = eye[0] - tgt.center[0], dz = eye[2] - tgt.center[2];
      orbit = {
        cx: tgt.center[0], cy: tgt.center[1], cz: tgt.center[2],
        radius: Math.max(8, Math.hypot(dx, dz)),
        height: eye[1] - tgt.center[1],
        angle: Math.atan2(dz, dx)
      };
    } else {
      orbit = null;
    }
    updateFxUI();
    toast(S.show.rotate ? '自动旋转展示：开（围绕选区 / 建筑中心）' : '自动旋转展示：关');
  }

  function updateShowcase(dt) {
    if (!S.show.rotate || !orbit) return;
    orbit.angle += dt * 0.35;
    const ex = orbit.cx + Math.cos(orbit.angle) * orbit.radius;
    const ey = orbit.cy + orbit.height;
    const ez = orbit.cz + Math.sin(orbit.angle) * orbit.radius;
    S.cam.eye = [ex, ey, ez];
    const dx = orbit.cx - ex, dy = orbit.cy - ey, dz = orbit.cz - ez;
    const hd = Math.hypot(dx, dz) || 1;
    S.cam.yaw = Math.atan2(dx, dz);
    S.cam.pitch = Math.atan2(dy, hd);
    updateHover();
  }

  function setWalk(on) {
    on = !!on;
    S.show.walk = on;
    if (on) {
      if (document.pointerLockElement !== canvas) {
        try {
          const p = canvas.requestPointerLock();
          if (p && p.catch) p.catch(() => { });
        } catch (e) { }
      }
      toast('第一人称漫游：WASD 移动 · 鼠标看 · Esc 退出');
    } else {
      if (document.pointerLockElement === canvas) { try { document.exitPointerLock(); } catch (e) { } }
      toast('已退出漫游');
    }
    updateFxUI();
  }

  /* ---- 场景渲染参数 ---- */
  const _fxView = new Float32Array(16), _fxProj = new Float32Array(16), _fxVP = new Float32Array(16);
  const _lv = new Float32Array(16), _lp = new Float32Array(16), _lvp = new Float32Array(16);

  function waterLayerIndex() {
    if (typeof MCTextures === 'undefined') return -1;
    try { return MCTextures.layerFor('minecraft:water', false); } catch (e) { return -1; }
  }

  function fxRenderParams() {
    const f = S.fx || FX_PRESETS.day;
    const on = !!f.on;
    let sunDir, sunStrength, ambient;
    if (on) {
      const el = (f.sunAngle || 40) * Math.PI / 180;
      const az = (f.sunAzimuth || 35) * Math.PI / 180;
      sunDir = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
      sunStrength = f.sunStrength;
      ambient = f.ambient;
    } else {
      // 关掉光影时退回原来的平面着色
      const n = norm([0.42, 1.0, 0.32]);
      sunDir = n;
      sunStrength = 0.30;
      ambient = 0.58;
    }
    const tgt = perfTarget();
    const up = Math.abs(sunDir[1]) > 0.97 ? [0, 0, 1] : [0, 1, 0];
    const r = tgt.radius;
    const lEye = [tgt.center[0] + sunDir[0] * r * 2, tgt.center[1] + sunDir[1] * r * 2, tgt.center[2] + sunDir[2] * r * 2];
    GL.lookAt(_lv, lEye, tgt.center, up);
    GL.ortho(_lp, -r, r, -r, r, 0.1, r * 6);
    GL.mul(_lvp, _lp, _lv);

    let sunScreen = [0.5, 0.9], sunVisible = false;
    if (on) {
      const dir = camDir(), upW = cameraUp();
      GL.perspective(_fxProj, (S.cam.fov || 70) * Math.PI / 180, canvas.width / Math.max(1, canvas.height), 0.1, 1200);
      GL.lookAt(_fxView, S.cam.eye, [S.cam.eye[0] + dir[0], S.cam.eye[1] + dir[1], S.cam.eye[2] + dir[2]], upW);
      GL.mul(_fxVP, _fxProj, _fxView);
      const far = 300;
      const px = S.cam.eye[0] + sunDir[0] * far, py = S.cam.eye[1] + sunDir[1] * far, pz = S.cam.eye[2] + sunDir[2] * far;
      const cw = _fxVP[3] * px + _fxVP[7] * py + _fxVP[11] * pz + _fxVP[15];
      if (cw > 0.0001) {
        const cx = (_fxVP[0] * px + _fxVP[4] * py + _fxVP[8] * pz + _fxVP[12]) / cw;
        const cy = (_fxVP[1] * px + _fxVP[5] * py + _fxVP[9] * pz + _fxVP[13]) / cw;
        sunScreen = [cx * 0.5 + 0.5, cy * 0.5 + 0.5];
        sunVisible = cx > -1.4 && cx < 1.4 && cy > -1.4 && cy < 1.4;
      }
    }
    return {
      sunDir: sunDir,
      sunColor: f.sunColor,
      sunStrength: on ? sunStrength : 0,
      ambient: on ? ambient : 0.58,
      fill: f.fill,
      skyTop: f.skyTop, skyBottom: f.skyBottom, fogColor: f.fogColor,
      fogDensity: on ? f.fogDensity : 0.0038,
      stars: on ? (f.stars || 0) : 0,
      shadowSize: on ? (f.shadowSize || 0) : 0,
      shadowStrength: on ? (f.shadowStrength != null ? f.shadowStrength : 0.85) : 0,
      lightVP: _lvp,
      bloom: on ? f.bloom : 0,
      godrays: on ? f.godrays : 0,
      sunScreen: sunScreen,
      sunVisible: sunVisible,
      exposure: on ? f.exposure : 1,
      saturation: on ? f.saturation : 1,
      contrast: on ? f.contrast : 1,
      tint: on ? f.tint : [1, 1, 1],
      vignette: on ? f.vignette : 0,
      tonemap: on,
      waterOn: on,
      waterLayer: waterLayerIndex(),
      time: (performance.now() / 1000) % 1000
    };
  }

  function sceneArgs() {
    const dir = camDir();
    const lr = S.mode === '2d' ? layerRange() : null;
    const fx = fxRenderParams();
    return {
      eye: S.cam.eye, dir: dir, up: cameraUp(), fov: S.cam.fov,
      ghostOffset: S.stamp ? S.stampBase : [0, 0, 0],
      layerOn: !!lr, layerRange: lr ? [lr.y0, lr.y1] : null,
      useTex: S.display.high, wire: S.display.wire, xray: S.display.xray,
      sunDir: fx.sunDir, sunColor: fx.sunColor, sunStrength: fx.sunStrength,
      ambient: fx.ambient, fill: fx.fill,
      skyTop: fx.skyTop, skyBottom: fx.skyBottom, fogColor: fx.fogColor, fogDensity: fx.fogDensity,
      stars: fx.stars, shadowSize: fx.shadowSize, shadowStrength: fx.shadowStrength, lightVP: fx.lightVP,
      bloom: fx.bloom, godrays: fx.godrays, sunScreen: fx.sunScreen, sunVisible: fx.sunVisible,
      exposure: fx.exposure, saturation: fx.saturation, contrast: fx.contrast, tint: fx.tint,
      vignette: fx.vignette, tonemap: fx.tonemap,
      waterOn: fx.waterOn, waterLayer: fx.waterLayer, time: fx.time
    };
  }

  function renderScene() {
    if (S.stamp) updateStampBase();
    else updateBrushGhost();
    renderer.render(sceneArgs());
    updateOverlay(false);
  }

  /** 一键高清截图：临时提高渲染分辨率（≈3840 宽），渲染后立刻保存 PNG */
  function exportHDShot() {
    try {
      const oldDpr = renderer.dpr;
      const cw = canvas.clientWidth || 1;
      const target = 3840;
      const dpr = Math.min(8, Math.max(1, target / cw));
      renderer.dpr = dpr;
      renderer.resize();
      const w = renderer.width, h = renderer.height;
      renderScene();
      const url = canvas.toDataURL('image/png');
      renderer.dpr = oldDpr;
      renderer.resize();
      const bin = atob(url.split(',')[1]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      download(bytes, (S.projectName || 'building').replace(/[\\/:*?"<>|]/g, '_') + '-HD-' + timestamp() + '.png');
      toast('已保存高清截图 ' + w + '×' + h + '（约 ' + Math.round(bytes.length / 1024) + ' KB）');
      return bytes.length;
    } catch (e) {
      console.error(e);
      toast('高清截图失败：' + e.message);
      return 0;
    }
  }

  function bindFx() {
    fillFxPresets();
    $('#btnFx').addEventListener('click', () => { updateFxUI(); $('#fxDlg').showModal(); });
    $('#btnCloseFx').addEventListener('click', () => $('#fxDlg').close());
    $('#fxOn').addEventListener('change', (e) => { S.fx.on = e.target.checked; persistFx(); updateFxUI(); });
    const bindRange = (id, fn) => {
      const el = $('#' + id);
      if (!el) return;
      el.addEventListener('input', () => {
        fn(parseFloat(el.value));
        persistFx();
        updateFxUI();
      });
    };
    bindRange('fxSun', (v) => { S.fx.sunAngle = v; });
    bindRange('fxShadow', (v) => { S.fx.shadowStrength = v / 100; });
    bindRange('fxBloom', (v) => { S.fx.bloom = v / 100; });
    bindRange('fxFog', (v) => { S.fx.fogDensity = v / 10000; });
    $('#fxShadowSize').addEventListener('change', (e) => {
      S.fx.shadowSize = parseInt(e.target.value, 10) || 0;
      persistFx();
      updateFxUI();
    });
    $('#fxRotate').addEventListener('change', (e) => setAutoRotate(e.target.checked));
    $('#fxWalk').addEventListener('change', (e) => setWalk(e.target.checked));
    $('#btnHdShot').addEventListener('click', exportHDShot);
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== canvas && S.show.walk) {
        S.show.walk = false;
        updateFxUI();
        toast('已退出漫游');
      }
    });
    document.addEventListener('mousemove', (e) => {
      if (!S.show.walk || document.pointerLockElement !== canvas) return;
      S.cam.yaw -= (e.movementX || 0) * 0.0022;
      S.cam.pitch -= (e.movementY || 0) * 0.0022;
      S.cam.pitch = Math.max(-1.55, Math.min(1.55, S.cam.pitch));
    });
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    canvas = $('#view');
    try {
      renderer = new GL.Renderer(canvas);
    } catch (e) {
      document.body.innerHTML = '<div style="padding:40px;font-size:15px;line-height:2;color:#e0e0e0;background:#12161c;height:100vh">' +
        '<h2>无法启动 3D 视图</h2><p>' + e.message + '</p>' +
        '<p>请使用新版 Chrome 或 Edge 浏览器打开本文件，并确认已启用硬件加速。</p></div>';
      return;
    }

    S.active = Blocks.get('stone');
    S.props = Blocks.defaultProps(S.active);

    loadTemplates();
    loadCustomBrushes();
    loadOfficial();
    loadDisplaySettings();
    loadProtect();
    loadFx();
    renderCategories();
    renderPalette();
    renderVariants();
    renderTemplates();
    updateBrushLabel();
    updateDevUI();
    updateDisplayUI();
    markDirtyUI();
    bindInput();
    bindDisplay();
    bindEditDialog();
    bindPack();
    bindFx();
    renderEditTags();
    if (S.display.high) ensureTexture();
    loadSavedTextures();

    renderer.resize();
    updateOverlay(true);

    // 自动保存恢复提示：优先 IndexedDB，找不到再退回 localStorage
    (async () => {
      let record = null;
      try {
        if (typeof MCStore !== 'undefined') record = await MCStore.get('autosave');
      } catch (e) { }
      if (!record || !record.json) {
        try {
          const saved = localStorage.getItem(AUTOSAVE_KEY);
          if (saved) record = { json: saved };
        } catch (e) { }
      }
      if (!record || !record.json) return;
      const bar = $('#restoreBar');
      if (!bar) return;
      bar.hidden = false;
      const btnRestore = $('#btnRestore');
      if (btnRestore) {
        btnRestore.onclick = () => {
          try {
            const obj = JSON.parse(record.json);
            const region = Schem.fromJson(obj);
            S.world.apply(region, 0, 0, 0);
            S.projectName = obj.name || '未命名建筑';
            bar.hidden = true;
            markDirtyUI();
            toast('已恢复上次编辑的内容');
          } catch (e) { toast('恢复失败：' + e.message); }
        };
      }
      const btnDrop = $('#btnDropRestore');
      if (btnDrop) {
        btnDrop.onclick = () => {
          bar.hidden = true;
          if (typeof MCStore !== 'undefined') MCStore.del('autosave').catch(() => { });
          try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) { }
        };
      }
    })();

    // 拖拽导入文件
    const dropOv = $('#dropOverlay');
    let dragDepth = 0;
    const hasFiles = (e) => !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0);
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      if (dropOv) dropOv.classList.add('show');
    });
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0 && dropOv) dropOv.classList.remove('show');
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      if (dropOv) dropOv.classList.remove('show');
      const files = Array.from(e.dataTransfer.files || []);
      (async () => {
        for (const f of files) await importFile(f);
      })();
    });

    // 按钮绑定
    function newProject() {
      if (S.world.blockCount() > 0 && !confirm('新建会清空当前内容，确定吗？')) return;
      resetWorld();
      closeDrawers();
      toast('已新建空工程');
    }
    function pickOpenFile() {
      const input = $('#fileInput');
      input.accept = '.json';
      input.onchange = () => {
        if (input.files[0]) openProject(input.files[0]);
        input.value = '';
      };
      input.click();
    }
    function pickImportFile() {
      const input = $('#fileInput');
      input.accept = '.litematic,.schem,.schematic,.nbt,.json';
      input.onchange = () => {
        if (input.files[0]) importFile(input.files[0]);
        input.value = '';
      };
      input.click();
    }
    ['#btnNew', '#btnNewM'].forEach(sel => {
      const el = $(sel);
      if (el) el.addEventListener('click', newProject);
    });
    ['#btnOpen', '#btnOpenM'].forEach(sel => {
      const el = $(sel);
      if (el) el.addEventListener('click', pickOpenFile);
    });
    ['#btnSave', '#btnSaveM'].forEach(sel => {
      const el = $(sel);
      if (el) el.addEventListener('click', () => doExport('json'));
    });
    ['#btnImport', '#btnImportM'].forEach(sel => {
      const el = $(sel);
      if (el) el.addEventListener('click', pickImportFile);
    });
    $('#btnUndo').addEventListener('click', undo);
    $('#btnRedo').addEventListener('click', redo);

    /* 笔刷 */
    $('#btnBrush').addEventListener('click', () => {
      renderBrushDialog();
      $('#brushDlg').showModal();
    });
    $('#btnMoveMode').addEventListener('click', toggleMoveMode);
    applyMoveModeUI();
    $('#btnCloseBrush').addEventListener('click', () => $('#brushDlg').close());
    $$('#brushShapes button').forEach(b => {
      b.addEventListener('click', () => setBrushShape(b.getAttribute('data-shape')));
    });
    $('#brushSize').addEventListener('input', (e) => {
      S.brush.size = parseInt(e.target.value, 10);
      resetBrushGhost();
      updateBrushLabel();
      renderBrushDialog();
    });
    $('#brushDensity').addEventListener('input', (e) => {
      S.brush.density = parseInt(e.target.value, 10) / 100;
      $('#brushDensityVal').textContent = e.target.value + '%';
      resetBrushGhost();
      updateBrushLabel();
    });
    $('#brushHollow').addEventListener('change', (e) => {
      S.brush.hollow = e.target.checked;
      resetBrushGhost();
      updateBrushLabel();
    });
    $('#btnBrushFromSel').addEventListener('click', brushFromSelection);

    /* 模式与 2D 图层 */
    $('#btnModeBuild').addEventListener('click', () => setMode('build'));
    $('#btnModeSelect').addEventListener('click', () => {
      setMode('select');
      toast('选区模式：右键 = 1 点（A），左键 = 2 点（B），也可以按 1 / 2 或小键盘 1 / 2');
    });
    $('#btnMode2D').addEventListener('click', () => setMode('2d'));
    $('#btnLayerFromBottom').addEventListener('click', () => setLayerAnchor('bottom'));
    $('#btnLayerFromTop').addEventListener('click', () => setLayerAnchor('top'));
    $('#btnLayerUp').addEventListener('click', () => moveLayer(1));
    $('#btnLayerDown').addEventListener('click', () => moveLayer(-1));
    $('#btnLayerCountInc').addEventListener('click', () => setLayerCount(S.layer.count + 1));
    $('#btnLayerCountDec').addEventListener('click', () => setLayerCount(S.layer.count - 1));
    $('#layerCountNum').addEventListener('input', (e) => setLayerCount(parseInt(e.target.value, 10) || 1));
    updateModeUI();

    /* 建筑框架 */
    $('#btnFrame').addEventListener('click', openFrameDialog);
    $('#btnCloseFrame').addEventListener('click', () => $('#frameDlg').close());
    $$('#frameDlg .tabs button').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        $$('#frameDlg .tabs button').forEach(b => b.classList.toggle('on', b === btn));
        $('#tabPresets').hidden = tab !== 'presets';
        $('#tabShare').hidden = tab !== 'share';
      });
    });
    $('#btnShareGen').addEventListener('click', generateShareCode);
    $('#btnShareImport').addEventListener('click', importShareCode);
    $('#btnShareSaveTpl').addEventListener('click', () => {
      $('#frameDlg').close();
      saveSelectionAsTemplate();
    });
    $('#btnShareCopy').addEventListener('click', async () => {
      const text = ($('#shareText').value || '').trim();
      if (!text) { toast('还没有分享码'); return; }
      try {
        await navigator.clipboard.writeText(text);
        toast('分享码已复制到剪贴板');
      } catch (e) {
        const el = $('#shareText');
        el.focus();
        el.select();
        toast('请按 Ctrl+C 复制');
      }
    });
    $('#btnSaveTpl').addEventListener('click', saveSelectionAsTemplate);
    $('#btnTplExport').addEventListener('click', exportTemplates);
    $('#btnTplImport').addEventListener('click', () => {
      const input = $('#tplFileInput');
      input.accept = '.json';
      input.onchange = () => {
        if (input.files[0]) importTemplatesFile(input.files[0]);
        input.value = '';
      };
      input.click();
    });
    $('#btnExportOfficial').addEventListener('click', exportOfficialFile);
    $('#btnClearStaging').addEventListener('click', clearOfficialStaging);
    $('#btnSelTpl').addEventListener('click', openSelTplDialog);
    $('#btnCloseSelTpl').addEventListener('click', () => $('#selTplDlg').close());
    $('#btnSelTplBrush').addEventListener('click', selToOfficialBrush);
    $('#btnSelTplStruct').addEventListener('click', selToOfficialTemplate);
    $('#btnSelA').addEventListener('click', () => setCorner('a'));
    $('#btnSelB').addEventListener('click', () => setCorner('b'));
    $('#btnApplyCoords').addEventListener('click', applySelCoords);
    $('#btnSelClear').addEventListener('click', clearSelPoints);
    $('#btnSelExpand').addEventListener('click', () => expandSelection(parseInt($('#selExpandN').value, 10) || 1));
    $('#btnSelContract').addEventListener('click', () => contractSelection(parseInt($('#selExpandN').value, 10) || 1));
    $('#btnSelCenter').addEventListener('click', focusCamera);
    $('#btnCopySel').addEventListener('click', copySelection);
    $('#btnFillSel').addEventListener('click', () => fillSelection(false));
    $('#btnDelSel').addEventListener('click', clearSelection);
    $('#btnExportLitematic').addEventListener('click', () => doExport('litematic'));
    $$('[data-export]').forEach(b => {
      b.addEventListener('click', () => doExport(b.getAttribute('data-export')));
    });
    $('#btnHelp').addEventListener('click', () => $('#helpDlg').showModal());
    $('#btnCloseHelp').addEventListener('click', () => $('#helpDlg').close());
    $('#onlySel').addEventListener('change', updateSelInfo);

    window.addEventListener('resize', () => { renderer.resize(); });

    // 对外调试 / 自动化接口
    window.MCB = {
      state: S,
      get world() { return S.world; },
      get renderer() { return renderer; },
      toast,
      setActive(id) {
        const d = Blocks.get(id);
        if (!d) return false;
        S.active = d;
        S.props = Blocks.defaultProps(d);
        renderPalette(); renderVariants(); updateHud();
        return true;
      },
      setBlock(x, y, z, s) { startOp(); setBlock(x, y, z, s); endOp('调试'); },
      fill(x0, y0, z0, x1, y1, z1, s) {
        startOp();
        for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) setBlock(x, y, z, s);
        endOp('调试填充');
      },
      camera(eye, yaw, pitch) {
        if (eye) S.cam.eye = eye.slice();
        if (yaw != null) S.cam.yaw = yaw;
        if (pitch != null) S.cam.pitch = pitch;
      },
      /** 手动驱动一次渲染管线（无头环境里 rAF 不稳定时用） */
      pump(times) {
        const n = times || 1;
        for (let i = 0; i < n; i++) {
          processDirty(4096, 5000);
          if (S.stamp) updateStampBase();
          else updateBrushGhost();
          renderer.render(sceneArgs());
        }
      },
      fx: {
        presets: () => FX_PRESETS,
        apply: applyFxPreset,
        get: () => S.fx,
        params: () => fxRenderParams(),
        set: (patch) => { Object.assign(S.fx, patch); persistFx(); updateFxUI(); },
        importHD: exportHDShot
      },
      showcase: {
        rotate: setAutoRotate,
        tick: updateShowcase,
        walk: setWalk,
        get: () => S.show
      },
      select(a, b) { S.sel.a = a; S.sel.b = b; markDirtyUI(); updateOverlay(true); },
      copySelection, startStamp, commitStamp, rotateStamp, mirrorStamp, cancelStamp,
      selBounds,
      applySelCoords, clearSelPoints, expandSelection, contractSelection,
      editFill, editReplace, editWrap, editLiner, editHollow,
      moveSelection, pasteClipboard, resolveBlockInput,
      getEdit() { return S.edit; },
      saveSelectionAsTemplate,
      doExport,
      importFile,
      openProject,
      resetWorld,
      writeAutosave,
      worldStats,
      buildOBJ,
      exportPNG,
      focusCamera,
      panCamera,
      setDisplayMode,
      updateDisplayUI,
      getDisplay() { return S.display; },
      handleTextureFiles,
      importPackFile,
      templatesToJSON,
      mergeTemplates,
      getTemplates() { return S.tpls; },
      /* 自带内容 / 开发模式 */
      isDevMode,
      getOfficial() { return S.official; },
      officialData,
      officialFileText,
      promoteTemplate,
      promoteBrush,
      exportOfficialFile,
      clearOfficialStaging,
      openSelTplDialog,
      selToOfficialBrush,
      selToOfficialTemplate,
      /* 新功能调试接口 */
      setBrush(b) { Object.assign(S.brush, b); resetBrushGhost(); updateBrushLabel(); renderBrushDialog(); },
      getBrush() { return S.brush; },
      brushCells(x, y, z) { return MCBrush.cellsFor(currentBrush(), x, y, z); },
      brushFromSelection,
      getCustomBrushes() { return S.customBrushes; },
      openFrameDialog,
      generateShareCode,
      importShareCode,
      presets() { return Presets.list(); },
      /* 选区 / 2D 分层 */
      setCorner,
      setMode,
      getMode() { return S.mode; },
      getLayer() { return S.layer; },
      layerRange,
      moveLayer,
      setLayerCount,
      setLayerAnchor,
      placeAt2D,
      breakAt2D,
      pick2D,
      currentRegion,
      /* 手机端 */
      toggleDrawer, closeDrawers, isMobileLayout,
      tickCamera(dt) { updateCamera(dt || 0.1); }
    };

    /* 手机端抽屉 */
    const bl = $('#btnPanelLeft'), br = $('#btnPanelRight'), bd = $('#backdrop');
    if (bl) bl.addEventListener('click', () => toggleDrawer('left'));
    if (br) br.addEventListener('click', () => toggleDrawer('right'));
    if (bd) bd.addEventListener('click', closeDrawers);
    Array.prototype.forEach.call(document.querySelectorAll('.drawerClose'), (btn) => {
      btn.addEventListener('click', closeDrawers);
    });
    bindTouch();
    bindJoystick();
    const bLand = $('#btnLandscape');
    if (bLand) bLand.addEventListener('click', toggleLandscape);
    document.addEventListener('fullscreenchange', () => {
      const lb = $('#btnLandscape');
      if (lb) lb.textContent = document.fullscreenElement ? '退出横屏' : '横屏';
    });

    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
