// The hero picture: rings of sound leaving a point, raymarched in WebGL.
// While the test runs, the rings take the shape of the tone being played —
// high tones ring tightly and quiet tones ring faintly — so what you see is
// what you are being asked to hear.

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
uniform vec2  uRes;
uniform float uTime;
uniform float uSpacing;   // how tightly the rings sit, from the tone's pitch
uniform float uBright;    // how strongly they glow, from the tone's loudness
uniform float uPulse;     // 1.0 on the frame a tone starts, decaying

// Distance to the nearest ring. The rings are tubes sitting on a flat plane,
// spaced by uSpacing and sliding outwards as time passes.
float ringField(vec3 p) {
  float d = length(p.xz);
  float phase = d * uSpacing - uTime * 0.9;
  float k = fract(phase);
  float nearest = min(k, 1.0 - k) / max(uSpacing, 0.0001);
  float thickness = 0.055 + 0.02 * uPulse;
  return length(vec2(nearest, p.y)) - thickness;
}

vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.0025, 0.0);
  return normalize(vec3(
    ringField(p + e.xyy) - ringField(p - e.xyy),
    ringField(p + e.yxy) - ringField(p - e.yxy),
    ringField(p + e.yyx) - ringField(p - e.yyx)
  ));
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y;

  // Push the whole scene down, so it sits under the words instead of behind
  // them.
  uv.y += 0.62;

  vec3 ro = vec3(0.0, 0.85, -3.4);
  vec3 ta = vec3(0.0, 0.0, 0.4);
  vec3 fw = normalize(ta - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(uv.x * rt + uv.y * up + 1.5 * fw);

  vec3 col = vec3(0.0);
  float glow = 0.0;
  float t = 0.0;
  bool hit = false;
  vec3 hitP = vec3(0.0);

  for (int i = 0; i < 90; i++) {
    vec3 p = ro + rd * t;
    float d = ringField(p);
    // Everything that passes near a ring adds a little light, which is what
    // gives the rings their haze without a second pass.
    glow += 0.012 / (0.06 + d * d * 26.0);
    if (d < 0.0015) { hit = true; hitP = p; break; }
    t += max(d * 0.85, 0.004);
    if (t > 22.0) break;
  }

  vec3 accent = vec3(0.29, 0.83, 0.91);

  if (hit) {
    vec3 n = normalAt(hitP);
    vec3 lightDir = normalize(vec3(0.3, 0.9, -0.5));
    float diff = max(dot(n, lightDir), 0.0);
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 2.6);
    col = accent * (0.18 + 0.55 * diff) + vec3(0.7, 0.95, 1.0) * rim * 0.6;
    // Rings far from the middle are older and weaker.
    col *= exp(-length(hitP.xz) * 0.13);
  }

  col += accent * glow * 0.42;
  col *= 0.35 + 0.95 * uBright;

  // Fade out towards the top so the text above always wins.
  float fade = smoothstep(1.35, -0.25, uv.y);
  col *= fade;

  // A touch of dithering, because a smooth dark gradient bands badly on
  // ordinary screens.
  float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  col += (dither - 0.5) / 255.0;

  gl_FragColor = vec4(col, 1.0);
}
`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn('shader:', gl.getShaderInfoLog(sh));
    return null;
  }
  return sh;
}

export function startScene(canvas) {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false })
    || canvas.getContext('experimental-webgl');
  if (!gl) {
    canvas.classList.add('is-off');
    return { setTone() {}, idle() {} };
  }

  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) {
    canvas.classList.add('is-off');
    return { setTone() {}, idle() {} };
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    canvas.classList.add('is-off');
    return { setTone() {}, idle() {} };
  }
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = {
    res: gl.getUniformLocation(prog, 'uRes'),
    time: gl.getUniformLocation(prog, 'uTime'),
    spacing: gl.getUniformLocation(prog, 'uSpacing'),
    bright: gl.getUniformLocation(prog, 'uBright'),
    pulse: gl.getUniformLocation(prog, 'uPulse'),
  };

  const still = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Targets the animation eases towards, so a new tone does not snap.
  let spacing = 0.55, spacingTo = 0.55;
  let bright = 0.5, brightTo = 0.5;
  let pulse = 0;
  let stopped = false;

  function size() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }

  const t0 = performance.now();
  function frame(now) {
    if (stopped) return;
    size();
    const t = still ? 6.0 : (now - t0) / 1000;
    spacing += (spacingTo - spacing) * 0.08;
    bright += (brightTo - bright) * 0.12;
    pulse *= 0.93;
    gl.uniform2f(u.res, canvas.width, canvas.height);
    gl.uniform1f(u.time, t);
    gl.uniform1f(u.spacing, spacing);
    gl.uniform1f(u.bright, bright);
    gl.uniform1f(u.pulse, pulse);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    /** hz sets how tight the rings are; att sets how faint they look. */
    setTone(hz, att) {
      const octaves = Math.log2(Math.max(hz, 125) / 500);   // 0 at 500 Hz
      spacingTo = 0.42 + octaves * 0.30;
      brightTo = Math.max(0.12, 1.0 - att / 80);
      pulse = 1.0;
    },
    idle() {
      spacingTo = 0.55;
      brightTo = 0.45;
    },
    stop() { stopped = true; },
  };
}
