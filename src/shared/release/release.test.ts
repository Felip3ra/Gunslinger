import { describe, expect, it } from 'vitest';
import { moveNote, noteText, nudgeNote, renderNotes, sectionOf, syncNotes } from './notes';
import { choose, newDraft, relatedCommits, restoreDraft, selectionOf, selectionProblem, toggleMerge } from './selection';
import { planSteps, type StepsInput } from './steps';
import { releaseDraftSchema } from './schemas';
import { integrationSources, sourcesOf } from './sources';
import type { ReleaseCommit } from './types';
import { compareVersions, defaultFiles, lastVersion, nextVersions, suggestVersion, tagFor, versionProblem } from './version';

const h = (n: number): string => n.toString(16).padStart(40, '0');
const commit = (n: number, subject: string, files: string[] = [], children: ReleaseCommit[] | null = null): ReleaseCommit => ({ hash: h(n), subject, author: 'Ana', date: n, files, breaking: /^\w+!:/.test(subject), children });
const last = { tag: 'v1.4.0', version: '1.4.0', hash: h(99) };

describe('versão', () => {
  it('ordena por número, com pré-lançamento antes da final', () => {
    const sorted = ['1.10.0', '1.9.0', '1.10.0-beta.2', '1.10.0-beta.10', '1.10.0-alpha', '1.10.0-beta'].sort(compareVersions);
    expect(sorted).toEqual(['1.9.0', '1.10.0-alpha', '1.10.0-beta', '1.10.0-beta.2', '1.10.0-beta.10', '1.10.0']);
  });

  it('a última é a maior, com ou sem v, sem contar pré-lançamentos e outras tags', () => {
    const tags = ['v1.9.0', '1.10.0', 'v2.0.0-beta.1', 'site-3.0.0', 'v1.2'].map((name, i) => ({ name, hash: h(i) }));
    expect(lastVersion(tags)).toEqual({ tag: '1.10.0', version: '1.10.0', hash: h(1) });
    expect(lastVersion([])).toBeNull();
    expect(tagFor('1.11.0', { tag: '1.10.0' })).toBe('1.11.0');
    expect(tagFor('0.1.0', null)).toBe('v0.1.0');
  });

  it('sugere pelo que entra', () => {
    expect(nextVersions('1.4.0')).toEqual({ patch: '1.4.1', minor: '1.5.0', major: '2.0.0' });
    expect(suggestVersion(last, [commit(1, 'fix: a')], [])).toBe('1.4.1');
    expect(suggestVersion(last, [commit(1, 'fix: a'), commit(2, 'feat(loja): b')], [])).toBe('1.5.0');
    expect(suggestVersion(last, [commit(1, 'Merge x', [], [commit(2, 'feat: b')])], [])).toBe('1.5.0');
    expect(suggestVersion(last, [commit(1, 'feat!: b')], [])).toBe('2.0.0');
    expect(suggestVersion({ ...last, version: '0.4.0' }, [commit(1, 'fix!: b')], [])).toBe('0.5.0');
    expect(suggestVersion(null, [], [])).toBe('0.1.0');
    expect(suggestVersion(null, [], [{ path: 'package.json', version: '1.2.0' }])).toBe('1.2.0');
  });

  it('recusa versão malformada ou repetida, dizendo a tag', () => {
    expect(versionProblem('1.4.1', ['v1.4.0'])).toBeNull();
    expect(versionProblem('1.4.0', ['v1.4.0'])).toContain('v1.4.0');
    for (const bad of ['', '1.4', 'v1.4.1', '1.4.1 ', '1.4.1/x', '1.4.1-']) expect(versionProblem(bad, [])).not.toBeNull();
  });

  it('marca os arquivos que andam juntos', () => {
    const files = [{ path: 'a', version: '1.0.0' }, { path: 'b', version: '2.0.0' }, { path: 'c', version: '1.0.0' }];
    expect(defaultFiles(files)).toEqual(['a', 'c']);
    expect(defaultFiles(files.slice(0, 2))).toEqual(['b']);
    expect(defaultFiles([])).toEqual([]);
  });
});

