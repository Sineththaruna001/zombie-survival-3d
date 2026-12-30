/** Shader code that paints the ground. Distances are in metres, with the crossroads at 0. */

const NOISE = /* glsl */ `
  float hash(vec2 cell) {
    uvec2 q = uvec2(ivec2(cell)) * uvec2(1597334673u, 3812015801u);
    uint n = (q.x ^ q.y) * 1597334673u;
    n = (n ^ (n >> 15u)) * 2246822519u;
    return float(n ^ (n >> 13u)) / 4294967295.0;
  }
  vec2 hash2(vec2 cell) { return vec2(hash(cell), hash(cell + vec2(57.0, 113.0))); }
`;

/** Fine grain that repeats without seams. Red: asphalt. Green: grass. Blue: soft clouds. */
export const DETAIL_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  ${NOISE}
  float tiled(vec2 p, float period) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    vec2 a = mod(i, period);
    vec2 b = mod(i + 1.0, period);
    return mix(mix(hash(a), hash(vec2(b.x, a.y)), f.x), mix(hash(vec2(a.x, b.y)), hash(b), f.x), f.y);
  }
  float clouds(vec2 p, float period) {
    float sum = 0.0;
    float weight = 0.5;
    for (int i = 0; i < 5; i++) {
      sum += weight * tiled(p * period + float(i) * 17.0, period);
      period *= 2.0;
      weight *= 0.5;
    }
    return sum / 0.97;
  }
  void main() {
    // Pebbles in the asphalt.
    float nearest = 1.0;
    vec2 p = vUv * 96.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
      vec2 cell = floor(p) + vec2(x, y);
      nearest = min(nearest, length(cell + hash2(mod(cell, 96.0)) - p));
    }
    float pebble = (1.0 - smoothstep(0.1, 0.65, nearest)) * 0.6 + tiled(vUv * 256.0, 256.0) * 0.4;
    // Blades lie in different directions from place to place.
    float turn = tiled(vUv * 12.0, 12.0);
    float blades = mix(tiled(vUv * vec2(210.0, 42.0), 210.0), tiled(vUv * vec2(42.0, 210.0) + 9.0, 210.0), smoothstep(0.35, 0.65, turn));
    gl_FragColor = vec4(pebble, blades * 0.65 + clouds(vUv, 24.0) * 0.35, clouds(vUv, 4.0), 1.0);
  }
