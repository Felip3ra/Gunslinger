import { Columns2, Expand, Minus, Plus, Shrink, Undo2 } from 'lucide-react';
import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { changedWords, pairLines, sideRows } from '@shared/git/diff';
import type { TextRange } from '@shared/git/merge';
import type { DiffHunk, DiffLine } from '@shared/git/types';
import { formatBytes } from '@shared/tunnels';
import type { GitAction } from '@shared/git/actions';
import { confirmAction, loadDiff, runGit, setDiffOptions } from '../../git';
import { editFile } from '../../git-history';
import { useStore } from '../../store';
import { ActionButton } from './ActionButton';
import { useVirtualRows } from './use-virtual';

const ROW = 20;
/** Uma linha minificada de megabytes travaria a página. */
const MAX_CHARS = 2000;
const SIGNS: Record<DiffLine['type'], string> = { add: '+', del: '-', context: ' ', note: '\\' };

/** Linhas escolhidas de um trecho, para operar só nelas. */
interface Picked {
  /** Diff em que foram escolhidas: noutro, a escolha não vale. */
  diffId: string;
  hunk: number;
  lines: ReadonlySet<number>;
  /** De onde o Shift estende. */
  anchor: number;
}

/** Uma linha da tela: cabeçalho de trecho, linha única ou os dois lados (índices em `lines` do trecho). */
type Row = { hunk: number; heading: string } | { hunk: number; line: number } | { hunk: number; left: number | null; right: number | null };

type HunkType = 'stageHunk' | 'unstageHunk' | 'discardHunk';

function HunkButtons({ tabKey, path, staged, hunk, diffId, lines }: { tabKey: string; path: string; staged: boolean; hunk: number; diffId: string; lines: number[] | null }): JSX.Element {
  const busy = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const action = (type: HunkType): GitAction => ({ type, path, hunk, diffId, ...(lines ? { lines } : {}) });
  const what = !lines ? 'trecho' : lines.length === 1 ? '1 linha' : `${lines.length} linhas`;
  const button = (type: 'stageHunk' | 'unstageHunk', icon: JSX.Element, verb: string): JSX.Element => (
    <ActionButton tabKey={tabKey} disabled={busy} title={lines ? `${verb} ${what}` : `${verb} o trecho`} ariaLabel={lines ? `${verb} ${what}` : `${verb} o trecho ${hunk + 1}`} action={() => action(type)} onRun={() => void runGit(tabKey, action(type))}>
      {icon} {what}
    </ActionButton>
  );
  return (
    <span className="git-hunk-actions">
      {staged ? (
        <ActionButton tabKey={tabKey} disabled={busy} title={`Desfazer o preparo ${lines ? `de ${what}` : 'do trecho'}`} ariaLabel={`Desfazer o preparo ${lines ? `de ${what}` : `do trecho ${hunk + 1}`}`} action={() => action('unstageHunk')} onRun={() => void runGit(tabKey, action('unstageHunk'))}>
          <Minus /> {what}
        </ActionButton>
      ) : (
        <>
          {button('stageHunk', <Plus />, 'Preparar')}
          <button
            className="icon"
            disabled={busy}
            title={lines ? `Descartar ${what}…` : 'Descartar o trecho…'}
            aria-label={lines ? `Descartar ${what}` : `Descartar o trecho ${hunk + 1}`}
            onClick={() =>
              void confirmAction(tabKey, action('discardHunk'), {
                title: lines ? 'Descartar linhas' : 'Descartar trecho',
                message: lines
                  ? `${what} de ${path} ${lines.length === 1 ? 'volta' : 'voltam'} ao que está preparado ou no último commit. O que você escreveu ${lines.length === 1 ? 'nela' : 'nelas'} será perdido e não pode ser recuperado.`
                  : `O trecho ${hunk + 1} de ${path} volta ao que está preparado ou no último commit. O que você escreveu nele será perdido e não pode ser recuperado.`,
                confirm: 'Descartar',
              })
            }
          >
            <Undo2 />
          </button>
        </>
      )}
    </span>
  );
}

function Text({ text, words }: { text: string; words: TextRange[] | null }): JSX.Element {
  if (text.length > MAX_CHARS) return <>{`${text.slice(0, MAX_CHARS)}…`}</>;
  if (!words) return <>{text}</>;
  const parts: (string | JSX.Element)[] = [];
  let at = 0;
  for (const { from, to } of words) {
    parts.push(text.slice(at, from), <mark key={from}>{text.slice(from, to)}</mark>);
    at = to;
  }
  return <>{[...parts, text.slice(at)]}</>;
}

