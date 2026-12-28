/* eslint-disable no-control-regex -- reconhece sequências de escape */
/**
 * Entrada que o próprio terminal gera (e não o usuário): respostas a consultas do programa, foco e mouse.
 * O xterm entrega tudo pelo mesmo `onData`; quem reage a "o usuário digitou" precisa separar os dois.
 */
const REPORTS = [
  /^\x1b\[\??\d+(?:;\d+)*\$y/, // DECRPM (modos)
  /^\x1b\[\??\d+;\d+(?:;\d+)?R/, // CPR (posição do cursor)
  /^\x1b\[\??\d+n/, // DSR (estado)
  /^\x1b\[[?>=][\d;]*c/, // DA1, DA2 e DA3
  /^\x1b\[[IO]/, // foco
  /^\x1b\[<\d+;\d+;\d+[Mm]/, // mouse SGR
  /^\x1b\[M[\s\S]{3}/, // mouse X10
  /^\x1b\[\d+(?:;\d+)*t/, // tamanho da janela
  /^\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/, // OSC (cores)
  /^\x1bP[^\x1b]*\x1b\\/, // DCS (DECRQSS, XTVERSION)
];
/** Shift/Alt/Ctrl+F3 usa a mesma forma do CPR: `ESC[1;<modificador>R`. O prompt nunca está na linha 1 com CPR de coluna 2 a 8. */
const MODIFIED_F3 = /^\x1b\[1;[2-8]R$/;

export function isTerminalReport(data: string): boolean {
  if (!data.startsWith('\x1b') || MODIFIED_F3.test(data)) return false;
  let rest = data;
  while (rest) {
    const match = REPORTS.map((r) => r.exec(rest)).find(Boolean);
    if (!match) return false;
    rest = rest.slice(match[0].length);
  }
  return true;
}
