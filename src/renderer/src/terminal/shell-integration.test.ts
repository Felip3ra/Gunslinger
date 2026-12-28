import { describe, expect, it, vi } from 'vitest';
import { parseOsc633Property, parseOsc99, ShellIntegrationTracker, type BufferReader, type CommandEvent } from './shell-integration';

/** Buffer falso: linhas de texto, cursor ajustável e marcação de linhas quebradas. */
function fakeBuffer() {
  const lines: string[] = [];
  const wrapped = new Set<number>();
  let cursor = { x: 0, y: 0 };
  const reader: BufferReader = {
    cursor: () => cursor,
    lineText: (y, fromX = 0) => (lines[y] === undefined ? null : lines[y]!.slice(fromX)),
    isWrapped: (y) => wrapped.has(y),
    textBetween: (y, from, to) => (lines[y] ?? '').padEnd(to ?? 0).slice(from, to),
    after: (y, x) => {
      const rest = (lines[y] ?? '').slice(x);
      const [text = '', ghost] = rest.split('░');
      return { text, ghost: ghost !== undefined };
    },
  };
  return {
    reader,
    lines,
    wrapped,
    setCursor: (x: number, y: number) => void (cursor = { x, y }),
  };
}

function setup() {
  const buf = fakeBuffer();
  let t = 0;
  const ends: CommandEvent[] = [];
  const rereads: (() => string)[] = [];
  const events = {
    onCwd: vi.fn(),
    onCommandStart: vi.fn(),
    onCommandEnd: (e: CommandEvent, reread: () => string) => {
      ends.push(e);
      rereads.push(reread);
    },
  };
  const tracker = new ShellIntegrationTracker(buf.reader, events, () => t);
  return { buf, tracker, events, ends, rereads, advance: (ms: number) => void (t += ms) };
}

describe('parseOsc99', () => {
  it('aceita caminho com e sem aspas', () => {
    expect(parseOsc99('9;"C:\\src"')).toBe('C:\\src');
    expect(parseOsc99('9;C:\\x')).toBe('C:\\x');
    expect(parseOsc99('4;x')).toBeNull();
  });
});

describe('ShellIntegrationTracker', () => {
  it('última letra desenhada depois da marca do fim: a releitura completa; tela limpa mantém o lido', () => {
    const { buf, tracker, ends, rereads } = setup();
    buf.lines[0] = 'C:\\>';
    tracker.osc133('A');
    buf.setCursor(4, 0);
    tracker.osc133('B');
    tracker.beforeInput('d');
    buf.lines[0] = 'C:\\>echo ol';
    buf.setCursor(11, 0);
    tracker.enter();
    tracker.osc133('A');
    expect(ends[0]!.command).toBe('echo ol');
    buf.lines[0] = 'C:\\>echo ola';
    expect(rereads[0]!()).toBe('echo ola');
    buf.lines[0] = 'C:\\>';
    expect(rereads[0]!()).toBe('echo ol');
  });

  it('PowerShell/CMD (sem marca C): Enter inicia, prompt seguinte termina com o código da marca D', () => {
    const { buf, tracker, events, ends, advance } = setup();
    buf.lines[0] = 'PS C:\\> ';
    tracker.osc133('A');
    buf.setCursor(8, 0);
    tracker.osc133('B');
    buf.lines[0] = 'PS C:\\> npm run build';
    buf.setCursor(21, 0);
    tracker.enter();
    expect(events.onCommandStart).toHaveBeenCalledTimes(1);
    advance(2500);
    tracker.osc133('D;2');
    expect(ends).toEqual([{ command: 'npm run build', durationMs: 2500, exitCode: 2 }]);
  });

  it('Enter em linha vazia não é comando', () => {
    const { buf, tracker, events } = setup();
    buf.lines[0] = '> ';
    tracker.osc133('A');
    buf.setCursor(2, 0);
    tracker.osc133('B');
    tracker.enter();
    expect(events.onCommandStart).not.toHaveBeenCalled();
    expect(tracker.isPromptReady).toBe(true);
  });

  it('CMD sem marca D: a volta do prompt encerra com código desconhecido', () => {
    const { buf, tracker, ends } = setup();
    buf.lines[0] = 'C:\\>dir';
    tracker.osc133('A');
    buf.setCursor(4, 0);
    tracker.osc133('B');
    buf.setCursor(7, 0);
    tracker.enter();
    tracker.osc133('A');
    expect(ends[0]).toMatchObject({ command: 'dir', exitCode: null });
  });

  it('bash: marca C inicia (Enter não duplica) e lê linhas quebradas no fim', () => {
    const { buf, tracker, ends } = setup();
    tracker.osc133('A');
    buf.lines[3] = '$ echo um-comando-';
    buf.lines[4] = 'muito-longo';
    buf.wrapped.add(4);
    buf.setCursor(2, 3);
    tracker.osc133('B');
    tracker.osc133('C');
    tracker.enter();
    tracker.osc133('D;0');
    expect(ends).toEqual([{ command: 'echo um-comando-muito-longo', durationMs: 0, exitCode: 0 }]);
    expect(tracker.hasCommandStartMark).toBe(true);
  });

  it('ConPTY antigo: marca B antes do texto do prompt não leva o banner para o comando', () => {
    const { buf, tracker, ends } = setup();
    buf.lines[0] = 'Microsoft Windows [Version 10.0]';
    buf.setCursor(32, 0);
    tracker.osc133('A');
    tracker.osc133('B');
    buf.lines[1] = '(c) Microsoft Corporation.';
    buf.lines[3] = 'C:\\>';
    buf.setCursor(4, 3);
    tracker.beforeInput();
    buf.lines[3] = 'C:\\>echo oi';
    buf.setCursor(9, 3);
    tracker.beforeInput();
    tracker.enter();
    buf.lines[3] = 'C:\\>echo oi!';
    tracker.osc133('A');
    expect(ends[0]!.command).toBe('echo oi!');
  });

  it('avisa quem espera pelo prompt', () => {
    const { tracker } = setup();
    const waiter = vi.fn();
    tracker.onPromptReady(waiter);
    expect(waiter).not.toHaveBeenCalled();
    tracker.osc133('A');
    expect(waiter).toHaveBeenCalledTimes(1);
  });

  it('OSC 9;9 informa a pasta', () => {
    const { tracker, events } = setup();
    expect(tracker.osc9('9;"D:\\x"')).toBe(true);
    expect(events.onCwd).toHaveBeenCalledWith('D:\\x');
  });
});

