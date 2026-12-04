// Draws the tissue with WebGL 2: a grid floor, the shaded mesh, and its particles.

import { OUTLINE_WAVES, outline, THICKNESS, type Point, type Tissue } from "./tissue";

export type Camera = {
  /** Canvas size in CSS pixels. */
  width: number;
  height: number;
  /** Where the middle of the tissue is drawn, in CSS pixels. */
  x: number;
  y: number;
  /** CSS pixels per unit of tissue. */
  scale: number;
  /** Turn around the vertical axis, in radians. */
  turn: number;
};

/** How steeply the camera looks down. */
export const TILT = (40 * Math.PI) / 180;
const SIN = Math.sin(TILT);
const COS = Math.cos(TILT);
const PERSPECTIVE = 0.13;

/** Where a point on the tissue appears on the canvas. The shaders do the same in place(). */
export function project(camera: Camera, x: number, y: number, z: number): Point {
  const across = x * Math.cos(camera.turn) - y * Math.sin(camera.turn);
  const towards = x * Math.sin(camera.turn) + y * Math.cos(camera.turn);
  const scale = camera.scale / (1 - PERSPECTIVE * (towards * COS + z * SIN));
  return [camera.x + across * scale, camera.y + (towards * SIN - z * COS) * scale];
}

/** The point at height zero that appears at a canvas position. */
export function unproject(camera: Camera, canvasX: number, canvasY: number): Point {
  let scale = camera.scale;
  let across = 0;
  let towards = 0;
  for (let pass = 0; pass < 5; pass += 1) {
    across = (canvasX - camera.x) / scale;
    towards = (canvasY - camera.y) / scale / SIN;
    scale = camera.scale / (1 - PERSPECTIVE * towards * COS);
  }
  return [
    across * Math.cos(camera.turn) + towards * Math.sin(camera.turn),
    towards * Math.cos(camera.turn) - across * Math.sin(camera.turn),
  ];
}

const PLACE = `
uniform vec2 uCentre;
uniform vec2 uSize;
uniform vec2 uTurn;
uniform float uScale;

vec4 place(vec3 p) {
  float across = p.x * uTurn.x - p.y * uTurn.y;
  float towards = p.x * uTurn.y + p.y * uTurn.x;
  float depth = towards * ${COS.toFixed(5)} + p.z * ${SIN.toFixed(5)};
  float scale = uScale / (1.0 - ${PERSPECTIVE} * depth);
  vec2 pixel = uCentre + scale * vec2(across, towards * ${SIN.toFixed(5)} - p.z * ${COS.toFixed(5)});
  return vec4(pixel.x / uSize.x * 2.0 - 1.0, 1.0 - pixel.y / uSize.y * 2.0, -depth * 0.4, 1.0);
}`;

const MESH_VERTEX = `${PLACE}
layout(location = 0) in vec4 aPoint;
layout(location = 1) in vec3 aNormal;
out vec3 vPosition;
out vec3 vNormal;
out vec3 vCorner;
out float vMoved;

void main() {
  int corner = gl_VertexID % 3;
  vCorner = vec3(corner == 0, corner == 1, corner == 2);
  vPosition = aPoint.xyz;
  vNormal = aNormal;
  vMoved = aPoint.w;
  gl_Position = place(aPoint.xyz);
}`;

const MESH_FRAGMENT = `
uniform int uPart;
in vec3 vPosition;
in vec3 vNormal;
in vec3 vCorner;
in float vMoved;
out vec4 colour;

// From resting blue to warm where the tissue is stretched.
vec3 strain(float moved) {
  vec3 c = mix(vec3(0.173, 0.33, 0.478), vec3(0.36, 0.376, 0.62), smoothstep(0.0, 0.25, moved));
  c = mix(c, vec3(0.77, 0.41, 0.573), smoothstep(0.2, 0.5, moved));
  c = mix(c, vec3(0.965, 0.69, 0.667), smoothstep(0.45, 0.78, moved));
  return mix(c, vec3(0.98, 0.75, 0.66), smoothstep(0.72, 1.0, moved));
}

void main() {
  vec3 shaded;
  if (uPart == 0) {
    float light = max(0.0, dot(normalize(vNormal), normalize(vec3(-0.52, -0.3, 0.8))));
    shaded = strain(vMoved) * (0.5 + 0.68 * light);
  } else {
    vec3 normal = normalize(cross(dFdx(vPosition), dFdy(vPosition)));
    vec3 side = uPart == 1 ? vec3(0.141, 0.275, 0.408) : vec3(0.094, 0.188, 0.298);
    shaded = side * (0.72 + 0.36 * abs(dot(normal, vec3(-0.6, 0.5, 0.0))));
  }

  vec3 edges = vCorner / fwidth(vCorner);
  float wire = 1.0 - smoothstep(0.25, 1.35, min(edges.x, min(edges.y, edges.z)));
  colour = vec4(mix(shaded, vec3(0.75, 0.89, 0.96), wire * (0.3 + 0.3 * vMoved)), 1.0);
}`;

