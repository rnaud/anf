// Home page backdrop: a slow, grainy band of light drawn in a single fragment shader.
// Decoration only: the page reads the same without WebGL (styles.css paints a static fallback).
(() => {
  const canvas = document.createElement('canvas');
  canvas.className = 'aura-background';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) return;

  const vertex = `
    attribute vec2 corner;
    void main() { gl_Position = vec4(corner, 0., 1.); }
  `;

  const fragment = `
    precision highp float;
    uniform vec2 resolution;
    uniform float time;
    uniform float grainSize;
    uniform vec2 pointer;

    const vec3 ground = vec3(0.004, 0.008, 0.067);   // #010211
    const vec3 core   = vec3(0.957, 0.933, 0.965);   // #F4EEF6
    const vec3 cyan   = vec3(0.424, 0.769, 0.961);   // #6CC4F5
    const vec3 blue   = vec3(0.122, 0.357, 0.941);   // #1F5BF0
    const vec3 deep   = vec3(0.039, 0.141, 0.690);   // #0A24B0
    const vec3 coral  = vec3(0.941, 0.337, 0.227);   // #F0563A
    const vec3 rose   = vec3(0.820, 0.510, 0.690);

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1., 0.)), u.x),
                 mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), u.x), u.y);
    }
    float fbm(vec2 p) {
      float v = 0., a = .5;
      for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= .5; }
      return v;
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / resolution;
      float aspect = resolution.x / resolution.y;
      vec2 p = vec2((uv.x - .5) * aspect, uv.y - .5);
      float t = time * .045;

      // The band rises left to right; on tall screens it tilts more so it still crosses the frame.
      float slope = mix(.62, .24, smoothstep(.6, 1.8, aspect));
      float wave = (fbm(vec2(p.x * .8 + t, t * .6)) - .5) * .42
                 + sin(p.x * 1.7 - t * 2.3) * .035;
      float line = p.x * slope + .06 + wave + pointer.y * .03;
      float d = line - p.y + pointer.x * p.x * .02;

      // Light pools unevenly along the band and fades out toward the left edge.
      float along = .7 + .55 * fbm(vec2(p.x * 1.1 - t * 1.4, 3.7 + t * .4));
      float reach = mix(.32, 1., smoothstep(-1.2 * max(aspect, 1.), .45, p.x + p.y * .4));

      float below = max(d, 0.);
      float above = max(-d, 0.);

      vec3 under = mix(core, cyan, smoothstep(.0, .13, below));
      under = mix(under, blue, smoothstep(.08, .36, below));
      under = mix(under, deep, smoothstep(.3, .8, below));
      float underGlow = 1. - .72 * smoothstep(.35, 1.25, below);

      vec3 over = mix(core, rose, smoothstep(.0, .05, above));
      over = mix(over, coral, smoothstep(.04, .13, above));
      float overGlow = exp(-above * 9.5);

      vec3 light = d > 0. ? under : over;
      float glow = (d > 0. ? underGlow : overGlow) * reach;
      glow *= mix(along, 1., smoothstep(.15, .6, below));
      // Soften the crest so the core reads as haze rather than a line.
      glow *= 1. - .18 * exp(-d * d * 900.);

      vec3 color = mix(ground, light, clamp(glow, 0., 1.));

      // Grain, roughly one CSS pixel, fixed in place like paper texture so only the light moves.
      vec2 cell = floor(gl_FragCoord.xy / grainSize);
      float grain = hash(cell * .731 + 19.17) - .5;
      color += grain * .06;

      gl_FragColor = vec4(color, 1.);
    }
  `;

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }

  let program, uniforms;
  function setup() {
    program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    uniforms = Object.fromEntries(['resolution', 'time', 'grainSize', 'pointer']
      .map(name => [name, gl.getUniformLocation(program, name)]));
  }

  try {
    setup();
  } catch {
    return;
  }
  document.body.prepend(canvas);
  document.documentElement.classList.add('has-aura');

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = { x: 0, y: 0 };
  const drift = { x: 0, y: 0 };
  // Start partway in so the first frame is already composed, and differs a little per visit.
  let elapsed = 40 + Math.random() * 60;
  let lastFrame = 0;
  let ratio = 1;
  let contextLost = false;

  function render(now = 0) {
    if (contextLost) return;
    if (now && now - lastFrame < 1000 / 30) return;
    const delta = lastFrame ? Math.min((now - lastFrame) / 1000, .05) : 0;
    lastFrame = now;
    if (!motion.matches) elapsed += delta;
    const ease = motion.matches ? 1 : .04;
    const target = motion.matches ? { x: 0, y: 0 } : pointer;
    drift.x += (target.x - drift.x) * ease;
    drift.y += (target.y - drift.y) * ease;
    gl.uniform1f(uniforms.time, elapsed);
    gl.uniform2f(uniforms.pointer, drift.x, drift.y);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function resize() {
    ratio = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(innerWidth * ratio);
    canvas.height = Math.round(innerHeight * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
    gl.uniform1f(uniforms.grainSize, Math.max(1, Math.round(ratio)));
    lastFrame = 0;
    render();
  }

  let frame = 0;
  function loop(now) {
    render(now);
    frame = requestAnimationFrame(loop);
  }
  function playback() {
    cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
    if (!document.hidden && !motion.matches && !contextLost) frame = requestAnimationFrame(loop);
    else if (!document.hidden) render();
  }

  addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse') return;
    pointer.x = event.clientX / innerWidth * 2 - 1;
    pointer.y = 1 - event.clientY / innerHeight * 2;
  }, { passive: true });
  document.addEventListener('pointerleave', () => { pointer.x = 0; pointer.y = 0; });
  addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', playback);
  motion.addEventListener('change', playback);
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    contextLost = true;
    playback();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    setup();
    resize();
    playback();
  });

  resize();
  playback();
})();