describe('OSC 633 (propriedades)', () => {
  it('lê a versão do Node e ignora outras propriedades', () => {
    expect(parseOsc633Property('P;NodeVersion=v20.11.0', 'NodeVersion')).toBe('v20.11.0');
    expect(parseOsc633Property('P;Cwd=C:\\src', 'NodeVersion')).toBeNull();
    expect(parseOsc633Property('P;NodeVersion=', 'NodeVersion')).toBeNull();
  });

  it('avisa a versão do Node ao rastreador', () => {
    const onNodeVersion = vi.fn();
    const buffer: BufferReader = { cursor: () => ({ x: 0, y: 0 }), lineText: () => '', isWrapped: () => false, textBetween: () => '', after: () => ({ text: '', ghost: false }) };
    const tracker = new ShellIntegrationTracker(buffer, { onCwd() {}, onCommandStart() {}, onCommandEnd() {}, onNodeVersion });
    expect(tracker.osc633('P;NodeVersion=v18.19.1')).toBe(true);
    expect(onNodeVersion).toHaveBeenCalledWith('v18.19.1');
  });
});

describe('texto digitado no prompt (currentInput)', () => {
  function typed(prompt: string, text: string, cursor = text.length) {
    const t = setup();
    t.tracker.osc133('A');
    t.buf.lines[0] = prompt;
    t.buf.setCursor(prompt.length, 0);
    t.tracker.osc133('B');
    t.tracker.beforeInput();
    t.buf.lines[0] = prompt + text;
    t.buf.setCursor(prompt.length + cursor, 0);
    return t;
  }

  it.each(['$ ', 'PS C:\\src> ', 'C:\\src>'])('prompt %j: texto com espaço no fim', (prompt) => {
    const { buf, tracker } = typed(prompt, 'git sw');
    expect(tracker.currentInput()).toEqual({ text: 'git sw', cursorAtEnd: true, ghost: false });
    // O buffer não guarda espaços no fim da linha: quem diz que existem é o cursor.
    buf.setCursor(prompt.length + 7, 0);
    expect(tracker.currentInput()?.text).toBe('git sw ');
  });

  it('cursor no meio, previsão do próprio shell e linha quebrada pela largura', () => {
    expect(typed('$ ', 'git status', 3).tracker.currentInput()).toMatchObject({ text: 'git', cursorAtEnd: false });
    expect(typed('$ ', 'git░ status', 3).tracker.currentInput()).toEqual({ text: 'git', cursorAtEnd: true, ghost: true });
    const { buf, tracker } = typed('$ ', 'npm run');
    buf.lines[1] = ' dev';
    buf.setCursor(4, 1);
    expect(tracker.currentInput()).toBeNull();
    buf.wrapped.add(1);
    expect(tracker.currentInput()?.text).toBe('npm run dev');
  });

  it('fora do prompt não há texto; antes da marca B também não', () => {
    const { tracker } = typed('$ ', 'vim');
    tracker.enter();
    expect(tracker.currentInput()).toBeNull();
    const other = setup();
    other.tracker.osc133('A');
    expect(other.tracker.currentInput()).toBeNull();
  });

  it('Ctrl+L redesenha o prompt com o texto: o começo continua depois do prompt', () => {
    const { buf, tracker } = typed('$ ', 'git');
    buf.lines[0] = '$ ';
    buf.setCursor(2, 0);
    tracker.osc133('B');
    buf.lines[0] = '$ git';
    buf.setCursor(5, 0);
    tracker.beforeInput();
    expect(tracker.currentInput()?.text).toBe('git');
  });
});
