import { join } from 'node:path';
import { expect } from 'vitest';
import type { GitSource } from '@shared/git/actions';
import { newDraft } from '@shared/release/selection';
import type { ReleaseCheck, ReleaseCommit, ReleasePageResult, ReleaseRequest, ReleaseResult, ReleaseRunView, ReleaseView } from '@shared/release/types';
import type { Pull, PullRequest } from '@shared/pulls/types';
import { TestRepo } from '../git/test-repo';
import type { NewRelease } from '../pulls/host';
import { ReleaseService } from './release-service';
import { ReleaseStore } from './release-store';

export const subjects = (commits: readonly ReleaseCommit[]): string[] => commits.map((c) => c.subject);

/** Só para testes: um pull request que recebe o merge quando o teste manda. */
export class FakePulls {
  opened: PullRequest[] = [];
  down: string | null = null;
  pull: Pull = { id: 7, title: '', url: 'https://github.com/ana/loja/pull/7', author: 'ana', source: '', target: '', fork: false, draft: false, created: 0, state: 'open', review: null, checks: [{ name: 'testes', state: 'running', url: null }], merged: null };
  async open(_root: string, request: PullRequest): Promise<{ id: number; url: string }> {
    this.opened.push(request);
    return this.pull;
  }
  async view(): Promise<Pull> {
    return this.pull;
  }
  async unavailable(): Promise<string | null> {
    return this.down;
  }
  published: NewRelease[] = [];
  async releasePage(): Promise<ReleasePageResult> {
    return { ok: true, page: this.published[0] ? { url: 'https://github.com/ana/loja/releases/tag/x', draft: this.published[0].draft } : null };
  }
  async publishRelease(_root: string, _remote: string, release: NewRelease): Promise<ReleasePageResult> {
    this.published.push(release);
    return this.releasePage();
  }
}

/** Só para testes: repositório com a versão 1.4.0 lançada e o serviço de release sobre ele. */
export class ReleaseBench {
  service!: ReleaseService;
  /** O serviço de pull requests, sem rede. */
  readonly pulls = new FakePulls();
  /** Pasta da release parcial 1.4.1. */
  readonly folder: string;

  private constructor(readonly repo: TestRepo) {
    this.folder = join(repo.base, 'loja-release-1.4.1');
    this.reopen();
  }

  static async create(): Promise<ReleaseBench> {
    const repo = await TestRepo.create();
    repo.commit('inicial', 'package.json', '{\r\n  "name": "loja",\r\n  "version": "1.4.0"\r\n}\r\n');
    repo.commit('total', 'total.txt', '1\n2\n3\n4\n5\n');
    repo.git('tag', 'v1.4.0');
    return new ReleaseBench(repo);
  }

  /** Como fechar e abrir o app: só o que está em disco continua. */
  reopen(): void {
    const { repo } = this;
    this.service = new ReleaseService({
      git: repo.runner,
      store: new ReleaseStore(join(repo.base, 'dados')),
      pulls: this.pulls,
      dialogs: { saveFile: async () => join(repo.base, 'notas.md') },
      exclusive: (key, job) => repo.service.exclusive(key, job),
      onProgress: () => undefined,
    });
  }

  async view(cwd = this.repo.dir, start: string | null = null, source?: GitSource | null, branch?: string | null): Promise<ReleaseView> {
    const r = await this.service.view(cwd, start, source, branch);
    if (!r.ok) throw new Error(r.message);
    return r.view;
  }

  /** `pick` null: tudo. */
  request(v: ReleaseView, pick: string[] | null, over: Partial<ReleaseRequest> = {}): ReleaseRequest {
    const selected = v.commits.filter((c) => !pick || pick.includes(c.subject)).map((c) => c.hash);
    return { branch: v.branch, start: null, source: v.source, opened: [], selected, version: '1.4.1', files: ['package.json'], notes: '### Correções\n\n- Frete', target: 'tag', remote: null, pull: null, ...over };
  }

  async start(pick: string[] | null, over: Partial<ReleaseRequest> = {}, source: GitSource | null = null, branch: string | null = null): Promise<{ check: ReleaseCheck; result: ReleaseResult }> {
    const v = await this.view(this.repo.dir, null, source, branch);
    const wanted = this.request(v, pick, over);
    const check = await this.service.check(this.repo.dir, wanted);
    expect(check.problems).toEqual([]);
    return { check, result: await this.service.start(this.repo.dir, wanted, { ...newDraft(v), source, branch }, check.seen) };
  }

  async run(): Promise<ReleaseRunView> {
    return (await this.view()).run!;
  }
  async states(): Promise<string[]> {
    return (await this.run()).steps.map((s) => `${s.kind}:${s.state}`);
  }
  async publish(): Promise<ReleaseResult> {
    return this.service.resume(this.repo.dir, true, (await this.run()).folder!.head);
  }

  addRemote(): string {
    const { repo } = this;
    const bare = join(repo.base, 'remoto.git');
    repo.gitIn(repo.base, 'init', '-q', '--bare', bare);
    repo.git('remote', 'add', 'origin', bare);
    repo.git('push', '-q', '-u', 'origin', 'main', 'v1.4.0');
    return bare;
  }
}
