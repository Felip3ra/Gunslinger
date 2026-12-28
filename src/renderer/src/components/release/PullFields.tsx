import type { ReleasePullRequest } from '@shared/release/types';

/** Destino, título e descrição do pull request da release. */
export function PullFields({ branches, value, onChange }: { branches: readonly string[]; value: ReleasePullRequest; onChange: (patch: Partial<ReleasePullRequest>) => void }): JSX.Element {
  return (
    <div className="pull-form" data-testid="release-pull">
      <label>
        Branch de destino
        <select value={value.base} onChange={(e) => onChange({ base: e.target.value })}>
          {!branches.includes(value.base) && <option value={value.base}>{value.base || 'nenhuma branch neste remoto'}</option>}
          {branches.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </label>
      <label>
        Título
        <input value={value.title} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      <label>
        Descrição
        <textarea rows={6} value={value.body} onChange={(e) => onChange({ body: e.target.value })} />
      </label>
    </div>
  );
}
