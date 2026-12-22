/**
 * The 3D map's shaders (WebGL2). `SOLID` draws everything with faces: flat ground (uLit = 0), lit buildings and planes,
 * glass walls, and their shadows, which are the same meshes pressed flat along the sunlight. `LINE` draws ribbons of a
 * width set per frame: the route, and the edges of the walls. `DISC` draws rings and glows on the ground.
 */

const HEAD = `#version 300 es
precision highp float;
`;

export const SOLID_VS = (instanced: boolean) => `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec4 aCol;
${instanced ? "layout(location=3) in vec4 iPose;\nlayout(location=4) in vec4 iTint;" : ""}
uniform mat4 uVP;
uniform float uLift;
uniform vec3 uSun;
uniform float uFlat;
uniform float uFins;
out vec3 vNor;
out vec4 vCol;
out vec3 vPos;
out float vFar;
void main() {
  vec3 p = aPos;
  vec3 n = aNor;
  vec4 c = aCol;
  ${
    instanced
      ? `p *= iTint.w;
  p.xz = vec2(iPose.z * p.x - iPose.w * p.z, iPose.w * p.x + iPose.z * p.z) + iPose.xy;
  n.xz = vec2(iPose.z * n.x - iPose.w * n.z, iPose.w * n.x + iPose.z * n.z);
  // A plane's fin has its own color.
  if (uFins > 0.5 && c.a < 0.5) c = vec4(iTint.rgb, 1.0);`
      : ""
  }
  p.y *= uLift;
  // Shadows: along the light onto the ground.
  if (uFlat > 0.5) p = vec3(p.x - uSun.x / uSun.y * p.y, 0.0, p.z - uSun.z / uSun.y * p.y);
  gl_Position = uVP * vec4(p, 1.0);
  vNor = n;
  vCol = c;
  vPos = p;
  vFar = gl_Position.w;
}`;

export const SOLID_FS = `${HEAD}
in vec3 vNor;
in vec4 vCol;
in vec3 vPos;
in float vFar;
uniform vec3 uSun;
uniform float uLit;
uniform float uFlip;
uniform float uGlass;
uniform vec4 uTint;
uniform vec3 uFog;
uniform vec2 uFogAt;
uniform float uLift;
uniform float uTall;
out vec4 outColor;
void main() {
  vec4 c = vCol;
  c.rgb = mix(c.rgb, uTint.rgb, uTint.a);
  if (uLit > 0.5) {
    vec3 n = normalize(vNor) * uFlip;
    float d = max(dot(n, uSun), 0.0);
    c.rgb *= 0.70 + 0.10 * (0.5 + 0.5 * n.y) + 0.24 * d;
    if (uGlass > 0.0) {
      // Window mullions every 4 m along the wall, gone once they'd be finer than a pixel, and a sill and header.
      float u = dot(vPos.xz, vec2(-n.z, n.x)) / 4.0;
      float w = fwidth(u);
      float line = 1.0 - smoothstep(0.0, max(w * 1.4, 0.07), abs(fract(u) - 0.5) * -1.0 + 0.5);
      float h = clamp(vPos.y / (uTall * uLift), 0.0, 1.0);
      float pane = smoothstep(0.08, 0.14, h) * (1.0 - smoothstep(0.9, 0.96, h));
      c.rgb = mix(c.rgb, vec3(0.64, 0.77, 0.9), pane * 0.42 * uGlass);
      c.rgb = mix(c.rgb, vec3(0.97, 0.98, 1.0), line * pane * uGlass * (1.0 - smoothstep(0.12, 0.35, w)));
    }
  }
  float fog = smoothstep(uFogAt.x, uFogAt.y, vFar);
  c.rgb = mix(c.rgb, uFog, fog);
  outColor = c;
}`;

export const SHADOW_FS = `${HEAD}
uniform vec4 uShade;
uniform vec2 uFogAt;
in float vFar;
out vec4 outColor;
void main() {
  outColor = vec4(uShade.rgb, uShade.a * (1.0 - smoothstep(uFogAt.x, uFogAt.y, vFar)));
}`;

