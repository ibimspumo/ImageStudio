/** GLSL ES 3.00 sources of the depth stage: one fullscreen triangle, one fragment program for every look. */

export const DEPTH_VIEWS = ['parallax', 'light', 'focus', 'depth', 'decoded', 'normals'] as const
export type DepthView = (typeof DEPTH_VIEWS)[number]

/** Height of the nearest surface above the farthest one in the lit scene, in picture heights. */
export const RELIEF = 0.3

export const DEPTH_VERTEX_SHADER = `#version 300 es
out vec2 vUv;
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  // Texture row 0 is the top of the picture.
  vUv = vec2(corner.x, 1.0 - corner.y);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`

export const DEPTH_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uColor;
// R: nearness (1 = nearest surface of the scene, 0 = farthest), G: sky.
uniform sampler2D uDepth;
uniform sampler2D uNormals;
uniform sampler2D uRawDepth;

uniform int uView;
uniform float uAspect;
uniform vec2 uOutputSize;
uniform vec2 uDepthTexel;
// Distance from a silhouette at which the picture shows one surface only:
// edge pixels of a picture are a blend of both sides.
uniform vec2 uGuardTexel;

uniform vec2 uShift;
uniform float uZoom;

uniform vec3 uLight;
uniform vec3 uLightColor;
uniform float uAmbient;
uniform vec2 uNormalSign;

uniform float uFocus;
uniform float uBlurPx;
uniform float uBaseLod;
uniform float uTapLod;
uniform int uTaps;

const float PIVOT = 0.5;
const int PARALLAX_STEPS = 32;
const float SILHOUETTE = 0.06;

const float RELIEF = ${RELIEF.toFixed(3)};
const int SHADOW_STEPS = 40;
const float SHADOW_BIAS = 0.012;
const float SHADOW_SHARPNESS = 9.0;
const float LIGHT_POWER = 2.6;
const float LIGHT_FALLOFF = 5.0;
const float GLOSS = 56.0;
const float SPECULAR = 0.3;

const float GOLDEN_ANGLE = 2.39996323;
const float FOCUS_BAND = 0.015;

// Explicit level: these lookups also run inside loops that end early, where
// the implicit one is undefined.
float nearAt(vec2 uv) { return textureLod(uDepth, uv, 0.0).r; }

vec3 toLinear(vec3 color) { return pow(max(color, vec3(0.0)), vec3(2.2)); }
vec3 toDisplay(vec3 color) { return pow(max(color, vec3(0.0)), vec3(1.0 / 2.2)); }

