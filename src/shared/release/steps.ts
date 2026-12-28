import { formatCommand, mergeMessage, type GitSource } from '../git/actions';
import type { ReleaseCommit, ReleaseStep, ReleaseStepKind, ReleaseTarget } from './types';

export const releaseBranch = (version: string): string => `release/${version}`;
export const versionMessage = (version: string): string => `Versão ${version}`;

/** Argumentos de cada etapa: os mesmos na conferência e na execução. */
export const releaseArgs = {
  branch: (branch: string, path: string, base: string) => ['worktree', 'add', '-b', branch, path, base],
  // A branch já existe e só é aberta em outra pasta.
  open: (branch: string, path: string) => ['worktree', 'add', path, branch],
  // Sempre com commit de merge: a branch trazida continua sendo um item só no histórico.
  merge: (source: GitSource, into: string, hash: string) => ['merge', '--no-ff', '-m', mergeMessage({ source, into }), hash],
  // As duas últimas opções guardam a cópia de um commit que não muda nada: a marca do `-x` diz que ele já foi.
  copy: (hash: string, merge: boolean) => ['cherry-pick', '-x', '--allow-empty', '--keep-redundant-commits', ...(merge ? ['-m', '1'] : []), hash],
  version: (version: string, files: readonly string[]) => ['commit', '-m', versionMessage(version), '--only', '--', ...files],
  // As notas vão pela entrada padrão; `verbatim` mantém as linhas que começam com #.
  tag: (tag: string, commit: string) => ['tag', '-a', tag, '--cleanup=verbatim', '-F', '-', commit],
  // As duas chegam ou nenhuma chega. Sem `--force`: o remoto recusa o que apagaria algo.
  push: (remote: string, source: string, branch: string, tag: string) => ['push', '--atomic', remote, `${source}:refs/heads/${branch}`, `refs/tags/${tag}`],
  // Com pull request: a branch da release vai antes, e a tag só depois do merge.
  send: (remote: string, branch: string) => ['push', '-u', remote, `refs/heads/${branch}:refs/heads/${branch}`],
  sendTag: (remote: string, tag: string) => ['push', remote, `refs/tags/${tag}`],
};

export interface StepsInput {
  version: string;
  tag: string;
  partial: boolean;
  /** Completa, em uma pasta separada. */
  apart: boolean;
  target: ReleaseTarget;
  remote: string | null;
  branch: string;
  /** Nome da branch no remoto. */
  remoteBranch: string;
  /** Pasta separada, na parcial ou de uma branch que não está aberta. */
  path: string;
  /** Nome ou hash de onde a release parcial parte. */
  base: string;
  /** Commits copiados, na ordem do histórico. */
  copies: readonly ReleaseCommit[];
  /** Branch a juntar na atual; null se não há. */
  merge: { source: GitSource; hash: string } | null;
  /** Branch de destino do pull request; null sem ele. */
  pull: string | null;
  /** Arquivos que ainda não têm a versão. */
  files: readonly string[];
}

export function planSteps(input: StepsInput): ReleaseStep[] {
  const { version, tag, branch, remote, files } = input;
  const steps: ReleaseStep[] = [];
  const add = (id: string, kind: ReleaseStepKind, label: string, args: readonly string[], hash?: string): void =>
    void steps.push({ id, kind, label, command: formatCommand(args), remote: kind === 'push', state: 'pending', ...(hash ? { hash } : {}) });
  const create = (): void => add('branch', 'branch', `Criar a branch ${branch} em uma pasta separada`, releaseArgs.branch(branch, input.path, input.base));
  if (input.partial) {
    create();
    for (const c of input.copies) add(`copy:${c.hash}`, 'copy', `Copiar “${c.subject}”`, releaseArgs.copy(c.hash.slice(0, 8), c.children !== null), c.hash);
  } else {
    if (input.pull) create();
    else if (input.apart) add('branch', 'branch', `Abrir ${branch} em uma pasta separada`, releaseArgs.open(branch, input.path));
    if (input.merge) {
      const { source, hash } = input.merge;
      add('merge', 'merge', `Juntar ${source.name} em ${branch}`, releaseArgs.merge(source, branch, hash.slice(0, 8)), hash);
    }
  }
  if (files.length > 0) add('version', 'version', `Gravar a versão ${version} em ${files.join(', ')}`, releaseArgs.version(version, files));
  if (input.target === 'tag') {
    add('tag', 'tag', `Criar a tag ${tag} com as notas`, releaseArgs.tag(tag, branch));
    if (remote) add('push', 'push', `Enviar ${input.remoteBranch} e ${tag} para ${remote}`, releaseArgs.push(remote, branch, input.remoteBranch, tag));
  }
  if (input.pull && remote) steps.push(...pullSteps({ remote, branch, tag, base: input.pull }));
  return steps;
}

/** Do envio da branch à tag, quando a release vai por pull request. */
export function pullSteps({ remote, branch, tag, base }: { remote: string; branch: string; tag: string; base: string }): ReleaseStep[] {
  const steps: ReleaseStep[] = [];
  const outside = (id: string, kind: ReleaseStepKind, label: string, command: string): void => void steps.push({ id, kind, label, command, remote: true, state: 'pending' });
  outside('send', 'send', `Enviar ${branch} para ${remote}`, formatCommand(releaseArgs.send(remote, branch)));
  outside('pull', 'pull', `Abrir um pull request de ${branch} para ${base}`, 'pelo GitHub CLI ou Azure CLI');
  outside('wait', 'wait', 'Esperar o merge do pull request', 'aprovado e juntado por você, na página dele');
  outside('tag', 'tag', `Criar a tag ${tag} com as notas, no commit que ficou em ${base}`, formatCommand(releaseArgs.tag(tag, `${remote}/${base}`)));
  outside('push', 'push', `Enviar ${tag} para ${remote}`, formatCommand(releaseArgs.sendTag(remote, tag)));
  return steps;
}

/** Etapas que ficam para depois do teste da release parcial. */
export const isFinal = (kind: ReleaseStepKind): boolean => kind !== 'branch' && kind !== 'merge' && kind !== 'copy' && kind !== 'version';
