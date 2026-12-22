/* Cabaña Cotopaxi · Cabaña Triangular — segunda película controlada por scroll.
   WebGL2 puro, sin librerías. Primero cuatro capas a distinta profundidad (cielo, bosque,
   cabaña y primer plano) por las que avanza la cámara; después el video de la cabaña,
   fotograma a fotograma, mientras cae la noche y se encienden las luces. */
(() => {
  'use strict';

  /* ================= CONFIGURACIÓN ================= */
  const N = 96;                                  // fotogramas (1 de cada 2 del video)
  const VA = 16 / 9;                             // proporción del video (espacio de referencia)
  const ATLAS = { tw: 256, th: 144, cols: 10, rows: 10 };
  const CAB_RECT = [.3342, .2269, .3568, .6736]; // dónde está la cabaña recortada dentro de la foto
  const VP = [.5, (.55 - .125) / .75];           // punto de fuga: 50 % del ancho, 55 % del alto de la foto
  const Z = { sky: 60, forest: 7, cabin: 4.2, fog1: 5.4, fog2: 3.1, fg: 1.7 };
  const NIGHT_START = 18, NIGHT_END = 43;         // en el video oscurece entre estos fotogramas
  const LIGHTS_ON = 45.5;                         // fotograma exacto en que se encienden las luces
  const TOTAL_SCREENS = 11;

  const CHAPTERS = [
    { name: 'Atardecer',              p0: 0.00, p1: 0.10 },
    { name: 'Lejos de todo',          p0: 0.10, p1: 0.24 },
    { name: 'Una cabaña. Un bosque.', p0: 0.24, p1: 0.38 },
    { name: 'Los detalles',           p0: 0.38, p1: 0.56 },
    { name: 'Nadie más',              p0: 0.56, p1: 0.66 },
    { name: 'Cae la noche',           p0: 0.66, p1: 0.84 },
    { name: 'Se encienden las luces', p0: 0.84, p1: 0.90 },
    { name: 'Tu refugio',             p0: 0.90, p1: 1.00 },
  ];
  // [p, avance de cámara, zoom, centroX, centroY] (espacio del video, antes del avance)
  const CAM_KEYS = [
    [0.000, 0.00, 1.00, .50, .50],
    [0.100, 0.25, 1.00, .50, .50],
    [0.240, 1.45, 1.00, .50, .52],
    [0.380, 1.95, 1.06, .50, .50],
    [0.405, 1.70, 1.25, .52, .37],
    [0.445, 1.70, 1.25, .52, .37],
    [0.468, 1.70, 1.25, .53, .56],
    [0.500, 1.70, 1.25, .53, .56],
    [0.522, 1.70, 1.25, .40, .64],
    [0.556, 1.70, 1.25, .40, .64],
    [0.625, 0.00, 1.00, .50, .50],
    [1.000, 0.00, 1.00, .50, .50],
  ];
  const PHASE_KEYS = [[0, 0], [0.655, 0], [0.695, 1], [1, 1]];
  const FRAME_KEYS = [[0, 0], [0.69, 0], [0.79, 24], [0.835, 42], [0.866, 46.5], [0.90, 60], [0.97, 95], [1, 95]];
  const FOG_KEYS = [[0, .30], [.10, .34], [.24, .72], [.31, .92], [.38, .62], [.56, .46], [.655, .40], [.72, .32], [.84, .26], [1, .22]];
  // reloj [p, minutos del día, °C]
  const CLOCK_KEYS = [[0, 1070, 15.4], [0.62, 1086, 14.6], [0.69, 1090, 14.2], [0.835, 1117, 12.7], [0.87, 1124, 12.2], [1, 1162, 10.8]];
  // detalles: anclajes sobre la foto (u, v de la foto completa)
  const CALLOUTS = [
    { idx: '01', name: 'Ventanal triangular', a: [.512, .40], side: 'right', up: true,  p: [.398, .449] },
    { idx: '02', name: 'Balcón con plantas',  a: [.52, .585], side: 'left',  up: true,  p: [.454, .503] },
    { idx: '03', name: 'Terraza elevada',     a: [.39, .665], side: 'left',  up: false, p: [.508, .558] },
  ];

  /* ================= UTILIDADES ================= */
  const $ = (s) => document.querySelector(s);
  const ROOT = document.documentElement;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const keyed = (keys, x) => {
    if (x <= keys[0][0]) return keys[0].slice(1);
    for (let i = 1; i < keys.length; i++) {
      if (x <= keys[i][0]) {
        const a = keys[i - 1], b = keys[i], t = (x - a[0]) / (b[0] - a[0] || 1);
        return a.slice(1).map((v, j) => lerp(v, b[j + 1], t));
      }
    }
    return keys[keys.length - 1].slice(1);
  };
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const conn = navigator.connection || {};
  const smallScreen = Math.min(screen.width, screen.height) < 700;
  const SET = (smallScreen || conn.saveData || /(^|-)2g|3g/.test(conn.effectiveType || '')) ? 'sd' : 'hd';
  const BASE = 'assets/cabana/';
  const frameURL = (i) => `${BASE}frames/${SET}/f${String(i).padStart(3, '0')}.webp`;
  const layerURL = (n) => `${BASE}capas/${SET}/${n}.webp`;
  const loadImage = (src) => new Promise((res, rej) => { const im = new Image(); im.decoding = 'async'; im.onload = () => res(im); im.onerror = rej; im.src = src; });
  const isActive = () => ROOT.classList.contains('mode-cabana');
  const toRef = (u, v) => [u, (v - .125) / .75];      // foto -> espacio del video
  const topPad = () => (state.W <= 900 ? 34 : 0);     // hueco del selector en pantallas estrechas

  /* ================= ESTADO ================= */
  const state = {
    p: 0, pTarget: 0, frame: 0, phase: 0, td: 0, time: 0, fade: 0,
    W: 1, H: 1, dpr: 1, portrait: false,
    pointer: [0, 0], pointerS: [0, 0],
    started: false, inited: false,
    view: { scale: [1, 1], center: [.5, .5], ext: 0 },
  };

  const canvas = $('#scene-cabana');
  let gl = null, ctx2d = null;

  /* ================= SHADER ================= */
  const VS = `#version 300 es
  in vec2 aP; out vec2 vS;
  void main(){ vS = vec2(aP.x*.5+.5, .5-aP.y*.5); gl_Position = vec4(aP,0.,1.); }`;

  const FS = `#version 300 es
  precision highp float;
  in vec2 vS; out vec4 o;
  uniform sampler2D uSky, uFor, uCab, uFg, uA, uB, uAtlas, uText;
  uniform vec4 uS;          // escala por capa (cielo, bosque, cabaña, primer plano) por el avance
  uniform vec4 uK;          // cuánto sigue cada capa al ratón
  uniform vec2 uFogS;       // escala de los dos velos de niebla
  uniform vec4 uCabRect;
  uniform vec2 uVP, uM, uCenter, uScale, uTileA, uTileB, uTileSize, uHalf, uLatV, uTextShift, uRes;
  uniform float uPhase, uMix, uTime, uMotion, uFog, uBloom, uWarm, uNight, uLit, uFgA, uFgBlur;
  uniform float uTextLayer, uTextDepth, uGhost, uShade, uTopDim, uFade, uExt;

  float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float vnoise(vec2 p){
    vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
  }
  float fbm(vec2 p){ return .55*vnoise(p) + .3*vnoise(p*2.07 + 3.1) + .15*vnoise(p*4.31 + 7.7); }
  vec2 photo(vec2 r){ return vec2(r.x, .125 + .75*r.y); }
  vec2 lay(vec2 t, float S, float k){ return uVP + (t - uVP - uM*k) / S; }
  float depthAt(vec2 uv){
    vec2 lc = clamp(uv, uHalf, 1.0 - uHalf);
    return mix(texture(uAtlas, uTileA + lc*uTileSize).r, texture(uAtlas, uTileB + lc*uTileSize).r, uMix);
  }
  vec3 frameCol(vec2 uv){ return mix(texture(uA, uv).rgb, texture(uB, uv).rgb, uMix); }
  vec3 frameBlur(vec2 uv, float l){ return mix(textureLod(uA, uv, l).rgb, textureLod(uB, uv, l).rgb, uMix); }
  float warmMask(vec3 c){ float l = dot(c, vec3(.299,.587,.114)); return smoothstep(.10, .26, c.r - c.b) * smoothstep(.38, .75, l); }
  float flicker(){ return .055*sin(uTime*6.1) + .035*sin(uTime*11.7 + 1.3) + .025*sin(uTime*23.3 + .4) + .02*(vnoise(vec2(uTime*3.,.5))-.5); }
  vec2 sway(vec2 q, float amp){
    return vec2(sin(uTime*1.3 + q.y*38. + q.x*11.) + .5*sin(uTime*2.1 + q.x*57.), cos(uTime*1.05 + q.x*31. + q.y*7.))
           * vec2(.0012, .0006) * amp * uMotion;
  }

  void main(){
    vec2 t = uCenter + (vS - .5) * uScale;           // punto que ve la cámara (espacio del video)
    float edge = min(min(t.x, 1.-t.x), min(t.y, 1.-t.y));
    float bl = uExt * smoothstep(.025, -.015, edge); // franja ambiental fuera del encuadre (móvil)
    vec2 m = 1. - abs(1. - abs(t));                  // reflejo para esa franja
    float dist = max(-edge, 0.);

    vec3 colL = vec3(0.), colV = vec3(0.);
    float occL = 0., occV = 0., cabA0 = 0.;
    vec3 fogC = mix(vec3(.80, .76, .70), vec3(.17, .21, .27), uNight);

    // ---------- 1. capas ----------
    if (uPhase < .999) {
      vec2 qs = photo(lay(t, uS.x, uK.x));
      vec2 qf = photo(lay(t, uS.y, uK.y));
      vec2 qc = photo(lay(t, uS.z, uK.z));
      vec2 qg = photo(lay(t, uS.w, uK.w));
      float up = smoothstep(.85, .15, qf.y);
      vec4 sky = texture(uSky, qs);
      vec4 fo = texture(uFor, qf + sway(qf, up));
      vec2 cuv = (qc - uCabRect.xy) / uCabRect.zw;
      vec4 ca = texture(uCab, cuv) * step(0., cuv.x) * step(cuv.x, 1.) * step(0., cuv.y) * step(cuv.y, 1.);
      vec4 fg = textureLod(uFg, qg + sway(qg, smoothstep(.8, .2, qg.y) * .8), uFgBlur) * uFgA;
      // luz cálida del ventanal que tiembla
      vec3 cu = ca.rgb / max(ca.a, 1e-3);
      ca.rgb *= 1. + warmMask(cu) * (flicker() * 1.6 + .05);
      vec3 c = sky.rgb;
      c = fo.rgb + c * (1. - fo.a);
      // niebla entre el bosque y la cabaña
      vec2 n1 = lay(t, uFogS.x, .7);
      float f1 = (.4 + .9*fbm(n1*vec2(2.3, 4.2) + vec2(uTime*.022, uTime*.004))) * smoothstep(.15, .8, n1.y);
      c = mix(c, fogC, clamp(uFog * f1 * .55, 0., .82));
      c = ca.rgb + c * (1. - ca.a);
      // velo más fino delante de la cabaña
      vec2 n2 = lay(t, uFogS.y, 1.2);
      float f2 = (.3 + .9*fbm(n2*vec2(1.7, 3.1) + vec2(-uTime*.03, uTime*.006) + 5.)) * smoothstep(.3, .95, n2.y);
      c = mix(c, fogC, clamp(uFog * f2 * .24, 0., .5));
      c = fg.rgb + c * (1. - fg.a);
      if (bl > 0.) {
        vec2 mq = photo(lay(m, uS.y, uK.y));
        vec4 fb = textureLod(uFor, mq, 3.5 + dist*12.);
        vec3 b = textureLod(uSky, photo(m), 3.).rgb * (1. - fb.a) + fb.rgb;
        c = mix(c, b * .55, bl);
      }
      colL = c;
      occL = uTextLayer < 1.5 ? 1. - (1. - ca.a)*(1. - fg.a) : fg.a;
      vec2 c0 = (photo(t) - uCabRect.xy) / uCabRect.zw;
      cabA0 = texture(uCab, c0).a * step(0., c0.x) * step(c0.x, 1.) * step(0., c0.y) * step(c0.y, 1.);
    }

    // ---------- 2. video ----------
    float d = 0.;
    if (uPhase > .001) {
      d = depthAt(t);
      vec2 uv = t - uLatV * (d - .45);
      d = depthAt(uv);
      vec2 cuv = clamp(uv, vec2(.0005), vec2(.9995));
      vec3 c0 = frameCol(cuv);
      float veg = smoothstep(.45, .1, cuv.y) * (1. - uNight*.6);
      vec3 c = frameCol(clamp(cuv + sway(cuv, veg * (.4 + d)), vec2(.0005), vec2(.9995)));
      // luz del ventanal: tiembla un poco, más de noche
      c *= 1. + warmMask(c) * (flicker() * (1. + 1.5*uLit) + .04*uLit);
      // niebla baja entre los árboles
      float fv = (.35 + .9*fbm(cuv*vec2(2.1, 3.6) + vec2(uTime*.02, 0.))) * smoothstep(.35, 1., cuv.y);
      c = mix(c, fogC, clamp(uFog * fv * .38 * (1. - d*.5), 0., .6));
      // estrellas en el cielo cuando es de noche
      float skyM = smoothstep(.10, .03, d) * smoothstep(.62, .2, cuv.y);
      vec2 sp = gl_FragCoord.xy / 2.6;
      float h = hash(floor(sp));
      float st = step(.9925, h) * smoothstep(.55, .0, length(fract(sp) - .5));
      st *= .55 + .45*sin(uTime*(1.2 + h*3.) + h*60.);
      c += vec3(.86, .92, 1.) * st * skyM * uNight * 1.4;
      if (bl > 0.) {
        float lod = 3.5 + dist * 14.;
        vec3 b = (frameBlur(m, lod) + frameBlur(clamp(m + vec2(.035, 0.), 0., 1.), lod) + frameBlur(clamp(m - vec2(.035, 0.), 0., 1.), lod)) * (.5 / 3.);
        c = mix(c, b, bl);
      }
      colV = c;
      occV = smoothstep(uTextDepth - .025, uTextDepth + .025, d);
    }

    vec3 col = mix(colL, colV, uPhase);
    float occ = mix(occL, occV, uPhase);
    // paso de las capas al video: una bruma breve; la cabaña (que coincide) queda nítida
    float fb = .5 + .5*fbm(t*vec2(2.4, 3.8) + vec2(uTime*.03, 0.));
    col = mix(col, fogC * 1.04, uBloom * fb * .62 * (1. - cabA0 * .85));
    // franja ambiental: se funde con el verde de la página
    col = mix(col, vec3(.051, .09, .07), uExt * smoothstep(0., .3, dist) * .93);
    // atardecer: luz dorada
    vec3 warm = col * vec3(1.08, 1.0, .86) + vec3(.045, .022, 0.) * (1. - vS.y);
    col = mix(col, warm, uWarm);
    // luciérnagas de noche
    float ff = 0.;
    for (int i = 0; i < 16; i++) {
      float fi = float(i);
      vec2 sd = vec2(hash(vec2(fi, 1.37)), hash(vec2(fi, 7.13)));
      vec2 pos = vec2(fract(sd.x + uTime*.012*(sd.y - .5) + .035*sin(uTime*.31 + fi)),
                      .50 + .44*sd.y + .035*sin(uTime*(.37 + sd.x*.5) + fi*2.1));
      vec2 dp = (vS - pos) * uRes;
      float r = length(dp) / (uRes.y * .0035 + 1.);
      float blink = smoothstep(.25, 1., .5 + .5*sin(uTime*(.7 + sd.y*.9) + fi*3.1));
      ff += exp(-r*r*.9) * blink;
    }
    col += vec3(1., .86, .45) * ff * uNight * uPhase * .9;
    // el título se recorta mejor contra un cielo algo más oscuro
    col *= 1. - uTopDim * .34 * smoothstep(.7, .05, vS.y);
    // 3. las letras viven entre las capas
    vec3 tx = texture(uText, vS + uTextShift).rgb;
    float vis = mix(mix(1., uGhost, occ), 1., bl);
    col *= 1. - uShade * tx.g * vis;
    col = mix(col, vec3(.957, .933, .875), clamp(tx.r * vis, 0., 1.));
    col = mix(col, vec3(.88, .76, .52), clamp(tx.b * vis, 0., 1.));
    // viñeta y grano
    vec2 q = vS - .5;
    col *= 1. - .30*smoothstep(.3, .95, length(q*vec2(1.15, 1.)) * 1.2);
    col += (hash(vS*uRes + fract(uTime*7.)*61.) - .5) * .02;
    o = vec4(col * uFade, 1.);
  }`;

  let prog, U = {}, tex = {};
  function initGL() {
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aP');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(prog, i); U[u.name] = gl.getUniformLocation(prog, u.name); }
    ['uSky', 'uFor', 'uCab', 'uFg', 'uA', 'uB', 'uAtlas', 'uText'].forEach((name, i) => gl.uniform1i(U[name], i));
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    tex.text = makeTex(null, false);
    tex.empty = makeTex(null, false);
  }
  function makeTex(src, mips, premult) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !!premult);
    if (src) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    return t;
  }

  /* ================= FOTOGRAMAS DEL VIDEO: carga progresiva + caché ================= */
  const blobs = new Array(N);
  const cache = new Map();
  const decoding = new Set();
  const CACHE_MAX = smallScreen ? 10 : 16;
  const inflight = new Set();
  const loadOrder = (() => {
    const seen = new Set(), out = [];
    for (let step = 64; step >= 1; step /= 2) for (let i = 0; i < N; i += step) if (!seen.has(i)) { seen.add(i); out.push(i); }
    return out;
  })();
  function pumpLoads() {
    while (inflight.size < 4) {
      const cur = Math.round(state.frame);
      let next = -1;
      for (let k = 0; k <= 12 && next < 0; k++) {
        for (const i of [cur + k, cur - k]) if (i >= 0 && i < N && !blobs[i] && !inflight.has(i)) { next = i; break; }
      }
      if (next < 0) next = loadOrder.find((i) => !blobs[i] && !inflight.has(i));
      if (next === undefined || next < 0) return;
      const i = next;
      inflight.add(i);
      fetch(frameURL(i)).then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); })
        .then((b) => { blobs[i] = b; })
        .catch(() => setTimeout(() => inflight.delete(i), 1500))
        .finally(() => { if (blobs[i]) inflight.delete(i); });
    }
  }
  function want(i) {
    if (!gl || i < 0 || i >= N) return;
    const c = cache.get(i);
    if (c) { c.used = performance.now(); return; }
    if (!blobs[i] || decoding.has(i) || decoding.size > 3) return;
    decoding.add(i);
    createImageBitmap(blobs[i]).then((img) => {
      cache.set(i, { t: makeTex(img, true), used: performance.now() });
      img.close && img.close();
      evict();
    }).catch(() => {}).finally(() => decoding.delete(i));
  }
  function evict() {
    if (cache.size <= CACHE_MAX) return;
    const cur = state.frame;
    const list = [...cache.entries()].sort((a, b) => Math.abs(b[0] - cur) - Math.abs(a[0] - cur));
    while (cache.size > CACHE_MAX && list.length) {
      const [i, c] = list.shift();
      if (Math.abs(i - cur) <= 2) break;
      gl.deleteTexture(c.t); cache.delete(i);
    }
  }
  function pickFrames(f) {
    const a = clamp(Math.floor(f), 0, N - 1), b = Math.min(a + 1, N - 1), t = f - a;
    if (cache.has(a) && cache.has(b)) return [a, b, t];
    if (cache.has(a)) return [a, a, 0];
    if (cache.has(b)) return [b, b, 0];
    for (let k = 1; k < N; k++) {
      if (cache.has(a - k)) return [a - k, a - k, 0];
      if (cache.has(b + k)) return [b + k, b + k, 0];
    }
    return null;
  }

  /* ================= TEXTO ENTRE CAPAS ================= */
  const textCanvas = document.createElement('canvas');
  let tctx = null;
  let textDirty = true;
  // layer 1 = entre el bosque y la cabaña · layer 2 = detrás del primer plano · depth = en el video
  const PHRASES = [
    { id: 'titulo', layer: 1, ghost: .55, shade: .8, show: (s) => s.p < .075,
      layout: ({ W, H, portrait }) => {
        if (portrait) {
          const f = Math.min(W * .145, H * .08);
          return stackPortrait(['CABAÑA', 'COTOPAXI'], f, 0, 'top', 1.05, .05);
        }
        const f = Math.min(W * .86 / 7.4, H * .22);
        const y = .345;
        return [
          { text: 'CABAÑA', size: f, x: .5, y, align: 'center', spacing: .05 },
          { text: 'COTOPAXI', size: f, x: .5, y: y + f * 1.05 / H, align: 'center', spacing: .05 },
        ];
      } },
    { id: 'lejos', layer: 2, ghost: .42, show: (s) => s.p > .125 && s.p < .222,
      layout: ({ W, H, portrait }) => {
        if (portrait) return stackPortrait(['Lejos', 'de todo'], Math.min(W * .14, H * .07), .175, 'top');
        const f = clamp(W * .072, 36, 128);
        return [{ text: 'Lejos de todo', size: f, x: .5, y: .33, align: 'center' }];
      } },
    { id: 'cabana', layer: 1, ghost: .45, show: (s) => s.p > .262 && s.p < .362,
      layout: ({ W, H, portrait }) => {
        if (portrait) return stackPortrait(['Una cabaña.', '*Un bosque.'], Math.min(W * .11, H * .055), .31, 'top');
        const f = clamp(W * .058, 32, 104), y = .42;
        return [
          { text: 'Una cabaña.', size: f, x: .06, y, align: 'left' },
          { text: 'Un bosque.', size: f, x: .06, y: y + f * 1.15 / H, align: 'left', gold: true },
        ];
      } },
    { id: 'nadie', layer: 1, ghost: .5, show: (s) => s.p > .592 && s.p < .652,
      layout: ({ W, H, portrait }) => {
        if (portrait) return stackPortrait(['Nadie más.'], Math.min(W * .13, H * .065), .63, 'top');
        const f = clamp(W * .07, 36, 124);
        return [{ text: 'Nadie más.', size: f, x: .5, y: .24, align: 'center' }];
      } },
    { id: 'noche', depth: .52, ghost: .4, show: (s) => s.phase > .95 && s.frame > NIGHT_START + 6 && s.frame < NIGHT_END,
      layout: ({ W, H, portrait }) => {
        if (portrait) return stackPortrait(['Cae la noche.'], Math.min(W * .115, H * .058), .8, 'top');
        const f = clamp(W * .066, 34, 116);
        return [{ text: 'Cae la noche.', size: f, x: .5, y: .24, align: 'center' }];
      } },
    { id: 'luces', depth: .8, ghost: .45, show: (s) => s.phase > .95 && s.frame >= LIGHTS_ON && s.frame < 64,
      layout: ({ W, H, portrait }) => {
        if (portrait) return stackPortrait(['Se encienden', '*las luces.'], Math.min(W * .11, H * .055), .88, 'bottom');
        const f = clamp(W * .058, 32, 100), y = .8;
        return [
          { text: 'Se encienden', size: f, x: .5, y, align: 'center' },
          { text: 'las luces.', size: f, x: .5, y: y + f * 1.12 / H, align: 'center', gold: true },
        ];
      } },
    { id: 'final', depth: .62, ghost: .42, show: (s) => s.p > .885,
      layout: ({ W, H, portrait }) => {
        if (portrait) return stackPortrait(['Tu refugio', '*te espera.'], Math.min(W * .12, H * .06), .95, 'top');
        const f = clamp(W * .056, 32, 96), y = .2;
        return [
          { text: 'Tu refugio', size: f, x: .5, y, align: 'center' },
          { text: 'te espera.', size: f, x: .5, y: y + f * 1.12 / H, align: 'center', gold: true },
        ];
      } },
  ];
  PHRASES.forEach((ph) => { ph.r = 0; ph.n = 0; });

  function updatePhrases(dt) {
    let changed = false;
    for (const ph of PHRASES) {
      const target = state.started && ph.show(state) ? 1 : 0;
      if (!ph.lines) ph.lines = ph.layout(state);
      if (!ph.n) ph.n = ph.lines.reduce((a, l) => a + l.text.length, 0);
      if (ph.r !== target) {
        const dur = target ? (reducedMotion ? .3 : .9 + ph.n * .035) : (reducedMotion ? .3 : .55 + ph.n * .012);
        ph.r = target > ph.r ? Math.min(1, ph.r + dt / dur) : Math.max(0, ph.r - dt / dur);
        changed = true;
      }
    }
    if (changed) textDirty = true;
  }
  function relayoutText() { PHRASES.forEach((ph) => { ph.lines = ph.layout(state); ph.n = 0; }); textDirty = true; }

  // En vertical el texto se apoya en el borde real de la imagen (arriba o abajo).
  function stackPortrait(texts, f, pMid, where, lhK = 1.13, spacing = 0) {
    const H = state.H, lh = f * lhK, n = texts.length;
    const [, zoom, cx, cy] = keyed(CAM_KEYS, pMid);
    const v = viewFor(zoom, cx, cy);
    const top = ((0 - v.center[1]) / v.scale[1] + .5) * H;
    const bot = ((1 - v.center[1]) / v.scale[1] + .5) * H;
    let first;
    if (where === 'top') {
      first = top + f * .3 - (n - 1) * lh;
      first = Math.max(first, 84 + topPad() + f * .72);
    } else {
      first = bot + f * .9;
      const last = first + (n - 1) * lh;
      if (last > H - 100) first -= last - (H - 100);
    }
    return texts.map((t, i) => {
      const gold = t[0] === '*';
      return { text: gold ? t.slice(1) : t, size: f, x: .5, y: (first + i * lh) / H, align: 'center', gold, spacing };
    });
  }

  function drawText() {
    const c = tctx, d = state.dpr, W = textCanvas.width, H = textCanvas.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.shadowColor = 'transparent';
    if (gl) { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); c.globalCompositeOperation = 'lighter'; }
    else c.clearRect(0, 0, W, H);
    c.textBaseline = 'alphabetic';
    for (const ph of PHRASES) {
      if (ph.r <= 0) continue;
      const SPREAD = 7, n = ph.n, strong = ph.id === 'titulo';
      let li = 0;
      for (const L of ph.lines) {
        const size = L.size * d;
        c.font = `400 ${size}px Marcellus, Georgia, serif`;
        const sp = (L.spacing || 0) * size;
        const chars = [...L.text];
        const xs = chars.map((_, i) => c.measureText(L.text.slice(0, i)).width + i * sp);
        const total = c.measureText(L.text).width + sp * (chars.length - 1);
        const x0 = L.x * W - (L.align === 'center' ? total / 2 : 0);
        const y = L.y * H;
        chars.forEach((ch, i) => {
          if (ch === ' ') return;
          const a = clamp((ph.r * (n + SPREAD) - (li + i)) / SPREAD, 0, 1);
          if (a <= 0) return;
          const e = a * a * (3 - 2 * a);
          // el título asoma subiendo desde detrás del bosque
          const yy = y + (1 - e) * size * (strong ? .38 : .12);
          const x = x0 + xs[i];
          c.shadowBlur = size * (strong ? .38 : .45);
          c.shadowOffsetX = 20000; c.shadowOffsetY = 0;
          c.shadowColor = gl ? `rgba(0,255,0,${e * (strong ? 1 : .85)})` : `rgba(0,0,0,${e * .5})`;
          c.fillStyle = '#000';
          c.fillText(ch, x - 20000, yy);
          c.shadowColor = 'transparent';
          if (gl) c.fillStyle = L.gold ? `rgba(0,0,255,${e})` : `rgba(255,0,0,${e})`;
          else c.fillStyle = L.gold ? `rgba(217,186,128,${e})` : `rgba(244,238,223,${e})`;
          c.fillText(ch, x, yy);
        });
        li += chars.length;
      }
    }
    if (gl) {
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, tex.text);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, textCanvas);
    }
    textDirty = false;
  }

  /* ================= CÁMARA ================= */
  function viewFor(zoom, cx, cy) {
    const sa = state.W / state.H;
    let vw, vh;
    if (sa >= VA) { vw = 1; vh = VA / sa; }
    else {
      const minVW = sa < 1 ? lerp(.44, .78, smooth(.45, 1, sa)) : 0;
      vw = Math.max(sa / VA, minVW);
      vh = vw * VA / sa;
    }
    const z = state.portrait ? 1 + (zoom - 1) * .5 : zoom;
    const sx = vw / z, sy = vh / z;
    const fx = sx < 1 ? clamp(cx, sx / 2 + .004, 1 - sx / 2 - .004) : .5;
    const fy = sy < 1 ? clamp(cy, sy / 2 + .004, 1 - sy / 2 - .004) : .5;
    return { scale: [sx, sy], center: [fx, fy], ext: sy > 1.001 || sx > 1.001 ? 1 : 0 };
  }
  const layerScale = (Zl, td) => Zl / Math.max(Zl - td, .05);
  // un punto de la foto en la capa de la cabaña -> píxel de pantalla
  function cabToScreen(u, v) {
    const [rx, ry] = toRef(u, v);
    const S = layerScale(Z.cabin, state.td);
    const tx = VP[0] + (rx - VP[0]) * S + state.m[0];
    const ty = VP[1] + (ry - VP[1]) * S + state.m[1];
    const { scale, center } = state.view;
    return [((tx - center[0]) / scale[0] + .5) * state.W, ((ty - center[1]) / scale[1] + .5) * state.H];
  }

  /* ================= DETALLES (línea fina, uno a uno) ================= */
  const svg = $('#cab-lines'), labelsBox = $('#cab-labels');
  const NS = 'http://www.w3.org/2000/svg';
  CALLOUTS.forEach((c) => {
    c.k = 0;
    c.g = document.createElementNS(NS, 'g');
    c.ring = document.createElementNS(NS, 'circle'); c.ring.setAttribute('class', 'ring'); c.ring.setAttribute('r', '9');
    c.dot = document.createElementNS(NS, 'circle'); c.dot.setAttribute('class', 'dot'); c.dot.setAttribute('r', '2.5');
    c.line = document.createElementNS(NS, 'polyline');
    c.g.append(c.ring, c.line, c.dot); svg.append(c.g);
    c.label = document.createElement('div');
    c.label.className = `callout-label is-${c.side}`;
    c.label.innerHTML = `<small>${c.idx}</small><strong>${c.name}</strong>`;
    labelsBox.append(c.label);
  });
  function updateCallouts(dt) {
    const mobile = state.W < 640;
    for (const c of CALLOUTS) {
      const target = state.started && state.p > c.p[0] && state.p < c.p[1] ? 1 : 0;
      const speed = target ? 1 / 1.3 : 1 / .6;
      c.k = target > c.k ? Math.min(1, c.k + dt * speed) : Math.max(0, c.k - dt * speed);
      if (c.k <= 0) { c.g.style.opacity = 0; c.label.style.opacity = 0; continue; }
      const [ax, ay] = cabToScreen(c.a[0], c.a[1]);
      let dir = c.side === 'left' ? -1 : 1;
      const lw = c.label.offsetWidth || 160;
      const margin = 14;
      let ex, ey, lx;
      const { scale, center } = state.view;
      const imgTop = ((0 - center[1]) / scale[1] + .5) * state.H, imgBot = ((1 - center[1]) / scale[1] + .5) * state.H;
      if (state.portrait && imgTop > 110) {
        // vertical: la etiqueta va en una fila libre, fuera de la cabaña
        ex = ax;
        ey = c.up ? Math.max(104 + topPad(), imgTop * .72) : imgBot + (state.H - imgBot) * .3;
        if (c.idx === '02') ey = imgBot + (state.H - imgBot) * .3;
        dir = -1; lx = margin + lw + 10;
        if (lx > ax - 14) { dir = 1; lx = state.W - margin - 30 - lw - 10; }
      } else {
        const diag = mobile ? 28 : 52, run = mobile ? 34 : 120;
        ex = ax + dir * diag; ey = ay + (c.up ? -diag : diag);
        lx = ex + dir * run;
        if (dir < 0 && lx - lw - 8 < margin) lx = margin + lw + 8;
        if (dir > 0 && lx + lw + 8 > state.W - margin - (mobile ? 22 : 60)) lx = state.W - margin - lw - 8 - (mobile ? 22 : 60);
      }
      const pts = [[ax, ay], [ex, ey], [lx, ey]];
      const len = Math.hypot(ex - ax, ey - ay) + Math.abs(lx - ex);
      const k = c.k;
      const lineK = smooth(.05, .65, k);
      c.line.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
      c.line.style.strokeDasharray = len;
      c.line.style.strokeDashoffset = len * (1 - lineK);
      c.dot.setAttribute('cx', ax); c.dot.setAttribute('cy', ay);
      c.ring.setAttribute('cx', ax); c.ring.setAttribute('cy', ay);
      const pulse = 1 + .25 * Math.sin(state.time * 2.2);
      c.ring.setAttribute('r', (6 + 4 * smooth(0, .3, k)) * pulse);
      c.ring.style.opacity = .7 * smooth(0, .25, k);
      c.g.style.opacity = 1;
      c.dot.style.opacity = smooth(0, .15, k);
      const la = smooth(.55, 1, k);
      const tx = dir < 0 ? lx - lw - 10 : lx + 10;
      const cls = dir < 0 ? 'callout-label is-left' : 'callout-label is-right';
      if (c.label.className !== cls) c.label.className = cls;
      c.label.style.opacity = la;
      c.label.style.transform = `translate(${tx + (1 - la) * 10 * dir}px, ${ey - (c.label.offsetHeight || 40) / 2}px)`;
    }
  }

  /* ================= INDICADOR, RELOJ ================= */
  const rail = $('#cab-rail-list'), railNow = $('#cab-rail-now');
  const railItems = CHAPTERS.map((ch, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<button type="button" aria-label="Ir a: ${ch.name}"><span>${ch.name}</span><i></i></button>`;
    li.querySelector('button').addEventListener('click', () => goTo(i));
    rail.append(li);
    return li;
  });
  let activeChapter = -1;
  function updateRail() {
    const p = state.p;
    rail.style.setProperty('--p', p.toFixed(4));
    let a = CHAPTERS.findIndex((c) => p >= c.p0 && p < c.p1);
    if (a < 0) a = CHAPTERS.length - 1;
    if (a !== activeChapter) {
      activeChapter = a;
      railItems.forEach((li, i) => { li.classList.toggle('is-active', i === a); li.classList.toggle('is-done', i < a); });
      railNow.textContent = `${String(a + 1).padStart(2, '0')} / ${String(CHAPTERS.length).padStart(2, '0')}`;
    }
  }
  const trackEl = $('#track-cabana');
  const maxScroll = () => Math.max(1, trackEl.offsetHeight - innerHeight);
  function goTo(i) {
    const ch = CHAPTERS[i];
    const target = i === 0 ? 0 : i === CHAPTERS.length - 1 ? 1 : ch.p0 + (ch.p1 - ch.p0) * .55;
    window.scrollTo({ top: target * maxScroll(), behavior: 'auto' });
  }
  const clockTime = $('#cab-time'), clockTemp = $('#cab-temp'), clockBox = $('#cab-clock');
  let lastClock = '';
  function updateClock() {
    const [mins, temp] = keyed(CLOCK_KEYS, state.p);
    const m = Math.round(mins);
    const txt = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}|${Math.round(temp)}`;
    if (txt === lastClock) return;
    lastClock = txt;
    const [hm, tc] = txt.split('|');
    clockTime.textContent = hm;
    clockTemp.textContent = `${tc} °C`;
  }

  /* ================= TAMAÑO ================= */
  let lastW = 0, lastH = 0;
  function resize(force) {
    const W = canvas.clientWidth || innerWidth, H = canvas.clientHeight || innerHeight;
    if (!force && W === lastW && Math.abs(H - lastH) < 140) return;
    lastW = W; lastH = H;
    state.W = W; state.H = H; state.portrait = W / H < .9;
    state.dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.6e6 / (W * H)));
    if (smallScreen) state.dpr = Math.min(state.dpr, 1.6);
    canvas.width = Math.round(W * state.dpr); canvas.height = Math.round(H * state.dpr);
    textCanvas.width = canvas.width; textCanvas.height = canvas.height;
    const trackH = Math.round(innerHeight * TOTAL_SCREENS);
    document.querySelectorAll('.cchapter').forEach((s, i) => {
      s.style.setProperty('--ch-h', `${Math.round(trackH * (CHAPTERS[i].p1 - CHAPTERS[i].p0))}px`);
    });
    relayoutText();
  }
  addEventListener('resize', () => { if (state.inited && isActive()) resize(false); });
  addEventListener('orientationchange', () => setTimeout(() => { if (state.inited) resize(true); }, 250));
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    state.pointer = [e.clientX / innerWidth - .5, e.clientY / innerHeight - .5];
  }, { passive: true });

  /* ================= BUCLE ================= */
  state.m = [0, 0];
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    if (!isActive()) { requestAnimationFrame(frame); return; }
    state.time += dt;
    state.pTarget = clamp(scrollY / maxScroll(), 0, 1);
    state.p += (state.pTarget - state.p) * (1 - Math.exp(-dt * (reducedMotion ? 20 : 5.5)));
    if (Math.abs(state.pTarget - state.p) < 1e-5) state.p = state.pTarget;
    state.frame = keyed(FRAME_KEYS, state.p)[0];
    state.phase = keyed(PHASE_KEYS, state.p)[0];
    if (state.started) state.fade = Math.min(1, state.fade + dt / 1.6);
    state.pointerS[0] += (state.pointer[0] - state.pointerS[0]) * (1 - Math.exp(-dt * 2));
    state.pointerS[1] += (state.pointer[1] - state.pointerS[1]) * (1 - Math.exp(-dt * 2));

    const [td, zoom, cx, cy] = keyed(CAM_KEYS, state.p);
    state.td = td * (state.portrait ? .62 : 1);
    state.view = viewFor(zoom, cx, cy);
    // la escena sigue un poco al ratón (lo cercano más que lo lejano) + un leve balanceo
    const mm = reducedMotion ? 0 : 1;
    state.m = [mm * state.pointerS[0] * .022 + .006 * Math.sin(state.p * Math.PI * 2.2),
               mm * state.pointerS[1] * .012 + .003 * Math.sin(state.p * Math.PI * 3.1)];

    updatePhrases(dt);
    if (textDirty) drawText();
    updateCallouts(dt);
    updateRail();
    updateClock();
    const night = smooth(NIGHT_START, NIGHT_END, state.frame) * state.phase;
    window.__cabNight = night;
    clockBox.style.setProperty('--night', night.toFixed(3));
    $('#scroll-cue').classList.toggle('is-on', state.started && state.p < .015);
    const infoY = scrollY - maxScroll();
    const infoOn = infoY > innerHeight * .12;
    $('#final-cabana').classList.toggle('is-on', state.p > .9 && !infoOn);
    ROOT.classList.toggle('info-on', infoOn);
    ROOT.classList.toggle('title-on', PHRASES[0].r > .02);
    const covered = infoY > innerHeight * 1.9;

    if (state.phase > 0) {
      const fr = state.frame;
      for (const k of [0, 1, 2, -1, 3]) want(Math.floor(fr) + k);
    } else if (!cache.has(0)) want(0);
    pumpLoads();

    if (!covered) gl ? renderGL(dt) : render2D();
    requestAnimationFrame(frame);
  }

  function renderGL(dt) {
    const ph = state.phase;
    let pick = [0, 0, 0];
    if (ph > 0) { pick = pickFrames(state.frame) || null; }
    gl.viewport(0, 0, canvas.width, canvas.height);
    const bind = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t || tex.empty); };
    bind(0, tex.sky); bind(1, tex.forest); bind(2, tex.cabin); bind(3, tex.fg);
    let phase = ph;
    if (pick && cache.has(pick[0])) {
      bind(4, cache.get(pick[0]).t); bind(5, cache.get(pick[1]).t);
      const tile = (i) => [(i % ATLAS.cols) / ATLAS.cols, Math.floor(i / ATLAS.cols) / ATLAS.rows];
      gl.uniform2fv(U.uTileA, tile(pick[0])); gl.uniform2fv(U.uTileB, tile(pick[1]));
      gl.uniform1f(U.uMix, pick[2]);
    } else { bind(4, null); bind(5, null); phase = 0; }  // aún sin fotogramas: seguimos con las capas
    bind(6, tex.atlas); bind(7, tex.text);
    gl.uniform2f(U.uTileSize, 1 / ATLAS.cols, 1 / ATLAS.rows);
    gl.uniform2f(U.uHalf, .5 / ATLAS.tw, .5 / ATLAS.th);
    const td = state.td;
    gl.uniform4f(U.uS, layerScale(Z.sky, td), layerScale(Z.forest, td), layerScale(Z.cabin, td), layerScale(Z.fg, td));
    gl.uniform4f(U.uK, Z.cabin / Z.sky, Z.cabin / Z.forest, 1, Z.cabin / Z.fg);
    gl.uniform2f(U.uFogS, layerScale(Z.fog1, td), layerScale(Z.fog2, td));
    // el primer plano pasa junto a la cámara: se desenfoca y desaparece
    gl.uniform1f(U.uFgA, 1 - smooth(Z.fg * .5, Z.fg * .82, td));
    gl.uniform1f(U.uFgBlur, Math.max(0, Math.log2(layerScale(Z.fg, td))) * 2.2);
    gl.uniform4f(U.uCabRect, CAB_RECT[0], CAB_RECT[1], CAB_RECT[2], CAB_RECT[3]);
    gl.uniform2f(U.uVP, VP[0], VP[1]);
    gl.uniform2f(U.uM, state.m[0], state.m[1]);
    const { scale, center, ext } = state.view;
    gl.uniform2fv(U.uCenter, center); gl.uniform2fv(U.uScale, scale);
    gl.uniform1f(U.uExt, ext);
    gl.uniform2f(U.uLatV, state.m[0] * .55, state.m[1] * .55);
    gl.uniform1f(U.uPhase, phase);
    gl.uniform1f(U.uTime, state.time);
    gl.uniform1f(U.uMotion, reducedMotion ? 0 : 1);
    gl.uniform1f(U.uFog, keyed(FOG_KEYS, state.p)[0]);
    gl.uniform1f(U.uBloom, Math.sin(Math.PI * clamp(phase, 0, 1)));
    const night = smooth(NIGHT_START, NIGHT_END, state.frame) * phase;
    gl.uniform1f(U.uNight, night);
    gl.uniform1f(U.uLit, smooth(LIGHTS_ON - .5, LIGHTS_ON + 1.5, state.frame) * phase);
    gl.uniform1f(U.uWarm, .85 * (1 - night) + .1);
    // la frase dominante decide en qué capa (o profundidad) viven las letras
    let best = PHRASES[0];
    for (const p of PHRASES) if (p.r > best.r) best = p;
    const tl = best.layer || 1, tdp = best.depth || .5;
    U._tl = tl;
    U._td = U._td === undefined ? tdp : lerp(U._td, tdp, 1 - Math.exp(-dt * 8));
    U._gh = U._gh === undefined ? best.ghost : lerp(U._gh, best.ghost, 1 - Math.exp(-dt * 8));
    U._sh = U._sh === undefined ? (best.shade || .62) : lerp(U._sh, best.shade || .62, 1 - Math.exp(-dt * 8));
    gl.uniform1f(U.uTextLayer, U._tl);
    gl.uniform1f(U.uTextDepth, U._td);
    gl.uniform1f(U.uGhost, U._gh);
    gl.uniform1f(U.uShade, U._sh);
    const tr = PHRASES[0].r;
    gl.uniform1f(U.uTopDim, tr * tr * (3 - 2 * tr));
    // las letras acompañan un poco el movimiento de su capa
    const kk = best.layer === 2 ? Z.cabin / Z.fg : 1;
    gl.uniform2f(U.uTextShift, -state.m[0] * kk / scale[0] * .6, -state.m[1] * kk / scale[1] * .6);
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uFade, state.fade * state.fade);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // sin WebGL2: la foto fija con el texto encima
  let fallbackImg = null;
  function render2D() {
    const c = ctx2d, W = canvas.width, H = canvas.height;
    c.fillStyle = '#0d1712'; c.fillRect(0, 0, W, H);
    if (fallbackImg) {
      const s = Math.max(W / fallbackImg.width, H / fallbackImg.height);
      c.globalAlpha = state.fade;
      c.drawImage(fallbackImg, (W - fallbackImg.width * s) / 2, (H - fallbackImg.height * s) / 2, fallbackImg.width * s, fallbackImg.height * s);
      c.globalAlpha = 1;
    }
    c.drawImage(textCanvas, 0, 0);
  }

  /* ================= ARRANQUE (al elegir la cabaña por primera vez) ================= */
  let readyP = null;
  function activate() {
    if (readyP) { resize(true); return readyP; }
    readyP = (async () => {
      gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
      if (!gl) ctx2d = canvas.getContext('2d');
      tctx = textCanvas.getContext('2d', { alpha: !gl });
      resize(true);
      const bar = $('#veil-bar');
      let done = 0;
      const jobs = [];
      const step = (x) => { done++; if (bar) bar.style.transform = `scaleX(${done / jobs.length})`; return x; };
      if (gl) {
        try { initGL(); } catch (e) { console.error(e); }
        const L = (name, key, premult, mips) => jobs.push(loadImage(layerURL(name)).then((im) => { tex[key] = makeTex(im, mips, premult); }).then(step));
        L('cielo', 'sky', false, true);
        L('bosque', 'forest', true, true);
        L('cabana', 'cabin', true, true);
        L('suelo', 'fg', true, true);
        jobs.push(loadImage(BASE + 'depth-atlas.jpg').then((im) => { tex.atlas = makeTex(im, false); }).then(step));
      } else {
        jobs.push(loadImage(BASE + 'cabana-foto.webp').then((im) => { fallbackImg = im; }).then(step));
      }
      if (document.fonts) jobs.push(document.fonts.load('400 64px Marcellus').catch(() => {}).then(step));
      await Promise.all(jobs);
      relayoutText();
      state.inited = true;
      requestAnimationFrame((t) => { last = t; frame(t); });
      setTimeout(() => { state.started = true; }, 250);
    })().catch((e) => { console.error(e); state.inited = true; state.started = true; });
    return readyP;
  }

  window.__cabana = { activate, state, goTo, CHAPTERS };
})();
