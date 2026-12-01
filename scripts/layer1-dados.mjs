// Formato compacto das alturas da Camada 1 (packages/shared/src/layer1-height.json): em vez de `data` (lista de
// ~7 milhões de números em cm, que no navegador virava um módulo JavaScript gigante e estourava a memória da aba),
// o arquivo guarda `data16`: inteiros de 16 bits (cm) em base64. O shared decodifica ao carregar (level.ts).
// Os scripts de mapa usam lerAlturas/gravarAlturas para trabalhar com a lista comum.

/** Alturas (cm) do mapa lido do JSON, como lista comum, em qualquer dos dois formatos. */
export function lerAlturas(hm) {
  if (Array.isArray(hm.data)) return hm.data;
  const buf = Buffer.from(hm.data16, 'base64');
  const i16 = new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
  return Array.from(i16);
}

/** Grava as alturas (cm) no formato compacto, tirando `data` do objeto. */
export function gravarAlturas(hm, alturas) {
  const i16 = Int16Array.from(alturas, (v) => Math.max(-32768, Math.min(32767, Math.round(v))));
  hm.data16 = Buffer.from(i16.buffer).toString('base64');
  delete hm.data;
}