interface LinesProps {
  hunks: DiffHunk[];
  sideBySide: boolean;
  actions: (hunk: number) => JSX.Element | null;
  /** null: as linhas não podem ser usadas sozinhas. */
  pick: ((hunk: number, line: number, extend: boolean) => void) | null;
  picked: Picked | null;
}

const changed = (line: DiffLine | undefined): boolean => line?.type === 'add' || line?.type === 'del';

function Lines({ hunks, sideBySide, actions, pick, picked }: LinesProps): JSX.Element {
  const rows = useMemo<Row[]>(
    () => hunks.flatMap((h, hunk): Row[] => [{ hunk, heading: `@@ linha ${h.newStart} @@ ${h.heading}` }, ...(sideBySide ? sideRows(h.lines).map((r) => ({ hunk, ...r })) : h.lines.map((_, line) => ({ hunk, line })))]),
    [hunks, sideBySide],
  );
  const pairs = useMemo(() => hunks.map((h) => pairLines(h.lines)), [hunks]);
  const { ref, first, last, onScroll, reveal } = useVirtualRows(rows.length, ROW);
  const longest = useMemo(() => hunks.reduce((max, h) => h.lines.reduce((m, l) => Math.max(m, Math.min(MAX_CHARS, l.text.length + 3 * (l.text.match(/\t/g)?.length ?? 0))), max), 0), [hunks]);
  // Teclado: a linha em que Espaço marca.
  const [cursor, setCursor] = useState<{ hunk: number; line: number } | null>(null);
  const content = useRef<HTMLDivElement>(null);

  const wordsOf = (hunk: number, index: number): TextRange[] | null => {
    const lines = hunks[hunk]!.lines;
    const other = pairs[hunk]!.get(index);
    if (other === undefined) return null;
    const removed = lines[index]!.type === 'del';
    const words = changedWords(lines[removed ? index : other]!.text, lines[removed ? other : index]!.text);
    return words && (removed ? words.before : words.after);
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!pick) return;
    if (e.key === ' ' && cursor) {
      e.preventDefault();
      return pick(cursor.hunk, cursor.line, false);
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = hunks.flatMap((h, hunk) => h.lines.flatMap((l, line) => (changed(l) ? [{ hunk, line }] : [])));
    const at = cursor ? all.findIndex((c) => c.hunk === cursor.hunk && c.line === cursor.line) : -1;
    const next = all[at < 0 ? 0 : Math.max(0, Math.min(all.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    setCursor(next);
    if (e.shiftKey && (!cursor || cursor.hunk === next.hunk)) pick(next.hunk, next.line, true);
    reveal(rows.findIndex((r) => r.hunk === next.hunk && ('line' in r ? r.line === next.line : 'left' in r && (r.left === next.line || r.right === next.line))));
  };

  const cell = (hunk: number, index: number, numbers: (number | null)[]): JSX.Element => {
    const line = hunks[hunk]!.lines[index]!;
    const canPick = pick && changed(line);
    return (
      <>
        <span
          className={`git-gutter ${canPick ? 'pickable' : ''}`}
          title={canPick ? 'Escolher só esta linha (Shift+clique: até aqui)' : undefined}
          data-testid={canPick ? 'diff-pick' : undefined}
          onMouseDown={(e) => {
            if (!canPick || e.button !== 0) return;
            // Shift+clique também selecionaria o texto.
            if (e.shiftKey) e.preventDefault();
            setCursor({ hunk, line: index });
            pick(hunk, index, e.shiftKey);
          }}
        >
          {numbers.map((n, i) => (
            <span key={i} className="git-num">
              {n}
            </span>
          ))}
          <span className="git-sign">{SIGNS[line.type]}</span>
        </span>
        <span className="git-text">
          <Text text={line.text} words={wordsOf(hunk, index)} />
        </span>
      </>
    );
  };
  const classOf = (hunk: number, index: number): string => {
    const isPicked = picked?.hunk === hunk && picked.lines.has(index);
    return `${hunks[hunk]!.lines[index]!.type} ${isPicked ? 'picked' : ''} ${cursor?.hunk === hunk && cursor.line === index ? 'cursor' : ''}`;
  };
  const testId = (hunk: number, index: number): string => `diff-${hunks[hunk]!.lines[index]!.type}`;

  const render = (r: Row, style: CSSProperties, key: number): JSX.Element => {
    if ('heading' in r)
      return (
        <div key={key} className="git-line hunk" style={style}>
          {actions(r.hunk)}
          {r.heading}
        </div>
      );
    if ('line' in r) {
      const line = hunks[r.hunk]!.lines[r.line]!;
      return (
        <div key={key} className={`git-line ${classOf(r.hunk, r.line)}`} style={style} data-testid={testId(r.hunk, r.line)}>
          {cell(r.hunk, r.line, [line.oldLine, line.newLine])}
        </div>
      );
    }
    const half = (index: number | null, side: 'left' | 'right'): JSX.Element =>
      index === null ? (
        <div className="git-half none" />
      ) : (
        <div className={`git-half ${classOf(r.hunk, index)}`} data-testid={r.left === r.right && side === 'left' ? undefined : testId(r.hunk, index)}>
          {cell(r.hunk, index, [side === 'left' ? hunks[r.hunk]!.lines[index]!.oldLine : hunks[r.hunk]!.lines[index]!.newLine])}
        </div>
      );
    return (
      <div key={key} className="git-line side" style={style}>
        {half(r.left, 'left')}
        {half(r.right, 'right')}
      </div>
    );
  };
  const visible = rows.slice(first, last).map((r, i) => render(r, { top: (first + i) * ROW }, first + i));
  return (
    <div
      className={`git-diff-lines ${sideBySide ? 'side-by-side' : ''}`}
      ref={ref}
      onScroll={() => {
        onScroll();
        // Lado a lado, as duas metades ficam paradas e só o texto delas anda.
        if (sideBySide) content.current?.style.setProperty('--shift', `${-(ref.current?.scrollLeft ?? 0)}px`);
      }}
      onKeyDown={onKeyDown}
      tabIndex={0}
      aria-label={`Alterações do arquivo${pick ? '. Setas andam pelas linhas mudadas, e Espaço escolhe uma' : ''}`}
      data-testid="git-diff"
    >
      {sideBySide ? (
        <div style={{ height: rows.length * ROW, minWidth: `calc(50% + ${longest + 2}ch + 60px)` }}>
          <div ref={content} className="git-sides" style={{ height: rows.length * ROW }}>
            {visible}
          </div>
        </div>
      ) : (
        <div style={{ height: rows.length * ROW, minWidth: `calc(${longest + 4}ch + 100px)`, position: 'relative' }}>{visible}</div>
      )}
    </div>
  );
}

function Images({ images: { before, after } }: { images: { before: string | null; after: string | null } }): JSX.Element {
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const side = (label: string, src: string | null): JSX.Element => (
    <figure>
      <figcaption>
        {label} {src && <small>{sizes[label]}</small>}
      </figcaption>
      {src ? <img src={src} alt={`Imagem: ${label.toLowerCase()}`} onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; setSizes((s) => ({ ...s, [label]: `${w} × ${h}` })); }} /> : <p className="git-empty">{label === 'Antes' ? 'O arquivo não existia.' : 'O arquivo foi excluído.'}</p>}
    </figure>
  );
  return (
    <div className="git-images" data-testid="git-images">
      {side('Antes', before)}
      {side('Depois', after)}
    </div>
  );
}

/** Diff do arquivo selecionado. */
export function DiffView({ tabKey }: { tabKey: string }): JSX.Element {
  const file = useStore((s) => s.gitPanels[tabKey]!.file);
  const diff = useStore((s) => s.gitPanels[tabKey]!.diff);
  const wide = useStore((s) => s.gitPanels[tabKey]!.wide);
  const sideBySide = useStore((s) => s.ui?.gitDiff.sideBySide ?? false);
  const ignoreSpace = useStore((s) => s.ui?.gitDiff.ignoreSpace ?? false);
  const [choice, setChoice] = useState<Picked | null>(null);
  const diffId = diff?.kind === 'text' && file?.kind === 'local' ? diff.id : null;
  const picked = choice && choice.diffId === diffId ? choice : null;
  const hunks = diff?.kind === 'text' ? diff.hunks : null;

  const pick = (hunk: number, line: number, extend: boolean): void => {
    const same = picked?.hunk === hunk ? picked : null;
    // Uma escolha vale para um trecho só: cada operação é um patch.
    const lines = new Set(same?.lines ?? []);
    if (extend && same) {
      for (let i = Math.min(same.anchor, line); i <= Math.max(same.anchor, line); i++) if (changed(hunks![hunk]!.lines[i])) lines.add(i);
      return setChoice({ ...same, lines });
    }
    if (!lines.delete(line)) lines.add(line);
    setChoice(lines.size > 0 ? { diffId: diffId!, hunk, lines, anchor: line } : null);
  };
  if (!file) return <div className="git-diff git-empty">Selecione um arquivo para ver as alterações.</div>;
  const staged = file.kind === 'local' && file.group === 'staged';
  const buttons = (hunk: number, lines: number[] | null): JSX.Element | null => (diffId ? <HunkButtons tabKey={tabKey} path={file.path} staged={staged} hunk={hunk} diffId={diffId} lines={lines} /> : null);
  return (
    <section className="git-diff" aria-label={`Diff de ${file.path}`}>
      <header title={file.path}>
        <span className="git-path">{file.path}</span>
        <button className="small" title="Abrir o arquivo da pasta, para ler ou editar" data-testid="git-open-file" onClick={() => editFile(tabKey, file.path)}>
          Abrir
        </button>
        {(file.kind !== 'local' || file.group !== 'untracked') &&
          (['file', 'blame'] as const).map((kind) => (
            <button key={kind} className="small" title={kind === 'file' ? 'Commits que mudaram este arquivo' : 'Quem escreveu cada linha'} onClick={() => useStore.getState().updateGit(tabKey, { wide: false, view: { kind, path: file.path, hash: file.kind === 'commit' ? file.hash : file.kind === 'compare' ? file.to : null } })}>
              {kind === 'file' ? 'Histórico' : 'Autoria'}
            </button>
          ))}
        <span className="git-diff-options" role="group" aria-label="Como mostrar o diff">
          <button className="small" aria-pressed={ignoreSpace} title="Esconder mudanças que são só de espaços (git diff -w)" data-testid="diff-spaces" onClick={() => void setDiffOptions(tabKey, { ignoreSpace: !ignoreSpace })}>
            Ignorar espaços
          </button>
          <button className="icon" aria-pressed={sideBySide} title="Lado a lado: antes à esquerda, depois à direita" aria-label="Lado a lado" onClick={() => void setDiffOptions(tabKey, { sideBySide: !sideBySide })}>
            <Columns2 />
          </button>
          <button className="icon" aria-pressed={wide} title={wide ? 'Voltar a mostrar as branches e o grafo' : 'Ampliar: usar a largura toda do painel'} aria-label="Ampliar o diff" onClick={() => useStore.getState().updateGit(tabKey, { wide: !wide })}>
            {wide ? <Shrink /> : <Expand />}
          </button>
        </span>
      </header>
      {picked && (
        <div className="git-picked" role="status" data-testid="git-picked">
          {buttons(picked.hunk, [...picked.lines].sort((a, b) => a - b))}
          <span>só o que está escolhido</span>
          <button className="small" onClick={() => setChoice(null)}>
            Limpar
          </button>
        </div>
      )}
      {!diff && <p className="git-empty">Lendo…</p>}
      {diff?.kind === 'binary' && (diff.images ? <Images key={JSON.stringify(file)} images={diff.images} /> : <p className="git-empty">Arquivo binário: não há texto para comparar.</p>)}
      {diff?.kind === 'error' && <p className="git-empty field-error">{diff.message}</p>}
      {diff?.kind === 'tooLarge' && (
        <div className="git-empty" data-testid="git-diff-large">
          <p>
            Diff muito grande: {formatBytes(diff.bytes)}
            {diff.lines > 0 && `, ${diff.lines.toLocaleString('pt-BR')} linhas`}.
          </p>
          {diff.forced ? <p>Grande demais para o painel. Use a linha de comando.</p> : <button onClick={() => void loadDiff(tabKey, file, true)}>Mostrar mesmo assim</button>}
        </div>
      )}
      {hunks &&
        (hunks.length > 0 ? (
          <Lines key={JSON.stringify([file, sideBySide])} hunks={hunks} sideBySide={sideBySide} actions={(hunk) => buttons(hunk, null)} pick={diffId ? pick : null} picked={picked} />
        ) : (
          <p className="git-empty">{ignoreSpace ? 'Só mudaram espaços, nome ou permissões.' : 'Sem mudança no conteúdo (só nome, permissões ou arquivo vazio).'}</p>
        ))}
    </section>
  );
}
