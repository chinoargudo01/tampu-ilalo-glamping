/* Tampu Ilaló Glamping — experiencia cinematográfica controlada por scroll.
   WebGL2 puro, sin librerías. Una única escena fija: el scroll mueve la cámara,
   avanza/retrocede la secuencia de fotogramas del video y hace caer la noche. */
(() => {
  'use strict';

  /* ================= CONFIGURACIÓN ================= */
  // Las reservas llegan al WhatsApp del negocio (el mismo canal que usan hoy).
  const WHATSAPP = '593984551095';

  const N = 120;                         // fotogramas de la secuencia (1 de cada 2 del video)
  const IMG_W = 1280, IMG_H = 720, IMG_ASPECT = IMG_W / IMG_H;
  const ATLAS = { tw: 256, th: 144, cols: 10, rows: 12 };
  const LIGHTS_ON = 56.8;                // fotograma exacto en que se enciende el domo
  const PIVOT = 0.40;                    // profundidad del domo: queda estable, lo cercano se mueve más
  const TOTAL_SCREENS = 10.5;            // longitud del recorrido (pantallas de scroll)

  const CHAPTERS = [
    { name: 'La llegada',        p0: 0.00, p1: 0.10 },
    { name: 'La desconexión',    p0: 0.10, p1: 0.24 },
    { name: 'El descubrimiento', p0: 0.24, p1: 0.36 },
    { name: 'Los detalles',      p0: 0.36, p1: 0.52 },
    { name: 'Cae la noche',      p0: 0.52, p1: 0.66 },
    { name: 'Se encienden las luces', p0: 0.66, p1: 0.78 },
    { name: 'El refugio',        p0: 0.78, p1: 1.00 },
  ];

  // progreso de scroll -> fotograma de la secuencia
  const FRAME_KEYS = [[0, 0], [0.07, 0], [0.24, 10], [0.36, 18], [0.52, 24], [0.655, 54], [0.715, 57.5], [0.78, 64], [0.97, 119], [1, 119]];
  // progreso -> cámara virtual [zoom, centroX, centroY, dolly]
  const CAM_KEYS = [
    [0.00, 1.00, 0.500, 0.500, 0.00],
    [0.10, 1.04, 0.505, 0.490, 0.05],
    [0.24, 1.13, 0.525, 0.455, 0.10],
    [0.36, 1.25, 0.545, 0.430, 0.13],
    [0.52, 1.29, 0.550, 0.440, 0.14],
    [0.66, 1.25, 0.550, 0.450, 0.12],
    [0.78, 1.20, 0.545, 0.460, 0.11],
    [1.00, 1.05, 0.520, 0.470, 0.13],
  ];
  // fotograma -> ventanas del domo (elipse en coordenadas de imagen) para los reflejos
  const GLASS_KEYS = [[0, .585, .455, .135, .150], [28, .592, .447, .140, .158], [60, .594, .479, .168, .190], [119, .590, .470, .234, .264]];

  // Detalles: anclajes reales sobre el domo (coordenadas de imagen en los fotogramas 0 y 28)
  const CALLOUTS = [
    { idx: '01', name: 'Diseño geodésico',     a0: [.548, .255], a1: [.552, .228], side: 'left',  up: true,  p: [.385, .505] },
    { idx: '02', name: 'Ventanas panorámicas', a0: [.655, .415], a1: [.662, .405], side: 'right', up: true,  p: [.415, .505] },
    { idx: '03', name: 'Habitación acogedora', a0: [.492, .455], a1: [.490, .445], side: 'left',  up: false, p: [.445, .505] },
  ];

  /* ================= UTILIDADES ================= */
  const $ = (s) => document.querySelector(s);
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
  const ROOT = document.documentElement;
  // en pantallas estrechas el selector Domo/Cabaña ocupa una segunda fila arriba: el texto deja ese hueco
  const topPad = () => (state.W <= 900 ? 34 : 0);
  const conn = navigator.connection || {};
  const smallScreen = Math.min(screen.width, screen.height) < 700;
  const SET = (smallScreen || conn.saveData || /(^|-)2g|3g/.test(conn.effectiveType || '')) ? 'sd' : 'hd';
  const frameURL = (i) => `assets/frames/${SET}/f${String(i).padStart(3, '0')}.webp`;
  const loadImage = (src) => new Promise((res, rej) => { const im = new Image(); im.decoding = 'async'; im.onload = () => res(im); im.onerror = rej; im.src = src; });

  /* ================= ESTADO ================= */
  const state = {
    p: 0, pTarget: 0, frame: 0, time: 0, fade: 0,
    W: 1, H: 1, dpr: 1, portrait: false,
    pointer: [0, 0], pointerS: [0, 0],
    started: false,
    view: { scale: [1, 1], center: [.5, .5], ext: 0 },
  };
  const debug = /[?&]debug/.test(location.search);

  /* ================= CANVAS / WEBGL ================= */
  const canvas = $('#scene');
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
  const ctx2d = gl ? null : canvas.getContext('2d');

  const VS = `#version 300 es
  in vec2 aP; out vec2 vS;
  void main(){ vS = vec2(aP.x*.5+.5, .5-aP.y*.5); gl_Position = vec4(aP,0.,1.); }`;

  const FS = `#version 300 es
  precision highp float;
  in vec2 vS; out vec4 o;
  uniform sampler2D uA, uB, uD0, uAtlas, uText;
  uniform float uMix, uW0, uDolly, uPivot, uTime, uDay, uLit, uMotion, uTextDepth, uGhost, uShade, uTopDim, uFade, uExt;
  uniform vec2 uTileA, uTileB, uTileSize, uHalf, uCenter, uScale, uLat, uGlassC, uGlassR, uTextShift, uRes;
  uniform int uDebug;

  float depthAt(vec2 uv){
    vec2 lc = clamp(uv, uHalf, 1.0 - uHalf);
    float d = mix(texture(uAtlas, uTileA + lc*uTileSize).r, texture(uAtlas, uTileB + lc*uTileSize).r, uMix);
    if (uW0 > 0.0) d = mix(d, texture(uD0, clamp(uv, 0.0, 1.0)).r, uW0);
    return d;
  }
  vec3 frameCol(vec2 uv){ return mix(texture(uA, uv).rgb, texture(uB, uv).rgb, uMix); }
  vec3 frameBlur(vec2 uv, float l){ return mix(textureLod(uA, uv, l).rgb, textureLod(uB, uv, l).rgb, uMix); }
  vec3 hsv(vec3 c){
    vec4 K = vec4(0., -1./3., 2./3., -1.);
    vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y);
    return vec3(abs(q.z + (q.w - q.y)/(6.*d + 1e-5)), d/(q.x + 1e-5), q.x);
  }
  float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

  void main(){
    // 1. punto de la imagen que ve la cámara virtual
    vec2 t = uCenter + (vS - .5) * uScale;
    // 2. parallax por profundidad: lo cercano se desplaza y escala más que el fondo
    vec2 uv = t; float d = depthAt(t);
    for (int i = 0; i < 5; i++) {
      float k = d - uPivot;
      uv = uCenter + (t - uLat*k - uCenter) / (1.0 + uDolly*k);
      d = depthAt(uv);
    }
    vec2 cuv = clamp(uv, vec2(.0005), vec2(.9995));
    // 3. vida ambiental: hojas y vegetación
    vec3 c0 = frameCol(cuv);
    vec3 h = hsv(c0);
    float veg = smoothstep(.12, .17, h.x) * (1. - smoothstep(.36, .40, h.x)) * smoothstep(.14, .32, h.y) * smoothstep(.04, .12, h.z);
    vec2 sw = vec2(sin(uTime*1.3 + cuv.y*38. + cuv.x*11.) + .5*sin(uTime*2.1 + cuv.x*57.),
                   cos(uTime*1.05 + cuv.x*31. + cuv.y*7.)) * vec2(.0011, .0006) * veg * (.45 + d) * uMotion;
    vec3 col = frameCol(clamp(cuv + sw, vec2(.0005), vec2(.9995)));
    col *= 1. + uDay*veg*uMotion*.045*sin(uTime*.6 + cuv.x*23. + cuv.y*17. + 2.*sin(uTime*.37 + cuv.y*9.));
    // 4. reflejos de las ventanas panorámicas
    float g = (1. - smoothstep(.72, 1., length((cuv - uGlassC)/uGlassR))) * (1. - veg);
    float band = (cuv.x - uGlassC.x)/uGlassR.x*.8 + (cuv.y - uGlassC.y)/uGlassR.y*.45;
    float ph = fract(uTime*.03)*5. - 2.5;
    float sheen = exp(-pow((band - ph)*3.2, 2.));
    col += g * sheen * uMotion * mix(.03, .075, uDay) * vec3(1., .97, .9);
    col *= 1. + g*uLit*uMotion*.022*sin(uTime*1.7 + cuv.x*12.);
    // 5. encuadre vertical (móvil): la escena se prolonga con su propia luz desenfocada
    float edge = min(min(t.x, 1. - t.x), min(t.y, 1. - t.y));
    float bl = uExt * smoothstep(.025, -.015, edge);
    if (bl > 0.) {
      // reflejo desenfocado del propio bosque (sin estiramientos)
      vec2 m = 1. - abs(1. - abs(t));
      float dist = max(-edge, 0.);
      float lod = 3.5 + dist * 14.;
      vec3 b = (frameBlur(m, lod) + frameBlur(clamp(m + vec2(.035, 0.), 0., 1.), lod) + frameBlur(clamp(m - vec2(.035, 0.), 0., 1.), lod)) * (.5 / 3.);
      col = mix(col, b, bl);
      col = mix(col, vec3(.051, .09, .07), uExt * smoothstep(0., .3, dist) * .93);
    }
    // 6. las letras viven entre las capas
    // mientras se ve el título, el cielo se atenúa un poco (como el degradado de un cartel de cine)
    col *= 1. - uTopDim * .4 * smoothstep(.66, .04, vS.y);
    vec3 tx = texture(uText, vS + uTextShift).rgb;
    float occ = smoothstep(uTextDepth - .025, uTextDepth + .025, d);
    float vis = mix(mix(1., uGhost, occ), 1., bl);
    // las líneas doradas viven una capa más cerca de la cámara
    float occG = smoothstep(uTextDepth + .225, uTextDepth + .275, d);
    float visG = mix(mix(1., uGhost, occG), 1., bl);
    col *= 1. - uShade*tx.g*max(vis, visG*step(.01, tx.b));
    col = mix(col, vec3(.957, .933, .875), clamp(tx.r*vis, 0., 1.));
    col = mix(col, vec3(.88, .76, .52), clamp(tx.b*visG, 0., 1.));
    // 7. acabado cinematográfico: viñeta y grano
    vec2 q = vS - .5;
    col *= 1. - .30*smoothstep(.3, .95, length(q*vec2(1.15, 1.)) * 1.2);
    col += (hash(vS*uRes + fract(uTime*7.)*61.) - .5) * .02;
    if (uDebug == 1) col = mix(vec3(d), vec3(1., .2, .2), tx.r);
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
    gl.uniform1i(U.uA, 0); gl.uniform1i(U.uB, 1); gl.uniform1i(U.uD0, 2); gl.uniform1i(U.uAtlas, 3); gl.uniform1i(U.uText, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    tex.text = makeTex(null, false);
  }
  function makeTex(src, mips) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (src) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    }
    return t;
  }

  /* ================= FOTOGRAMAS: carga progresiva + caché ================= */
  const blobs = new Array(N);
  const fallbackImgs = new Array(N);        // solo si no hay WebGL
  const cache = new Map();                  // índice -> { t: textura, used }
  const decoding = new Set();
  const CACHE_MAX = smallScreen ? 10 : 16;
  let loadedCount = 0;
  const loadOrder = (() => {
    const seen = new Set(), out = [];
    for (let step = 64; step >= 1; step /= 2) for (let i = 0; i < N; i += step) if (!seen.has(i)) { seen.add(i); out.push(i); }
    return out;
  })();
  const inflight = new Set();
  function pumpLoads() {
    while (inflight.size < 5) {
      const cur = Math.round(state.frame);
      let next = -1;
      for (let k = 0; k <= 14 && next < 0; k++) {           // primero lo que está cerca de la cámara
        for (const i of [cur + k, cur - k]) if (i >= 0 && i < N && !blobs[i] && !inflight.has(i)) { next = i; break; }
      }
      if (next < 0) next = loadOrder.find((i) => !blobs[i] && !inflight.has(i));
      if (next === undefined || next < 0) return;
      inflight.add(next);
      const i = next;
      fetch(frameURL(i)).then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); })
        .then((b) => {
          blobs[i] = b; loadedCount++;
          $('#stream-bar').style.transform = `scaleX(${loadedCount / N})`;
          if (loadedCount === N) setTimeout(() => $('.stream').classList.add('is-done'), 600);
          if (!gl) { const u = URL.createObjectURL(b); loadImage(u).then((im) => { fallbackImgs[i] = im; }); }
        })
        .catch(() => setTimeout(() => inflight.delete(i), 1500))
        .finally(() => { if (blobs[i]) inflight.delete(i); pumpLoads(); });
    }
  }
  function want(i) {
    if (!gl || i < 0 || i >= N) return;
    const c = cache.get(i);
    if (c) { c.used = performance.now(); return; }
    if (!blobs[i] || decoding.has(i) || decoding.size > 3) return;
    decoding.add(i);
    const dec = window.createImageBitmap ? createImageBitmap(blobs[i]) : loadImage(URL.createObjectURL(blobs[i]));
    dec.then((img) => {
      cache.set(i, { t: makeTex(img, true), used: performance.now() });
      if (img.close) img.close();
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
  // El texto se dibuja en un lienzo con canales separados (R = marfil, G = sombra, B = dorado)
  // y el shader lo compone en profundidad: los troncos y el domo lo tapan parcialmente.
  const textCanvas = document.createElement('canvas');
  const tctx = textCanvas.getContext('2d', { alpha: !gl });
  let textDirty = true;

  const P = (fn) => fn;  // azúcar para leer mejor las fichas de abajo
  const PHRASES = [
    // el título va más presente: los troncos lo velan menos y su sombra lo despega del fondo claro
    { id: 'titulo', depth: .325, ghost: .66, shade: .82, show: (s) => s.p < .075,
      layout: P(({ W, H, portrait }) => {
        if (portrait) {
          const f = Math.min(W * .23, H * .12);
          const lines = stackPortrait(['Tampu', 'Ilaló'], f, 0, 'top', .92);
          const minTop = 70 + topPad() + f * .5;
          if (lines[0].y * H - f * .72 < minTop) { const dy = (minTop - (lines[0].y * H - f * .72)) / H; lines.forEach((l) => { l.y += dy; }); }
          const y = lines[0].y - f * .92 / H;
          lines.unshift({ text: 'GLAMPING', size: Math.max(12, f * .19), x: .5, y, align: 'center', gold: true, spacing: .62 });
          return lines;
        }
        const f = Math.min(W * .78 / 5.6, H * .26);
        return [
          { text: 'Tampu Ilaló', size: f, x: .5, y: .305, align: 'center' },
          { text: 'GLAMPING', size: Math.max(13, f * .19), x: .5, y: .305 + f * .52 / H, align: 'center', gold: true, spacing: .7 },
        ];
      }) },
    { id: 'desconexion', depth: .47, ghost: .38, show: (s) => s.p > .125 && s.p < .225,
      layout: P(({ W, H, portrait }) => {
        if (portrait) return stackPortrait(['Lejos del ruido.', 'Cerca de ti.'], Math.min(W * .1, H * .05), .175, 'top');
        const f = clamp(W * .052, 30, 92);
        const y = .36;
        return [
          { text: 'Lejos del ruido.', size: f, x: .5, y, align: 'center' },
          { text: 'Cerca de ti.', size: f, x: .5, y: y + f * 1.15 / H, align: 'center' },
        ];
      }) },
    { id: 'descubrimiento', depth: .47, ghost: .38, show: (s) => s.p > .255 && s.p < .345,
      layout: P(({ W, H, portrait }) => {
        if (portrait) {
          return stackPortrait(['Un espacio donde', 'la naturaleza', 'te envuelve.'], Math.min(W * .095, H * .048), .30, 'top');
        }
        // a la izquierda, sobre la penumbra de los troncos y delante del domo
        const f = clamp(W * .037, 26, 68), y = .44;
        return [
          { text: 'Un espacio donde', size: f, x: .065, y, align: 'left' },
          { text: 'la naturaleza te envuelve.', size: f, x: .065, y: y + f * 1.2 / H, align: 'left' },
        ];
      }) },
    { id: 'noche', depth: .30, ghost: .38, show: (s) => s.p > .56 && s.p < .65,
      layout: P(({ W, H, portrait }) => {
        const f = portrait ? W * .1 : clamp(W * .05, 30, 88);
        if (portrait) return stackPortrait(['Cuando el bosque', 'se duerme…'], Math.min(W * .1, H * .05), .605, 'top');
        return [
          { text: 'Cuando el bosque', size: f, x: .5, y: .2, align: 'center' },
          { text: 'se duerme…', size: f, x: .5, y: .2 + f * 1.15 / H, align: 'center' },
        ];
      }) },
    { id: 'luces', depth: .62, ghost: .38, show: (s) => s.frame >= LIGHTS_ON && s.p < .772,
      layout: P(({ W, H, portrait }) => {
        if (portrait) return stackPortrait(['Tu refugio', '*cobra vida.'], Math.min(W * .11, H * .055), .72, 'bottom');
        const f = clamp(W * .055, 32, 96);
        const y = .815;
        return [
          { text: 'Tu refugio', size: f, x: .5, y, align: 'center' },
          { text: 'cobra vida.', size: f, x: .5, y: y + f * 1.12 / H, align: 'center', gold: true },
        ];
      }) },
    { id: 'final', depth: .9, ghost: .4, show: (s) => s.p > .885,
      layout: P(({ W, H, portrait }) => {
        if (portrait) return stackPortrait(['Desconecta del mundo.', '*Reconecta contigo.'], Math.min(W * .088, H * .046), .94, 'top');
        const f = clamp(W * .046, 28, 80);
        const y = .18;   // deja libre el selector de arriba
        return [
          { text: 'Desconecta del mundo.', size: f, x: .5, y, align: 'center' },
          { text: 'Reconecta contigo.', size: f, x: .5, y: y + f * 1.15 / H, align: 'center', gold: true },
        ];
      }) },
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

  // En vertical: el texto se apoya sobre el borde real de la imagen en ese capítulo,
  // de modo que la parte baja de las letras entra entre las copas de los árboles.
  function stackPortrait(texts, f, pMid, where, lhK = 1.13) {
    const H = state.H, lh = f * lhK, n = texts.length;
    const [z, cx, cy] = keyed(CAM_KEYS, pMid);
    const v = viewFor(z, cx, cy);
    const top = ((0 - v.center[1]) / v.scale[1] + .5) * H;
    const bot = ((1 - v.center[1]) / v.scale[1] + .5) * H;
    let first;
    if (where === 'top') {
      first = top + f * (n > 2 ? .12 : .3) - (n - 1) * lh;
      first = Math.max(first, (where === 'top' && n > 2 ? 72 : 84) + topPad() + f * .72);
    } else {
      first = bot + f * .9;
      const last = first + (n - 1) * lh;
      if (last > H - 100) first -= last - (H - 100);
    }
    return texts.map((t, i) => {
      const gold = t[0] === '*';
      return { text: gold ? t.slice(1) : t, size: f, x: .5, y: (first + i * lh) / H, align: 'center', gold };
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
      const SPREAD = 7, n = ph.n;
      let li = 0;
      for (const L of ph.lines) {
        const size = L.size * d;
        c.font = `400 ${size}px Marcellus, Georgia, serif`;
        const sp = (L.spacing || 0) * size;
        const chars = [...L.text];
        const xs = chars.map((_, i) => c.measureText(L.text.slice(0, i)).width + i * sp);
        const total = c.measureText(L.text).width + sp * (chars.length - 1);
        let x0 = L.x * W - (L.align === 'center' ? total / 2 : 0);
        const y = L.y * H;
        chars.forEach((ch, i) => {
          if (ch === ' ') return;
          const a = clamp((ph.r * (n + SPREAD) - (li + i)) / SPREAD, 0, 1);
          if (a <= 0) return;
          const e = a * a * (3 - 2 * a);
          const yy = y + (1 - e) * size * .12;
          const x = x0 + xs[i];
          // sombra suave (canal G) para legibilidad sobre zonas claras
          const strong = ph.id === 'titulo';
          c.shadowBlur = size * (strong ? .38 : .45);
          c.shadowOffsetX = 20000; c.shadowOffsetY = 0;
          c.shadowColor = gl ? `rgba(0,255,0,${e * (strong ? 1 : .85)})` : `rgba(0,0,0,${e * (strong ? .6 : .45)})`;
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
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, tex.text);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, textCanvas);
    }
    textDirty = false;
  }

  /* ================= CÁMARA ================= */
  function computeView(zoom, cx, cy) {
    return (state.view = viewFor(zoom, cx, cy));
  }
  function viewFor(zoom, cx, cy) {
    const sa = state.W / state.H;
    let vw, vh;
    if (sa >= IMG_ASPECT) { vw = 1; vh = IMG_ASPECT / sa; }
    else {
      // en vertical, el domo no se recorta: mostramos al menos ~la mitad del ancho
      const minVW = sa < 1 ? lerp(.44, .78, smooth(.45, 1, sa)) : 0;
      vw = Math.max(sa / IMG_ASPECT, minVW);
      vh = vw * IMG_ASPECT / sa;
    }
    const z = state.portrait ? 1 + (zoom - 1) * .45 : zoom;
    const sx = vw / z, sy = vh / z;
    const fx = sx < 1 ? clamp(cx, sx / 2 + .004, 1 - sx / 2 - .004) : .5;
    const fy = sy < 1 ? clamp(cy, sy / 2 + .004, 1 - sy / 2 - .004) : .5;
    return { scale: [sx, sy], center: [fx, fy], ext: sy > 1.001 || sx > 1.001 ? 1 : 0 };
  }
  const imgToScreen = (u, v) => {
    const { scale, center } = state.view;
    return [((u - center[0]) / scale[0] + .5) * state.W, ((v - center[1]) / scale[1] + .5) * state.H];
  };

  /* ================= DETALLES (líneas finas) ================= */
  const svg = $('#callout-lines'), labelsBox = $('#callout-labels');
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
    const f = clamp(state.frame / 28, 0, 1);
    const mobile = state.W < 640;
    for (const c of CALLOUTS) {
      const target = state.p > c.p[0] && state.p < c.p[1] ? 1 : 0;
      const speed = target ? 1 / 1.3 : 1 / .6;
      c.k = target > c.k ? Math.min(1, c.k + dt * speed) : Math.max(0, c.k - dt * speed);
      if (c.k <= 0) { c.g.style.opacity = 0; c.label.style.opacity = 0; continue; }
      const [ax, ay] = imgToScreen(lerp(c.a0[0], c.a1[0], f), lerp(c.a0[1], c.a1[1], f));
      let dir = c.side === 'left' ? -1 : 1;
      const lw = c.label.offsetWidth || 160;
      const margin = 14;
      let ex, ey, lx;
      const imgTop = imgToScreen(.5, 0)[1], imgBot = imgToScreen(.5, 1)[1];
      if (state.portrait && imgTop > 110) {
        // vertical: cada etiqueta en su propia fila, fuera del domo
        // con el selector arriba solo cabe una etiqueta encima del domo: las otras dos van debajo
        const rows = topPad()
          ? { '01': Math.max(124, imgTop * .82), '02': imgBot + (state.H - imgBot) * .5, '03': imgBot + (state.H - imgBot) * .22 }
          : { '02': Math.max(66, imgTop * .5), '01': Math.max(100, imgTop * .82), '03': imgBot + (state.H - imgBot) * .24 };
        ex = ax; ey = rows[c.idx];
        dir = -1; lx = margin + lw + 10;
        if (lx > ax - 14) { dir = 1; lx = state.W - margin - 30 - lw - 10; }
      } else {
        const diag = mobile ? 28 : 48, run = mobile ? 34 : 110;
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

  /* ================= SONIDO AMBIENTAL (sintetizado, sin archivos) ================= */
  const sound = {
    ctx: null, on: false, master: null, day: null, night: null,
    init() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      const ctx = this.ctx = new AC();
      this.master = ctx.createGain(); this.master.gain.value = 0;
      const comp = ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(ctx.destination);
      // ruido rosa -> viento y hojas
      const len = ctx.sampleRate * 6, buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch); let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          b0 = .99886 * b0 + w * .0555179; b1 = .99332 * b1 + w * .0750759; b2 = .969 * b2 + w * .153852;
          b3 = .8665 * b3 + w * .3104856; b4 = .55 * b4 + w * .5329522; b5 = -.7616 * b5 - w * .016898;
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * .5362) * .11; b6 = w * .115926;
        }
      }
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
      const wind = ctx.createGain(); wind.gain.value = .32;
      src.connect(lp).connect(wind).connect(this.master);
      const lfo = ctx.createOscillator(); lfo.frequency.value = .06;
      const lfoG = ctx.createGain(); lfoG.gain.value = .16; lfo.connect(lfoG).connect(wind.gain); lfo.start();
      const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 3200; hp.Q.value = .7;
      const leaves = ctx.createGain(); leaves.gain.value = .035;
      src.connect(hp).connect(leaves).connect(this.master);
      const lfo2 = ctx.createOscillator(); lfo2.frequency.value = .13;
      const lfo2G = ctx.createGain(); lfo2G.gain.value = .03; lfo2.connect(lfo2G).connect(leaves.gain); lfo2.start();
      src.start();
      // espacio: eco suave de bosque
      const delay = ctx.createDelay(1); delay.delayTime.value = .27;
      const fb = ctx.createGain(); fb.gain.value = .28;
      const dl = ctx.createBiquadFilter(); dl.type = 'lowpass'; dl.frequency.value = 2400;
      delay.connect(dl).connect(fb).connect(delay); dl.connect(this.master);
      this.day = ctx.createGain(); this.day.connect(this.master); this.day.connect(delay);
      this.night = ctx.createGain(); this.night.connect(this.master); this.night.connect(delay);
      this.wind = wind;
      setInterval(() => this.tick(), 180);
      return true;
    },
    bird() {
      const ctx = this.ctx, t = ctx.currentTime + .02, notes = 2 + (Math.random() * 4 | 0);
      const base = 2400 + Math.random() * 1600, pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (pan) { pan.pan.value = Math.random() * 1.6 - .8; pan.connect(this.day); }
      for (let k = 0; k < notes; k++) {
        const o = ctx.createOscillator(), g = ctx.createGain(), s = t + k * (.11 + Math.random() * .05);
        o.type = 'sine';
        o.frequency.setValueAtTime(base * (1 + Math.random() * .15), s);
        o.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * .3), s + .05);
        o.frequency.exponentialRampToValueAtTime(base * .85, s + .09);
        g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(.05, s + .015); g.gain.exponentialRampToValueAtTime(.0001, s + .1);
        o.connect(g).connect(pan || this.day); o.start(s); o.stop(s + .12);
      }
    },
    cricket() {
      const ctx = this.ctx, t = ctx.currentTime + .02, f = 4300 + Math.random() * 700;
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (pan) { pan.pan.value = Math.random() * 1.8 - .9; pan.connect(this.night); }
      const reps = 2 + (Math.random() * 3 | 0);
      for (let r = 0; r < reps; r++) for (let k = 0; k < 4; k++) {
        const s = t + r * .32 + k * .028, o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(.022, s + .004); g.gain.linearRampToValueAtTime(0, s + .018);
        o.connect(g).connect(pan || this.night); o.start(s); o.stop(s + .02);
      }
    },
    tick() {
      if (!this.on || this.ctx.state !== 'running') return;
      const night = smooth(14, 40, state.frame);
      if (Math.random() < .2 * (1 - night)) this.bird();
      if (Math.random() < .35 * night) this.cricket();
    },
    toggle() {
      if (!this.ctx && !this.init()) return;
      this.on = !this.on;
      if (this.on) this.ctx.resume();
      this.master.gain.setTargetAtTime(this.on ? .7 : 0, this.ctx.currentTime, this.on ? .9 : .35);
      const b = $('#sound');
      b.setAttribute('aria-pressed', String(this.on));
      b.setAttribute('aria-label', this.on ? 'Silenciar sonido ambiental' : 'Activar sonido ambiental');
      b.querySelector('.sound-label').textContent = this.on ? 'Sonido activo' : 'Sonido';
    },
    update() {
      if (!this.ctx) return;
      const night = ROOT.classList.contains('mode-cabana') ? (window.__cabNight || 0) : smooth(14, 40, state.frame);
      const now = this.ctx.currentTime;
      this.day.gain.setTargetAtTime(1 - night, now, .5);
      this.night.gain.setTargetAtTime(night, now, .5);
      this.wind.gain.setTargetAtTime(.32 - night * .14, now, .8);
    },
  };
  $('#sound').addEventListener('click', () => sound.toggle());
  document.addEventListener('visibilitychange', () => {
    if (!sound.ctx || !sound.on) return;
    document.hidden ? sound.ctx.suspend() : sound.ctx.resume();
  });

  /* ================= INDICADOR DE PROGRESO ================= */
  const rail = $('#rail-list'), railNow = $('#rail-now');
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
  // el recorrido cinematográfico ocupa solo la pista; debajo empieza la información (#info)
  const trackEl = $('#track'), infoEl = $('#info');
  const maxScroll = () => Math.max(1, trackEl.offsetHeight - innerHeight);
  document.querySelectorAll('[data-goto-info]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    window.scrollTo({ top: infoEl.offsetTop + innerHeight * .35, behavior: 'auto' });
  }));
  // aparición suave de fotos y bloques
  const revealIO = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((en) => {
    if (en.isIntersecting) { en.target.classList.add('is-in'); revealIO.unobserve(en.target); }
  }), { rootMargin: '0px 0px -8% 0px' }) : null;
  document.querySelectorAll('.reveal').forEach((el) => revealIO ? revealIO.observe(el) : el.classList.add('is-in'));
  function goTo(i) {
    const ch = CHAPTERS[i];
    const target = i === 0 ? 0 : i === CHAPTERS.length - 1 ? 1 : ch.p0 + (ch.p1 - ch.p0) * .55;
    window.scrollTo({ top: target * maxScroll(), behavior: 'auto' });
  }
  document.querySelectorAll('[data-goto]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); goTo(+a.dataset.goto); }));

  /* Reservar: el recuadro con el botón de WhatsApp lo gestiona js/modos.js */

  /* ================= TAMAÑO ================= */
  let lastW = 0, lastH = 0;
  function resize(force) {
    const W = canvas.clientWidth || innerWidth, H = canvas.clientHeight || innerHeight;
    // en móvil, la barra del navegador cambia el alto al hacer scroll: solo reaccionamos a cambios reales
    if (!force && W === lastW && Math.abs(H - lastH) < 140) return;
    lastW = W; lastH = H;
    state.W = W; state.H = H; state.portrait = W / H < .9;
    state.dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.6e6 / (W * H)));
    if (smallScreen) state.dpr = Math.min(state.dpr, 1.6);
    canvas.width = Math.round(W * state.dpr); canvas.height = Math.round(H * state.dpr);
    textCanvas.width = canvas.width; textCanvas.height = canvas.height;
    const trackH = Math.round(innerHeight * TOTAL_SCREENS);
    document.querySelectorAll('.chapter').forEach((s, i) => {
      s.style.setProperty('--ch-h', `${Math.round(trackH * (CHAPTERS[i].p1 - CHAPTERS[i].p0))}px`);
    });
    relayoutText();
  }
  addEventListener('resize', () => resize(false));
  addEventListener('orientationchange', () => setTimeout(() => resize(true), 250));

  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    state.pointer = [e.clientX / innerWidth - .5, e.clientY / innerHeight - .5];
  }, { passive: true });

  /* ================= BUCLE ================= */
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    // mientras se ve la Cabaña Triangular, el domo queda en pausa (conserva su posición)
    if (ROOT.classList.contains('mode-cabana')) { sound.update(); requestAnimationFrame(frame); return; }
    state.time += dt;
    state.pTarget = clamp(scrollY / maxScroll(), 0, 1);
    // scroll suavizado: la cámara se desliza como en un travelling
    state.p += (state.pTarget - state.p) * (1 - Math.exp(-dt * (reducedMotion ? 20 : 5.5)));
    if (Math.abs(state.pTarget - state.p) < 1e-5) state.p = state.pTarget;
    state.frame = keyed(FRAME_KEYS, state.p)[0];
    if (state.started) state.fade = Math.min(1, state.fade + dt / 1.8);
    state.pointerS[0] += (state.pointer[0] - state.pointerS[0]) * (1 - Math.exp(-dt * 2));
    state.pointerS[1] += (state.pointer[1] - state.pointerS[1]) * (1 - Math.exp(-dt * 2));

    const [zoom, cx, cy, dolly] = keyed(CAM_KEYS, state.p);
    computeView(zoom, cx, cy);

    updatePhrases(dt);
    if (textDirty) drawText();
    updateCallouts(dt);
    updateRail();
    sound.update();
    $('#scroll-cue').classList.toggle('is-on', state.started && state.p < .015);
    const infoY = scrollY - maxScroll();   // cuánto ha entrado la sección de información
    const infoOn = infoY > innerHeight * .12;
    $('#final').classList.toggle('is-on', state.p > .9 && !infoOn);
    document.documentElement.classList.toggle('info-on', infoOn);
    state.covered = infoY > innerHeight * 1.9; // la escena queda tapada: no hace falta pintarla
    document.documentElement.classList.toggle('title-on', PHRASES[0].r > .02);

    const fr = state.frame;
    for (const k of [0, 1, 2, -1, 3, 4]) want(Math.floor(fr) + k);
    pumpLoads();

    if (state.covered) { /* escena oculta bajo la información */ }
    else if (gl) renderGL(dt, dolly);
    else render2D();
    requestAnimationFrame(frame);
  }

  function renderGL(dt, dolly) {
    const pick = pickFrames(state.frame);
    if (!pick) return;
    const [a, b, t] = pick;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cache.get(a).t);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, cache.get(b).t);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex.d0);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tex.atlas);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, tex.text);
    const tile = (i) => [(i % ATLAS.cols) / ATLAS.cols, Math.floor(i / ATLAS.cols) / ATLAS.rows];
    gl.uniform2fv(U.uTileA, tile(a)); gl.uniform2fv(U.uTileB, tile(b));
    gl.uniform2f(U.uTileSize, 1 / ATLAS.cols, 1 / ATLAS.rows);
    gl.uniform2f(U.uHalf, .5 / ATLAS.tw, .5 / ATLAS.th);
    gl.uniform1f(U.uMix, t);
    gl.uniform1f(U.uW0, 1 - clamp((a + t) / 1.5, 0, 1));
    const { scale, center, ext } = state.view;
    gl.uniform2fv(U.uCenter, center); gl.uniform2fv(U.uScale, scale);
    gl.uniform1f(U.uExt, ext);
    // movimiento lateral de cámara: un leve travelling ligado al scroll + respiración con el ratón
    const m = reducedMotion ? 0 : 1;
    const lx = .010 * Math.sin(state.p * Math.PI * 2.1) + m * state.pointerS[0] * .012;
    const ly = .004 * Math.sin(state.p * Math.PI * 3.3) + m * state.pointerS[1] * .006;
    gl.uniform2f(U.uLat, lx, ly);
    gl.uniform1f(U.uDolly, dolly);
    gl.uniform1f(U.uPivot, PIVOT);
    gl.uniform1f(U.uTime, state.time);
    gl.uniform1f(U.uMotion, reducedMotion ? 0 : 1);
    gl.uniform1f(U.uDay, 1 - smooth(8, 30, state.frame));
    gl.uniform1f(U.uLit, smooth(LIGHTS_ON - .5, LIGHTS_ON + 2, state.frame));
    const gk = keyed(GLASS_KEYS, state.frame);
    gl.uniform2f(U.uGlassC, gk[0], gk[1]); gl.uniform2f(U.uGlassR, gk[2], gk[3]);
    // profundidad y transparencia de la frase dominante
    let best = PHRASES[0];
    for (const ph of PHRASES) if (ph.r > best.r) best = ph;
    U._td = U._td === undefined ? best.depth : lerp(U._td, best.depth, 1 - Math.exp(-dt * 8));
    gl.uniform1f(U.uTextDepth, U._td);
    U._gh = U._gh === undefined ? best.ghost : lerp(U._gh, best.ghost, 1 - Math.exp(-dt * 8));
    U._sh = U._sh === undefined ? (best.shade || .62) : lerp(U._sh, best.shade || .62, 1 - Math.exp(-dt * 8));
    gl.uniform1f(U.uGhost, U._gh);
    gl.uniform1f(U.uShade, U._sh);
    const tr = PHRASES[0].r;
    gl.uniform1f(U.uTopDim, tr * tr * (3 - 2 * tr));
    // el texto acompaña su capa de profundidad
    const k = U._td - PIVOT;
    gl.uniform2f(U.uTextShift, -lx * k / scale[0] * .9, -ly * k / scale[1] * .9);
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uFade, state.fade * state.fade);
    gl.uniform1i(U.uDebug, debug ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function render2D() {
    const c = ctx2d, W = canvas.width, H = canvas.height;
    const i = clamp(Math.round(state.frame), 0, N - 1);
    let im = fallbackImgs[i];
    for (let k = 1; !im && k < N; k++) im = fallbackImgs[i - k] || fallbackImgs[i + k];
    c.fillStyle = '#0d1712'; c.fillRect(0, 0, W, H);
    if (im) {
      const { scale, center } = state.view;
      const sw = scale[0] * IMG_W, sh = scale[1] * IMG_H;
      c.globalAlpha = state.fade;
      c.drawImage(im, (center[0] - scale[0] / 2) * IMG_W, (center[1] - scale[1] / 2) * IMG_H, sw, sh, 0, 0, W, H);
      c.globalAlpha = 1;
    }
    c.drawImage(textCanvas, 0, 0);
  }

  /* ================= ARRANQUE ================= */
  async function start() {
    const bar = $('#loader-bar');
    let done = 0; const total = gl ? 4 : 2;
    const step = (x) => { done++; bar.style.transform = `scaleX(${done / total})`; return x; };
    resize(true);
    try {
      if (gl) initGL();
    } catch (e) { console.error(e); }
    const fontP = document.fonts ? document.fonts.load('400 64px Marcellus').catch(() => {}) : Promise.resolve();
    const f0 = fetch(frameURL(0)).then((r) => r.blob()).then((b) => { blobs[0] = b; loadedCount++; return b; }).then(step);
    const jobs = [fontP.then(step), f0];
    if (gl) {
      jobs.push(loadImage('assets/depth0.png').then((im) => { tex.d0 = makeTex(im, false); }).then(step));
      jobs.push(loadImage('assets/depth-atlas.jpg').then((im) => { tex.atlas = makeTex(im, false); }).then(step));
    }
    await Promise.all(jobs);
    if (gl) {
      const bmp = window.createImageBitmap ? await createImageBitmap(blobs[0]) : await loadImage(URL.createObjectURL(blobs[0]));
      cache.set(0, { t: makeTex(bmp, true), used: performance.now() });
    } else {
      fallbackImgs[0] = await loadImage(URL.createObjectURL(blobs[0]));
    }
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    relayoutText();
    $('#loader').classList.add('is-done');
    document.documentElement.classList.add('is-ready');
    setTimeout(() => { state.started = true; }, 350);
    pumpLoads();
  }

  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  requestAnimationFrame((t) => { last = t; frame(t); });
  start().catch((e) => { console.error(e); $('#loader').classList.add('is-done'); state.started = true; });

  // ganchos para pruebas automáticas
  window.__tampu = { state, goTo, CHAPTERS };
})();
