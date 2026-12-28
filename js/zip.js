/* ================================================================
 * zip.js — 极简 ZIP 读取器（读中央目录，支持 stored / deflate）
 * 用于本地解析材质包 ZIP、模组 JAR，不需要外部库
 * ================================================================ */
(function (global) {
  'use strict';

  const TD = new TextDecoder('utf-8');

  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  async function inflateRaw(data) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持 deflate 解压，请使用新版 Chrome / Edge');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([data]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /**
   * @param {Uint8Array} bytes
   * @returns {{entries: Map, names: () => string[], read: (name: string) => Promise<Uint8Array|null>}}
   */
  function read(bytes) {
    const b = bytes;
    if (!b || b.length < 22) throw new Error('文件太小，不是 ZIP');
    // 从尾部找 EOCD（End Of Central Directory）
    let eocd = -1;
    const min = Math.max(0, b.length - 65557);
    for (let i = b.length - 22; i >= min; i--) {
      if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是 ZIP / JAR 文件（找不到中央目录）');
    const total = u16(b, eocd + 10);
    const cdOffset = u32(b, eocd + 16);
    const entries = new Map();
    let p = cdOffset;
    for (let i = 0; i < total; i++) {
      if (u32(b, p) !== 0x02014b50) break;
      const method = u16(b, p + 10);
      const compSize = u32(b, p + 20);
      const size = u32(b, p + 24);
      const nameLen = u16(b, p + 28);
      const extraLen = u16(b, p + 30);
      const commentLen = u16(b, p + 32);
      const lho = u32(b, p + 42);
      const name = TD.decode(b.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');
      if (u32(b, lho) !== 0x04034b50) { p += 46 + nameLen + extraLen + commentLen; continue; }
      const lnLen = u16(b, lho + 26);
      const leLen = u16(b, lho + 28);
      entries.set(name, { method, compSize, size, dataOffset: lho + 30 + lnLen + leLen });
      p += 46 + nameLen + extraLen + commentLen;
    }
    if (!entries.size) throw new Error('ZIP 里没有任何文件');

    return {
      entries: entries,
      names() { return Array.from(entries.keys()); },
      entriesWith(prefix) {
        const out = [];
        for (const k of entries.keys()) if (k.indexOf(prefix) === 0) out.push(k);
        return out;
      },
      async read(name) {
        const e = entries.get(name);
        if (!e) return null;
        if (e.method === 0) return b.slice(e.dataOffset, e.dataOffset + e.compSize);
        if (e.method === 8) return inflateRaw(b.subarray(e.dataOffset, e.dataOffset + e.compSize));
        throw new Error('不支持的压缩方式（' + e.method + '）：' + name);
      }
    };
  }

  global.MCZip = { read: read };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.MCZip;
})(typeof window !== 'undefined' ? window : globalThis);
