export interface CommandEvent {
  command: string;
  durationMs: number;
  exitCode: number | null;
}

export interface Position {
  x: number;
  /** Linha absoluta no buffer (inclui o histórico). */
  y: number;
}

/** O pouco que o rastreador precisa do buffer do terminal (permite testar sem xterm). */
export interface BufferReader {
  cursor(): Position;
  lineText(y: number, fromX?: number): string | null;
  isWrapped(y: number): boolean;
  /** Texto entre duas colunas, com os espaços do fim. */
  textBetween(y: number, fromX: number, toX?: number): string;
  /** O que há a partir da coluna: texto de verdade e se há previsão esmaecida do próprio shell. */
  after(y: number, x: number): { text: string; ghost: boolean };
}

/** O que está digitado no prompt. */
export interface PromptInput {
  text: string;
  cursorAtEnd: boolean;
  /** O shell mostra uma previsão própria depois do cursor. */
  ghost: boolean;
}

export interface IntegrationEvents {
  onCwd(cwd: string): void;
  onCommandStart(): void;
  /** `reread` lê a linha do comando de novo: a marca do fim pode chegar antes do desenho das últimas letras. */
  onCommandEnd(event: CommandEvent, reread: () => string): void;
  /** Versão do Node ativa no shell (fnm), quando o script de integração a informa. */
  onNodeVersion?(version: string): void;
}

/** Valor de uma propriedade `OSC 633;P;<nome>=<valor>`, ou null. */
export function parseOsc633Property(data: string, name: string): string | null {
  const prefix = `P;${name}=`;
  if (!data.startsWith(prefix)) return null;
  const value = data.slice(prefix.length).trim();
  return value.length > 0 ? value : null;
}

/** Texto de uma OSC 9;9: o caminho pode vir entre aspas. */
export function parseOsc99(data: string): string | null {
  if (!data.startsWith('9;')) return null;
  const path = data.slice(2).trim().replace(/^"(.*)"$/, '$1');
  return path.length > 0 ? path : null;
}

/**
 * Interpreta as marcas da integração com o shell (OSC 9;9 e 133;A/B/C/D) e o Enter digitado,
 * e deriva pasta atual, início/fim de comando e prontidão do prompt.
 */
export class ShellIntegrationTracker {
  private promptReady = false;
  private sawCommandStartMark = false;
  private startedAt: number | null = null;
  private inputLineStart: Position | null = null;
  /** Nada foi digitado desde a marca B: o cursor ainda está no fim do prompt. */
  private inputPristine = false;
  /** Há texto digitado no prompt atual (que ainda não foi enviado com Enter nem descartado com Ctrl+C). */
  private typed = false;
  private commandLineStart: Position | null = null;
  private commandText = '';
  private readonly promptWaiters: (() => void)[] = [];

  constructor(
    private readonly buffer: BufferReader,
    private readonly events: IntegrationEvents,
    private readonly now: () => number = () => performance.now(),
  ) {}

  get isPromptReady(): boolean {
    return this.promptReady;
  }

  /** true quando o shell emite a marca C (bash); sem ela, o Enter marca o início do comando. */
  get hasCommandStartMark(): boolean {
    return this.sawCommandStartMark;
  }

  osc9(data: string): boolean {
    const cwd = parseOsc99(data);
    if (cwd) this.events.onCwd(cwd);
    return cwd !== null;
  }

  osc133(data: string): boolean {
    const [mark, arg] = data.split(';');
    switch (mark) {
      case 'A':
        // Sem marca D (CMD), a volta do prompt é o fim do comando.
        if (this.startedAt !== null) this.finish(null);
        this.promptReady = true;
        for (const waiter of this.promptWaiters.splice(0)) waiter();
        break;
      case 'B':
        this.inputLineStart = this.buffer.cursor();
        // Prompt redesenhado com texto já digitado (Ctrl+L): a marca chega no lugar certo.
        this.inputPristine = !this.typed;
        break;
      case 'C':
        this.sawCommandStartMark = true;
        this.start();
        break;
      case 'D':
        if (this.startedAt !== null) this.finish(arg !== undefined && /^-?\d+$/.test(arg) ? Number(arg) : null);
        break;
    }
    return true;
  }

  /** Propriedades informadas pelo script de integração (só NodeVersion por enquanto). */
  osc633(data: string): boolean {
    const node = parseOsc633Property(data, 'NodeVersion');
    if (node) this.events.onNodeVersion?.(node);
    return node !== null;
  }

