import * as THREE from "three";

export interface GlowPlace {
  x: number;
  z: number;
  /** A beam points this way. 0 faces +Z. */
  turn: number;
  width: number;
  length: number;
}

/** Light falling on the ground: a round pool, or the beams of two headlights. */
export function createGlow(
  shape: "pool" | "beams",
  places: readonly GlowPlace[],
  color: number,
  strength: number
): THREE.InstancedMesh {
  const material = new THREE.MeshBasicMaterial({
    color, map: draw(shape), opacity: strength, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
  });
  // The image starts at the lamp and runs along +Z.
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material, places.length);
  const dummy = new THREE.Object3D();
  places.forEach(({ x, z, turn, width, length }, i) => {
    dummy.position.set(x, 0.035 + i * 0.0005, z);
    dummy.rotation.y = turn;
    dummy.scale.set(width, 1, length);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  });
  mesh.computeBoundingSphere();
  return mesh;
}

function draw(shape: "pool" | "beams"): THREE.Texture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  const image = context.createImageData(size, size);
  const smooth = (v: number) => {
    const t = Math.min(1, Math.max(0, v));
    return t * t * (3 - 2 * t);
  };
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const x = (column + 0.5) / size - 0.5;
      const along = (row + 0.5) / size;
      let light = 0;
      if (shape === "pool") {
        light = smooth(1 - Math.hypot(x, along - 0.5) * 2) ** 1.6;
      } else {
        for (const lamp of [-0.13, 0.13]) {
          const spread = 0.05 + along * 0.2;
          light += Math.exp(-(((x - lamp * (1 + along * 0.5)) / spread) ** 2)) * smooth(along * 9) * smooth(1 - along) * 0.8;
        }
        light *= smooth((0.5 - Math.abs(x)) * 8);
      }
      const value = Math.min(255, light * 255);
      image.data.set([value, value, value, 255], (row * size + column) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  return new THREE.CanvasTexture(canvas);
}