describe('outra branch', () => {
  const refs = [['branch', 'main'], ['branch', 'develop'], ['branch', 'pix'], ['remote', 'origin/main'], ['remote', 'origin/develop'], ['tag', 'v1']].map(([kind, name]) => ({ kind: kind as 'branch', name: name!, hash: h(1) }));

  it('oferece as outras branches e sugere a de integração só na principal', () => {
    const sources = sourcesOf(refs, 'main');
    expect(sources.map((s) => s.name)).toEqual(['develop', 'pix', 'origin/main', 'origin/develop']);
    expect(integrationSources(sources, 'main', ['origin']).map((s) => s.name)).toEqual(['develop', 'origin/develop']);
    expect(integrationSources(sources, 'pix', ['origin'])).toEqual([]);
    expect(integrationSources([{ kind: 'branch', name: 'pix/develop' }], 'main', ['origin'])).toEqual([]);
  });

  it('montagem salva por uma versão anterior do app continua válida', () => {
    const { source, branch, ...old } = newDraft({ commits: [], remotes: [] });
    expect([source, branch]).toEqual([null, null]);
    expect(releaseDraftSchema.parse(old)).toEqual({ ...old, source: null, branch: null });
  });
});

describe('seleção', () => {
  const merge = commit(3, 'Merge pagamentos', ['x', 'y'], [commit(1, 'feat: pix', ['x']), commit(2, 'fix: troco', ['y'])]);
  const commits = [merge, commit(4, 'fix: frete', ['Total.cs']), commit(5, 'fix: total', ['Total.cs', 'z'])];
  const view = { last, commits, truncated: false, remotes: ['github', 'origin'] };

  it('começa com tudo marcado, e desmarcar um a torna parcial', () => {
    const draft = newDraft(view);
    expect(draft.remote).toBe('origin');
    expect(selectionOf(commits, [], draft.selected).partial).toBe(false);
    const some = choose(draft, commits, [h(3)], false);
    const selection = selectionOf(commits, [], some.selected);
    expect(selection.partial).toBe(true);
    expect(selection.included.map((c) => c.hash)).toEqual([h(4), h(5)]);
    expect(some.left).toEqual([h(3)]);
  });

  it('merge aberto: os commits herdam a marca e podem ser escolhidos', () => {
    const open = toggleMerge(newDraft(view), commits, h(3));
    expect(open.selected).toEqual([h(1), h(2), h(4), h(5)]);
    expect(selectionOf(commits, open.opened, open.selected).partial).toBe(false);
    const some = choose(open, commits, [h(1)], false);
    expect(selectionOf(commits, some.opened, some.selected).included.map((c) => c.subject)).toEqual(['fix: troco', 'fix: frete', 'fix: total']);
    expect(toggleMerge(some, commits, h(3)).selected).toEqual([h(4), h(5)]);
  });

  it('avisa do anterior que ficou de fora e mexe no mesmo arquivo, e não do posterior', () => {
    expect(relatedCommits(commits, [], [h(5)])).toMatchObject([{ commit: { hash: h(5) }, missing: { hash: h(4) }, files: ['Total.cs'] }]);
    expect(relatedCommits(commits, [], [h(4)])).toEqual([]);
  });

  it('diz por que não dá para continuar', () => {
    const problem = (selected: string[], over = {}, start: string | null = null) => selectionProblem(selectionOf(commits, [], selected), { ...view, ...over }, start);
    expect(problem([h(3), h(4), h(5)])).toBeNull();
    expect(problem([])).toContain('ao menos um');
    expect(problem([h(4)])).toBeNull();
    expect(problem([h(4)], { truncated: true })).toContain('mais antigos');
    expect(problem([h(4)], { last: null })).toContain('primeiro commit');
    expect(problem([h(3)], { last: null })).toBeNull();
    expect(problem([h(4)], { last: null }, h(50))).toBeNull();
  });

  it('montagem salva: o que sumiu sai; o novo só entra marcado se nada tinha ficado de fora', () => {
    const more = { commits: [...commits, commit(6, 'novo')], remotes: ['origin'] };
    const full = restoreDraft({ ...newDraft(view), selected: [h(3), h(4), h(5), h(77)] }, more);
    expect(full.gone).toBe(1);
    expect(full.draft.selected).toEqual([h(3), h(4), h(5), h(6)]);
    const partial = restoreDraft(choose(newDraft(view), commits, [h(3)], false), more);
    expect(partial.draft.selected).toEqual([h(4), h(5)]);
    expect(partial.draft.left).toEqual([h(3), h(6)]);
  });
});

