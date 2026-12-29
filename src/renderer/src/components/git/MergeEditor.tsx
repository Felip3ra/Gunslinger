import { ArrowDown, ArrowLeft, ArrowUp, History, WandSparkles } from 'lucide-react';
import type { EditorState, StateEffect, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { conflictKey, spacesOnly } from '@shared/git/assist';
import { sameLineChanged, type MergeConflict, type MergeDraft, type MergePart, type MergeReadResult } from '@shared/git/merge';
import type { GitSides } from '@shared/git/types';
import { copyText } from '../../git';
import { editFile } from '../../git-history';
import { closeMerge, dropMerge, keepMerge, mergeSession, nextConflictFile, readMerge, saveMerge, type MergeSession } from '../../git-merge';
import { chooseSpec, createMergeState, mapScroll, mergeRanges, nextConflict, pendingOf, solutionsOf, type MergeChoice, type MergeRange } from '../../merge/merge-state';
import { languageOf } from '../../merge/languages';
import { choiceLabel, markCurrent, resultExtensions, setChoices, setLanguage, sideState, type MergeNames, type Side } from '../../merge/merge-view';
import { confirmDialog, useStore } from '../../store';
import { openMergeTab } from '../../tabs';

type Read = Extract<MergeReadResult, { ok: true }>;
const conflictsOf = (parts: readonly MergePart[]): MergeConflict[] => parts.filter((p) => typeof p !== 'string');
const knownOf = (read: Read): Map<string, string> => new Map(read.remembered.map((s) => [conflictKey(s), s.text]));
const remaining = (n: number): string => (n === 0 ? 'Nenhum conflito pendente' : n === 1 ? 'Falta 1 conflito' : `Faltam ${n} conflitos`);
/** Espaço acima de um conflito ao ir até ele: cabe o cabeçalho com os botões. */
const MARGIN = 60;

interface Editor {
  views: Record<Side | 'result', EditorView>;
  goTo(index: number, focus: boolean): void;
  pick(index: number, choice: Exclude<MergeChoice, 'edited'>): void;
  /** Um lado que estava escondido não rolou com os outros. */
  align(): void;
}

const namesOf = (sides: GitSides | null | undefined): MergeNames => ({ ours: sides?.ours ?? 'a versão atual', base: 'Antes', theirs: sides?.theirs ?? 'o stash' });
const touchedState = (state: EditorState, initial: Text): boolean => state.field(mergeRanges).some((r) => r.choice !== null) || !state.doc.eq(initial);

function newSession(read: Read, from: MergeDraft['from'], names: MergeNames, draft: MergeDraft | null): MergeSession {
  const parts = (from === 'current' ? read.current : null) ?? read.fresh;
  const state = createMergeState(parts, resultExtensions(names), draft);
  const session: MergeSession = {
    read,
    parts,
    state,
    touched: touchedState(state, createMergeState(parts).doc),
    draft() {
      return this.touched ? { id: read.id, from, text: this.state.doc.toString(), ranges: this.state.field(mergeRanges).map((r) => ({ ...r })) } : null;
    },
  };
  return session;
}

/** Liga os editores: escolhas, conflito atual e rolagem conjunta. */
function mount(hosts: Record<Side | 'result', HTMLElement>, session: MergeSession, names: MergeNames, onState: (ranges: readonly MergeRange[], current: number) => void, onChange: (state: MergeSession['state']) => void): Editor & { destroy(): void } {
  const { parts, read } = session;
  const conflicts = conflictsOf(parts);
  const known = knownOf(read);
  const first = session.state.field(mergeRanges);
  let current = Math.max(0, first.findIndex((r) => r.choice === null));

  const pick: Editor['pick'] = (index, choice) => {
    result.dispatch(chooseSpec(result.state, index, conflicts[index]!, choice, known.get(conflictKey(conflicts[index]!))));
    select(index);
  };
  const select = (index: number): void => {
    if (index === current) return;
    current = index;
    for (const v of all) markCurrent(v, index);
    onState(result.state.field(mergeRanges), current);
  };

  const result = new EditorView({
    parent: hosts.result,
    state: session.state,
    dispatchTransactions: (trs, view) => {
      const before = view.state.field(mergeRanges);
      view.update(trs);
      const now = view.state.field(mergeRanges);
      if (now !== before) {
        for (const s of sides) s.view.dispatch({ effects: setChoices.of(now.map((r) => r.choice)) });
        onState(now, current);
      }
      if (trs.some((t) => t.docChanged) || now !== before) onChange(view.state);
      if (trs.some((t) => t.selection)) {
        const { head } = view.state.selection.main;
        const at = now.findIndex((r) => r.from <= head && head < Math.max(r.to, r.from + 1));
        if (at >= 0) select(at);
      }
    },
  });
  const side = (name: Side): { view: EditorView; anchors: number[] } => {
    const { state, anchors } = sideState({ side: name, names, sources: read.sources, parts, choices: first.map((r) => r.choice), pick });
    return { view: new EditorView({ parent: hosts[name], state }), anchors };
  };
  const ours = side('ours');
  const theirs = side('theirs');
  const base = side('base');
  const sides = [ours, base, theirs];
  const all = [...sides.map((s) => s.view), result];
  for (const v of all) markCurrent(v, current);

  // Rolagem: os começos e fins dos conflitos são os pontos em comum dos três textos.
  const points = (view: EditorView): number[] => {
    const at = sides.find((s) => s.view === view)?.anchors ?? result.state.field(mergeRanges).flatMap((r) => [r.from, r.to]);
    const list = [0];
    for (const y of [...at.map((pos) => view.lineBlockAt(Math.min(pos, view.state.doc.length)).top), view.contentHeight]) list.push(Math.max(y, list.at(-1)!));
    return list;
  };
  const expected = new Map<EditorView, number>();
  let muted = 0;
  const onScroll = (event: Event): void => {
    const from = all.find((v) => v.scrollDOM === event.target);
    if (!from) return;
    const top = from.scrollDOM.scrollTop;
    // Eco da rolagem que este código fez.
    if (Math.abs((expected.get(from) ?? -9) - top) < 2) return void expected.delete(from);
    if (performance.now() >= muted) follow(from);
  };
  const follow = (from: EditorView): void => {
    const top = from.scrollDOM.scrollTop;
    const own = points(from);
    for (const v of all) {
      if (v === from) continue;
      const max = v.scrollDOM.scrollHeight - v.scrollDOM.clientHeight;
      const target = Math.round(Math.max(0, Math.min(max, mapScroll(own, points(v), top))));
      if (Math.abs(v.scrollDOM.scrollTop - target) < 1) continue;
      v.scrollDOM.scrollTop = target;
      expected.set(v, v.scrollDOM.scrollTop);
    }
  };
  for (const v of all) v.scrollDOM.addEventListener('scroll', onScroll, { passive: true });

  const goTo: Editor['goTo'] = (index, focus) => {
    const range = result.state.field(mergeRanges)[index];
    if (!range) return;
    select(index);
    muted = performance.now() + 200;
    const reveal = (pos: number): StateEffect<unknown> => EditorView.scrollIntoView(pos, { y: 'start', yMargin: MARGIN });
    for (const s of sides) s.view.dispatch({ effects: reveal(s.anchors[index * 2]!) });
    result.dispatch({ selection: { anchor: range.from }, effects: reveal(range.from) });
    if (focus) result.focus();
  };
  onState(first, current);
  return {
    views: { ours: ours.view, base: base.view, theirs: theirs.view, result },
    goTo,
    pick,
    align: () => follow(result),
    destroy: () => all.forEach((v) => v.destroy()),
  };
}

function Body({ tabKey, path, session, stale, reload }: { tabKey: string; path: string; session: MergeSession; stale: boolean; reload: () => void }): JSX.Element {
  const sides = useStore((s) => s.gitPanels[tabKey]!.snapshot!.sides);
  const inConflict = useStore((s) => s.gitPanels[tabKey]!.snapshot!.status.files.some((f) => f.path === path && f.group === 'conflict'));
  const running = useStore((s) => !!s.gitPanels[tabKey]!.running);
  const next = useStore((s) => nextConflictFile(s.gitPanels[tabKey]!.snapshot!.status.files, path));
  // Os nomes de quando o editor abriu: uma operação que termina por fora não os troca no meio.
  const [names] = useState<MergeNames>(() => namesOf(sides));
  const conflicts = useMemo(() => conflictsOf(session.parts), [session]);
  const [{ ranges, current }, setState] = useState<{ ranges: readonly MergeRange[]; current: number }>({ ranges: session.state.field(mergeRanges), current: 0 });
  const [shown, setShown] = useState<Side>('ours');
  const [showBase, setShowBase] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{ stale: boolean; message: string } | null>(stale ? { stale: true, message: 'O arquivo ou o conflito mudou por fora desde que você começou.' } : null);
  const oursRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLDivElement>(null);
  const theirsRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null);

  useEffect(() => {
    const live = { ...session };
    const initial = createMergeState(session.parts).doc;
    const mounted = mount(
      { ours: oursRef.current!, base: baseRef.current!, theirs: theirsRef.current!, result: resultRef.current! },
      session,
      names,
      (r, c) => setState({ ranges: r, current: c }),
      (state) => {
        live.state = state;
        live.touched = touchedState(state, initial);
        keepMerge(tabKey, path, live);
      },
    );
    editor.current = mounted;
    let gone = false;
    languageOf(path)
      .then((language) => {
        if (language && !gone) for (const v of Object.values(mounted.views)) setLanguage(v, language);
      })
      // Sem as cores, o editor funciona igual.
      .catch(() => undefined);
    const at = session.state.field(mergeRanges).findIndex((r) => r.choice === null);
    // Depois da primeira medida: antes dela, o editor não sabe a altura de nada.
    const frame = requestAnimationFrame(() => {
      mounted.goTo(Math.max(0, at), true);
      if (at < 0) mounted.views.result.focus();
    });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      editor.current = null;
      mounted.destroy();
    };
  }, [session, names, tabKey, path]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => editor.current?.align());
    return () => cancelAnimationFrame(frame);
  }, [shown, showBase]);

  const pending = pendingOf(ranges);
  const range = ranges[current];
  const conflict = conflicts[current];
  const step = (by: 1 | -1): void => editor.current?.goTo(nextConflict(ranges, current, by), true);
  const pick = (choice: Exclude<MergeChoice, 'edited'>): void => editor.current?.pick(current, choice);
  const known = useMemo(() => knownOf(session.read), [session]);
  const waiting = conflicts.flatMap((c, i) => (ranges[i]?.choice === null ? [{ c, i }] : []));
  const seen = waiting.filter(({ c }) => known.has(conflictKey(c)));
  const spaces = waiting.flatMap(({ c, i }) => {
    const side = spacesOnly(c);
    return side ? [{ i, side }] : [];
  });
  /** Resolve vários de uma vez, cada um com o seu desfazer, e vai ao que sobrou. */
  const pickAll = (list: { i: number; choice: Exclude<MergeChoice, 'edited'> }[]): void => {
    for (const { i, choice } of list) editor.current?.pick(i, choice);
    const state = editor.current?.views.result.state.field(mergeRanges) ?? [];
    const next = state.findIndex((r) => r.choice === null);
    editor.current?.goTo(next >= 0 ? next : list[0]!.i, true);
  };
  const text = (): string => editor.current?.views.result.state.doc.toString() ?? '';
  const finish = async (then?: string): Promise<void> => {
    setSaving(true);
    const failed = await saveMerge(tabKey, path, session, text(), editor.current ? solutionsOf(editor.current.views.result.state, conflicts) : []);
    setProblem(failed.problem);
    if (failed.saved && then) openMergeTab(tabKey, then);
    setSaving(false);
  };
  /** "pix (1a2b3c4d mensagem)" sem o commit, que já está no título do lado. */
  const short: MergeNames = { ...names, ours: names.ours.replace(/ \([0-9a-f]{8}\b.*\)$/, ''), theirs: names.theirs.replace(/ \([0-9a-f]{8}\b.*\)$/, '') };
  const both = range?.choice === 'oursFirst' || range?.choice === 'theirsFirst';
  const option = (choice: Exclude<MergeChoice, 'edited'>, label: string): JSX.Element => (
    <button className="small" aria-pressed={range?.choice === choice} title={label} onClick={() => pick(choice)}>
      {label}
    </button>
  );
  return (
    <section
      className="merge"
      aria-label={`Resolver conflitos de ${path}`}
      data-testid="merge-editor"
      onKeyDown={(e) => {
        if (e.key !== 'F8' || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
      }}
    >
      <header>
        <button className="small" title="Fechar esta aba e voltar ao painel Git. O que você fez aqui fica guardado, mesmo se fechar o app." onClick={() => void closeMerge(tabKey, path)}>
          <ArrowLeft /> Voltar ao Git
        </button>
        <strong className="git-path" title={path}>
          {path}
        </strong>
        <span className={pending > 0 ? 'merge-left' : 'merge-left done'} aria-live="polite" data-testid="merge-left">
          {remaining(pending)}
        </span>
        <span className="spacer" />
        <button className="small merge-base-toggle" aria-pressed={showBase} title="Mostrar também como o texto era antes dos dois lados" onClick={() => setShowBase(!showBase)}>
          Mostrar antes
        </button>
        <button className="small" title="Abrir o arquivo da pasta no editor configurado" onClick={() => editFile(tabKey, path, true)}>
          Editar fora
        </button>
        <button className={next ? 'small' : 'primary small'} disabled={pending > 0 || saving || running} title={pending > 0 ? remaining(pending) : 'Gravar o arquivo e marcar como resolvido'} data-testid="merge-finish" onClick={() => void finish()}>
          Concluir
        </button>
        {next && (
          <button className="primary small" disabled={pending > 0 || saving || running} title={pending > 0 ? remaining(pending) : `Gravar este arquivo e abrir ${next}`} data-testid="merge-finish-next" onClick={() => void finish(next)}>
            Concluir e ir ao próximo
          </button>
        )}
      </header>
      {(problem || !inConflict) && !saving && (
        <div className="git-notice error" role="alert" data-testid="merge-problem">
          <div>{inConflict ? problem!.message : 'Este arquivo não está mais em conflito: ele foi resolvido por fora ou a operação terminou.'} O que você fez continua aqui.</div>
          <div className="git-notice-actions">
            <button className="small" onClick={() => copyText(text())}>
              Copiar resultado
            </button>
            {inConflict && problem!.stale && (
              <button className="small" onClick={reload}>
                Ler de novo…
              </button>
            )}
            {inConflict && (
              <button className="small" onClick={() => setProblem(null)}>
                Fechar aviso
              </button>
            )}
          </div>
        </div>
      )}
      {(seen.length > 0 || spaces.length > 0) && (
        <div className="merge-assist" role="group" aria-label="Atalhos" data-testid="merge-assist">
          {seen.length > 0 && (
            <button className="small" title="Põe no resultado o que você escolheu quando este conflito apareceu antes. Dá para desfazer." onClick={() => pickAll(seen.map(({ i }) => ({ i, choice: 'remembered' })))}>
              <History /> {seen.length === 1 ? 'Repetir 1 solução anterior' : `Repetir ${seen.length} soluções anteriores`}
            </button>
          )}
          {spaces.length > 0 && (
            <button className="small" title="Num destes lados só mudaram espaços, recuo ou linhas vazias: fica o lado que mudou o conteúdo. Dá para desfazer." onClick={() => pickAll(spaces.map(({ i, side }) => ({ i, choice: side })))}>
              <WandSparkles /> {spaces.length === 1 ? 'Resolver 1 conflito só de espaço' : `Resolver ${spaces.length} conflitos só de espaço`}
            </button>
          )}
          <small>Confira no resultado antes de concluir.</small>
        </div>
      )}
      <div className="merge-switch" role="group" aria-label="Lado à mostra">
        {(['ours', 'base', 'theirs'] as const).map((s) => (
          <button key={s} className="small" aria-pressed={shown === s} title={names[s]} onClick={() => setShown(s)}>
            {short[s]}
          </button>
        ))}
      </div>
      <div className={`merge-sides show-${shown} ${showBase ? 'with-base' : ''}`}>
        <div className="merge-side ours">
          <h3 title={names.ours}>{names.ours}</h3>
          <div className="merge-host" ref={oursRef} data-testid="merge-ours" />
        </div>
        <div className="merge-side base">
          <h3>{names.base}</h3>
          <div className="merge-host" ref={baseRef} data-testid="merge-base" />
        </div>
        <div className="merge-side theirs">
          <h3 title={names.theirs}>{names.theirs}</h3>
          <div className="merge-host" ref={theirsRef} data-testid="merge-theirs" />
        </div>
      </div>
      {range && conflict && (
        <div className="merge-bar" role="group" aria-label={`Conflito ${current + 1} de ${ranges.length}`} data-testid="merge-bar">
          <button className="icon" title="Conflito anterior (Shift+F8)" aria-label="Conflito anterior" onClick={() => step(-1)}>
            <ArrowUp />
          </button>
          <button className="icon" title="Próximo conflito (F8)" aria-label="Próximo conflito" onClick={() => step(1)}>
            <ArrowDown />
          </button>
          <span className="merge-where">
            Conflito {current + 1} de {ranges.length}
          </span>
          {option('ours', `Aceitar ${short.ours}`)}
          {option('theirs', `Aceitar ${short.theirs}`)}
          {option('oursFirst', `Os dois, ${short.ours} primeiro`)}
          {option('theirsFirst', `Os dois, ${short.theirs} primeiro`)}
          {option('ignored', 'Ignorar')}
          {known.has(conflictKey(conflict)) && option('remembered', 'Como da última vez')}
          <span className="merge-status" aria-live="polite" data-testid="merge-status">
            {choiceLabel(range.choice, short)}
            {both && sameLineChanged(conflict) && '. Os dois mudaram a mesma linha: provavelmente precisa de ajuste.'}
          </span>
        </div>
      )}
      <div className="merge-result">
        <h3>
          Resultado <small>Pode editar aqui. O arquivo só muda ao concluir.</small>
        </h3>
        <div className="merge-host" ref={resultRef} data-testid="merge-result" />
      </div>
    </section>
  );
}

