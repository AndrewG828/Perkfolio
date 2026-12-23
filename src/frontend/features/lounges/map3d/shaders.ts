export const LINE_STYLE = { edge: 0, route: 1, dashes: 2, dots: 3, glow: 4 } as const;
export const DISC_KIND = { you: 0, lounge: 1, somewhere: 2 } as const;

export const ATTRIBUTE = { position: 0, normal: 1, color: 2, pose: 3, tintAndSize: 4 } as const;
export const LINE_ATTRIBUTE = { position: 0, toSide: 1, along: 2 } as const;

export const UNIFORMS = [
  "uVP",
  "uHeightScale",
  "uSun",
  "uShadow",
  "uFog",
  "uFogAt",
  "uLit",
  "uFlip",
  "uGlass",
  "uWallHeight",
  "uTint",
  "uFins",
  "uShade",
  "uStyle",
  "uColor",
  "uHalfWidth",
  "uRaise",
  "uRange",
  "uReveal",
  "uFocus",
  "uTime",
  "uKind",
  "uCenter",
  "uRadius",
  "uAim",
] as const;

const HEAD = `#version 300 es
precision highp float;
`;

const SHADOW_OF = `
vec3 shadowOf(vec3 p) {
  return vec3(p.x - uSun.x / uSun.y * p.y, 0.0, p.z - uSun.z / uSun.y * p.y);
}`;

const INSTANCE = `
layout(location=${ATTRIBUTE.pose}) in vec4 iPose;
layout(location=${ATTRIBUTE.tintAndSize}) in vec4 iTintAndSize;
vec2 turned(vec2 v) {
  float cosine = iPose.z;
  float sine = iPose.w;
  return vec2(cosine * v.x - sine * v.y, sine * v.x + cosine * v.y);
}`;

export const SOLID_VS = (instanced: boolean) => `${HEAD}
layout(location=${ATTRIBUTE.position}) in vec3 aPos;
layout(location=${ATTRIBUTE.normal}) in vec3 aNor;
layout(location=${ATTRIBUTE.color}) in vec4 aCol;
${instanced ? INSTANCE : ""}
uniform mat4 uVP;
uniform float uHeightScale;
uniform vec3 uSun;
uniform float uShadow;
uniform float uFins;
out vec3 vNor;
out vec4 vCol;
out vec3 vPos;
out float vDepth;
${SHADOW_OF}
void main() {
  vec3 p = aPos;
  vec3 n = aNor;
  vec4 c = aCol;
  ${
    instanced
      ? `p *= iTintAndSize.w;
  p.xz = turned(p.xz) + iPose.xy;
  n.xz = turned(n.xz);
  bool isFin = uFins > 0.5 && c.a < 0.5;
  if (isFin) c = vec4(iTintAndSize.rgb, 1.0);`
      : ""
  }
  p.y *= uHeightScale;
  if (uShadow > 0.5) p = shadowOf(p);
  gl_Position = uVP * vec4(p, 1.0);
  vNor = n;
  vCol = c;
  vPos = p;
  vDepth = gl_Position.w;
}`;