const FLOOR_VERTEX = `${PLACE}
layout(location = 0) in vec2 aPoint;
out vec2 vPoint;

void main() {
  vPoint = aPoint;
  gl_Position = place(vec3(aPoint, ${(-THICKNESS - 0.01).toFixed(3)}));
}`;

const outlineWaves = OUTLINE_WAVES.map(
  ([size, count, phase]) => `${size} * sin(${count.toFixed(1)} * angle + ${phase.toFixed(1)})`,
).join(" + ");

const FLOOR_FRAGMENT = `
in vec2 vPoint;
out vec4 colour;

float outline(float angle) {
  return (1.02 + ${outlineWaves}) / ${outline(Math.PI).toFixed(4)};
}

void main() {
  vec2 shadowPoint = vPoint - vec2(0.06, 0.08);
  float edge = length(shadowPoint) / outline(atan(shadowPoint.y, shadowPoint.x));
  float fade = 1.0 - smoothstep(0.9, 1.42, length(vPoint));
  float shadow = 0.6 * (1.0 - smoothstep(0.9, 1.32, edge)) * smoothstep(0.0, 0.4, fade);

  vec2 lines = abs(fract(vPoint * 4.0 + 0.5) - 0.5) / fwidth(vPoint * 4.0);
  float grid = 0.34 * (1.0 - smoothstep(0.2, 1.3, min(lines.x, lines.y)));
  grid *= fade * (1.0 - shadow);

  colour = vec4(vec3(0.44, 0.725, 0.9) * grid, grid + shadow);
}`;

const PARTICLE_VERTEX = `${PLACE}
uniform float uPointSize;
layout(location = 0) in vec4 aPoint;
out float vMoved;

void main() {
  vMoved = aPoint.w;
  gl_Position = place(aPoint.xyz);
  gl_Position.z -= 0.012;
  gl_PointSize = (2.0 + 2.0 * vMoved) * uPointSize + 1.0;
}`;

const PARTICLE_FRAGMENT = `
in float vMoved;
out vec4 colour;

void main() {
  float distance = length(gl_PointCoord - 0.5) * 2.0;
  float alpha = (1.0 - smoothstep(0.6, 1.0, distance)) * (0.42 + 0.55 * vMoved);
  colour = vec4(vec3(0.84, 0.933, 0.98) * alpha, alpha);
}`;

function createProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram();
  const sources: [number, string][] = [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ];
  for (const [type, source] of sources) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

