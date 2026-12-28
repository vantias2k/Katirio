/* ================================================================
 * gl.js — WebGL2 渲染器（体素 + 内置 GLSL 光影管线）
 *
 *   Pass 1  阴影贴图（深度纹理，1024/2048/4096 可选）
 *   Pass 2  主场景 → HDR 目标（RGBA16F，不支持时退到 RGBA8）
 *           程序化天空（太阳盘 / 光晕 / 星空）+ 体素（方向光 + 阴影 + AO + 雾）
 *   Pass 3  Bloom：亮部提取 → 水平 / 垂直高斯模糊
 *   Pass 4  合成：Bloom + 屏幕空间体积光(God Rays) + ACES + 曝光 + 色彩分级 + 暗角
 *   最后在画布上直接画网格 / 选区框（不参与色调映射）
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
  function ortho(out, left, right, bottom, top, near, far) {
    const lr = 1 / (left - right), bt = 1 / (bottom - top), nf = 1 / (near - far);
    out[0] = -2 * lr; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = -2 * bt; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = 2 * nf; out[11] = 0;
    out[12] = (left + right) * lr; out[13] = (top + bottom) * bt; out[14] = (far + near) * nf; out[15] = 1;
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
uniform vec3 uSunDir;
uniform float uAmbient;
uniform float uSunStrength;
uniform float uFill;
out vec3 vCol;
out vec3 vNrm;
out float vFog;
out float vBlockY;
out vec2 vUv;
out float vLayer;
out float vAo;
out vec3 vWorld;
out float vSun;
out float vAmb;
out float vShade;
void main() {
  vec3 wp = aPos + uOffset;
  gl_Position = uVP * vec4(wp, 1.0);
  vFog = length(wp - uCam);
  vec3 n = normalize(aNrm);
  float diff = max(dot(n, normalize(uSunDir)), 0.0);
  float side = max(dot(n, normalize(vec3(-0.5, 0.2, -0.6))), 0.0);
  vCol = aCol;
  vNrm = n;
  vBlockY = aBlockY;
  vUv = aUv;
  vLayer = aLayer;
  vAo = aAo;
  vWorld = wp;
  vSun = uSunStrength * diff;
  vAmb = uAmbient + uFill * side;
  vShade = vAmb + vSun;
}`;

  const FS_VOXEL = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec3 vCol;
in vec3 vNrm;
in float vFog;
in float vBlockY;
in vec2 vUv;
in float vLayer;
in float vAo;
in vec3 vWorld;
in float vSun;
in float vAmb;
in float vShade;
uniform vec3 uSky;
uniform float uFogDensity;
uniform float uAlpha;
uniform float uLayerOn;
uniform vec2 uLayerRange;
uniform sampler2D uTex;
uniform float uAtlasGrid;
uniform float uUseTex;
uniform float uWire;
uniform sampler2D uShadowMap;
uniform mat4 uLightVP;
uniform float uShadowOn;
uniform float uShadowStrength;
uniform float uShadowTexel;
uniform float uWaterLayer;
uniform float uWaterOn;
uniform float uTime;
out vec4 outColor;
void main() {
  vec3 base = vCol;
  float alpha = uAlpha;
  vec2 uv = vUv;
  bool isWater = (uWaterOn > 0.5 && abs(vLayer - uWaterLayer) < 0.5);
  if (isWater) {
    // 动态水面：随时间扭曲、抖动 UV
    uv += vec2(sin(uTime * 1.4 + uv.y * 21.0), cos(uTime * 1.1 + uv.x * 17.0)) * 0.04;
    uv += vec2(sin(uTime * 0.6 + uv.y * 7.0), sin(uTime * 0.5 + uv.x * 6.0)) * 0.02;
  }
  if (uUseTex > 0.5 && vLayer >= 0.0) {
    float col0 = mod(vLayer, uAtlasGrid);
    float row0 = floor(vLayer / uAtlasGrid);
    vec2 auv = (vec2(col0, row0) + (0.5 + uv * 15.0) / 16.0) / uAtlasGrid;
    vec4 t = texture(uTex, auv);
    if (t.a < 0.35) discard;
    base = t.rgb;
    alpha *= t.a;
  }
  if (isWater) alpha = max(alpha, 0.72);
  if (uWire > 0.5) {
    vec2 e = min(vUv, 1.0 - vUv);
    if (min(e.x, e.y) > 0.06) discard;
  }
  // 颜色按 sRGB 输入，转成线性再做光照 / 色调映射
  base = pow(base, vec3(2.2));
  // 阴影（3×3 PCF）
  float sh = 1.0;
  if (uShadowOn > 0.5) {
    vec4 sp = uLightVP * vec4(vWorld, 1.0);
    vec3 s = sp.xyz / sp.w * 0.5 + 0.5;
    if (s.x > 0.0 && s.x < 1.0 && s.y > 0.0 && s.y < 1.0 && s.z < 1.0) {
      float bias = 0.0018;
      float acc = 0.0;
      for (int x = -1; x <= 1; x++) {
        for (int y = -1; y <= 1; y++) {
          float d = texture(uShadowMap, s.xy + vec2(float(x), float(y)) * uShadowTexel).r;
          acc += (s.z - bias > d) ? 0.0 : 1.0;
        }
      }
      sh = mix(1.0, acc / 9.0, uShadowStrength);
    }
  }
  float light = (vAmb + vSun * sh) * vAo;
  vec3 c = base * light;
  if (isWater) c += vec3(0.05, 0.08, 0.12) * (0.5 + 0.5 * sin(uTime * 1.3 + uv.x * 12.0));
  float fog = 1.0 - exp(-vFog * uFogDensity);
  vec3 fogC = pow(uSky, vec3(2.2));
  c = mix(c, fogC, clamp(fog, 0.0, 1.0));
  if (uLayerOn > 0.5) {
    if (vBlockY > uLayerRange.y + 0.5) discard;
    if (vBlockY < uLayerRange.x - 1.5) discard;
    if (vBlockY < uLayerRange.x - 0.5) {
      outColor = vec4(mix(c, fogC, 0.45), 0.26);
      return;
    }
  }
  outColor = vec4(c, alpha);
}`;

  const VS_VOXEL_SHADOW = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
void main() { gl_Position = uVP * vec4(aPos, 1.0); }`;

  const FS_VOXEL_SHADOW = `#version 300 es
precision highp float;
void main() { }`;

  const VS_FULL = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  const VS_SKY = `#version 300 es
precision highp float;
out vec2 vNdc;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vNdc = p * 2.0 - 1.0;
  gl_Position = vec4(vNdc, 0.0, 1.0);
}`;

  const FS_SKY = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec3 uDir;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec2 uTan;
uniform vec3 uTop;
uniform vec3 uBottom;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uStars;
uniform float uTime;
out vec4 outColor;
float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
void main() {
  vec3 ray = normalize(uDir + uRight * (vNdc.x * uTan.x) + uUp * (vNdc.y * uTan.y));
  float h = clamp(ray.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 top = pow(uTop, vec3(2.2));
  vec3 bot = pow(uBottom, vec3(2.2));
  vec3 sunC = pow(uSunColor, vec3(2.2));
  vec3 col = mix(bot, top, pow(h, 0.8));
  vec3 sd = normalize(uSunDir);
  float sdot = max(dot(ray, sd), 0.0);
  col += sunC * pow(sdot, 900.0) * 7.0;
  col += sunC * pow(sdot, 24.0) * 0.35;
  col += sunC * pow(1.0 - abs(ray.y), 10.0) * 0.16 * max(sdot + 0.4, 0.0);
  if (uStars > 0.001 && ray.y > 0.02) {
    vec3 cell = floor(ray * 170.0);
    float hs = hash3(cell);
    float star = smoothstep(0.9962, 0.9994, hs);
    float tw = 0.65 + 0.35 * sin(uTime * 2.0 + hs * 60.0);
    col += vec3(0.8, 0.87, 1.0) * star * uStars * tw * 1.6;
  }
  outColor = vec4(col, 1.0);
}`;

  const FS_BRIGHT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uThreshold;
out vec4 outColor;
void main() {
  vec3 c = texture(uTex, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  float f = max(l - uThreshold, 0.0) / max(l, 1e-4);
  outColor = vec4(c * f, 1.0);
}`;

  const FS_BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
out vec4 outColor;
void main() {
  vec3 sum = texture(uTex, vUv).rgb * 0.227;
  sum += (texture(uTex, vUv + uDir * 1.5).rgb + texture(uTex, vUv - uDir * 1.5).rgb) * 0.316;
  sum += (texture(uTex, vUv + uDir * 3.5).rgb + texture(uTex, vUv - uDir * 3.5).rgb) * 0.070;
  outColor = vec4(sum, 1.0);
}`;

  const FS_COMPOSITE = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength;
uniform float uGodRays;
uniform vec2 uSunScreen;
uniform float uSunVisible;
uniform float uExposure;
uniform float uSaturation;
uniform float uContrast;
uniform vec3 uTint;
uniform float uTonemap;
uniform float uVignette;
out vec4 outColor;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  vec3 c = texture(uScene, vUv).rgb;
  vec3 b = texture(uBloom, vUv).rgb;
  vec3 god = vec3(0.0);
  if (uGodRays > 0.001 && uSunVisible > 0.5) {
    vec2 d = (uSunScreen - vUv) / 14.0;
    vec2 p = vUv;
    float w = 1.0;
    for (int i = 0; i < 14; i++) {
      p += d;
      vec3 s = texture(uBloom, clamp(p, 0.001, 0.999)).rgb;
      god += s * w;
      w *= 0.93;
    }
    god /= 14.0;
  }
  c += b * uBloomStrength + god * uGodRays * 1.6;
  if (uTonemap > 0.5) {
    c *= uExposure;
    c = aces(c * 1.15);
    c *= uTint;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, uSaturation);
    c = (c - 0.5) * uContrast + 0.5;
    c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  } else {
    c *= uTint;
  }
  if (uVignette > 0.001) {
    vec2 q = vUv - 0.5;
    float v = 1.0 - uVignette * dot(q, q) * 2.2;
    c *= clamp(v, 0.0, 1.0);
  }
  outColor = vec4(c, 1.0);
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

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
      if (!gl) throw new Error('你的浏览器不支持 WebGL2，请使用新版 Chrome / Edge。');
      this.gl = gl;

      this.hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));

      this.progVoxel = compile(gl, VS_VOXEL, FS_VOXEL);
      this.progShadow = compile(gl, VS_VOXEL_SHADOW, FS_VOXEL_SHADOW);
      this.progSky = compile(gl, VS_SKY, FS_SKY);
      this.progBright = compile(gl, VS_FULL, FS_BRIGHT);
      this.progBlur = compile(gl, VS_FULL, FS_BLUR);
      this.progComposite = compile(gl, VS_FULL, FS_COMPOSITE);
      this.progLine = compile(gl, VS_LINE, FS_LINE);

      const L = (p, n) => gl.getUniformLocation(p, n);
      this.u = {
        vox: {
          vp: L(this.progVoxel, 'uVP'), cam: L(this.progVoxel, 'uCam'), offset: L(this.progVoxel, 'uOffset'),
          sunDir: L(this.progVoxel, 'uSunDir'), ambient: L(this.progVoxel, 'uAmbient'),
          sunStrength: L(this.progVoxel, 'uSunStrength'), fill: L(this.progVoxel, 'uFill'),
          sky: L(this.progVoxel, 'uSky'), fogDensity: L(this.progVoxel, 'uFogDensity'),
          alpha: L(this.progVoxel, 'uAlpha'), layerOn: L(this.progVoxel, 'uLayerOn'),
          layerRange: L(this.progVoxel, 'uLayerRange'), tex: L(this.progVoxel, 'uTex'),
          atlasGrid: L(this.progVoxel, 'uAtlasGrid'), useTex: L(this.progVoxel, 'uUseTex'),
          wire: L(this.progVoxel, 'uWire'), shadowMap: L(this.progVoxel, 'uShadowMap'),
          lightVP: L(this.progVoxel, 'uLightVP'), shadowOn: L(this.progVoxel, 'uShadowOn'),
          shadowStrength: L(this.progVoxel, 'uShadowStrength'), shadowTexel: L(this.progVoxel, 'uShadowTexel'),
          waterLayer: L(this.progVoxel, 'uWaterLayer'), waterOn: L(this.progVoxel, 'uWaterOn'),
          time: L(this.progVoxel, 'uTime')
        },
        shadow: { vp: L(this.progShadow, 'uVP') },
        sky: {
          dir: L(this.progSky, 'uDir'), right: L(this.progSky, 'uRight'), up: L(this.progSky, 'uUp'),
          tan: L(this.progSky, 'uTan'), top: L(this.progSky, 'uTop'), bottom: L(this.progSky, 'uBottom'),
          sunDir: L(this.progSky, 'uSunDir'), sunColor: L(this.progSky, 'uSunColor'),
          stars: L(this.progSky, 'uStars'), time: L(this.progSky, 'uTime')
        },
        bright: { tex: L(this.progBright, 'uTex'), threshold: L(this.progBright, 'uThreshold') },
        blur: { tex: L(this.progBlur, 'uTex'), dir: L(this.progBlur, 'uDir') },
        comp: {
          scene: L(this.progComposite, 'uScene'), bloom: L(this.progComposite, 'uBloom'),
          bloomStrength: L(this.progComposite, 'uBloomStrength'), godrays: L(this.progComposite, 'uGodRays'),
          sunScreen: L(this.progComposite, 'uSunScreen'), sunVisible: L(this.progComposite, 'uSunVisible'),
          exposure: L(this.progComposite, 'uExposure'), saturation: L(this.progComposite, 'uSaturation'),
          contrast: L(this.progComposite, 'uContrast'), tint: L(this.progComposite, 'uTint'),
          tonemap: L(this.progComposite, 'uTonemap'), vignette: L(this.progComposite, 'uVignette')
        },
        line: { vp: L(this.progLine, 'uVP') }
      };

      this.chunks = new Map();      // ck -> {o:{vao,vbo,count}, t:{...}}
      this.ghost = null;
      this.lineBuf = this._makeLineBuf();
      this.overlayBuf = this._makeLineBuf();
      this.skyVao = gl.createVertexArray();
      this.fsVao = gl.createVertexArray();

      this.tex = null;
      this.texGrid = 1;

      // 1×1 占位纹理：保证采样器总是绑着合法纹理，避免帧缓冲反馈环
      this.dummyTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

      this.shadow = null;           // { fbo, tex, size }
      this.scene = null;            // { fbo, tex, depth, w, h }
      this.bloom = null;            // { bright:{fbo,tex,w,h}, a:{...}, b:{...} }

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
      const gy = -0.004;
      for (let i = -R; i <= R; i++) {
        if (i === 0) continue;
        const c = i % 8 === 0 ? gc2 : gc;
        push(i, gy, -R, i, gy, R, c);
        push(-R, gy, i, R, gy, i, c);
      }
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

    /* ---------------- 渲染目标 ---------------- */
    _colorTarget(w, h) {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (this.hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, tex, w, h };
    }

    _ensureScene(w, h) {
      const gl = this.gl;
      if (this.scene && this.scene.w === w && this.scene.h === h) return;
      if (this.scene) {
        gl.deleteFramebuffer(this.scene.fbo);
        gl.deleteTexture(this.scene.tex);
        gl.deleteRenderbuffer(this.scene.depth);
      }
      const t = this._colorTarget(w, h);
      const depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.scene = { fbo: t.fbo, tex: t.tex, depth: depth, w: w, h: h };
    }

    _ensureBloom(w, h) {
      const gl = this.gl;
      const bw = Math.max(1, w >> 1), bh = Math.max(1, h >> 1);
      if (this.bloom && this.bloom.w === bw && this.bloom.h === bh) return;
      if (this.bloom) {
        for (const k of ['bright', 'a', 'b']) {
          gl.deleteFramebuffer(this.bloom[k].fbo);
          gl.deleteTexture(this.bloom[k].tex);
        }
      }
      this.bloom = {
        w: bw, h: bh,
        bright: this._colorTarget(bw, bh),
        a: this._colorTarget(bw, bh),
        b: this._colorTarget(bw, bh)
      };
    }

    _ensureShadow(size) {
      const gl = this.gl;
      if (this.shadow && this.shadow.size === size) return;
      if (this.shadow) {
        gl.deleteFramebuffer(this.shadow.fbo);
        gl.deleteTexture(this.shadow.tex);
        this.shadow = null;
      }
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.shadow = { fbo, tex, size };
    }

    /* ---------------- 线框 ---------------- */
    setOverlay(segments) {
      this._uploadLine(this.overlayBuf, segments);
    }

    /* ---------------- 绘制 ---------------- */
    render(cam) {
      const gl = this.gl;
      this.resize();
      const W = this.width, H = this.height;

      const sunDir = cam.sunDir || [0.4, 0.8, 0.3];
      const sunColor = cam.sunColor || [1, 0.96, 0.88];
      const skyTop = cam.skyTop || [0.26, 0.36, 0.50];
      const skyBottom = cam.skyBottom || [0.13, 0.17, 0.23];
      const fogColor = cam.fogColor || [0.20, 0.27, 0.36];
      const ambient = cam.ambient != null ? cam.ambient : 0.55;
      const sunStrength = cam.sunStrength != null ? cam.sunStrength : 0.45;
      const fill = cam.fill != null ? cam.fill : 0.16;
      const fogDensity = cam.fogDensity != null ? cam.fogDensity : 0.004;
      const shadowSize = cam.shadowSize || 0;
      const wantShadow = shadowSize > 0 && cam.lightVP && cam.shadowStrength > 0.001;

      // ---------- Pass 1：阴影贴图 ----------
      if (wantShadow) {
        this._ensureShadow(shadowSize);
        // 阴影贴图可能还绑在 1 号纹理单元上（上一帧），先解绑避免反馈环
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.fbo);
        gl.viewport(0, 0, shadowSize, shadowSize);
        gl.disable(gl.BLEND);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.clearDepth(1.0);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.useProgram(this.progShadow);
        gl.uniformMatrix4fv(this.u.shadow.vp, false, cam.lightVP);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.2, 2.0);
        for (const entry of this.chunks.values()) {
          if (!entry.o) continue;
          gl.bindVertexArray(entry.o.vao);
          gl.drawArrays(gl.TRIANGLES, 0, entry.o.count);
        }
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.bindVertexArray(null);
      }

      // ---------- Pass 2：主场景 → HDR 目标 ----------
      this._ensureScene(W, H);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.clearColor(skyBottom[0], skyBottom[1], skyBottom[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.BLEND);

      gl.useProgram(this.progSky);
      const aspect = W / H;
      const tanHalf = Math.tan((cam.fov || 70) * Math.PI / 360);
      const dir = cam.dir;
      const upW = cam.up || [0, 1, 0];
      // 相机右向量
      const rx = dir[1] * upW[2] - dir[2] * upW[1];
      const ry = dir[2] * upW[0] - dir[0] * upW[2];
      const rz = dir[0] * upW[1] - dir[1] * upW[0];
      const rl = Math.hypot(rx, ry, rz) || 1;
      const right = [rx / rl, ry / rl, rz / rl];
      const ux = right[1] * dir[2] - right[2] * dir[1];
      const uy = right[2] * dir[0] - right[0] * dir[2];
      const uz = right[0] * dir[1] - right[1] * dir[0];
      gl.uniform3fv(this.u.sky.dir, dir);
      gl.uniform3fv(this.u.sky.right, right);
      gl.uniform3f(this.u.sky.up, ux, uy, uz);
      gl.uniform2f(this.u.sky.tan, tanHalf * aspect, tanHalf);
      gl.uniform3fv(this.u.sky.top, skyTop);
      gl.uniform3fv(this.u.sky.bottom, skyBottom);
      gl.uniform3fv(this.u.sky.sunDir, sunDir);
      gl.uniform3fv(this.u.sky.sunColor, sunColor);
      gl.uniform1f(this.u.sky.stars, cam.stars || 0);
      gl.uniform1f(this.u.sky.time, cam.time || 0);
      gl.bindVertexArray(this.skyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      perspective(this.proj, (cam.fov || 70) * Math.PI / 180, aspect, 0.1, 1200);
      lookAt(this.view, cam.eye, [cam.eye[0] + dir[0], cam.eye[1] + dir[1], cam.eye[2] + dir[2]], upW);
      mul(this.vp, this.proj, this.view);

      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(this.progVoxel);
      const uv = this.u.vox;
      gl.uniformMatrix4fv(uv.vp, false, this.vp);
      gl.uniform3fv(uv.cam, cam.eye);
      gl.uniform3fv(uv.sunDir, sunDir);
      gl.uniform1f(uv.ambient, ambient);
      gl.uniform1f(uv.sunStrength, sunStrength);
      gl.uniform1f(uv.fill, fill);
      gl.uniform3fv(uv.sky, fogColor);
      gl.uniform1f(uv.fogDensity, fogDensity);
      gl.uniform3f(uv.offset, 0, 0, 0);
      gl.uniform1f(uv.layerOn, cam.layerOn ? 1.0 : 0.0);
      if (cam.layerRange) gl.uniform2f(uv.layerRange, cam.layerRange[0], cam.layerRange[1]);
      else gl.uniform2f(uv.layerRange, 0, 0);
      // 纹理：纹理单元 0 永远绑着色器里该采样的纹理（避免把当前渲染目标绑上去）
      const useTex = !!(cam.useTex && this.tex);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, useTex ? this.tex : this.dummyTex);
      gl.uniform1i(uv.tex, 0);
      gl.uniform1f(uv.atlasGrid, this.texGrid || 1);
      gl.uniform1f(uv.useTex, useTex ? 1.0 : 0.0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, wantShadow ? this.shadow.tex : this.dummyTex);
      gl.uniform1i(uv.shadowMap, 1);
      gl.uniform1f(uv.wire, cam.wire ? 1.0 : 0.0);
      // 阴影
      gl.uniform1f(uv.shadowOn, wantShadow ? 1.0 : 0.0);
      if (wantShadow) {
        gl.uniformMatrix4fv(uv.lightVP, false, cam.lightVP);
        gl.uniform1f(uv.shadowStrength, cam.shadowStrength != null ? cam.shadowStrength : 0.85);
        gl.uniform1f(uv.shadowTexel, 1 / shadowSize);
      }
      gl.uniform1f(uv.waterOn, cam.waterOn ? 1.0 : 0.0);
      gl.uniform1f(uv.waterLayer, cam.waterLayer != null ? cam.waterLayer : -1);
      gl.uniform1f(uv.time, cam.time || 0);

      const xray = !!cam.xray;
      gl.uniform1f(uv.alpha, xray ? 0.5 : 1.0);
      gl.depthMask(!xray);
      for (const entry of this.chunks.values()) {
        if (!entry.o) continue;
        gl.bindVertexArray(entry.o.vao);
        gl.drawArrays(gl.TRIANGLES, 0, entry.o.count);
      }
      gl.depthMask(false);
      for (const entry of this.chunks.values()) {
        if (!entry.t) continue;
        gl.bindVertexArray(entry.t.vao);
        gl.drawArrays(gl.TRIANGLES, 0, entry.t.count);
      }
      gl.depthMask(true);

      if (this.ghost) {
        gl.uniform1f(uv.alpha, 0.42);
        gl.uniform3fv(uv.offset, cam.ghostOffset || [0, 0, 0]);
        gl.depthMask(false);
        gl.bindVertexArray(this.ghost.vao);
        gl.drawArrays(gl.TRIANGLES, 0, this.ghost.count);
        gl.depthMask(true);
        gl.uniform1f(uv.alpha, 1.0);
        gl.uniform3f(uv.offset, 0, 0, 0);
      }
      gl.bindVertexArray(null);

      // ---------- Pass 3：Bloom ----------
      this._ensureBloom(W, H);
      const B = this.bloom;
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, B.bright.fbo);
      gl.viewport(0, 0, B.w, B.h);
      gl.useProgram(this.progBright);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
      gl.uniform1i(this.u.bright.tex, 0);
      gl.uniform1f(this.u.bright.threshold, cam.bloomThreshold != null ? cam.bloomThreshold : 0.92);
      gl.bindVertexArray(this.fsVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.useProgram(this.progBlur);
      gl.uniform1i(this.u.blur.tex, 0);
      const blurPass = (srcTex, dstFbo, dx, dy) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo);
        gl.viewport(0, 0, B.w, B.h);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform2f(this.u.blur.dir, dx / B.w, dy / B.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      blurPass(B.bright.tex, B.a.fbo, 1, 0);
      blurPass(B.a.tex, B.b.fbo, 0, 1);
      blurPass(B.b.tex, B.a.fbo, 1, 0);
      blurPass(B.a.tex, B.b.fbo, 0, 1);

      // ---------- Pass 4：合成到画布 ----------
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.useProgram(this.progComposite);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
      gl.uniform1i(this.u.comp.scene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, B.b.tex);
      gl.uniform1i(this.u.comp.bloom, 1);
      gl.uniform1f(this.u.comp.bloomStrength, cam.bloom != null ? cam.bloom : 0);
      gl.uniform1f(this.u.comp.godrays, cam.godrays != null ? cam.godrays : 0);
      if (cam.sunScreen) gl.uniform2f(this.u.comp.sunScreen, cam.sunScreen[0], cam.sunScreen[1]);
      else gl.uniform2f(this.u.comp.sunScreen, 0.5, 0.9);
      gl.uniform1f(this.u.comp.sunVisible, cam.sunVisible ? 1.0 : 0.0);
      gl.uniform1f(this.u.comp.exposure, cam.exposure != null ? cam.exposure : 1.0);
      gl.uniform1f(this.u.comp.saturation, cam.saturation != null ? cam.saturation : 1.0);
      gl.uniform1f(this.u.comp.contrast, cam.contrast != null ? cam.contrast : 1.0);
      gl.uniform3fv(this.u.comp.tint, cam.tint || [1, 1, 1]);
      gl.uniform1f(this.u.comp.tonemap, cam.tonemap ? 1.0 : 0.0);
      gl.uniform1f(this.u.comp.vignette, cam.vignette != null ? cam.vignette : 0);
      gl.bindVertexArray(this.fsVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);

      // ---------- 线框层（不参与色调映射） ----------
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.progLine);
      gl.uniformMatrix4fv(this.u.line.vp, false, this.vp);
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
      gl.depthMask(true);
    }
  }

  const GL = { Renderer, perspective, lookAt, mul, ortho };
  global.MCGL = GL;
  if (typeof module !== 'undefined' && module.exports) module.exports = GL;
})(typeof window !== 'undefined' ? window : globalThis);