export const SOLID_FS = `${HEAD}
in vec3 vNor;
in vec4 vCol;
in vec3 vPos;
in float vDepth;
uniform vec3 uSun;
uniform float uLit;
uniform float uFlip;
uniform float uGlass;
uniform vec4 uTint;
uniform vec3 uFog;
uniform vec2 uFogAt;
uniform float uHeightScale;
uniform float uWallHeight;
out vec4 outColor;
void main() {
  vec4 c = vCol;
  c.rgb = mix(c.rgb, uTint.rgb, uTint.a);
  if (uLit > 0.5) {
    vec3 n = normalize(vNor) * uFlip;
    float d = max(dot(n, uSun), 0.0);
    c.rgb *= 0.70 + 0.10 * (0.5 + 0.5 * n.y) + 0.24 * d;
    if (uGlass > 0.0) {
      const float WINDOW_WIDTH = 4.0;
      float along = dot(vPos.xz, vec2(-n.z, n.x)) / WINDOW_WIDTH;
      float pixel = fwidth(along);
      float mullion = 1.0 - smoothstep(0.0, max(pixel * 1.4, 0.07), 0.5 - abs(fract(along) - 0.5));
      float tooFine = smoothstep(0.12, 0.35, pixel);
      float h = clamp(vPos.y / (uWallHeight * uHeightScale), 0.0, 1.0);
      float pane = smoothstep(0.08, 0.14, h) * (1.0 - smoothstep(0.9, 0.96, h));
      c.rgb = mix(c.rgb, vec3(0.64, 0.77, 0.9), pane * 0.42 * uGlass);
      c.rgb = mix(c.rgb, vec3(0.97, 0.98, 1.0), mullion * pane * uGlass * (1.0 - tooFine));
    }
  }
  float fog = smoothstep(uFogAt.x, uFogAt.y, vDepth);
  c.rgb = mix(c.rgb, uFog, fog);
  outColor = c;
}`;

export const SHADOW_FS = `${HEAD}
uniform vec4 uShade;
uniform vec2 uFogAt;
in float vDepth;
out vec4 outColor;
void main() {
  outColor = vec4(uShade.rgb, uShade.a * (1.0 - smoothstep(uFogAt.x, uFogAt.y, vDepth)));
}`;

export const LINE_VS = `${HEAD}
layout(location=${LINE_ATTRIBUTE.position}) in vec3 aPos;
layout(location=${LINE_ATTRIBUTE.toSide}) in vec2 aToSide;
layout(location=${LINE_ATTRIBUTE.along}) in vec3 aAlong;
uniform mat4 uVP;
uniform float uHeightScale;
uniform float uHalfWidth;
uniform float uRaise;
uniform float uShadow;
uniform vec3 uSun;
out float vMeters;
out float vSide;
out float vDepth;
${SHADOW_OF}
void main() {
  vec3 p = aPos;
  p.y = p.y * uHeightScale + uRaise;
  if (uShadow > 0.5) p = shadowOf(p);
  float meters = aAlong.x;
  float side = aAlong.y;
  float cap = aAlong.z;
  vec2 ahead = vec2(aToSide.y, -aToSide.x) / max(length(aToSide), 1e-4) * side;
  p.xz += aToSide * uHalfWidth + ahead * cap * uHalfWidth;
  gl_Position = uVP * vec4(p, 1.0);
  vMeters = meters + cap * uHalfWidth;
  vSide = side;
  vDepth = gl_Position.w;
}`;