// ---------------------------------------------------------------- parallax
// A pixel of nearness n is shown at  source + uShift * (n - PIVOT).  The ray
// below walks from the nearest plane to the farthest and returns the source
// position it meets first, so near things cover far ones.
vec2 parallaxSource(vec2 uv) {
  vec2 base = (uv - 0.5) * uZoom + 0.5;
  if (dot(uShift, uShift) < 1e-12) return base;

  vec2 stride = uShift / float(PARALLAX_STEPS);
  float heightPrev = 1.0;
  vec2 uvPrev = base - uShift * (1.0 - PIVOT);
  float nearPrev = nearAt(uvPrev);
  if (nearPrev >= heightPrev) return uvPrev;

  for (int i = 1; i <= PARALLAX_STEPS; i++) {
    float height = 1.0 - float(i) / float(PARALLAX_STEPS);
    vec2 uvHere = uvPrev + stride;
    float nearHere = nearAt(uvHere);
    if (nearHere >= height) {
      // Look back at least three depth texels: a short stride would see only a
      // slice of a silhouette and mistake it for a slope.
      float reach = max(1.0, 3.0 / max(length(stride / uDepthTexel), 1e-4));
      vec2 uvBack = uvHere - stride * reach;
      float heightBack = height + reach / float(PARALLAX_STEPS);
      float nearBack = nearAt(uvBack);

      if (nearHere - nearBack > SILHOUETTE) {
        float middle = 0.5 * (nearBack + nearHere);
        float low = 0.0;
        float high = 1.0;
        for (int k = 0; k < 6; k++) {
          float probe = 0.5 * (low + high);
          if (nearAt(mix(uvBack, uvHere, probe)) > middle) high = probe; else low = probe;
        }
        vec2 span = uvHere - uvBack;
        // One guard texel, as a share of the span and as a step along it.
        float guard = 1.0 / max(length(span / uGuardTexel), 1e-4);
        vec2 away = normalize(span / uGuardTexel) * uGuardTexel;
        float heightAtEdge = mix(heightBack, height, low);
        float drop = heightBack - height;

        // The ray lands on the far surface before it reaches the silhouette.
        // Staying a texel away keeps the near object's colour out of it.
        if (nearBack >= heightAtEdge) {
          return mix(uvBack, uvHere, clamp((heightBack - nearBack) / drop, 0.0, max(low - guard, 0.0)));
        }
        // It passes the silhouette above the near surface and lands on its front.
        if (nearHere < heightAtEdge) {
          return mix(uvBack, uvHere, clamp((heightBack - nearHere) / drop, min(high + guard, 1.0), 1.0));
        }
        // It runs into the side of the near surface: nothing of the picture
        // shows what is there. Mirror the far side at the silhouette instead of
        // smearing the near object across the gap.
        vec2 edge = mix(uvBack, uvHere, low);
        vec2 hidden = base - uShift * (nearBack - PIVOT);
        return edge - (hidden - edge) - away;
      }

      float above = heightPrev - nearPrev;
      float below = nearHere - height;
      return mix(uvPrev, uvHere, above / max(above + below, 1e-5));
    }
    heightPrev = height;
    uvPrev = uvHere;
    nearPrev = nearHere;
  }
  return uvPrev;
}

vec4 parallaxLook() {
  vec2 source = parallaxSource(vUv);
  // The lookup jumps at silhouettes; the picture's own gradients keep the mip level steady there.
  return textureGrad(uColor, source, dFdx(vUv) * uZoom, dFdy(vUv) * uZoom);
}

// ------------------------------------------------------------------- light
// Scene space: x to the right, y up, z towards the viewer, in picture heights.
vec3 scenePoint(vec2 uv, float nearness) {
  return vec3((uv.x - 0.5) * uAspect, 0.5 - uv.y, nearness * RELIEF);
}

float gradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

float shadowTowards(vec3 point, vec3 light) {
  vec3 ray = light - point;
  float rayLength = length(ray);
  float jitter = gradientNoise(gl_FragCoord.xy);
  float lit = 1.0;
  for (int i = 0; i < SHADOW_STEPS; i++) {
    float along = (float(i) + jitter) / float(SHADOW_STEPS);
    // Squared spacing puts most samples next to the surface, where contact shadows form.
    along *= along;
    vec3 position = point + ray * along;
    vec2 uv = vec2(position.x / uAspect + 0.5, 0.5 - position.y);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float clearance = position.z - nearAt(uv) * RELIEF + SHADOW_BIAS;
    lit = min(lit, SHADOW_SHARPNESS * clearance / max(along * rayLength, 1e-4));
    if (lit <= 0.0) break;
  }
  return smoothstep(0.0, 1.0, lit);
}

