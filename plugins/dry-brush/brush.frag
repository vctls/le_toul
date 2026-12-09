uniform float u_height;     // the median height of the rows' ink, in script units
uniform float u_raggedness;
uniform float u_dryness;
uniform float u_bristle;    // the width of a bristle, in script units
uniform float u_outline;    // the outline's width, in script units
uniform vec2 u_shadow;      // the shadow's offset, in script units

const float PI = 3.14159265;

// The direction of the stroke at a lattice point is found from the cells within this many
// lattice steps of it.
const int REACH = 2;
const int SIDE = 2 * REACH + 2;
const int CELLS = SIDE - 1;

// The Gaussian weights of the cells at 1.5 and 0.5 lattice steps on each side of a lattice point.
const float WEIGHTS[4] = float[4](0.6065, 0.9460, 0.9460, 0.6065);
const float WEIGHT_SUM = 3.105;

// The lattices' spacings, as shares of the rows' height.
// The fine lattice follows the curves, and the coarse one sees past the end of a stroke.
const float FINE = 0.06;
const float COARSE = 0.12;

// The streaks are drawn in this many fixed directions and blended,
// because noise turned to each pixel's own direction would shear between neighbors.
const float BINS = 12.0;

// The furthest that a bristle runs past or stops short of the end of a stroke, as a share of the
// rows' height. It stays within the coarse lattice's reach, since pixels beyond that return early.
const float MAX_OVERHANG = 0.2;

// The deepest that a sliver cuts into the side of the fill, as a share of the rows' height.
const float FRAY = 0.03;

// The fine lattice's blur, as the scale of a logistic curve and a share of the rows' height.
const float BLUR = 0.054;

uint hash(vec2 cell) {
  uvec2 q = uvec2(ivec2(cell) + 32768);
  uint h = q.x * 0x9E3779B1u ^ q.y * 0x85EBCA77u;
  h = (h ^ (h >> 15)) * 0x2C1B3C6Du;
  h = (h ^ (h >> 12)) * 0x297A2D39u;
  return h ^ (h >> 15);
}

vec2 gradient(vec2 cell) {
  float angle = float(hash(cell)) * (2.0 * PI / 4294967296.0);
  return vec2(cos(angle), sin(angle));
}

/**
 * Get gradient noise at p, from about -1 to 1.
 */