`;

export const FULLSCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** Paints the whole street once. The alpha channel says how wet each point is. */
export const STREET_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  uniform vec2 size;
  uniform vec2 arena;
  /** Distance between parallel roads. */
  uniform vec2 roadGap;
  /** Center and half size of each car. */
  uniform vec4 cars[CARS];
  ${NOISE}
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
  }
  float fbm(vec2 p) {
    float sum = 0.0;
    float weight = 0.5;
    for (int i = 0; i < 5; i++) {
      sum += weight * noise(p);
      p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3;
      weight *= 0.5;
    }
    return sum / 0.97;
  }
  /** Distance to the nearest border between random cells. */
  float cracks(vec2 p) {
    vec2 cell = floor(p);
    vec2 to = vec2(8.0);
    float best = 8.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
      vec2 at = cell + vec2(x, y);
      vec2 d = at + hash2(at) - p;
      if (dot(d, d) < best) { best = dot(d, d); to = d; }
    }
    float edge = 8.0;
    for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
      vec2 at = cell + vec2(x, y);
      vec2 d = at + hash2(at) - p;
      if (dot(d - to, d - to) > 1e-4) edge = min(edge, dot(0.5 * (to + d), normalize(d - to)));
    }
    return edge;
  }
  float box(vec2 p, vec2 halfSize) {
    vec2 d = abs(p) - halfSize;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }
  /** 1 inside a shape, given its distance. */
  float fill(float d) { return clamp(0.5 - d / 0.03, 0.0, 1.0); }
  mat2 turn(float a) { return mat2(cos(a), -sin(a), sin(a), cos(a)); }

  void main() {
    vec2 p = (vUv - 0.5) * size;
    // Every block has a crossroads in its middle.
    vec2 block = floor(p / roadGap + 0.5);
    vec2 c = p - block * roadGap;
    vec2 a = abs(c);
    float broad = fbm(p * 0.21 + 3.0);
    float medium = fbm(p * 0.9 + 41.0);
    float fine = fbm(p * 5.0);
    float grain = noise(p * 19.0);
    float wet = 0.0;

    // Road, then a sidewalk with rounded corners, then grass.
    vec2 q = a - ROAD_HALF;
    float curb = (q.x < 1.5 && q.y < 1.5) ? 1.5 - length(1.5 - q) : min(q.x, q.y);
    bool northSouth = a.x < a.y;
    float along = northSouth ? c.y : c.x;
    float across = northSouth ? c.x : c.y;
    float far = abs(along);

    // ---- Asphalt
    vec3 road = vec3(0.232, 0.245, 0.262) * (0.86 + 0.3 * medium) * (0.92 + 0.16 * fine);
    // Tires polished two tracks in each lane.
    float tracks = exp(-pow((abs(abs(across) - 1.4) - 0.72) / 0.22, 2.0));
    road *= 1.0 + 0.09 * tracks * smoothstep(2.0, 4.0, far);
    // Repaired squares with a tar edge.
    float slot = floor(along / 4.5);
    float side = across > 0.0 ? 1.0 : 0.0;
    vec2 pick = hash2(vec2(slot * 2.0 + side, northSouth ? 5.0 : 71.0) + block * 91.0);
    if (pick.x < 0.3 && far > 7.5) {
      vec2 middle = vec2(side > 0.5 ? 1.35 : -1.35, (slot + 0.5) * 4.5 + (pick.y - 0.5));
      float d = box(vec2(across, along) - middle, vec2(0.75 + 0.4 * pick.y, 0.7 + 1.0 * pick.y)) + (noise(p * 6.0) - 0.5) * 0.05;
      road = mix(road, vec3(0.18, 0.187, 0.198) * (0.88 + 0.24 * fine), fill(d));
      road = mix(road, vec3(0.105), fill(abs(d) - 0.035) * 0.8);
    }

    // Worn paint: center dashes, edge lines, stop lines and crossings.
    float chips = smoothstep(0.38, 0.56, fine * 0.55 + medium * 0.45 + 0.05);
    float dash = box(vec2(across, mod(far + 1.0, 3.0) - 1.5 + 0.5), vec2(0.075, 0.65));
    float yellow = far > 8.6 ? fill(dash) : 0.0;
    float white = far > 7.6 ? fill(abs(abs(across) - 2.5) - 0.05) * 0.7 : 0.0;
    white = max(white, fill(box(vec2(across * sign(along) - 1.25, far - 7.3), vec2(1.15, 0.16))));
    float bars = abs(mod(across + 0.35, 0.7) - 0.35) - 0.17;
    white = max(white, fill(max(max(bars, abs(far - 5.9) - 0.85), abs(across) - 2.45)));
    road = mix(road, vec3(0.6, 0.5, 0.25), yellow * chips * 0.8);
    road = mix(road, vec3(0.56, 0.57, 0.55), white * chips * 0.72);

    // Skid marks swerve across the crossroads.
    float skid = 0.0;
    for (int i = 0; i < 4; i++) {
      float k = float(i);
      vec2 o = p - vec2(k < 2.0 ? 9.0 : -13.0, mod(k, 2.0) < 1.0 ? 10.5 : -9.0);
      float r = length(o) - (k < 2.0 ? 11.8 : 10.2);
      float angle = atan(o.y, o.x) * (3.0 + k) + k * 2.0;
      skid = max(skid, fill(abs(abs(r) - 0.72) - 0.1) * smoothstep(0.1, 0.8, sin(angle)));
    }
    road *= 1.0 - 0.5 * skid * (0.6 + 0.4 * fine);

    // Oil that dripped from standing cars.
    vec2 oilCell = floor(p / 3.2);
    vec2 oilAt = (oilCell + 0.3 + 0.4 * hash2(oilCell + 9.0)) * 3.2;
    float oil = hash(oilCell + 31.0) < 0.3 ? smoothstep(0.62, 0.1, length(p - oilAt) + (medium - 0.5) * 0.9) : 0.0;
    road *= 1.0 - 0.45 * oil;

    // Long cracks, and crumbled areas with many small ones.
    vec2 bent = p + (vec2(noise(p * 2.2), noise(p * 2.2 + 50.0)) - 0.5) * 0.55;
    float open = smoothstep(0.42, 0.62, fbm(p * 0.3 + 77.0));
    float longCrack = 1.0 - smoothstep(0.004, 0.022, cracks(bent * 0.34) - 0.004 * fine);
    float smallCrack = (1.0 - smoothstep(0.02, 0.07, cracks(bent * 2.1))) * smoothstep(0.58, 0.68, fbm(p * 0.42 + 13.0));
    float crack = max(longCrack * open, smallCrack * 0.8);
    road = mix(road, vec3(0.085, 0.085, 0.08), crack * 0.85);
    // Weeds in the widest cracks.
    float weeds = longCrack * open * smoothstep(0.55, 0.7, fbm(p * 1.3 + 5.0));
    road = mix(road, vec3(0.2, 0.25, 0.12), weeds * 0.8);

    // Dirt collects along the curb.
    road = mix(road, vec3(0.19, 0.175, 0.145), smoothstep(-0.75, 0.0, curb) * (0.35 + 0.5 * medium));

    // Covers of the sewer, and drains beside the curb.
    vec2 holes[4] = vec2[4](vec2(1.3, -11.4), vec2(-1.2, 14.6), vec2(16.2, 1.2), vec2(-21.0, -1.3));
    for (int i = 0; i < 4; i++) {
      vec2 o = p - holes[i];
      float d = length(o);
      if (d > 0.5) continue;
      float studs = step(0.5, fract(o.x * 9.0)) * step(0.5, fract(o.y * 9.0));
      vec3 iron = vec3(0.2, 0.19, 0.18) + studs * 0.09 * step(d, 0.29) + 0.05 * fine;
      road = mix(road, iron, fill(d - 0.38));
      road = mix(road, vec3(0.07), fill(abs(d - 0.38) - 0.02) * 0.9 + fill(abs(d - 0.31) - 0.008) * 0.5);
    }
    vec2 drain = vec2(abs(across) - 2.5, abs(mod(along + 4.0, 17.0) - 8.5));
    float grate = far > 6.0 ? box(drain, vec2(0.17, 0.36)) : 1.0;
    road = mix(road, mix(vec3(0.24, 0.235, 0.225), vec3(0.03), step(0.45, fract(along * 9.0)) * step(abs(drain.x), 0.13)), fill(grate));

    // ---- Concrete slabs
    vec2 grid = p / 1.15 + 0.5;
    vec2 slab = floor(grid);
    vec2 inSlab = abs(fract(grid) - 0.5);
    float tone = hash(slab + 200.0);
    vec3 paving = vec3(0.375, 0.378, 0.362) * (0.8 + 0.22 * tone) * (0.82 + 0.36 * medium) * (0.93 + 0.14 * fine);
    float joint = smoothstep(0.468, 0.49, max(inSlab.x, inSlab.y) + (grain - 0.5) * 0.012);
    float slabCrack = tone > 0.7 ? 1.0 - smoothstep(0.01, 0.045, cracks(bent * 1.1 + 40.0)) : 0.0;
    paving = mix(paving, vec3(0.13, 0.13, 0.115), max(joint * 0.8, slabCrack * 0.75));
    paving = mix(paving, vec3(0.2, 0.26, 0.13), joint * smoothstep(0.5, 0.62, fbm(p * 0.8 + 21.0)) * 0.8);
    paving = mix(paving, vec3(0.235, 0.2, 0.15), smoothstep(0.52, 0.75, medium * 0.6 + broad * 0.4 + (fine - 0.5) * 0.3) * 0.65);
    // The curb stone, and its shadow on the road.
    float stones = smoothstep(0.96, 0.985, abs(fract(along / 1.4) - 0.5) * 2.0);
    vec3 curbStone = vec3(0.45, 0.45, 0.43) * (0.82 + 0.3 * fine) * (1.0 - 0.5 * stones);
    paving = mix(paving, curbStone, 1.0 - smoothstep(0.17, 0.19, curb));
    paving = mix(paving, vec3(0.2), fill(abs(curb - 0.19) - 0.012) * 0.7);

    // ---- Grass and soil
    float dry = smoothstep(0.35, 0.68, fbm(p * 0.33 + 90.0) + (fine - 0.5) * 0.35);
    vec3 grass = mix(vec3(0.165, 0.245, 0.135), vec3(0.325, 0.31, 0.175), dry * 0.8) * (0.72 + 0.56 * fbm(p * 2.6 + 11.0)) * (0.85 + 0.3 * grain);
    vec3 soil = vec3(0.255, 0.21, 0.155) * (0.74 + 0.5 * medium) * (0.85 + 0.3 * grain);
    // A few stones in the soil.
    vec2 pebble = floor(p * 5.0);
    float stone = hash(pebble + 400.0) < 0.12 ? fill(length(fract(p * 5.0) - 0.3 - 0.4 * hash2(pebble)) / 5.0 - 0.03) : 0.0;
    soil = mix(soil, vec3(0.36, 0.35, 0.32), stone * 0.8);
    float bare = broad + (medium - 0.5) * 0.5 + (fine - 0.5) * 0.35;
    float bareness = smoothstep(0.53, 0.62, bare);
    // People walked beside the pavement.
    bareness = max(bareness, 1.0 - smoothstep(1.75, 2.7, curb + (medium - 0.5) * 1.8));
    vec3 verge = mix(grass, soil, bareness);

    // ---- Together
    bool outside = abs(p.x) > arena.x || abs(p.y) > arena.y;
    float edge = curb + (fine - 0.5) * 0.35 + (medium - 0.5) * 0.3;
    float paved = 1.0 - smoothstep(1.7, 1.78, edge);
    if (outside) paved = 1.0;
    vec3 color = mix(verge, paving, paved);
    color = mix(road, color, smoothstep(-0.012, 0.012, curb));

    // Rain that has not dried: along curbs, in worn asphalt and in bare soil.
    float low = fbm(p * 0.38 + 150.0) + (fine - 0.5) * 0.06;
    float water = curb < 0.0
      ? smoothstep(0.605, 0.625, low + 0.05 * smoothstep(-0.9, -0.1, curb))
      : (1.0 - paved) * bareness * smoothstep(0.665, 0.685, low);
    float damp = curb < 0.0 ? smoothstep(0.53, 0.61, low) : (1.0 - paved) * bareness * smoothstep(0.59, 0.67, low);
    color *= 1.0 - 0.3 * damp - 0.4 * water;
    wet = water;

    // ---- What happened here: old blood and burnt ground.
    vec2 spot = floor(p / 7.0);
    vec2 chance = hash2(spot + 600.0);
    vec2 o = p - (spot + 0.25 + 0.5 * hash2(spot + 650.0)) * 7.0;
    float ragged = length(turn(chance.y * 6.0) * o * vec2(1.0, 1.7)) + (medium - 0.5) * 0.9 + (fine - 0.5) * 0.5;
    if (chance.x < 0.2) {
      color = mix(color, vec3(0.17, 0.055, 0.045), smoothstep(0.72, 0.6, ragged) * 0.7);
    } else if (chance.x > 0.87) {
      color = mix(color, vec3(0.075, 0.07, 0.065), smoothstep(1.7, 0.5, ragged) * 0.8);
      wet *= smoothstep(0.8, 1.6, ragged);
    }

    // ---- Small litter
    float nearCar = 9.0;
    for (int i = 0; i < CARS; i++) nearCar = min(nearCar, box(p - cars[i].xy, cars[i].zw));
    vec2 leafCell = floor(p / 0.42);
    vec2 leaf = turn(hash(leafCell + 7.0) * 6.3) * (p - (leafCell + 0.25 + 0.5 * hash2(leafCell + 800.0)) * 0.42);
    float leafChance = 0.05 + 0.3 * smoothstep(0.5, 0.65, broad) + 0.25 * smoothstep(0.7, 0.0, abs(curb));
    if (hash(leafCell + 900.0) < leafChance) {
      vec3 brown = mix(vec3(0.33, 0.2, 0.09), vec3(0.43, 0.33, 0.13), hash(leafCell + 950.0));
      float d = length(leaf * vec2(1.0, 2.1)) - 0.065;
      color = mix(color, brown, fill(d) * 0.85);
      wet *= 1.0 - fill(d);
    }
    vec2 paperCell = floor(p / 3.7);
    vec2 paper = turn(hash(paperCell + 3.0) * 6.3) * (p - (paperCell + 0.2 + 0.6 * hash2(paperCell + 1000.0)) * 3.7);
    if (hash(paperCell + 1100.0) < 0.2) {
      float print = step(0.45, fract(paper.y * 16.0)) * step(abs(abs(paper.x) - 0.08), 0.055) * step(abs(paper.y), 0.13);
      float d = box(paper, vec2(0.16, 0.2)) + (medium - 0.5) * 0.06;
      color = mix(color, vec3(0.47, 0.45, 0.39) * (0.85 + 0.25 * fine) - print * 0.16, fill(d) * 0.9);
      wet *= 1.0 - fill(d);
    }
    // Broken glass around the cars, and shade underneath them.
    vec2 shardCell = floor(p / 0.16);
    vec2 shard = turn(hash(shardCell + 1500.0) * 6.3) * (p - (shardCell + 0.3 + 0.4 * hash2(shardCell + 1600.0)) * 0.16);
    if (hash(shardCell + 1300.0) < 0.38 * smoothstep(0.8, 0.0, nearCar) * smoothstep(0.42, 0.55, medium)) {
      float d = max(abs(shard.x) * 1.6 + shard.y, -shard.y) - 0.012 - 0.028 * hash(shardCell + 1700.0);
      color = mix(color, vec3(0.5, 0.58, 0.6), fill(d) * (0.35 + 0.5 * hash(shardCell + 1400.0)));
    }
    color *= 1.0 - 0.4 * smoothstep(0.55, -0.1, nearCar);

    gl_FragColor = vec4(color, wet);
  }
`;