export const LINE_VS = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec2 aOff;
layout(location=2) in vec3 aAlong; // meters along, side, cap
uniform mat4 uVP;
uniform float uLift;
uniform float uHalf;
uniform float uRaise;
uniform float uFlat;
uniform vec3 uSun;
out float vU;
out float vV;
out float vFar;
void main() {
  vec3 p = aPos;
  p.y = p.y * uLift + uRaise;
  if (uFlat > 0.5) p = vec3(p.x - uSun.x / uSun.y * p.y, 0.0, p.z - uSun.z / uSun.y * p.y);
  float l = max(length(aOff), 1e-4);
  // Along the line, from its right-hand side: ends stick out by half the width, for round caps.
  vec2 dir = vec2(aOff.y, -aOff.x) / l * aAlong.y;
  p.xz += aOff * uHalf + dir * aAlong.z * uHalf;
  gl_Position = uVP * vec4(p, 1.0);
  vU = aAlong.x + aAlong.z * uHalf;
  vV = aAlong.y;
  vFar = gl_Position.w;
}`;

/**
 * uStyle: 0 plain (wall edges), 1 the solid route with a white edge and arrows, 2 dashes (rides), 3 dots (a tunnel or
 * bridge, or outside security), 4 a soft glow under the route.
 */
export const LINE_FS = `${HEAD}
in float vU;
in float vV;
in float vFar;
uniform vec4 uColor;
uniform int uStyle;
uniform float uHalf;
uniform vec2 uRange;
uniform float uReveal;
uniform float uTime;
uniform float uArrows;
uniform vec2 uFocus;
uniform vec3 uFog;
uniform vec2 uFogAt;
out vec4 outColor;
void main() {
  if (vU > uReveal) discard;
  vec4 c = uColor;
  float v = abs(vV);
  float fv = fwidth(vV);
  if (uStyle == 0) {
    c.rgb = mix(c.rgb, uFog, smoothstep(uFogAt.x, uFogAt.y, vFar));
    outColor = c;
    return;
  }
  // Round ends, at the ends of this stretch and where the line is being drawn.
  float over = max(max(uRange.x - vU, vU - uRange.y), 0.0) / uHalf;
  float tip = max(vU - (uReveal - uHalf), 0.0) / uHalf;
  float r = length(vec2(max(over, uReveal < uRange.y ? tip : 0.0), v));
  if (r > 1.0) discard;
  float focus = uFocus.y > uFocus.x ? smoothstep(uFocus.x - 1.0, uFocus.x, vU) * (1.0 - smoothstep(uFocus.y, uFocus.y + 1.0, vU)) : 1.0;
  if (uStyle == 4) {
    float g = 1.0 - r;
    outColor = vec4(c.rgb, c.a * g * g * mix(0.35, 1.0, focus));
    return;
  }
  float s = vU / uHalf;
  vec3 white = vec3(1.0);
  float edge = smoothstep(0.78 - fv, 0.78 + fv, max(r, v));
  // Outside the stretch that's brought out, paler.
  c.rgb = mix(c.rgb, white, 0.55 * (1.0 - focus));
  if (uStyle == 1) {
    // Arrows that point the way, moving along it.
    float period = 5.4;
    float a = mod(s - uTime * 3.6 + v * 0.95, period);
    float fa = fwidth(s) + fwidth(v) * 0.95;
    float arrow = smoothstep(0.0, fa, a) * (1.0 - smoothstep(0.42, 0.42 + fa, a)) * (1.0 - smoothstep(0.48, 0.48 + fv * 1.5, v));
    c.rgb = mix(c.rgb, white, arrow * uArrows * mix(0.4, 0.95, focus));
    c.rgb = mix(c.rgb, white, edge);
  } else if (uStyle == 2) {
    float period = 4.4;
    float m = mod(s - uTime * 1.6, period);
    float d = length(vec2(max(abs(m - period * 0.5) - 1.0, 0.0), v * 0.8));
    float fd = max(fwidth(s), 0.02);
    if (d > 0.8 + fd) discard;
    c.rgb = mix(c.rgb, white, smoothstep(0.52 - fd, 0.52 + fd, d));
    c.a *= 1.0 - smoothstep(0.8 - fd, 0.8 + fd, d);
  } else {
    float period = 2.6;
    float m = mod(s - uTime * 1.2, period);
    float d = length(vec2(m - period * 0.5, v));
    float fd = max(fwidth(s), 0.02);
    if (d > 0.95 + fd) discard;
    c.rgb = mix(c.rgb, white, smoothstep(0.62 - fd, 0.62 + fd, d));
    c.a *= 1.0 - smoothstep(0.95 - fd, 0.95 + fd, d);
  }
  outColor = c;
}`;

export const DISC_VS = `${HEAD}
layout(location=0) in vec2 aAt;
uniform mat4 uVP;
uniform vec3 uCenter;
uniform float uRadius;
out vec2 vAt;
void main() {
  vAt = aAt;
  gl_Position = uVP * vec4(uCenter.x + aAt.x * uRadius, uCenter.y, uCenter.z + aAt.y * uRadius, 1.0);
}`;

/**
 * uKind: 0 where you are (a ring that pulses, and a fan of light the way you head), 1 the lounge (a glowing pad), 2 about
 * where the lounge is (a wide, soft circle with a broken edge).
 */
export const DISC_FS = `${HEAD}
in vec2 vAt;
uniform vec3 uColor;
uniform int uKind;
uniform float uTime;
uniform vec2 uAim;
uniform float uFade;
out vec4 outColor;
float ring(float r, float at, float w) {
  float f = fwidth(r);
  return smoothstep(at - w - f, at - w, r) * (1.0 - smoothstep(at + w, at + w + f, r));
}
void main() {
  float r = length(vAt);
  if (r > 1.0) discard;
  float a = 0.0;
  vec3 c = uColor;
  if (uKind == 0) {
    float beat = fract(uTime * 0.45);
    a = (1.0 - beat) * 0.34 * (1.0 - smoothstep(beat * 0.95 + 0.03, beat * 0.95 + 0.05, r)) * step(0.001, uTime);
    a = max(a, 0.16 * (1.0 - smoothstep(0.38, 0.42, r)));
    if (dot(uAim, uAim) > 0.5) {
      float d = dot(normalize(vAt + 1e-5), uAim);
      a = max(a, 0.5 * smoothstep(0.80, 0.97, d) * (1.0 - smoothstep(0.1, 1.0, r)));
    }
    float w = ring(r, 0.34, 0.05);
    float line = ring(r, 0.34, 0.028);
    c = mix(c, vec3(1.0), w * (1.0 - line));
    a = max(a, w);
  } else if (uKind == 2) {
    float turns = atan(vAt.y, vAt.x) * 0.15915494 * 20.0;
    float dash = smoothstep(0.18, 0.24, abs(fract(turns) - 0.5));
    a = 0.2 * (1.0 - smoothstep(0.86, 0.9, r)) + 0.16 * (1.0 - smoothstep(0.0, 0.5, r));
    a = max(a, 0.85 * ring(r, 0.9, 0.022) * dash);
  } else {
    float breathe = 0.5 + 0.5 * sin(uTime * 2.2);
    a = 0.42 * pow(1.0 - r, 1.4) + 0.05 * breathe * (1.0 - r);
    float pad = 1.0 - smoothstep(0.36, 0.36 + fwidth(r), r);
    float rim = ring(r, 0.36, 0.035);
    c = mix(c, vec3(1.0), rim);
    a = max(a, max(pad * 0.9, rim));
  }
  outColor = vec4(c, a * uFade);
}`;
