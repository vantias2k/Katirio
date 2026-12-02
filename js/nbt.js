/* ================================================================
 * nbt.js — Minecraft NBT (Named Binary Tag) 读写 + gzip 封装
 * 大端序，完整支持 tag 0..12
 * 标签表示：{ t: 类型, v: 值 }
 *   BYTE/SHORT/INT/FLOAT/DOUBLE -> number
 *   LONG -> BigInt
 *   STRING -> string
 *   BYTE_ARRAY -> Uint8Array
 *   INT_ARRAY -> Int32Array
 *   LONG_ARRAY -> BigInt64Array
 *   LIST -> { type, items:[tag...] }
 *   COMPOUND -> { key: tag }
 * ================================================================ */
(function (global) {
  'use strict';

  const TAG = {
    END: 0, BYTE: 1, SHORT: 2, INT: 3, LONG: 4, FLOAT: 5, DOUBLE: 6,
    BYTE_ARRAY: 7, STRING: 8, LIST: 9, COMPOUND: 10, INT_ARRAY: 11, LONG_ARRAY: 12
  };
  const TAG_NAME = ['END', 'BYTE', 'SHORT', 'INT', 'LONG', 'FLOAT', 'DOUBLE',
    'BYTE_ARRAY', 'STRING', 'LIST', 'COMPOUND', 'INT_ARRAY', 'LONG_ARRAY'];

  const TE = new TextEncoder();
  const TD = new TextDecoder('utf-8');

  /* ---------------- Writer ---------------- */
  class Writer {
    constructor(cap) {
      this.buf = new Uint8Array(cap || 4096);
      this.len = 0;
      this.view = new DataView(this.buf.buffer);
    }
    _need(n) {
      if (this.len + n <= this.buf.length) return;
      let cap = this.buf.length * 2;
      while (cap < this.len + n) cap *= 2;
      const nb = new Uint8Array(cap);
      nb.set(this.buf.subarray(0, this.len));
      this.buf = nb;
      this.view = new DataView(nb.buffer);
    }
    u8(v) { this._need(1); this.buf[this.len++] = v & 0xff; }
    i16(v) { this._need(2); this.view.setInt16(this.len, v | 0, false); this.len += 2; }
    i32(v) { this._need(4); this.view.setInt32(this.len, v | 0, false); this.len += 4; }
    i64(v) { this._need(8); this.view.setBigInt64(this.len, BigInt(v), false); this.len += 8; }
    f32(v) { this._need(4); this.view.setFloat32(this.len, v, false); this.len += 4; }
    f64(v) { this._need(8); this.view.setFloat64(this.len, v, false); this.len += 8; }
    str(s) {
      const b = TE.encode(String(s == null ? '' : s));
      if (b.length > 65535) throw new Error('NBT string too long');
      this.i16(b.length);
      this._need(b.length);
      this.buf.set(b, this.len);
      this.len += b.length;
    }
    bytes(arr) { this._need(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
    finish() { return this.buf.slice(0, this.len); }
  }

  /* ---------------- Reader ---------------- */
  class Reader {
    constructor(u8) {
      this.data = u8;
      this.view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      this.pos = 0;
    }
    u8() { const v = this.data[this.pos]; this.pos += 1; return v; }
    i16() { const v = this.view.getInt16(this.pos, false); this.pos += 2; return v; }
    i32() { const v = this.view.getInt32(this.pos, false); this.pos += 4; return v; }
    i64() { const v = this.view.getBigInt64(this.pos, false); this.pos += 8; return v; }
    f32() { const v = this.view.getFloat32(this.pos, false); this.pos += 4; return v; }
    f64() { const v = this.view.getFloat64(this.pos, false); this.pos += 8; return v; }
    str() {
      const n = this.i16();
      const s = TD.decode(this.data.subarray(this.pos, this.pos + n));
      this.pos += n;
      return s;
    }
    bytes(n) { const a = this.data.subarray(this.pos, this.pos + n); this.pos += n; return a; }
    remaining() { return this.data.length - this.pos; }
  }

  /* ---------------- 序列化 ---------------- */
  function writePayload(w, tag) {
    if (!tag) throw new Error('NBT: missing tag');
    const v = tag.v;
    switch (tag.t) {
      case TAG.BYTE: w.u8(Number(v) & 0xff); break;
      case TAG.SHORT: w.i16(Number(v)); break;
      case TAG.INT: w.i32(Number(v)); break;
      case TAG.LONG: w.i64(v); break;
      case TAG.FLOAT: w.f32(Number(v)); break;
      case TAG.DOUBLE: w.f64(Number(v)); break;
      case TAG.BYTE_ARRAY: {
        w.i32(v.length);
        const src = v instanceof Uint8Array ? v : new Uint8Array(Array.from(v, x => Number(x) & 0xff));
        w.bytes(src);
        break;
      }
      case TAG.STRING: w.str(v); break;
      case TAG.LIST: {
        const items = v.items || [];
        w.u8(v.type | 0);
        w.i32(items.length);
        for (let i = 0; i < items.length; i++) writePayload(w, items[i]);
        break;
      }
      case TAG.COMPOUND: {
        const keys = Object.keys(v);
        for (let i = 0; i < keys.length; i++) {
          const child = v[keys[i]];
          if (!child) continue;
          w.u8(child.t);
          w.str(keys[i]);
          writePayload(w, child);
        }
        w.u8(TAG.END);
        break;
      }
      case TAG.INT_ARRAY: {
        w.i32(v.length);
        for (let i = 0; i < v.length; i++) w.i32(v[i]);
        break;
      }
      case TAG.LONG_ARRAY: {
        w.i32(v.length);
        for (let i = 0; i < v.length; i++) w.i64(v[i]);
        break;
      }
      default:
        throw new Error('NBT: unsupported tag type ' + tag.t);
    }
  }

  function readPayload(r, type) {
    switch (type) {
      case TAG.BYTE: return r.u8() << 24 >> 24;
      case TAG.SHORT: return r.i16();
      case TAG.INT: return r.i32();
      case TAG.LONG: return r.i64();
      case TAG.FLOAT: return r.f32();
      case TAG.DOUBLE: return r.f64();
      case TAG.BYTE_ARRAY: {
        const n = r.i32();
        return new Uint8Array(r.bytes(n));
      }
      case TAG.STRING: return r.str();
      case TAG.LIST: {
        const itemType = r.u8();
        const n = r.i32();
        const items = new Array(n);
        for (let i = 0; i < n; i++) items[i] = { t: itemType, v: readPayload(r, itemType) };
        return { type: itemType, items };
      }
      case TAG.COMPOUND: {
        const out = {};
        for (;;) {
          const t = r.u8();
          if (t === TAG.END) break;
          const name = r.str();
          out[name] = { t, v: readPayload(r, t) };
        }
        return out;
      }
      case TAG.INT_ARRAY: {
        const n = r.i32();
        const a = new Int32Array(n);
        for (let i = 0; i < n; i++) a[i] = r.i32();
        return a;
      }
      case TAG.LONG_ARRAY: {
        const n = r.i32();
        const a = new BigInt64Array(n);
        for (let i = 0; i < n; i++) a[i] = r.i64();
        return a;
      }
      default:
        throw new Error('NBT: unsupported tag type ' + type);
    }
  }

  /* ---------------- 公共 API ---------------- */
  const NBT = {
    TAG, TAG_NAME,

    byte: v => ({ t: TAG.BYTE, v }),
    short: v => ({ t: TAG.SHORT, v }),
    int: v => ({ t: TAG.INT, v }),
    long: v => ({ t: TAG.LONG, v: BigInt(v) }),
    float: v => ({ t: TAG.FLOAT, v }),
    double: v => ({ t: TAG.DOUBLE, v }),
    str: v => ({ t: TAG.STRING, v: String(v) }),
    bytes: v => ({ t: TAG.BYTE_ARRAY, v }),
    intArray: v => ({ t: TAG.INT_ARRAY, v: v instanceof Int32Array ? v : Int32Array.from(v) }),
    longArray: v => ({ t: TAG.LONG_ARRAY, v: v instanceof BigInt64Array ? v : BigInt64Array.from(Array.from(v), BigInt) }),
    listOf: (type, items) => ({ t: TAG.LIST, v: { type, items } }),
    compound: obj => ({ t: TAG.COMPOUND, v: obj }),

    /** 序列化，返回未压缩的 Uint8Array */
    serialize(rootCompound, name) {
      const w = new Writer(8192);
      w.u8(TAG.COMPOUND);
      w.str(name || '');
      writePayload(w, rootCompound);
      return w.finish();
    },

    /** 反序列化，返回 { name, tag } */
    deserialize(u8) {
      const r = new Reader(u8);
      const type = r.u8();
      if (type !== TAG.COMPOUND) throw new Error('NBT 根标签必须是 Compound，实际是 ' + (TAG_NAME[type] || type));
      const name = r.str();
      const v = readPayload(r, type);
      return { name, tag: { t: type, v } };
    },

    c(tag, key) { return tag && tag.v ? tag.v[key] : undefined; },
    val(tag, dflt) { return tag !== undefined && tag !== null ? tag.v : dflt; },
    strOf(tag, dflt) { return tag && tag.t === TAG.STRING ? tag.v : (dflt === undefined ? '' : dflt); },
    numOf(tag, dflt) {
      if (!tag) return dflt;
      return typeof tag.v === 'bigint' ? Number(tag.v) : tag.v;
    },
    compoundOf(tag) {
      if (tag && tag.t === TAG.COMPOUND) return tag.v;
      if (tag && typeof tag === 'object' && tag.t === undefined) return tag;
      return {};
    },
    listItems(tag) { return tag && tag.t === TAG.LIST ? tag.v.items : []; },

    plain(tag) {
      if (!tag) return null;
      switch (tag.t) {
        case TAG.COMPOUND: {
          const o = {};
          for (const k of Object.keys(tag.v)) o[k] = NBT.plain(tag.v[k]);
          return o;
        }
        case TAG.LIST: return tag.v.items.map(NBT.plain);
        default: return tag.v;
      }
    },

    /* ---------------- gzip ---------------- */
    async gzip(u8) {
      if (typeof CompressionStream === 'undefined') {
        throw new Error('当前环境不支持 gzip，请使用新版 Chrome / Edge 打开本程序。');
      }
      const cs = new CompressionStream('gzip');
      const stream = new Blob([u8]).stream().pipeThrough(cs);
      return new Uint8Array(await new Response(stream).arrayBuffer());
    },

    async gunzip(u8) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('当前环境不支持 gzip 解压，请使用新版 Chrome / Edge 打开本程序。');
      }
      if (u8.length > 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
        const ds = new DecompressionStream('gzip');
        const stream = new Blob([u8]).stream().pipeThrough(ds);
        return new Uint8Array(await new Response(stream).arrayBuffer());
      }
      return u8;
    }
  };

  global.NBT = NBT;
  if (typeof module !== 'undefined' && module.exports) module.exports = NBT;
})(typeof window !== 'undefined' ? window : globalThis);
