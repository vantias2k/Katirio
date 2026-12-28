/* ================================================================
 * gl.js — WebGL2 渲染器（体素 + 线框 + 天空渐变）
 * ================================================================ */
(function (global) {
  'use strict';

  /* ---------------- 矩阵工具（列主序） ---------------- */
  function perspective(out, fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = (far + near) / (near - far); out[11] = -1;
    out[12] = 0; out[13] = 0; out[14] = (2 * far * near) / (near - far); out[15] = 0;
    return out;
  }

  function lookAt(out, eye, center, up) {
    let z0 = eye[0] - center[0], z1 = eye[1] - center[1], z2 = eye[2] - center[2];
    let len = Math.hypot(z0, z1, z2) || 1;
    z0 /= len; z1 /= len; z2 /= len;
    let x0 = up[1] * z2 - up[2] * z1;
    let x1 = up[2] * z0 - up[0] * z2;
    let x2 = up[0] * z1 - up[1] * z0;
    len = Math.hypot(x0, x1, x2);
    if (!len) { x0 = 1; x1 = 0; x2 = 0; } else { x0 /= len; x1 /= len; x2 /= len; }
    const y0 = z1 * x2 - z2 * x1;
    const y1 = z2 * x0 - z0 * x2;
    const y2 = z0 * x1 - z1 * x0;

    out[0] = x0; out[1] = y0; out[2] = z0; out[3] = 0;
    out[4] = x1; out[5] = y1; out[6] = z1; out[7] = 0;
    out[8] = x2; out[9] = y2; out[10] = z2; out[11] = 0;
    out[12] = -(x0 * eye[0] + x1 * eye[1] + x2 * eye[2]);
    out[13] = -(y0 * eye[0] + y1 * eye[1] + y2 * eye[2]);
    out[14] = -(z0 * eye[0] + z1 * eye[1] + z2 * eye[2]);
    out[15] = 1;
    return out;
  }

  function mul(out, a, b) {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    for (let i = 0; i < 4; i++) {
      const b0 = b[i * 4], b1 = b[i * 4 + 1], b2 = b[i * 4 + 2], b3 = b[i * 4 + 3];
      out[i * 4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      out[i * 4 + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      out[i * 4 + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      out[i * 4 + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
    }
    return out;
  }

  /* ---------------- 着色器 ---------------- */
  const VS_VOXEL = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec3 aCol;
layout(location=3) in float aAo;
layout(location=4) in float aBlockY;
layout(location=5) in vec2 aUv;
layout(location=6) in float aLayer;
uniform mat4 uVP;
uniform vec3 uCam;
uniform vec3 uOffset;
out vec3 vCol;
out float vShade;
out float vFog;
out float vBlockY;
out vec2 vUv;
out float vLayer;
void main() {
  vec3 wp = aPos + uOffset;
  gl_Position = uVP * vec4(wp, 1.0);
  float d = length(wp - uCam);
  vFog = clamp((d - 60.0) / 220.0, 0.0, 1.0);
  vec3 n = normalize(aNrm);
  float diff = max(dot(n, normalize(vec3(0.42, 1.0, 0.32))), 0.0);
  float side = max(dot(n, normalize(vec3(-0.5, 0.2, -0.6))), 0.0);
  float shade = 0.58 + 0.30 * diff + 0.16 * side;
  vShade = min(shade, 1.0) * aAo;
  vCol = aCol;
  vBlockY = aBlockY;
  vUv = aUv;
  vLayer = aLayer;
}`;

  const FS_VOXEL = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec3 vCol;
in float vShade;
in float vFog;
in float vBlockY;
in vec2 vUv;
in float vLayer;
uniform vec3 uSky;
uniform float uAlpha;
uniform float uLayerOn;
uniform vec2 uLayerRange;
uniform sampler2D uTex;
uniform float uAtlasGrid;
uniform float uUseTex;
uniform float uWire;
out vec4 outColor;
void main() {
  vec3 base = vCol;
  float alpha = uAlpha;
  if (uUseTex > 0.5 && vLayer >= 0.0) {
    float col0 = mod(vLayer, uAtlasGrid);
    float row0 = floor(vLayer / uAtlasGrid);
    vec2 auv = (vec2(col0, row0) + (0.5 + vUv * 15.0) / 16.0) / uAtlasGrid;
    vec4 t = texture(uTex, auv);
    if (t.a < 0.35) discard;
    base = t.rgb;
    alpha *= t.a;
  }
  if (uWire > 0.5) {
    vec2 e = min(vUv, 1.0 - vUv);
    if (min(e.x, e.y) > 0.06) discard;
  }
  vec3 c = base * vShade;
  c = mix(c, uSky, vFog);
  if (uLayerOn > 0.5) {
    // 只显示 [y0, y1] 这一叠层；再下面一层的方块画成淡色底图，方便看位置
    if (vBlockY > uLayerRange.y + 0.5) discard;
    if (vBlockY < uLayerRange.x - 1.5) discard;
    if (vBlockY < uLayerRange.x - 0.5) {
      outColor = vec4(mix(c, uSky, 0.45), 0.26);
      return;
    }
  }
  outColor = vec4(c, alpha);
}`;

  const VS_LINE = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aCol;
uniform mat4 uVP;
out vec3 vCol;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
  vCol = aCol;
}`;

  const FS_LINE = `#version 300 es
precision highp float;
in vec3 vCol;
out vec4 outColor;
void main() { outColor = vec4(vCol, 1.0); }`;

  const VS_SKY = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  const FS_SKY = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uTop;
uniform vec3 uBottom;
out vec4 outColor;
void main() {
  outColor = vec4(mix(uBottom, uTop, clamp(vUv.y, 0.0, 1.0)), 1.0);
}`;

  function compile(gl, vsSrc, fsSrc) {
    const mk = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error('着色器编译失败: ' + gl.getShaderInfoLog(s));
      }
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('着色器链接失败: ' + gl.getProgramInfoLog(p));
    }
    return p;
  }

  const SKY_TOP = [0.26, 0.36, 0.50];
  const SKY_BOTTOM = [0.13, 0.17, 0.23];
  const SKY_FOG = [0.20, 0.27, 0.36];

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
      if (!gl) throw new Error('你的浏览器不支持 WebGL2，请使用新版 Chrome / Edge。');
      this.gl = gl;

      this.progVoxel = compile(gl, VS_VOXEL, FS_VOXEL);
      this.progLine = compile(gl, VS_LINE, FS_LINE);
      this.progSky = compile(gl, VS_SKY, FS_SKY);

      this.uVPv = gl.getUniformLocation(this.progVoxel, 'uVP');
      this.uCam = gl.getUniformLocation(this.progVoxel, 'uCam');
      this.uOffset = gl.getUniformLocation(this.progVoxel, 'uOffset');
      this.uSky = gl.getUniformLocation(this.progVoxel, 'uSky');
      this.uAlpha = gl.getUniformLocation(this.progVoxel, 'uAlpha');
      this.uLayerOn = gl.getUniformLocation(this.progVoxel, 'uLayerOn');
      this.uLayerRange = gl.getUniformLocation(this.progVoxel, 'uLayerRange');
      this.uTex = gl.getUniformLocation(this.progVoxel, 'uTex');
      this.uAtlasGrid = gl.getUniformLocation(this.progVoxel, 'uAtlasGrid');
      this.uUseTex = gl.getUniformLocation(this.progVoxel, 'uUseTex');
      this.uWire = gl.getUniformLocation(this.progVoxel, 'uWire');
      this.tex = null;
      this.texGrid = 1;
      this.uVPl = gl.getUniformLocation(this.progLine, 'uVP');
      this.uSkyTop = gl.getUniformLocation(this.progSky, 'uTop');
      this.uSkyBottom = gl.getUniformLocation(this.progSky, 'uBottom');

      this.chunks = new Map();      // ck -> {o:{vao,vbo,count}, t:{...}}
      this.ghost = null;            // {vao, vbo, count}
      this.lineBuf = this._makeLineBuf();
      this.overlayBuf = this._makeLineBuf();

      this.skyVao = gl.createVertexArray();

      this.vp = new Float32Array(16);
      this.proj = new Float32Array(16);
      this.view = new Float32Array(16);
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = 1; this.height = 1;
      this.resize();
      this._buildGrid();
    }

    _makeLineBuf() {
      const gl = this.gl;
      const vao = gl.createVertexArray();
      const vbo = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      gl.bindVertexArray(null);
      return { vao, vbo, count: 0 };
    }

    _uploadLine(buf, arr) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
      buf.count = arr.length / 6;
    }

    resize() {
      const dpr = this.dpr;
      const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.width = w;
      this.height = h;
    }

    _buildGrid() {
      const segs = [];
      const R = 64;
      const push = (x1, y1, z1, x2, y2, z2, c) => {
        segs.push(x1, y1, z1, c[0], c[1], c[2], x2, y2, z2, c[0], c[1], c[2]);
      };
      const gc = [0.26, 0.33, 0.42];
      const gc2 = [0.34, 0.42, 0.53];
      const gy = -0.004;   // 略微下沉，避免和 y=0 的地板发生深度冲突
      for (let i = -R; i <= R; i++) {
        if (i === 0) continue;
        const c = i % 8 === 0 ? gc2 : gc;
        push(i, gy, -R, i, gy, R, c);
        push(-R, gy, i, R, gy, i, c);
      }
      // 坐标轴
      push(-R, gy, 0, R, gy, 0, [0.55, 0.22, 0.24]);
      push(0, gy, -R, 0, gy, R, [0.22, 0.34, 0.60]);
      this.gridBuf = this._makeLineBuf();
      this._uploadLine(this.gridBuf, new Float32Array(segs));
    }

    /* ---------------- 区块上传 ---------------- */
    uploadChunk(ck, mesh) {
      const gl = this.gl;
      let entry = this.chunks.get(ck);
      if (!entry) { entry = { o: null, t: null }; this.chunks.set(ck, entry); }

      const make = (data) => {
        if (!data || !data.length) return null;
        const vao = gl.createVertexArray();
        const vbo = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        const stride = 56;
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 36);
        gl.enableVertexAttribArray(4);
        gl.vertexAttribPointer(4, 1, gl.FLOAT, false, stride, 40);
        gl.enableVertexAttribArray(5);
        gl.vertexAttribPointer(5, 2, gl.FLOAT, false, stride, 44);
        gl.enableVertexAttribArray(6);
        gl.vertexAttribPointer(6, 1, gl.FLOAT, false, stride, 52);
        gl.bindVertexArray(null);
        return { vao, vbo, count: data.length / 14 };
      };

      const dispose = (b) => { if (b) { gl.deleteBuffer(b.vbo); gl.deleteVertexArray(b.vao); } };

      dispose(entry.o); dispose(entry.t);
      entry.o = make(mesh.opaque);
      entry.t = make(mesh.transparent);

      if (!entry.o && !entry.t) this.chunks.delete(ck);
    }

    removeChunk(ck) {
      const gl = this.gl;
      const e = this.chunks.get(ck);
      if (!e) return;
      if (e.o) { gl.deleteBuffer(e.o.vbo); gl.deleteVertexArray(e.o.vao); }
      if (e.t) { gl.deleteBuffer(e.t.vbo); gl.deleteVertexArray(e.t.vao); }
      this.chunks.delete(ck);
    }

    setGhost(data) {
      const gl = this.gl;
      if (this.ghost) {
        gl.deleteBuffer(this.ghost.vbo);
        gl.deleteVertexArray(this.ghost.vao);
        this.ghost = null;
      }
      if (!data || !data.length) return;
      const vao = gl.createVertexArray();
      const vbo = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      const stride = 56;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 36);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 1, gl.FLOAT, false, stride, 40);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 2, gl.FLOAT, false, stride, 44);
      gl.enableVertexAttribArray(6);
      gl.vertexAttribPointer(6, 1, gl.FLOAT, false, stride, 52);
      gl.bindVertexArray(null);
      this.ghost = { vao, vbo, count: data.length / 14 };
    }

    /** 上传高画质纹理图集（16×16 瓦片） */
    setTexture(t) {
      const gl = this.gl;
      if (!this.tex) this.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, t.width, t.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, t.data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.texGrid = t.grid || 1;
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    /* ---------------- 线框 ---------------- */
    setOverlay(segments) {
      this._uploadLine(this.overlayBuf, segments);
    }

    /* ---------------- 绘制 ---------------- */
    render(cam) {
      const gl = this.gl;
      this.resize();

      gl.viewport(0, 0, this.width, this.height);
      gl.disable(gl.SCISSOR_TEST);

      // 天空（不写深度，否则会遮挡后面所有几何体）
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.clearColor(SKY_BOTTOM[0], SKY_BOTTOM[1], SKY_BOTTOM[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.progSky);
      gl.uniform3fv(this.uSkyTop, SKY_TOP);
      gl.uniform3fv(this.uSkyBottom, SKY_BOTTOM);
      gl.bindVertexArray(this.skyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.depthMask(true);

      const aspect = this.width / this.height;
      perspective(this.proj, (cam.fov || 70) * Math.PI / 180, aspect, 0.1, 1200);
      const dir = cam.dir;
      lookAt(this.view, cam.eye, [cam.eye[0] + dir[0], cam.eye[1] + dir[1], cam.eye[2] + dir[2]], cam.up || [0, 1, 0]);
      mul(this.vp, this.proj, this.view);

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      // 不透明
      gl.useProgram(this.progVoxel);
      gl.uniformMatrix4fv(this.uVPv, false, this.vp);
      gl.uniform3fv(this.uCam, cam.eye);
      gl.uniform3fv(this.uSky, SKY_FOG);
      gl.uniform3f(this.uOffset, 0, 0, 0);
      gl.uniform1f(this.uLayerOn, cam.layerOn ? 1.0 : 0.0);
      if (cam.layerRange) gl.uniform2f(this.uLayerRange, cam.layerRange[0], cam.layerRange[1]);
      else gl.uniform2f(this.uLayerRange, 0, 0);
      // 高画质纹理 / 线框 / 半透明透视
      const useTex = !!(cam.useTex && this.tex);
      if (useTex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.uniform1i(this.uTex, 0);
        gl.uniform1f(this.uAtlasGrid, this.texGrid || 1);
      }
      gl.uniform1f(this.uUseTex, useTex ? 1.0 : 0.0);
      gl.uniform1f(this.uWire, cam.wire ? 1.0 : 0.0);
      const xray = !!cam.xray;
      gl.uniform1f(this.uAlpha, xray ? 0.5 : 1.0);
      gl.depthMask(!xray);

      for (const entry of this.chunks.values()) {
        if (!entry.o) continue;
        gl.bindVertexArray(entry.o.vao);
        gl.drawArrays(gl.TRIANGLES, 0, entry.o.count);
      }

      // 半透明方块
      if (this._hasTransparent()) {
        gl.depthMask(false);
        for (const entry of this.chunks.values()) {
          if (!entry.t) continue;
          gl.bindVertexArray(entry.t.vao);
          gl.drawArrays(gl.TRIANGLES, 0, entry.t.count);
        }
        gl.depthMask(true);
      }

      // 幽灵预览（模板）
      if (this.ghost) {
        gl.uniform1f(this.uAlpha, 0.42);
        gl.uniform3fv(this.uOffset, cam.ghostOffset || [0, 0, 0]);
        gl.depthMask(false);
        gl.bindVertexArray(this.ghost.vao);
        gl.drawArrays(gl.TRIANGLES, 0, this.ghost.count);
        gl.depthMask(true);
        gl.uniform1f(this.uAlpha, 1.0);
        gl.uniform3f(this.uOffset, 0, 0, 0);
      }

      // 线框层：地面网格参与深度测试（被建筑遮挡），选框/预览框永远可见
      gl.useProgram(this.progLine);
      gl.uniformMatrix4fv(this.uVPl, false, this.vp);
      gl.enable(gl.DEPTH_TEST);
      gl.bindVertexArray(this.gridBuf.vao);
      gl.drawArrays(gl.LINES, 0, this.gridBuf.count);

      if (this.overlayBuf.count) {
        gl.disable(gl.DEPTH_TEST);
        gl.bindVertexArray(this.overlayBuf.vao);
        gl.drawArrays(gl.LINES, 0, this.overlayBuf.count);
        gl.enable(gl.DEPTH_TEST);
      }

      gl.bindVertexArray(null);
    }

    _hasTransparent() {
      for (const e of this.chunks.values()) if (e.t) return true;
      return false;
    }
  }

  const GL = { Renderer, perspective, lookAt, mul };
  global.MCGL = GL;
  if (typeof module !== 'undefined' && module.exports) module.exports = GL;
})(typeof window !== 'undefined' ? window : globalThis);
