import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GitAction } from '@shared/git/actions';
import type { AutoFetchResult, GitCommit, GitRunResult, GitSnapshot } from '@shared/git/types';
import { fromProcessEnv } from '../env/env-utils';
import { getPlatformAdapter } from '../platform';
import { GitInquiry } from './git-inquiry';
import { GitRunner } from './git-runner';
import { GitService } from './git-service';
import { GitSetup } from './git-setup';
import { RepoWatcher } from './repo-watcher';

/** Só para testes. Config própria: a do usuário (assinatura, hooks globais) mudaria o resultado. */
const env = {
  ...fromProcessEnv(process.env),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(mkdtempSync(join(tmpdir(), 'gs-git-cfg-')), 'config'),
};
writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Ana\n\temail = ana@exemplo.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[protocol "file"]\n\tallow = always\n');

/** Repositório temporário `loja`, com o serviço aberto nele. */
export class TestRepo {
  readonly base = realpathSync.native(mkdtempSync(join(tmpdir(), 'gs-git-'))); // no macOS, /var é um atalho
  readonly dir = join(this.base, 'loja');
  /** Caminhos mandados para a Lixeira (que aqui apaga). */
  readonly trashed: string[] = [];
  readonly progress: string[] = [];
  /** Busca automática: intervalo e o que ela trouxe. */
  fetchMinutes = 0;
  readonly fetched: AutoFetchResult[] = [];
  readonly runner = new GitRunner(getPlatformAdapter(), () => env);
  readonly service = new GitService({ git: this.runner, watcher: new RepoWatcher(false), desktop: { trashItem: async (path) => void (this.trashed.push(path), rmSync(path, { recursive: true })) }, onChanged: () => undefined, autoFetchMinutes: () => this.fetchMinutes, onFetched: (_id, result) => void this.fetched.push(result) });
  readonly inquiry = new GitInquiry(this.runner, (id) => this.service.location(id));
  readonly setup = new GitSetup(this.runner, (line) => this.progress.push(line));
  panelId = '';

  static async create(): Promise<TestRepo> {
    const repo = new TestRepo();
    repo.git('init', '-q', repo.dir);
    const r = await repo.service.open(repo.dir);
    if (!r.ok) throw new Error(r.problem);
    repo.panelId = r.panelId;
    return repo;
  }

  dispose(): void {
    this.service.dispose();
    rmSync(this.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  gitIn(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, env: env as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }
  git(...args: string[]): string {
    return this.gitIn(args[0] === 'init' ? this.base : this.dir, ...args);
  }
  write(name: string, text: string): void {
    writeFileSync(join(this.dir, name), text);
  }
  text(name: string): string {
    return readFileSync(join(this.dir, name), 'utf8');
  }
  /** Grava o arquivo, faz o commit e devolve o hash. */
  commit(message: string, name: string, text: string): string {
    this.write(name, text);
    this.git('add', '-A');
    this.git('commit', '-q', '-m', message);
    return this.hash();
  }
  hash(ref = 'HEAD'): string {
    return this.git('rev-parse', ref);
  }

  run(action: GitAction): Promise<GitRunResult> {
    return this.service.run(this.panelId, action);
  }
  snap(): Promise<GitSnapshot> {
    return this.service.snapshot(this.panelId, 'all', 200);
  }
  async files(): Promise<string[]> {
    return (await this.snap()).status.files.map((f) => `${f.group}:${f.path}`).sort();
  }
  async subjects(): Promise<string[]> {
    return (await this.service.snapshot(this.panelId, 'head', 200)).commits.map((c: GitCommit) => c.subject);
  }
}