  /**
   * Entrada prestes a ir para o shell. Em ConPTYs antigos (Windows 10, Server 2022) a marca B chega
   * antes do texto do prompt; na primeira tecla o prompt já foi desenhado, e o cursor diz onde ele acaba.
   */
  beforeInput(data = ''): void {
    if (!this.promptReady) return;
    this.typed = data !== '\x03';
    if (!this.inputPristine) return;
    this.inputPristine = false;
    this.inputLineStart = this.buffer.cursor();
  }

  /** Texto digitado até o cursor, lido do buffer; null fora do prompt ou sem a marca B. */
  currentInput(): PromptInput | null {
    const start = this.inputLineStart;
    if (!this.promptReady || !start) return null;
    if (this.inputPristine) return { text: '', cursorAtEnd: true, ghost: false };
    const cursor = this.buffer.cursor();
    if (cursor.y < start.y || (cursor.y === start.y && cursor.x < start.x)) return null;
    let text = '';
    for (let y = start.y; y <= cursor.y; y++) {
      // Só linhas quebradas pela largura: edição em várias linhas fica sem sugestões.
      if (y > start.y && !this.buffer.isWrapped(y)) return null;
      text += this.buffer.textBetween(y, y === start.y ? start.x : 0, y === cursor.y ? cursor.x : undefined);
    }
    let { text: rest, ghost } = this.buffer.after(cursor.y, cursor.x);
    for (let y = cursor.y + 1; this.buffer.isWrapped(y); y++) {
      const more = this.buffer.after(y, 0);
      rest += more.text;
      ghost ||= more.ghost;
    }
    return { text, cursorAtEnd: rest.trim() === '', ghost };
  }

  /** true enquanto o cursor não saiu da coluna 0 depois da marca A (prompt ainda não desenhado). */
  get isPromptPending(): boolean {
    return this.promptReady && this.buffer.cursor().x === 0;
  }

  /** Enter digitado pelo usuário. */
  enter(): void {
    this.typed = false;
    // Shells sem marca C (PowerShell, CMD): o Enter no prompt marca o início do comando.
    if (!this.sawCommandStartMark && this.promptReady && this.startedAt === null) this.start();
  }

  onPromptReady(waiter: () => void): void {
    if (this.promptReady) waiter();
    else this.promptWaiters.push(waiter);
  }

  reset(): void {
    this.promptReady = false;
    this.sawCommandStartMark = false;
    this.startedAt = null;
    this.inputLineStart = null;
    this.inputPristine = false;
    this.typed = false;
  }

  private start(): void {
    if (this.startedAt !== null) return;
    this.commandText = this.readInputLine();
    this.promptReady = false;
    // Enter em linha vazia não é comando.
    if (!this.commandText.trim() && !this.sawCommandStartMark) {
      this.promptReady = true;
      return;
    }
    this.startedAt = this.now();
    this.commandLineStart = this.inputLineStart;
    this.events.onCommandStart();
  }

  private finish(exitCode: number | null): void {
    const started = this.startedAt;
    this.startedAt = null;
    if (started === null) return;
    // Relê a linha agora: no Enter, o eco das últimas teclas podia ainda não ter chegado do shell.
    const line = this.commandLineStart;
    const command = ((line && this.readCommandLine(line)) || this.commandText).trim();
    // A linha pode já ser outra (tela limpa): só vale se continuar o que foi lido.
    const reread = (): string => {
      const text = line ? this.readCommandLine(line).trim() : '';
      return command && text.startsWith(command) ? text : command;
    };
    this.events.onCommandEnd({ command, durationMs: this.now() - started, exitCode }, reread);
  }

  /** Texto digitado no prompt até o cursor (usado no Enter, para descartar linhas vazias). */
  private readInputLine(): string {
    const start = this.inputLineStart;
    if (!start) return '';
    const last = this.buffer.cursor().y;
    let text = '';
    for (let y = start.y; y <= last; y++) text += this.buffer.lineText(y, y === start.y ? start.x : 0) ?? '';
    return text;
  }

  /** Linha do comando a partir do fim do prompt, incluindo continuações quebradas pela largura. */
  private readCommandLine(start: Position): string {
    let text = this.buffer.lineText(start.y, start.x) ?? '';
    for (let y = start.y + 1; this.buffer.isWrapped(y); y++) text += this.buffer.lineText(y) ?? '';
    return text;
  }
}
