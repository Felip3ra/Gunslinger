import { describe, expect, it } from 'vitest';
import { durationText, parseJobs, parseLog, parseRuns } from './runs';

describe('execuções do GitHub Actions', () => {
  it('lê a lista, com o estado de cada uma', () => {
    const run = (over: object) => ({ databaseId: 52612095448, displayTitle: 'Corrige', workflowName: 'CI', headBranch: 'main', event: 'push', status: 'completed', conclusion: 'success', createdAt: '2026-12-29T20:00:00Z', updatedAt: '2026-12-29T20:03:20Z', attempt: 1, url: 'https://github.com/a/b/actions/runs/1', ...over });
    const runs = parseRuns([run({}), run({ conclusion: 'failure' }), run({ status: 'in_progress', conclusion: '' }), run({ conclusion: 'cancelled' }), run({ conclusion: 'timed_out', url: 'javascript:x' })]);
    expect(runs.map((r) => r.state)).toEqual(['pass', 'fail', 'running', 'skipped', 'fail']);
    expect(runs[0]).toMatchObject({ id: 52612095448, title: 'Corrige', branch: 'main' });
    expect(durationText(runs[0]!.finished! - runs[0]!.created)).toBe('3 min 20 s');
    expect(runs[2]!.finished).toBeNull();
    expect(runs[3]!.cancelled).toBe(true);
    expect(runs[4]!.url).toBe('');
    expect(parseRuns(null)).toEqual([]);
  });
  it('diz a etapa que falhou ou a que está rodando', () => {
    const step = (name: string, status: string, conclusion: string) => ({ name, status, conclusion });
    expect(
      parseJobs({
        jobs: [
          { databaseId: 1, name: 'windows', status: 'completed', conclusion: 'failure', steps: [step('checkout', 'completed', 'success'), step('testes', 'completed', 'failure')] },
          { databaseId: 2, name: 'linux', status: 'in_progress', conclusion: '', steps: [step('checkout', 'completed', 'success'), step('build', 'in_progress', ''), step('testes', 'pending', '')] },
        ],
      }).map((j) => [j.name, j.state, j.steps]),
    ).toEqual([
      ['windows', 'fail', ['testes']],
      ['linux', 'running', ['build']],
    ]);
  });
  it('separa o log por etapa, sem horários nem cores', () => {
    const at = '2026-12-28T20:07:42.3747193Z ';
    const steps = parseLog(`e2e (2)\tRun tests\t\ufeff${at}##[group]Run tests\ne2e (2)\tRun tests\t${at}\x1b[36;1mnpm test\x1b[0m\ne2e (2)\tRun tests\t${at}##[endgroup]\ne2e (2)\tRun tests\t  sem horário\ne2e (2)\tRun tests\t${at}##[error]saiu com 1\n`);
    expect(steps).toEqual([{ name: 'Run tests', hidden: 0, lines: [{ text: 'Run tests', error: false }, { text: 'npm test', error: false }, { text: '  sem horário', error: false }, { text: 'saiu com 1', error: true }] }]);
    const long = parseLog(Array.from({ length: 450 }, (_, i) => `j\tp\t${at}${i}`).join('\n'))[0]!;
    expect([long.hidden, long.lines.length, long.lines.at(-1)!.text]).toEqual([50, 400, '449']);
  });
});
