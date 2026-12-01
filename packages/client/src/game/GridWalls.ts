import '@babylonjs/core/Meshes/thinInstanceMesh';
import { Matrix, Quaternion, Vector3 as V3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import { GRID_CELL, cellKey, createRng } from '@ambar/shared';

/** Constrói paredes nas fronteiras entre blocos abertos e blocos sólidos da malha. */
export function createGridWalls(scene: Scene, openCells: Set<string>, wallMat: Material, ceilingHeight: number): void {
  // Larga e com bastante sobreposição entre blocos vizinhos, pra ler como rocha contínua
  // (não como uma fileira de colunas separadas).
  const proto = MeshBuilder.CreateBox(
    'grid-wall-proto',
    { width: GRID_CELL * 1.3, height: ceilingHeight + 2, depth: 2 },
    scene,
  );
  proto.material = wallMat;
  proto.isVisible = true; // com thin instances, só as instâncias são desenhadas
  proto.isPickable = false;
  // Molde das saliências ovais (ovos de rocha) que arredondam a parede em alguns pontos.
  const bulge = MeshBuilder.CreateSphere('grid-wall-bulge-proto', { diameter: 2, segments: 8 }, scene);
  bulge.material = wallMat;
  bulge.isVisible = true;
  bulge.isPickable = false;
  // Thin instances: milhares de trechos viram 2 chamadas de desenho, sem custo de CPU por trecho.
  const wallMatrices: Matrix[] = [];
  const bulgeMatrices: Matrix[] = [];
  const compose = (
    sx: number,
    sy: number,
    sz: number,
    ry: number,
    rx: number,
    rz: number,
    x: number,
    y: number,
    z: number,
  ) => Matrix.Compose(new V3(sx, sy, sz), Quaternion.RotationYawPitchRoll(ry, rx, rz), new V3(x, y, z));
  let n = 0;

  for (const key of openCells) {
    const [cx, cz] = key.split(',').map(Number);
    const minX = cx * GRID_CELL;
    const maxX = minX + GRID_CELL;
    const minZ = cz * GRID_CELL;
    const maxZ = minZ + GRID_CELL;

    const edges: [number, number, number, number, number, number][] = [
      [minX, minZ, maxX, minZ, cx, cz - 1], // sul
      [minX, maxZ, maxX, maxZ, cx, cz + 1], // norte
      [minX, minZ, minX, maxZ, cx - 1, cz], // oeste
      [maxX, minZ, maxX, maxZ, cx + 1, cz], // leste
    ];
    for (const [ax, az, bx, bz, ncx, ncz] of edges) {
      if (openCells.has(cellKey(ncx, ncz))) continue;
      n++;
      // Relevo: cada trecho varia em largura, profundidade, giro e inclinação, deixando a parede irregular.
      const rng = createRng(cx * 73856093 + cz * 19349663 + n);
      const side = Math.atan2(bx - ax, bz - az);
      // Direção do bloco aberto (de onde o jogador vem) e, oposta, para dentro da rocha.
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const ox = (cx + 0.5) * GRID_CELL - mx;
      const oz = (cz + 0.5) * GRID_CELL - mz;
      const ol = Math.hypot(ox, oz) || 1;
      const rotY = side + (rng() - 0.5) * 0.4;
      const rotX = (rng() - 0.5) * 0.14;
      const rotZ = (rng() - 0.5) * 0.14;
      const sx = 0.9 + rng() * 0.5;
      const sy = 1 + rng() * 0.05;
      const sz = 1 + rng() * 0.8;
      // A face do bloco fica na fronteira (ou um pouco dentro da rocha): metade da profundidade (sz) para
      // dentro, senão a parede invade o espaço jogável e o jogador parece atravessá-la.
      const back = sz + 0.1 + rng() * 0.3;
      const posX = mx - (ox / ol) * back;
      const posZ = mz - (oz / ol) * back;
      wallMatrices.push(compose(sx, sy, sz, rotY, rotX, rotZ, posX, ceilingHeight / 2, posZ));

      // Em ~1 de cada 3 trechos, uma saliência oval (alta e estreita) sobressai da parede.
      if (rng() < 0.33) {
        const h = 2.5 + rng() * 5;
        const bsx = 0.9 + rng() * 0.9;
        const bsz = 0.9 + rng() * 0.7;
        const by = 0.8 + rng() * (ceilingHeight - 5);
        const bry = side + (rng() - 0.5) * 0.6;
        // Sobressai no máximo ~0,25 m para dentro do espaço jogável.
        const bb = bsz - 0.25;
        bulgeMatrices.push(compose(bsx, h, bsz, bry, 0, 0, mx - (ox / ol) * bb, by, mz - (oz / ol) * bb));
      }
    }
  }
  applyThin(proto, wallMatrices);
  applyThin(bulge, bulgeMatrices);
}

function applyThin(mesh: Mesh, matrices: Matrix[]) {
  if (matrices.length === 0) {
    mesh.isVisible = false;
    return;
  }
  const buf = new Float32Array(matrices.length * 16);
  matrices.forEach((m, i) => m.copyToArray(buf, i * 16));
  mesh.thinInstanceSetBuffer('matrix', buf, 16, true);
  mesh.thinInstanceRefreshBoundingInfo(true);
}
