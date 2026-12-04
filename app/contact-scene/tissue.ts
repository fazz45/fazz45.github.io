// A piece of soft tissue, simulated with extended position-based dynamics (XPBD).
// It is centred on the origin, reaches about 1 unit in every direction, and z points up.

export type Point = [x: number, y: number];
export type Point3 = [x: number, y: number, z: number];
type Triangle = [a: number, b: number, c: number];

/** Something holding the tissue: the gripper or the visitor's pointer. */
export type Grip = {
  /** Where it took hold. */
  home: Point;
  /** Where it is holding that spot now. */
  target: Point3;
  /** Distance kept between the held particles. Smaller gathers the tissue together. */
  spread: Point;
  particles: { index: number; offset: Point }[];
};

export type Tissue = ReturnType<typeof createTissue>;

const RINGS = 13;
const LAYERS = 3;
export const THICKNESS = 0.3;

const SUBSTEPS = 6;
const SUBSTEP_SECONDS = 1 / 60 / SUBSTEPS;
const DAMPING = Math.exp(-7 * SUBSTEP_SECONDS);

/** Waves that make the outline uneven: size, number around the edge, and phase. */
export const OUTLINE_WAVES = [
  [0.1, 2, 0.5],
  [0.075, 3, -0.9],
  [0.045, 5, 1.9],
  [0.018, 9, 0],
];

/** Distance from the middle to the edge, before scaling. */
export const outline = (angle: number) =>
  OUTLINE_WAVES.reduce(
    (distance, [size, count, phase]) => distance + size * Math.sin(count * angle + phase),
    1.02,
  );

const crease = (distance: number, width: number) => Math.exp(-((distance / width) ** 2));

/** Concentric rings of points, slightly scattered so the mesh looks organic. */
function scatterPoints() {
  const points: Point[] = [[0, 0]];
  const rings: number[][] = [[0]];

  let seed = 11;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  for (let ring = 1; ring <= RINGS; ring += 1) {
    const count = 6 * ring;
    const radius = ring / RINGS;
    const scatter = ring < RINGS ? 0.32 / RINGS : 0;
    rings.push([]);

    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2;
      rings[ring].push(points.length);
      points.push([
        radius * Math.cos(angle) + (random() - 0.5) * scatter,
        radius * Math.sin(angle) + (random() - 0.5) * scatter,
      ]);
    }
  }

  return { points, rings };
}

function triangulate(rings: number[][]) {
  const triangles: Triangle[] = [];

  for (let ring = 1; ring <= RINGS; ring += 1) {
    const outer = rings[ring];
    const inner = rings[ring - 1];

    for (let sector = 0; sector < 6; sector += 1) {
      for (let i = 0; i < ring; i += 1) {
        const a = outer[(sector * ring + i) % outer.length];
        const b = outer[(sector * ring + i + 1) % outer.length];
        const c = inner[(sector * (ring - 1) + i) % inner.length];
        triangles.push([a, b, c]);

        if (i < ring - 1) {
          triangles.push([b, inner[(sector * (ring - 1) + i + 1) % inner.length], c]);
        }
      }
    }
  }

  return triangles;
}

/** Turns a point on the flat disc into its resting place in one layer of the tissue. */
function restPosition([x, y]: Point, layer: number): Point3 {
  const radius = Math.hypot(x, y);
  const angle = Math.atan2(y, x);

  const edge = 1 + (outline(angle) / outline(Math.PI) - 1) * radius ** 2;
  const roundedRim = 1 + [-0.05, 0.03, 0.02][layer] * radius ** 7;

  const bumps =
    0.045 * Math.sin(3.4 * x + 0.7) * Math.cos(3 * y - 0.8) + 0.02 * Math.sin(7 * x + 4 * y);
  const creases =
    0.035 * crease(y - 0.3 - 0.12 * Math.sin(3 * x), 0.06) +
    0.03 * crease(y + 0.28 + 0.1 * Math.sin(2.6 * x), 0.055);
  const top =
    (0.1 + bumps - creases) * (1 - radius ** 2) +
    (0.022 * Math.sin(7 * angle + 1) - 0.15) * radius ** 4;

  return [
    x * edge * roundedRim,
    y * edge * roundedRim * 0.95,
    (THICKNESS + top) * [1, 0.74, 0][layer] - THICKNESS,
  ];
}