describe('notas', () => {
  const commits = [commit(1, 'feat(loja): pagamento por Pix'), commit(2, 'fix: arred. frete'), commit(3, 'Ajusta os testes'), commit(4, 'fix: troco')];
  const notes = syncNotes([], commits);

  it('separa pelo prefixo e monta o texto', () => {
    expect(commits.map((c) => sectionOf(c.subject))).toEqual(['features', 'fixes', 'other', 'fixes']);
    expect(noteText('fixture nova')).toBe('Fixture nova');
    expect(renderNotes(' Olá \n', notes, commits)).toBe('Olá\n\n### Novidades\n\n- Pagamento por Pix\n\n### Correções\n\n- Arred. frete\n- Troco\n\n### Outras mudanças\n\n- Ajusta os testes');
  });

  it('texto trocado e item fora das notas', () => {
    const edited = notes.map((n) => (n.hash === h(2) ? { ...n, text: 'O frete é\narredondado' } : n.hash === h(3) ? { ...n, hidden: true } : n));
    const text = renderNotes('', edited, commits);
    expect(text).toContain('- O frete é arredondado');
    expect(text).not.toContain('testes');
    expect(renderNotes('', notes.map((n) => ({ ...n, hidden: true })), commits)).toBe('');
  });

  it('mover entre seções e com o teclado', () => {
    const order = (list: typeof notes, section: string) => list.filter((n) => n.section === section).map((n) => Number.parseInt(n.hash, 16));
    expect(order(moveNote(notes, h(3), 'fixes', h(2)), 'fixes')).toEqual([3, 2, 4]);
    expect(order(moveNote(notes, h(1), 'other', null), 'other')).toEqual([3, 1]);
    expect(order(nudgeNote(notes, h(2), false), 'fixes')).toEqual([4, 2]);
    expect(order(nudgeNote(notes, h(4), true), 'fixes')).toEqual([4, 2]);
    expect(order(nudgeNote(notes, h(4), false), 'other')).toEqual([4, 3]);
    expect(order(nudgeNote(notes, h(2), true), 'features')).toEqual([1, 2]);
    expect(nudgeNote(notes, h(1), true)).toEqual(notes);
  });

  it('guarda o que foi arrumado quando a seleção muda', () => {
    const moved = moveNote(notes, h(4), 'fixes', h(2));
    expect(syncNotes(moved, [commits[1]!, commits[3]!, commit(9, 'feat: nova')]).map((n) => n.hash)).toEqual([h(4), h(2), h(9)]);
  });
});

describe('etapas', () => {
  const base: StepsInput = { version: '1.4.1', tag: 'v1.4.1', partial: true, apart: false, target: 'tag', remote: 'origin', branch: 'release/1.4.1', remoteBranch: 'release/1.4.1', path: 'C:\\loja-release-1.4.1', base: 'v1.4.0', copies: [commit(1, 'fix: a'), commit(2, 'Merge b', [], [])], merge: null, pull: null, files: ['package.json'] };

  it('parcial com tag: tudo local antes, e só o envio sai do computador', () => {
    const steps = planSteps(base);
    expect(steps.map((s) => s.kind)).toEqual(['branch', 'copy', 'copy', 'version', 'tag', 'push']);
    expect(steps.filter((s) => s.remote).map((s) => s.id)).toEqual(['push']);
    expect(steps[2]!.command).toContain('-m 1');
    expect(steps[5]!.command).toBe('git push --atomic origin release/1.4.1:refs/heads/release/1.4.1 refs/tags/v1.4.1');
    expect(steps.some((s) => s.command.includes('--force'))).toBe(false);
  });

  it('completa de uma branch que não está aberta: abre a branch em uma pasta, sem criar outra', () => {
    const steps = planSteps({ ...base, partial: false, apart: true, target: 'prepare', branch: 'main' });
    expect(steps.map((s) => s.kind)).toEqual(['branch', 'version']);
    expect(steps[0]!.command).toMatch(/^git worktree add \S+ main$/);
  });

  it('completa e só preparar: nem cópia, nem tag, nem envio', () => {
    expect(planSteps({ ...base, partial: false, target: 'prepare', branch: 'main' }).map((s) => s.kind)).toEqual(['version']);
    expect(planSteps({ ...base, partial: false, remote: null, files: [], branch: 'main' }).map((s) => s.kind)).toEqual(['tag']);
  });
});