export const LINE_FS = `${HEAD}
in float vMeters;
in float vSide;
in float vDepth;
uniform vec4 uColor;
uniform int uStyle;
uniform float uHalfWidth;
uniform vec2 uRange;
uniform float uReveal;
uniform float uTime;
uniform vec2 uFocus;
uniform vec3 uFog;
uniform vec2 uFogAt;
out vec4 outColor;
void main() {
  if (vMeters > uReveal) discard;
  vec4 c = uColor;
  float across = abs(vSide);
  float pixel = fwidth(vSide);
  if (uStyle == ${LINE_STYLE.edge}) {
    c.rgb = mix(c.rgb, uFog, smoothstep(uFogAt.x, uFogAt.y, vDepth));
    outColor = c;
    return;
  }
  float pastEnds = max(max(uRange.x - vMeters, vMeters - uRange.y), 0.0) / uHalfWidth;
  float pastTip = uReveal < uRange.y ? max(vMeters - (uReveal - uHalfWidth), 0.0) / uHalfWidth : 0.0;
  float fromMiddle = length(vec2(max(pastEnds, pastTip), across));
  if (fromMiddle > 1.0) discard;
  float focus = uFocus.y > uFocus.x ? smoothstep(uFocus.x - 1.0, uFocus.x, vMeters) * (1.0 - smoothstep(uFocus.y, uFocus.y + 1.0, vMeters)) : 1.0;
  if (uStyle == ${LINE_STYLE.glow}) {
    float g = 1.0 - fromMiddle;
    outColor = vec4(c.rgb, c.a * g * g * mix(0.35, 1.0, focus));
    return;
  }
  float along = vMeters / uHalfWidth;
  vec3 white = vec3(1.0);
  float edge = smoothstep(0.78 - pixel, 0.78 + pixel, max(fromMiddle, across));
  c.rgb = mix(c.rgb, white, 0.55 * (1.0 - focus));
  if (uStyle == ${LINE_STYLE.route}) {
    float period = 5.4;
    float a = mod(along - uTime * 3.6 + across * 0.95, period);
    float fa = fwidth(along) + fwidth(across) * 0.95;
    float arrow = smoothstep(0.0, fa, a) * (1.0 - smoothstep(0.42, 0.42 + fa, a)) * (1.0 - smoothstep(0.48, 0.48 + pixel * 1.5, across));
    c.rgb = mix(c.rgb, white, arrow * mix(0.4, 0.95, focus));
    c.rgb = mix(c.rgb, white, edge);
  } else if (uStyle == ${LINE_STYLE.dashes}) {
    float period = 4.4;
    float m = mod(along - uTime * 1.6, period);
    float d = length(vec2(max(abs(m - period * 0.5) - 1.0, 0.0), across * 0.8));
    float fd = max(fwidth(along), 0.02);
    if (d > 0.8 + fd) discard;
    c.rgb = mix(c.rgb, white, smoothstep(0.52 - fd, 0.52 + fd, d));
    c.a *= 1.0 - smoothstep(0.8 - fd, 0.8 + fd, d);
  } else {
    float period = 2.6;
    float m = mod(along - uTime * 1.2, period);
    float d = length(vec2(m - period * 0.5, across));
    float fd = max(fwidth(along), 0.02);
    if (d > 0.95 + fd) discard;
    c.rgb = mix(c.rgb, white, smoothstep(0.62 - fd, 0.62 + fd, d));
    c.a *= 1.0 - smoothstep(0.95 - fd, 0.95 + fd, d);
  }
  outColor = c;
}`;

export const DISC_VS = `${HEAD}
layout(location=${ATTRIBUTE.position}) in vec2 aAt;
uniform mat4 uVP;
uniform vec3 uCenter;
uniform float uRadius;
out vec2 vAt;
void main() {
  vAt = aAt;
  gl_Position = uVP * vec4(uCenter.x + aAt.x * uRadius, uCenter.y, uCenter.z + aAt.y * uRadius, 1.0);
}`;

export const DISC_FS = `${HEAD}
in vec2 vAt;
uniform vec3 uColor;
uniform int uKind;
uniform float uTime;
uniform vec2 uAim;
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
  if (uKind == ${DISC_KIND.you}) {
    float beat = fract(uTime * 0.45);
    float pulses = step(0.001, uTime);
    a = (1.0 - beat) * 0.34 * (1.0 - smoothstep(beat * 0.95 + 0.03, beat * 0.95 + 0.05, r)) * pulses;
    a = max(a, 0.16 * (1.0 - smoothstep(0.38, 0.42, r)));
    bool hasAim = dot(uAim, uAim) > 0.5;
    if (hasAim) {
      float d = dot(normalize(vAt + 1e-5), uAim);
      a = max(a, 0.5 * smoothstep(0.80, 0.97, d) * (1.0 - smoothstep(0.1, 1.0, r)));
    }
    float w = ring(r, 0.34, 0.05);
    float line = ring(r, 0.34, 0.028);
    c = mix(c, vec3(1.0), w * (1.0 - line));
    a = max(a, w);
  } else if (uKind == ${DISC_KIND.somewhere}) {
    const float TURNS_PER_RADIAN = 0.15915494;
    const float DASHES = 20.0;
    float dashes = atan(vAt.y, vAt.x) * TURNS_PER_RADIAN * DASHES;
    float dash = smoothstep(0.18, 0.24, abs(fract(dashes) - 0.5));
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
  outColor = vec4(c, a);
}`;
