/* ================================================================
 * sharecode.js — 建筑分享码
 * 把模板压成一段可直接粘贴的文字：MCB1-<base64url(gzip(自定义二进制))>
 * 二进制里同时存方块名与状态属性，导入后与直接存模板完全等价。
 * ================================================================ */
(function (global) {
  'use strict';

  const MAGIC = [0x4d, 0x43, 0x42, 0x31]; // "MCB1"
  const VERSION = 1;
  const PREFIX = 'MCB1-';

  /* ---------------- 二进制写入 ---------------- */
  class W {
    constructor() { this.a = new Uint8Array(512); this.n = 0; this.v = new DataView(this.a.buffer); }
    _need(k) {
      if (this.n + k <= this.a.length) return;
      let cap = this.a.length * 2;
      while (cap < this.n + k) cap *= 2;
      const nb = new Uint8Array(cap);
      nb.set(this.a.subarray(0, this.n));
      this.a = nb;
      this.v = new DataView(nb.buffer);
    }
    u8(x) { this._need(1); this.a[this.n++] = x & 0xff; }
    u16(x) { this._need(2); this.v.setUint16(this.n, x & 0xffff); this.n += 2; }
    u32(x) { this._need(4); this.v.setUint32(this.n, x >>> 0); this.n += 4; }
    varint(x) {
      let v = x >>> 0;
      for (;;) {
        const b = v & 0x7f;
        v >>>= 7;
        if (v) this.u8(b | 0x80);
        else { this.u8(b); break; }
      }
    }
    str(s) {
      const bytes = new TextEncoder().encode(String(s == null ? '' : s));
      this.u16(bytes.length);
      this._need(bytes.length);
      this.a.set(bytes, this.n);
      this.n += bytes.length;
    }
    bytes() { return this.a.slice(0, this.n); }
  }

  class R {
    constructor(u8) { this.a = u8; this.n = 0; this.v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); }
    u8() { if (this.n >= this.a.length) throw new Error('分享码数据不完整'); return this.a[this.n++]; }
    u16() { this._ck(2); const x = this.v.getUint16(this.n); this.n += 2; return x; }
    u32() { this._ck(4); const x = this.v.getUint32(this.n); this.n += 4; return x; }
    _ck(k) { if (this.n + k > this.a.length) throw new Error('分享码数据不完整'); }
    varint() {
      let v = 0, sh = 0, b;
      do {
        if (this.n >= this.a.length) throw new Error('分享码数据不完整');
        b = this.a[this.n++];
        v += (b & 0x7f) * Math.pow(2, sh);
        sh += 7;
        if (sh > 35) throw new Error('分享码数值异常');
      } while (b & 0x80);
      return v;
    }
    str() {
      const len = this.u16();
      this._ck(len);
      const s = new TextDecoder().decode(this.a.subarray(this.n, this.n + len));
      this.n += len;
      return s;
    }
  }

  /* ---------------- base64url ---------------- */
  function b64urlEncode(u8) {
    let s = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < u8.length; i += CHUNK) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
    }
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64urlDecode(str) {
    let s = String(str).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* ---------------- 状态字符串 ---------------- */
  function splitState(s) {
    const lb = s.indexOf('[');
    if (lb < 0) return { name: s, props: {} };
    const props = {};
    const inner = s.slice(lb + 1, s.lastIndexOf(']'));
    if (inner) {
      for (const kv of inner.split(',')) {
        const eq = kv.indexOf('=');
        if (eq > 0) props[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
      }
    }
    return { name: s.slice(0, lb), props };
  }

  function joinState(name, props) {
    const keys = Object.keys(props).sort();
    if (!keys.length) return name;
    return name + '[' + keys.map(k => k + '=' + props[k]).join(',') + ']';
  }

  /* ---------------- 编码 ---------------- */
  async function encodeTemplate(tpl) {
    const w = new W();
    for (const b of MAGIC) w.u8(b);
    w.u8(VERSION);
    w.str(tpl.name || '');
    w.u16(tpl.size.x); w.u16(tpl.size.y); w.u16(tpl.size.z);

    const palette = tpl.palette || ['minecraft:air'];
    w.u16(palette.length);
    for (const s of palette) {
      const { name, props } = splitState(s);
      w.str(name);
      const keys = Object.keys(props).sort();
      w.u8(keys.length);
      for (const k of keys) { w.str(k); w.str(props[k]); }
    }

    const blocks = tpl.blocks || [];
    w.u32(blocks.length);
    for (const b of blocks) {
      w.varint(b[0]); w.varint(b[1]); w.varint(b[2]); w.varint(b[3]);
    }

    const gz = await global.NBT.gzip(w.bytes());
    return PREFIX + b64urlEncode(gz);
  }

  /* ---------------- 解码 ---------------- */
  async function decodeTemplate(code) {
    if (!code) throw new Error('分享码是空的');
    let s = String(code).replace(/\s+/g, '');
    if (s.indexOf(PREFIX) === 0) s = s.slice(PREFIX.length);
    if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('分享码含有非法字符');
    if (s.length < 20) throw new Error('分享码太短，可能没复制全');

    let raw;
    try {
      raw = b64urlDecode(s);
    } catch (e) {
      throw new Error('分享码格式不正确');
    }

    let plain;
    try {
      plain = await global.NBT.gunzip(raw);
    } catch (e) {
      throw new Error('分享码解压失败（可能复制不完整或已损坏）');
    }

    const r = new R(plain);
    for (const b of MAGIC) {
      if (r.u8() !== b) throw new Error('不是Katirio的分享码');
    }
    const ver = r.u8();
    if (ver !== VERSION) throw new Error('分享码版本不支持（v' + ver + '）');

    const name = r.str();
    const sx = r.u16(), sy = r.u16(), sz = r.u16();
    if (!sx || !sy || !sz || sx > 4096 || sy > 4096 || sz > 4096) throw new Error('分享码里的尺寸异常');

    const palLen = r.u16();
    const palette = [];
    for (let i = 0; i < palLen; i++) {
      const n = r.str();
      const pc = r.u8();
      const props = {};
      for (let j = 0; j < pc; j++) {
        const k = r.str();
        props[k] = r.str();
      }
      palette.push(joinState(n, props));
    }

    const count = r.u32();
    if (count > sx * sy * sz + 8) throw new Error('分享码里的方块数量异常');
    const blocks = new Array(count);
    for (let i = 0; i < count; i++) {
      const x = r.varint(), y = r.varint(), z = r.varint(), p = r.varint();
      if (x >= sx || y >= sy || z >= sz || p >= palLen) throw new Error('分享码内容越界');
      blocks[i] = [x, y, z, p];
    }

    return {
      id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: name || '分享建筑',
      size: { x: sx, y: sy, z: sz },
      palette,
      blocks,
      created: Date.now()
    };
  }

  const ShareCode = { encodeTemplate, decodeTemplate, PREFIX };

  global.ShareCode = ShareCode;
  if (typeof module !== 'undefined' && module.exports) module.exports = ShareCode;
})(typeof window !== 'undefined' ? window : globalThis);