float perlin(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = p - cell;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(gradient(cell), f);
  float b = dot(gradient(cell + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(gradient(cell + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float d = dot(gradient(cell + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return 1.4 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/**
 * Get noise stretched along the direction of a bin.
 * The scale's x is along the bin's direction, and its y across it.
 */
float streaksInBin(vec2 p, float bin, vec2 scale, float seed) {
  float angle = bin * PI / BINS;
  vec2 along = vec2(cos(angle), sin(angle));
  vec2 q = vec2(dot(p, along), dot(p, vec2(-along.y, along.x))) / scale;
  return perlin(q + seed + 17.0 * bin);
}

/**
 * Get noise stretched along a stroke whose direction is `bin`, from 0 to BINS.
 */
float streaks(vec2 p, float bin, vec2 scale, float seed) {
  float first = floor(bin);
  float w = bin - first;
  float a = streaksInBin(p, first, scale, seed);
  float b = streaksInBin(p, mod(first + 1.0, BINS), scale, seed);
  // Two independent noises blended halfway are fainter, so the blend is scaled back up.
  return mix(a, b, w) / sqrt(w * w + (1.0 - w) * (1.0 - w));
}

vec4 inkAt(vec2 p) {
  return textureLod(u_input, vec2(p.x, u_canvas.y - p.y) / u_canvas, 0.0);
}

float antialiasedStep(float x) {
  return clamp(x / max(fwidth(x), 1e-4) + 0.5, 0.0, 1.0);
}

/**
 * Compute the structure tensor and the share of ink around p, from samples on a lattice.
 * The lattice is fixed to the canvas, and the 4 lattice points around p are blended,
 * because samples that moved with p would make the direction speckle.
 */
vec4 structureAt(vec2 p, float spacing) {
  vec2 lattice = p / spacing;
  vec2 base = floor(lattice) - float(REACH);
  float samples[SIDE * SIDE];
  for (int y = 0; y < SIDE; y++) {
    for (int x = 0; x < SIDE; x++) {
      samples[y * SIDE + x] = inkAt((base + vec2(x, y)) * spacing).a;
    }
  }
  vec4 cells[CELLS * CELLS];
  for (int y = 0; y < CELLS; y++) {
    for (int x = 0; x < CELLS; x++) {
      float a = samples[y * SIDE + x];
      float b = samples[y * SIDE + x + 1];
      float c = samples[(y + 1) * SIDE + x];
      float d = samples[(y + 1) * SIDE + x + 1];
      vec2 g = vec2(b + d - a - c, c + d - a - b);
      cells[y * CELLS + x] = vec4(g.x * g.x, g.y * g.y, g.x * g.y, (a + b + c + d) / 4.0);
    }
  }
  // A lattice point only weighs the cells within REACH of it, so that it gets the same tensor
  // from whichever pixel computes it.
  vec4 corners[4];
  for (int corner = 0; corner < 4; corner++) {
    ivec2 at = ivec2(corner & 1, corner >> 1);
    vec4 sum = vec4(0.0);
    for (int y = 0; y < 2 * REACH; y++) {
      for (int x = 0; x < 2 * REACH; x++) {
        sum += WEIGHTS[x] * WEIGHTS[y] * cells[(at.y + y) * CELLS + at.x + x];
      }
    }
    corners[corner] = sum / (WEIGHT_SUM * WEIGHT_SUM);
  }
  vec2 f = fract(lattice);
  return mix(mix(corners[0], corners[1], f.x), mix(corners[2], corners[3], f.x), f.y);
}

/**
 * Get the direction of the stroke, from 0 to PI, from a structure tensor.
 */
float strokeDirection(vec3 tensor) {
  // Where no edge is near enough to give a direction, the stroke is taken as vertical.
  tensor.x += 0.05;
  // The stroke runs across the strongest gradient.
  float direction = 0.5 * atan(2.0 * tensor.z, tensor.x - tensor.y) + 0.5 * PI;
  return direction >= PI ? direction - PI : direction;
}

void main() {
  vec2 p = scriptPosition();
  vec4 ink = inkAt(p);

  vec4 coarse = structureAt(p, COARSE * u_height);
  if (coarse.w == 0.0) {
    fragColor = ink;
    return;
  }
  vec4 fine = structureAt(p, FINE * u_height);
  float direction = strokeDirection(fine.xyz);
  float bin = direction / PI * BINS;
  float cover = fine.w;

  // Each bristle ends a little before or after the end of the stroke.
  // Most bristles end close to the stroke's end, and a few go much further.
  float endDirection = strokeDirection(coarse.xyz);
  float endBin = endDirection / PI * BINS;
  float extent = clamp(
    1.3 * streaks(p, endBin, vec2(0.5 * u_height, 2.5 * u_bristle), 3.1) +
      0.7 * streaks(p, endBin, vec2(0.3 * u_height, u_bristle), 4.7),
    -1.0,
    1.0
  );
  float overhang = min(0.3 * u_raggedness * extent * extent, MAX_OVERHANG) * u_height;
  vec2 along = vec2(cos(endDirection), sin(endDirection));
  // The fill ends before the outline and the shadow, so the end is looked for that much further.
  float reach = overhang + u_outline + length(u_shadow);
  vec4 ahead = inkAt(p + reach * along);
  vec4 behind = inkAt(p - reach * along);
  // Only near the end of a stroke is there ink on one side and none on the other.
  // Ink on both sides is a counter or a gap between strokes.
  // No ink on either side is beside a stroke.
  float oneSided = abs(ahead.a - behind.a);
  // A bristle that runs long moves the end out, with its outline.
  // A bristle that stops short moves the end in.
  vec2 toEnd = ahead.a < behind.a ? along : -along;
  vec4 moved = inkAt(p + (extent > 0.0 ? -overhang : overhang) * toEnd);
  vec4 stroke = mix(ink, moved, oneSided);

  // The sides fray into thin slivers along the stroke. A sliver removes the fill within `depth` of
  // the fill's edge, and the outline and the shadow in front of the fill.
  float hairs = streaks(p, bin, vec2(0.12 * u_height, 1.5 * u_bristle), 7.3);
  float depth =
    FRAY * u_height * sin(clamp(2.0 * PI * (u_raggedness * hairs - 0.27), 0.0, 0.5 * PI));
  float pixel = u_canvas.y / u_resolution.y;
  if (depth > 0.0 && ink.a > 0.0) {
    float radius = FRAY * u_height + u_outline;
    vec2 inward = vec2(0.0);
    for (int i = 0; i < 8; i++) {
      vec2 toward = vec2(cos(float(i) * PI / 4.0), sin(float(i) * PI / 4.0));
      inward += inkAt(p + radius * toward).a * toward;
    }
    // Ink all around means that no edge is within reach.
    if (length(inward) > 0.1) {
      vec2 outward = -normalize(inward);
      float front = u_outline + max(0.0, dot(outward, u_shadow));
      float beyond = inkAt(p + (depth + front) * outward).a;
      stroke *= mix(1.0, beyond, ink.a * min(depth / pixel, 1.0));
    }
  }

  // The brush runs dry in patches, mostly near the edges of the fill, and leaves gaps along the
  // stroke. The outline makes the coverage reach further out than the fill.
  float fillCover = cover / (cover + (1.0 - cover) * exp(u_outline / (BLUR * u_height)));
  float edge = 1.0 - abs(2.0 * fillCover - 1.0);
  float load = 0.5 + 0.5 * perlin(p / (0.6 * u_height) + 5.0);
  float dry = streaks(p, bin, vec2(0.5 * u_height, 2.0 * u_bristle), 11.0);
  float threshold = 1.0 - 1.4 * u_dryness * (0.3 + 0.7 * load) * (0.3 + 0.7 * edge);
  stroke *= 1.0 - antialiasedStep(dry - threshold);

  fragColor = stroke;
}