vec4 lightLook() {
  vec4 picture = texture(uColor, vUv);
  vec2 depth = texture(uDepth, vUv).rg;
  vec3 normal = texture(uNormals, vUv).rgb * 2.0 - 1.0;
  normal.xy *= uNormalSign;
  normal = normalize(normal + vec3(0.0, 0.0, 1e-4));

  vec3 point = scenePoint(vUv, depth.r);
  vec3 light = vec3((uLight.x - 0.5) * uAspect, 0.5 - uLight.y, uLight.z);
  vec3 toLight = light - point;
  float distanceToLight = length(toLight);
  vec3 direction = toLight / max(distanceToLight, 1e-4);

  float facing = dot(normal, direction);
  float diffuse = max(facing, 0.0);
  vec3 halfway = normalize(direction + vec3(0.0, 0.0, 1.0));
  float highlight = pow(max(dot(normal, halfway), 0.0), GLOSS) * step(0.0, facing);

  float reach = 1.0 / (1.0 + LIGHT_FALLOFF * distanceToLight * distanceToLight);
  // The sky has no surface to light.
  float received = reach * (1.0 - depth.g);
  if (received * diffuse > 0.0) received *= shadowTowards(point, light);

  vec3 albedo = toLinear(picture.rgb);
  float sheen = SPECULAR * (0.35 + 0.65 * dot(albedo, vec3(0.2126, 0.7152, 0.0722)));
  vec3 ambient = albedo * uAmbient;
  vec3 added = uLightColor * (albedo * (LIGHT_POWER * diffuse * received) + highlight * sheen * received);
  // The added light rolls off into the headroom above the ambient picture
  // instead of clipping; without added light the picture stays untouched.
  vec3 headroom = max(1.0 - ambient, vec3(1e-3));
  vec3 lit = toDisplay(ambient + headroom * tanh(added / headroom));
  // Half a step of noise hides the 8-bit bands of the slow falloff in dark scenes.
  lit += (gradientNoise(gl_FragCoord.yx + 31.0) - 0.5) / 255.0;
  return vec4(lit, picture.a);
}

// ------------------------------------------------------------------- focus
// Mip level for a blur of the given radius in output pixels. uBaseLod maps
// output pixels to texels of the picture and is negative when it is enlarged.
float blurLod(float radius) {
  return max(uBaseLod + min(uTapLod, max(log2(max(radius, 1.0)) - 1.0, 0.0)), 0.0);
}

float blurRadius(float nearness) {
  return uBlurPx * clamp((abs(nearness - uFocus) - FOCUS_BAND) * 1.7, 0.0, 1.0);
}

vec4 linearPremultiplied(vec2 uv, float lod) {
  vec4 color = textureLod(uColor, uv, lod);
  return vec4(toLinear(color.rgb) * color.a, color.a);
}

vec4 focusLook() {
  float nearHere = nearAt(vUv);
  float radiusHere = blurRadius(nearHere);
  vec4 sum = linearPremultiplied(vUv, blurLod(radiusHere));
  float count = 1.0;
  if (uBlurPx >= 0.5) {
    for (int i = 0; i < uTaps; i++) {
      float radius = sqrt((float(i) + 0.5) / float(uTaps)) * uBlurPx;
      float angle = float(i) * GOLDEN_ANGLE;
      vec2 uv = vUv + vec2(cos(angle), sin(angle)) * radius / uOutputSize;
      float nearThere = nearAt(uv);
      float radiusThere = blurRadius(nearThere);
      // What lies behind this pixel cannot spread over it further than this pixel is blurred itself.
      if (nearThere < nearHere) radiusThere = min(radiusThere, radiusHere * 2.0);
      float covers = smoothstep(radius - 0.5, radius + 0.5, radiusThere);
      sum += mix(sum / count, linearPremultiplied(uv, blurLod(radiusThere)), covers);
      count += 1.0;
    }
  }
  vec4 average = sum / count;
  return vec4(toDisplay(average.rgb / max(average.a, 1e-4)), average.a);
}

void main() {
  vec4 look;
  if (uView == 0) look = parallaxLook();
  else if (uView == 1) look = lightLook();
  else if (uView == 2) look = focusLook();
  else if (uView == 3) look = vec4(texture(uRawDepth, vUv).rgb, 1.0);
  else if (uView == 4) {
    vec2 depth = texture(uDepth, vUv).rg;
    look = vec4(vec3(depth.r * (1.0 - depth.g)), 1.0);
  }
  else look = vec4(texture(uNormals, vUv).rgb, 1.0);
  outColor = vec4(look.rgb * look.a, look.a);
}
`
