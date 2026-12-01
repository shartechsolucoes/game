// Diagnóstico (dev): cada vez que o processo fica preso mais de 50 ms, guarda quanto e o último evento marcado.
// Aparece em /health como `lag` (os 30 mais recentes). Ping alto no jogo = sala presa aqui.
export const lagLog: { at: string; ms: number; after: string }[] = [];
let lastMark = 'início';

/** Marca o que o servidor está fazendo agora: se o processo prender logo depois, o registro diz o quê. */
export function markLag(what: string): void {
  lastMark = what;
}

if (process.env.NODE_ENV !== 'production') {
  let expected = performance.now() + 20;
  setInterval(() => {
    const now = performance.now();
    const late = now - expected;
    if (late > 50) {
      lagLog.push({ at: new Date().toISOString().slice(11, 19), ms: Math.round(late), after: lastMark });
      if (lagLog.length > 30) lagLog.shift();
    }
    expected = now + 20;
  }, 20).unref();
}