/** Replaces the plain color of a Lambert material with the painted street. */
export const GROUND_COLOR = /* glsl */ `
  vec4 street = texture2D(streetMap, vGround.xz / streetSize + 0.5);
  vec3 detail = texture2D(detailMap, vGround.xz / 3.1).rgb;
  float isGrass = smoothstep(0.015, 0.06, street.g - street.b);
  diffuseColor.rgb = pow(street.rgb, vec3(2.2)) * (0.62 + 0.76 * mix(detail.r * 0.8 + 0.13, detail.g, isGrass));
`;

/** Water mirrors the sky and the street lamps. */
export const GROUND_WATER = /* glsl */ `
  if (street.a > 0.01) {
    vec2 ripple = texture2D(detailMap, vGround.xz / 5.0 + drift).bg - 0.5;
    vec3 view = normalize(vGround - cameraPosition);
    vec3 mirrored = reflect(view, normalize(vec3(ripple.x * 0.1, 1.0, ripple.y * 0.04)));
    float strength = 0.32 + 0.68 * pow(1.0 - max(0.0, -view.y), 3.0);
    vec3 sky = mix(vec3(0.012, 0.02, 0.03), vec3(0.2, 0.27, 0.34), smoothstep(0.42, 0.72, texture2D(detailMap, mirrored.xz * 0.5 + vGround.xz * 0.03).b));
    for (int i = 0; i < LAMPS; i++) {
      float glint = max(0.0, dot(mirrored, normalize(lamps[i] - vGround)));
      sky += vec3(1.0, 0.68, 0.36) * (pow(glint, 900.0) * 3.0 + pow(glint, 60.0) * 0.25);
    }
    outgoingLight = mix(outgoingLight, outgoingLight * 0.5 + sky * strength * 1.3, street.a);
  }
`;

export const MIST_VERTEX = /* glsl */ `
  varying vec3 vPlace;
  void main() {
    vPlace = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vPlace, 1.0);
  }
`;

export const MIST_FRAGMENT = /* glsl */ `
  varying vec3 vPlace;
  uniform sampler2D detailMap;
  uniform float time;
  uniform vec2 focus;
  void main() {
    float a = texture2D(detailMap, vPlace.xz / 34.0 + vec2(time * 0.006, time * 0.002)).b;
    float b = texture2D(detailMap, vPlace.xz / 19.0 - vec2(time * 0.004, -time * 0.005)).b;
    // Thinner around the player, so nothing important is hidden.
    float clear = smoothstep(2.0, 11.0, length(vPlace.xz - focus));
    float amount = smoothstep(0.42, 0.75, a * 0.55 + b * 0.45) * mix(0.35, 1.0, clear);
    gl_FragColor = vec4(0.46, 0.53, 0.54, amount * 0.3);
    #include <colorspace_fragment>
  }
`;