/** Springs between particles, as pairs of particles and how softly each pair gives. */
function connect(points: Point[], triangles: Triangle[]) {
  const perLayer = points.length;
  const links: [a: number, b: number, softness: number][] = [];

  const edges = new Map<number, [number, number]>();
  for (const [a, b, c] of triangles) {
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const low = Math.min(from, to);
      const high = Math.max(from, to);
      edges.set(low * perLayer + high, [low, high]);
    }
  }

  // The rim is firmer, so it keeps its shape instead of buckling.
  const firmness = points.map(([x, y]) => (Math.hypot(x, y) > 0.84 ? 0.1 : 1));

  for (let layer = 0; layer < LAYERS - 1; layer += 1) {
    const here = layer * perLayer;
    const below = here + perLayer;

    for (const [a, b] of edges.values()) {
      const diagonal = 5e-3 * Math.min(firmness[a], firmness[b]);
      links.push([here + a, here + b, layer === 0 ? 2.6e-4 : 5e-4]);
      links.push([here + a, below + b, diagonal]);
      links.push([here + b, below + a, diagonal]);
    }
    for (let i = 0; i < perLayer; i += 1) {
      links.push([here + i, below + i, 3.2e-3 * firmness[i]]);
    }
  }

  // Links between second neighbours keep the top surface smooth.
  const neighbours = points.map(() => new Set<number>());
  for (const [a, b] of edges.values()) {
    neighbours[a].add(b);
    neighbours[b].add(a);
  }
  points.forEach(([x, y], i) => {
    const further = new Set<number>();
    for (const j of neighbours[i]) {
      for (const k of neighbours[j]) {
        if (k > i && !neighbours[i].has(k)) further.add(k);
      }
    }
    for (const k of further) {
      if (Math.hypot(x - points[k][0], y - points[k][1]) > 1.7 / RINGS) {
        links.push([i, k, 5e-4]);
      }
    }
  });

  return links;
}

export function createTissue() {
  const { points, rings } = scatterPoints();
  const triangles = triangulate(rings);
  const perLayer = points.length;
  const firstFixed = perLayer * (LAYERS - 1);

  const rest = new Float64Array(perLayer * LAYERS * 3);
  for (let layer = 0; layer < LAYERS; layer += 1) {
    points.forEach((point, i) => {
      rest.set(restPosition(point, layer), (layer * perLayer + i) * 3);
    });
  }

  const position = rest.slice();
  const previous = rest.slice();
  const velocity = new Float64Array(rest.length);
  const grips = new Set<Grip>();

  const links = connect(points, triangles);
  const linkFrom = Uint16Array.from(links, ([a]) => a);
  const linkTo = Uint16Array.from(links, ([, b]) => b);
  const linkGive = Float64Array.from(links, ([, , softness]) => softness / SUBSTEP_SECONDS ** 2);
  const linkLength = Float64Array.from(links, ([a, b]) =>
    Math.hypot(
      rest[a * 3] - rest[b * 3],
      rest[a * 3 + 1] - rest[b * 3 + 1],
      rest[a * 3 + 2] - rest[b * 3 + 2],
    ),
  );

  const solveLinks = () => {
    for (let k = 0; k < linkFrom.length; k += 1) {
      const a = linkFrom[k] * 3;
      const b = linkTo[k] * 3;
      // Only the second particle can be in the bottom layer, which never moves.
      const share = linkTo[k] < firstFixed ? 1 : 0;

      const dx = position[a] - position[b];
      const dy = position[a + 1] - position[b + 1];
      const dz = position[a + 2] - position[b + 2];
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      const push = (linkLength[k] - distance) / (1 + share + linkGive[k]) / distance;

      position[a] += push * dx;
      position[a + 1] += push * dy;
      position[a + 2] += push * dz;
      position[b] -= share * push * dx;
      position[b + 1] -= share * push * dy;
      position[b + 2] -= share * push * dz;
    }
  };

  const pullGrips = () => {
    for (const { target, spread, particles } of grips) {
      for (const { index, offset } of particles) {
        position[index] += (target[0] + offset[0] * spread[0] - position[index]) * 0.3;
        position[index + 1] += (target[1] + offset[1] * spread[1] - position[index + 1]) * 0.3;
        position[index + 2] += (target[2] - position[index + 2]) * 0.3;
      }
    }
  };

  return {
    triangles,
    perLayer,
    layers: LAYERS,
    rim: rings[RINGS],
    rest,
    position,

    /** Takes hold of the surface near a point, or returns null when there is no tissue there. */
    grab(x: number, y: number, patch = 0.13): Grip | null {
      let nearest = 0;
      let nearestDistance = Infinity;
      for (let i = 0; i < perLayer; i += 1) {
        const distance = Math.hypot(rest[i * 3] - x, rest[i * 3 + 1] - y);
        if (distance < nearestDistance) {
          nearest = i * 3;
          nearestDistance = distance;
        }
      }
      if (nearestDistance > 0.12) return null;

      const home: Point = [rest[nearest], rest[nearest + 1]];
      const grip: Grip = {
        home,
        target: [...home, rest[nearest + 2]],
        spread: [0.6, 0.6],
        particles: [],
      };
      for (let index = 0; index < perLayer * 3; index += 3) {
        const offset: Point = [rest[index] - home[0], rest[index + 1] - home[1]];
        if (Math.hypot(...offset) < patch) grip.particles.push({ index, offset });
      }

      grips.add(grip);
      return grip;
    },

    release(grip: Grip) {
      grips.delete(grip);
    },

    isMoving: () => grips.size > 0 || velocity.some((speed) => Math.abs(speed) > 0.003),

    /** Advances the simulation by one sixtieth of a second. */
    step() {
      for (let substep = 0; substep < SUBSTEPS; substep += 1) {
        for (let i = 0; i < position.length; i += 1) {
          previous[i] = position[i];
          position[i] += velocity[i] * SUBSTEP_SECONDS;
        }
        pullGrips();
        solveLinks();
        for (let i = 0; i < position.length; i += 1) {
          velocity[i] = ((position[i] - previous[i]) / SUBSTEP_SECONDS) * DAMPING;
        }
      }
    },
  };
}