/** Returns null when the browser cannot draw the scene. */
export function createRenderer(canvas: HTMLCanvasElement, tissue: Tissue) {
  const gl = canvas.getContext("webgl2");
  const mesh = gl && createProgram(gl, MESH_VERTEX, MESH_FRAGMENT);
  const floor = gl && createProgram(gl, FLOOR_VERTEX, FLOOR_FRAGMENT);
  const particles = gl && createProgram(gl, PARTICLE_VERTEX, PARTICLE_FRAGMENT);
  if (!gl || !mesh || !floor || !particles) return null;

  const { triangles, perLayer, layers, rim, rest, position } = tissue;

  // The top surface, then the side walls from the top down.
  const faces: number[][] = [...triangles];
  for (let layer = 0; layer < layers - 1; layer += 1) {
    const here = layer * perLayer;
    const below = here + perLayer;
    rim.forEach((a, i) => {
      const b = rim[(i + 1) % rim.length];
      faces.push([here + a, here + b, below + a], [here + b, below + b, below + a]);
    });
  }
  const topVertices = triangles.length * 3;
  const sideVertices = rim.length * 6;

  // Only the particles on the outside are drawn.
  const visible = Array.from({ length: perLayer }, (_, i) => i);
  for (let layer = 1; layer < layers; layer += 1) {
    visible.push(...rim.map((i) => layer * perLayer + i));
  }

  const moved = new Float32Array(position.length / 3);
  const normals = new Float32Array(position.length);
  const meshData = new Float32Array(faces.length * 3 * 7);
  const particleData = new Float32Array(visible.length * 4);

  const createVertices = (data: Float32Array, sizes: number[]) => {
    const array = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

    const stride = 4 * sizes.reduce((total, size) => total + size, 0);
    let start = 0;
    sizes.forEach((size, location) => {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, start);
      start += 4 * size;
    });
    return { array, buffer };
  };

  const floorCorners = new Float32Array([-1.8, -1.8, 1.8, -1.8, -1.8, 1.8, 1.8, 1.8]);
  const floorVertices = createVertices(floorCorners, [2]);
  const meshVertices = createVertices(meshData, [4, 3]);
  const particleVertices = createVertices(particleData, [4]);

  const addNormals = () => {
    normals.fill(0);
    for (const triangle of triangles) {
      const [a, b, c] = triangle.map((i) => i * 3);
      const ux = position[b] - position[a];
      const uy = position[b + 1] - position[a + 1];
      const uz = position[b + 2] - position[a + 2];
      const vx = position[c] - position[a];
      const vy = position[c + 1] - position[a + 1];
      const vz = position[c + 2] - position[a + 2];

      const z = ux * vy - uy * vx;
      const up = z < 0 ? -1 : 1;
      for (const i of [a, b, c]) {
        normals[i] += up * (uy * vz - uz * vy);
        normals[i + 1] += up * (uz * vx - ux * vz);
        normals[i + 2] += up * z;
      }
    }
  };

  return {
    /** Sends the tissue's current shape to the graphics card. */
    update() {
      for (let i = 0; i < moved.length; i += 1) {
        const distance = Math.hypot(
          position[i * 3] - rest[i * 3],
          position[i * 3 + 1] - rest[i * 3 + 1],
          position[i * 3 + 2] - rest[i * 3 + 2],
        );
        moved[i] = Math.max(0, Math.min(1, (distance - 0.02) / 0.27));
      }
      addNormals();

      let next = 0;
      for (const face of faces) {
        for (const i of face) {
          for (let axis = 0; axis < 3; axis += 1) meshData[next + axis] = position[i * 3 + axis];
          meshData[next + 3] = moved[i];
          for (let axis = 0; axis < 3; axis += 1) meshData[next + 4 + axis] = normals[i * 3 + axis];
          next += 7;
        }
      }
      visible.forEach((i, dot) => {
        for (let axis = 0; axis < 3; axis += 1) particleData[dot * 4 + axis] = position[i * 3 + axis];
        particleData[dot * 4 + 3] = moved[i];
      });

      gl.bindBuffer(gl.ARRAY_BUFFER, meshVertices.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, meshData);
      gl.bindBuffer(gl.ARRAY_BUFFER, particleVertices.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, particleData);
    },

    draw(camera: Camera) {
      const start = (program: WebGLProgram, vertices: { array: WebGLVertexArrayObject }) => {
        const uniform = (name: string) => gl.getUniformLocation(program, name);
        gl.useProgram(program);
        gl.bindVertexArray(vertices.array);
        gl.uniform2f(uniform("uCentre"), camera.x, camera.y);
        gl.uniform2f(uniform("uSize"), camera.width, camera.height);
        gl.uniform2f(uniform("uTurn"), Math.cos(camera.turn), Math.sin(camera.turn));
        gl.uniform1f(uniform("uScale"), camera.scale);
        return uniform;
      };

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      gl.disable(gl.DEPTH_TEST);
      start(floor, floorVertices);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.enable(gl.DEPTH_TEST);
      const part = start(mesh, meshVertices)("uPart");
      gl.uniform1i(part, 0);
      gl.drawArrays(gl.TRIANGLES, 0, topVertices);
      for (let side = 0; side < layers - 1; side += 1) {
        gl.uniform1i(part, side + 1);
        gl.drawArrays(gl.TRIANGLES, topVertices + side * sideVertices, sideVertices);
      }

      const pointSize = start(particles, particleVertices)("uPointSize");
      gl.uniform1f(pointSize, ((canvas.width / camera.width) * camera.scale) / 210);
      gl.depthMask(false);
      gl.drawArrays(gl.POINTS, 0, visible.length);
      gl.depthMask(true);
    },
  };
}
