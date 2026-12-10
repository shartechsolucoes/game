// Desenha as molduras do HUD (pedra esculpida, ouro e luz ciano) em packages/client/src/ui/pedra/*.svg.
// Meio-termo pedido pelo usuário: pedra e ouro com corpo, sem pedras soltas, faíscas nem runas.
// As medidas são as da imagem de referência (1376 × 768); o CSS (hud-pedra.css) escala tudo por --u.
// Rode com: node scripts/gerar-hud-pedra.mjs
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = new URL('../packages/client/src/ui/pedra/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const LINE = '#0b131c';
const CYAN = '#35e6f5';
let uid = 0;

const DEFS = `<defs>
<linearGradient id="claro" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8b99a6"/><stop offset="1" stop-color="#56636f"/></linearGradient>
<linearGradient id="medio" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#64717f"/><stop offset="1" stop-color="#38434f"/></linearGradient>
<linearGradient id="escuro" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#465260"/><stop offset="1" stop-color="#262f3a"/></linearGradient>
<linearGradient id="noite" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#45506a"/><stop offset="1" stop-color="#29324a"/></linearGradient>
<linearGradient id="barro" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7d6f68"/><stop offset="1" stop-color="#594b46"/></linearGradient>
<linearGradient id="ouro" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3d08f"/><stop offset=".5" stop-color="#c8924a"/><stop offset="1" stop-color="#855624"/></linearGradient>
<linearGradient id="vidro" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b3d49"/><stop offset="1" stop-color="#17232d"/></linearGradient>
<linearGradient id="cristal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b8fbff"/><stop offset=".5" stop-color="#25c9dc"/><stop offset="1" stop-color="#0c7f95"/></linearGradient>
</defs>`;

const path = (pts) => `M${pts.map(([x, y]) => `${+x.toFixed(2)} ${+y.toFixed(2)}`).join('L')}Z`;
/** Bloco de pedra: contorno escuro, beira clara por dentro e rachaduras (linhas com um fio de luz ao lado). */
function stone(pts, fill = 'medio', cracks = [], rim = 0.5) {
  const id = `c${uid++}`;
  const d = path(pts);
  const c = cracks
    .map((k) => {
      const l = `M${k.map((p) => p.join(' ')).join('L')}`;
      return `<path d="${l}" stroke="#d5e2ec" stroke-opacity=".28" stroke-width="1" transform="translate(.9 .9)"/><path d="${l}" stroke="${LINE}" stroke-width="1.1"/>`;
    })
    .join('');
  return `<clipPath id="${id}"><path d="${d}"/></clipPath><path d="${d}" fill="url(#${fill})"/><g clip-path="url(#${id})" fill="none"><path d="${d}" stroke="#05090d" stroke-opacity=".4" stroke-width="5" transform="translate(-1 -1.6)"/><path d="${d}" stroke="#c9d6e1" stroke-opacity="${rim}" stroke-width="4.4" transform="translate(.6 1)"/>${c}</g><path d="${d}" fill="none" stroke="${LINE}" stroke-width="1.8" stroke-linejoin="round"/>`;
}
const gold = (pts) =>
  `<path d="${path(pts)}" fill="url(#ouro)" stroke="${LINE}" stroke-width="1.5" stroke-linejoin="round"/>`;
const mirrorX = (cx, body) => `<g transform="translate(${2 * cx} 0) scale(-1 1)">${body}</g>`;
const mirrorY = (cy, body) => `<g transform="translate(0 ${2 * cy}) scale(1 -1)">${body}</g>`;
function save(name, box, body) {
  const [x, y, w, h] = box;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w * 2}" height="${h * 2}">${DEFS}${body}</svg>\n`;
  writeFileSync(new URL(`${name}.svg`, OUT), svg);
  console.log(`${name}.svg  ${(svg.length / 1024).toFixed(1)} KB`);
}
/** Arco grosso (faixa de anel) entre dois ângulos em graus. */
function band(cx, cy, r0, r1, a0, a1, step = 4, jag0 = 0, jag1 = 0) {
  const p = (r, a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
  const n = Math.max(2, Math.round((a1 - a0) / step));
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(p(r1, a0 + ((a1 - a0) * i) / n));
  const bite = (a, j, out) =>
    [0.75, 0.55, 0.35, 0.18].map((t, i) => p(r0 + (r1 - r0) * (out ? t : 1 - t), a + j * (i % 2 ? 1 : -0.6)));
  if (jag1) pts.push(...bite(a1, jag1, true));
  for (let i = n; i >= 0; i--) pts.push(p(r0, a0 + ((a1 - a0) * i) / n));
  if (jag0) pts.push(...bite(a0, -jag0, false));
  return pts;
}

// --- Vida e energia -------------------------------------------------------------------------------------------
{
  const plate = stone(
    [
      [30, 40],
      [45, 25],
      [95, 25],
      [110, 40],
      [110, 97],
      [95, 112],
      [45, 112],
      [30, 97],
    ],
    'escuro',
  );
  const arcs = [-70, 20, 110, 200].map((a) => gold(band(70, 68.5, 38, 44, a, a + 50, 5))).join('');
  const diamond =
    stone(
      [
        [70, 24],
        [70, 68.5],
        [26, 68.5],
      ],
      'medio',
      [
        [
          [47, 47],
          [58, 58],
        ],
      ],
    ) +
    stone(
      [
        [70, 24],
        [114, 68.5],
        [70, 68.5],
      ],
      'claro',
      [
        [
          [93, 47],
          [82, 58],
        ],
      ],
      0.35,
    ) +
    stone(
      [
        [26, 68.5],
        [70, 68.5],
        [70, 113],
      ],
      'escuro',
      [
        [
          [47, 90],
          [58, 79],
        ],
      ],
    ) +
    stone(
      [
        [114, 68.5],
        [70, 113],
        [70, 68.5],
      ],
      'medio',
      [
        [
          [93, 90],
          [82, 79],
        ],
      ],
      0.3,
    ) +
    `<path d="M70 30V56M70 83V107" stroke="${CYAN}" stroke-opacity=".8" stroke-width="1.2"/>` +
    `<path d="M53 56H87L84 76 70 86 56 76z" fill="#16262f" stroke="${LINE}" stroke-width="1.5"/>`;
  const name =
    gold([
      [95, 29],
      [207, 29],
      [222, 45],
      [95, 45],
    ]) + `<path d="M95 31.5H205.500L217 45H95z" fill="#1b2832" stroke="${LINE}"/>`;
  const frame = stone(
    [
      [100, 45],
      [363, 45],
      [367, 49.5],
      [350, 72],
      [323, 72],
      [309, 91],
      [100, 91],
    ],
    'medio',
    [
      [
        [181, 45],
        [179, 50],
      ],
      [
        [283, 45],
        [285, 50],
      ],
      [
        [227, 85],
        [229, 91],
      ],
    ],
  );
  const slot = (d) => `<path d="${d}" fill="#0c151d" stroke="${LINE}" stroke-width="1.4"/>`;
  save(
    'vitais',
    [10, 8, 362, 122],
    name + frame + slot('M118 50H357L342 66.5H128z') + slot('M128 73H315L305 85.5H119z') + plate + arcs + diamond,
  );
}

// --- Radar ----------------------------------------------------------------------------------------------------
{
  const C = [128, 122];
  const at = (r, a) => [+(C[0] + r * Math.cos(a)).toFixed(1), +(C[1] + r * Math.sin(a)).toFixed(1)];
  const seg = (a0, a1, fill, j0 = 0, j1 = 0) => {
    const mid = (((a0 + a1) / 2) * Math.PI) / 180;
    return stone(band(...C, 88, 103, a0, a1, 4, j0, j1), fill, [
      [at(104, mid), at(98, mid + 0.04), at(94, mid + 0.02)],
    ]);
  };
  const ring =
    seg(-124, -76, 'claro', 2) +
    seg(-74.5, -46, 'claro') +
    seg(-44.5, 8, 'medio') +
    seg(9.5, 55, 'escuro', 0, 2) +
    seg(69, 104, 'barro', 2) +
    seg(105.5, 150, 'escuro') +
    seg(151.5, 203, 'medio') +
    seg(204.5, 223, 'claro', 0, 2);
  let teeth = '';
  for (let i = 0; i < 4; i++)
    teeth += `<path transform="rotate(${i * 90} ${C})" d="M${C[0] - 3.5} 41l3.500-6 3.500 6z"/>`;
  save(
    'radar',
    [0, 0, 256, 244],
    ring +
      `<circle cx="${C[0]}" cy="${C[1]}" r="82" fill="none" stroke="${CYAN}" stroke-opacity=".85" stroke-width="2"/><g fill="${CYAN}">${teeth}</g>`,
  );
}

// --- Bússola (ponta esquerda; a direita é ela espelhada) --------------------------------------------------------
save(
  'bussola',
  [-62, -4, 110, 64],
  stone(
    [
      [8, 10],
      [14, 4],
      [34, 4],
      [37, 7],
      [29, 21],
      [29, 35],
      [37, 49],
      [34, 52],
      [14, 52],
      [8, 46],
      [8, 34],
      [13, 28],
      [8, 22],
    ],
    'escuro',
    [
      [
        [30, 11],
        [17, 11],
        [14, 16],
        [20, 19],
      ],
      [
        [30, 46],
        [22, 39],
        [15, 43],
      ],
    ],
    0.4,
  ) +
    gold([
      [36, 6],
      [42.5, 6],
      [33.5, 21],
      [33.5, 35],
      [42.5, 50],
      [36, 50],
      [28, 36],
      [28, 20],
    ]),
);

// --- Relógio --------------------------------------------------------------------------------------------------
{
  const c =
    stone(
      [
        [5, 11],
        [12, 4],
        [27, 4],
        [23, 11],
        [16, 12],
        [13, 16],
        [13, 23],
        [5, 23],
      ],
      'medio',
    ) +
    gold([
      [27, 4],
      [33, 4],
      [29, 11],
      [23, 11],
    ]);
  const half = c + mirrorY(33, c);
  save(
    'relogio',
    [0, 0, 177, 66],
    `<rect x="9" y="8" width="159" height="50" rx="6" fill="url(#vidro)" fill-opacity=".88" stroke="#5b6b79" stroke-width="2.500"/><rect x="7.500" y="6.500" width="162" height="53" rx="7" fill="none" stroke="${LINE}" stroke-width="1.2"/>` +
      half +
      mirrorX(88.5, half),
  );
}

// --- Barra de baixo -------------------------------------------------------------------------------------------
{
  const CY = 59.5;
  const edge =
    stone(
      [
        [46, 13],
        [88, 13],
        [96, 17],
        [96, 25],
        [40, 25],
      ],
      'noite',
      [
        [
          [74, 25],
          [70, 18],
        ],
      ],
    ) +
    stone(
      [
        [96, 16],
        [180, 16],
        [180, 25],
        [96, 25],
      ],
      'noite',
      [
        [
          [148, 16],
          [152, 21],
        ],
      ],
    ) +
    stone(
      [
        [180, 16],
        [276, 16],
        [268, 25],
        [180, 25],
      ],
      'noite',
    );
  const corner =
    gold([
      [18, 32],
      [18, 28],
      [34, 11],
      [46, 11],
      [34, 25],
      [30, 32],
    ]) + `<path d="M20 25L32 12" stroke="${CYAN}" stroke-width="2"/>`;
  const side = stone(
    [
      [14, 32],
      [27, 32],
      [27, 87],
      [14, 87],
      [11, 83],
      [11, 36],
    ],
    'noite',
    [
      [
        [27, 48],
        [19, 54],
        [21, 60],
      ],
    ],
  );
  const tip = gold([
    [268, 25],
    [281, 11],
    [293, 11],
    [281, 25],
  ]);
  const left = edge + mirrorY(CY, edge) + side + corner + mirrorY(CY, corner) + tip + mirrorY(CY, tip);
  save(
    'barra',
    [-6, -46, 622, 168],
    `<rect x="27" y="25" width="556" height="69" rx="5" fill="#0c2028" fill-opacity=".78"/>` +
      left +
      mirrorX(305, left) +
      `<rect x="27" y="25" width="556" height="69" rx="5" fill="none" stroke="${CYAN}" stroke-opacity=".8" stroke-width="1.5"/>` +
      `<path d="M305 8l8 9-8 9-8-9z" fill="url(#cristal)" stroke="${LINE}" stroke-width="1.5"/>`,
  );
}

// --- Engrenagem -----------------------------------------------------------------------------------------------
{
  const c = gold([
    [1, 18],
    [1, 9],
    [9, 1],
    [18, 1],
    [18, 8],
    [12, 8.5],
    [8.5, 12],
    [8, 18],
  ]);
  const half = c + mirrorY(26, c);
  const bar = stone(
    [
      [17, 1.5],
      [35, 1.5],
      [35, 8],
      [17, 8],
    ],
    'noite',
  );
  const teeth = Array.from(
    { length: 8 },
    (_, i) => `<rect x="-2.500" y="-11.500" width="5" height="6" rx="1.2" transform="rotate(${i * 45})"/>`,
  ).join('');
  save(
    'engrenagem',
    [0, 0, 52, 52],
    `<rect x="5" y="5" width="42" height="42" rx="8" fill="#141d23"/>` +
      [0, 90, 180, 270].map((a) => `<g transform="rotate(${a} 26 26)">${bar}</g>`).join('') +
      half +
      mirrorX(26, half) +
      `<g transform="translate(26 26)" fill="#b9c0c4">${teeth}<circle r="6.200" fill="none" stroke="#b9c0c4" stroke-width="4.500"/></g>`,
  );
}

// --- Sol e lua do relógio -------------------------------------------------------------------------------------
const rays = Array.from({ length: 8 }, (_, i) => `<path d="M0-12.500v-4" transform="rotate(${i * 45})"/>`).join('');
save(
  'sol',
  [-20, -20, 40, 40],
  `<circle r="9.500" fill="#f7b942" stroke="${LINE}" stroke-width="1.5"/><g stroke="#ffe0a0" stroke-width="2.200" stroke-linecap="round">${rays}</g>`,
);
save(
  'lua',
  [-20, -20, 40, 40],
  `<path d="M5-12A13 13 0 1 0 12 6 11 11 0 0 1 5-12z" fill="#dfe8ff" stroke="${LINE}" stroke-width="1.5"/><circle cx="10" cy="-9" r="1.300" fill="#bff6ff"/><circle cx="14" cy="-2" r=".9" fill="#bff6ff"/>`,
);