/** Resolve os conflitos de um arquivo, trecho por trecho. `tabKey`: o painel Git de onde o conflito veio. */
export function MergeEditor({ tabKey, path }: { tabKey: string; path: string }): JSX.Element {
  const [read, setRead] = useState<MergeReadResult | null>(null);
  const [session, setSession] = useState<MergeSession | null>(null);
  const [stale, setStale] = useState(false);
  /** Rascunho de um conflito que não é mais o mesmo. */
  const [old, setOld] = useState<MergeDraft | null>(null);
  const start = useCallback(
    (found: Read, from: MergeDraft['from'], draft: MergeDraft | null = null): void => {
      setStale(false);
      setSession(newSession(found, from, namesOf(useStore.getState().gitPanels[tabKey]?.snapshot?.sides), draft));
    },
    [tabKey],
  );
  const load = useCallback(
    async (fresh: boolean, gone: () => boolean): Promise<void> => {
      const found = await readMerge(tabKey, path);
      if (gone()) return;
      const kept = fresh ? undefined : mergeSession(tabKey, path);
      setRead(found);
      setOld(null);
      if (kept) {
        setStale(!found.ok || found.id !== kept.read.id);
        setSession(kept);
        return;
      }
      const draft = found.ok ? found.draft : null;
      if (found.ok && draft?.id === found.id) return start(found, draft.from, draft);
      setOld(draft);
      if (found.ok && !found.current) start(found, 'fresh');
      else setSession(null);
    },
    [tabKey, path, start],
  );
  useEffect(() => {
    let gone = false;
    void load(false, () => gone);
    return () => {
      gone = true;
    };
  }, [load]);

  const reload = async (): Promise<void> => {
    if (!(await confirmDialog('Ler o arquivo de novo', 'As escolhas e edições feitas aqui serão descartadas. Se precisar delas, copie o resultado antes.', 'Descartar e ler de novo'))) return;
    await dropMerge(tabKey, path);
    await load(true, () => false);
  };
  const notice = old && (
    <div className="git-notice" role="status" data-testid="merge-old">
      <div>Havia um rascunho deste arquivo, mas o conflito mudou desde então e ele não serve mais.</div>
      <div className="git-notice-actions">
        <button className="small" onClick={() => copyText(old.text)}>
          Copiar rascunho
        </button>
        <button className="small" onClick={() => setOld(null)}>
          Fechar aviso
        </button>
      </div>
    </div>
  );
  if (session)
    return (
      <>
        {notice}
        <Body key={session.read.id} tabKey={tabKey} path={path} session={session} stale={stale} reload={() => void reload()} />
      </>
    );
  const back = <button onClick={() => void closeMerge(tabKey, path)}>Voltar ao Git</button>;
  if (!read) return <p className="git-empty">Lendo os dois lados…</p>;
  if (!read.ok)
    return (
      <div className="merge-ask" data-testid="merge-ask">
        <p>Não dá para resolver este arquivo aqui. {read.message}</p>
        <small>Na lista de conflitos, você pode ficar com um dos lados ou abrir o arquivo no seu editor.</small>
        <div className="overlay-actions">{back}</div>
      </div>
    );
  const left = conflictsOf(read.current ?? []).length;
  return (
    <div className="merge-ask" data-testid="merge-ask">
      {notice}
      <p>{path} já foi alterado depois do conflito.</p>
      <small>
        {left === 0 ? 'Não restam conflitos marcados nele.' : `Restam ${left} de ${Math.max(left, conflictsOf(read.fresh).length)} conflitos marcados nele.`} Nenhuma das opções muda o arquivo agora.
      </small>
      <div className="overlay-actions">
        <button className="primary" autoFocus onClick={() => start(read, 'current')}>
          Continuar do arquivo
        </button>
        <button onClick={() => start(read, 'fresh')}>Recomeçar dos dois lados</button>
        {back}
      </div>
    </div>
  );
}
