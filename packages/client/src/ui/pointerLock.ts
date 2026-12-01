/**
 * Pede o cursor travado no canvas. Sem clique do usuário o navegador recusa (NotAllowedError); isso é esperado ao fechar
 * menus por tecla, então a recusa é ignorada em vez de virar erro no console.
 */
export function lockPointer(canvas: HTMLCanvasElement): void {
  try {
    const result = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    result?.catch(() => undefined);
  } catch {
    // navegadores antigos lançam em vez de rejeitar
  }
}
