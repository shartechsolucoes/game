// Reduz os triângulos de um GLB do Meshy até um teto. Os modelos vêm com centenas de milhares (ou milhões) de
// triângulos, e o `optimize --simplify` do gltf-transform não reduz nada neles: cada costura de UV vira borda presa.
// Aqui o meshoptimizer simplifica pela posição com as costuras soltas (Permissive, olhando UV e normal para não
// rasgar a textura à toa); se ainda passar do teto, termina no modo "sloppy" (ignora a topologia, bom para folhagem).
// Modelos com esqueleto (criaturas) não são tocados.
//
// Uso: node scripts/reduzir-meshy.mjs <entrada.glb> <saida.glb> <teto de triângulos>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

/** Erros aceitos (fração do tamanho do modelo), em ordem, na passada que respeita a forma e a textura. */
const SHAPE_ERRORS = [0.02, 0.05, 0.1, 0.2, 0.4];

/**
 * Reduz `doc` para no máximo `maxTriangles` triângulos no total (dividido entre as malhas pelo tamanho de cada uma).
 * Devolve [antes, depois].
 */
export async function reduceDocument(doc, maxTriangles) {
  await MeshoptSimplifier.ready;
  const root = doc.getRoot();
  if (root.listSkins().length) return null;
  const prims = root
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .filter((p) => p.getMode() === 4 && p.getAttribute('POSITION'));
  const tris = (p) => (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
  const before = prims.reduce((s, p) => s + tris(p), 0);
  if (before <= maxTriangles) return [before, before];
  let after = 0;
  for (const p of prims) {
    const target = Math.max(12, Math.floor((tris(p) / before) * maxTriangles));
    const pos = p.getAttribute('POSITION');
    const count = pos.getCount();
    const positions = new Float32Array(pos.getArray());
    const indices = p.getIndices()
      ? new Uint32Array(p.getIndices().getArray())
      : Uint32Array.from({ length: count }, (_, i) => i);
    if (indices.length / 3 <= target) {
      after += indices.length / 3;
      continue;
    }
    // Atributos que a passada tenta preservar: UV (peso maior, a textura é a pintura) e normal.
    const uv = p.getAttribute('TEXCOORD_0');
    const nor = p.getAttribute('NORMAL');
    const stride = (uv ? 2 : 0) + (nor ? 3 : 0);
    let out = indices;
    if (stride) {
      const attrs = new Float32Array(count * stride);
      const ua = uv?.getArray();
      const na = nor?.getArray();
      for (let v = 0; v < count; v++) {
        let o = v * stride;
        if (ua) {
          attrs[o++] = ua[v * 2];
          attrs[o++] = ua[v * 2 + 1];
        }
        if (na) {
          attrs[o++] = na[v * 3];
          attrs[o++] = na[v * 3 + 1];
          attrs[o] = na[v * 3 + 2];
        }
      }
      const weights = [...(uv ? [1, 1] : []), ...(nor ? [0.3, 0.3, 0.3] : [])];
      // Erro crescente até chegar perto da meta: o modo "sloppy" sozinho apagava detalhes pequenos (flores).
      for (const err of SHAPE_ERRORS) {
        [out] = MeshoptSimplifier.simplifyWithAttributes(
          indices,
          positions,
          3,
          attrs,
          stride,
          weights,
          null,
          target * 3,
          err,
          ['Permissive'],
        );
        if (out.length / 3 <= target * 1.1) break;
      }
    } else {
      [out] = MeshoptSimplifier.simplify(indices, positions, 3, target * 3, SHAPE_ERRORS[2]);
    }
    if (out.length / 3 > target * 1.1) [out] = MeshoptSimplifier.simplifySloppy(out, positions, 3, null, target * 3, 1);
    // Tira os vértices que sobraram sem uso.
    const [remap, unique] = MeshoptSimplifier.compactMesh(out);
    for (const semantic of p.listSemantics()) {
      const acc = p.getAttribute(semantic);
      const size = acc.getElementSize();
      const src = acc.getArray();
      const dst = new src.constructor(unique * size);
      for (let v = 0; v < count; v++) {
        const r = remap[v];
        if (r === undefined || r === 0xffffffff) continue;
        for (let c = 0; c < size; c++) dst[r * size + c] = src[v * size + c];
      }
      acc.setArray(dst);
    }
    let idx = p.getIndices();
    if (!idx) {
      idx = doc.createAccessor().setType('SCALAR').setBuffer(pos.getBuffer());
      p.setIndices(idx);
    }
    idx.setArray(unique > 65535 ? out : new Uint16Array(out));
    after += out.length / 3;
  }
  await doc.transform(prune());
  return [before, after];
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const [input, output, max] = process.argv.slice(2);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(input);
  const r = await reduceDocument(doc, Number(max));
  if (!r) console.log('Modelo com esqueleto: não reduzido.');
  else console.log(`${r[0]} -> ${r[1]} triângulos`);
  await io.write(output, doc);
}
