import { describe, expect, it } from 'vitest';
import { fromGitPath, toGitPath, type RepoLocation } from './git-runner';

const at = (toplevel: string): RepoLocation => ({ key: '', toplevel, gitDir: '', commonDir: '', remote: toplevel.startsWith('\\\\') });
const wsl = at('\\\\wsl.localhost\\Ubuntu\\home\\ana\\loja');

describe('caminhos entre o Git e o app', () => {
  it('WSL: converte nos dois sentidos e recusa pastas de fora da distribuição', () => {
    expect(fromGitPath(wsl, '/home/ana/loja-x')).toBe('\\\\wsl.localhost\\Ubuntu\\home\\ana\\loja-x');
    expect(toGitPath(wsl, '\\\\wsl.localhost\\Ubuntu\\home\\ana\\loja x')).toBe('/home/ana/loja x');
    expect(toGitPath(wsl, '\\\\wsl$\\ubuntu\\srv')).toBe('/srv');
    expect(toGitPath(wsl, '\\\\wsl.localhost\\Debian\\srv')).toBeNull();
    expect(toGitPath(wsl, 'C:\\src')).toBeNull();
  });
  it('Windows e Linux', () => {
    expect(fromGitPath(at('C:\\src\\loja'), 'C:/src/loja-x')).toBe('C:\\src\\loja-x');
    expect(fromGitPath(at('/src/loja'), '/src/a\\b')).toBe('/src/a\\b');
    expect(toGitPath(at('C:\\src\\loja'), 'C:\\src\\x')).toBe('C:\\src\\x');
  });
});
