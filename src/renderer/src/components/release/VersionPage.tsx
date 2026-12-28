import { nextVersions, tagFor } from '@shared/release/version';
import { changeDraft } from '../../release';
import type { PageProps } from './CommitsPage';

export function VersionPage({ view, draft, assembly: { version, suggested, files } }: PageProps): JSX.Element {
  const next = view.last && nextVersions(view.last.version);
  const pick = (v: string): void => changeDraft({ ...draft, version: v === suggested ? null : v });
  const options = next ? ([['Correção', next.patch], ['Recursos', next.minor], ['Mudança grande', next.major]] as const) : [];
  const toggle = (path: string): void => changeDraft({ ...draft, files: files.includes(path) ? files.filter((f) => f !== path) : [...files, path] });
  return (
    <>
      <div className="release-versions" role="group" aria-label="Próximas versões">
        {options.map(([label, v]) => (
          <button key={v} aria-pressed={v === version} className={v === version ? 'current' : ''} onClick={() => pick(v)}>
            <strong>{v}</strong>
            <span>{label}</span>
            {v === suggested && <small>sugerida pelos commits</small>}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Versão</span>
        <input value={version} spellCheck={false} data-testid="release-version" onChange={(e) => pick(e.target.value)} />
      </label>
      <p>
        <small>A tag, se você criar uma, será {tagFor(version, view.last)}.</small>
      </p>
      {view.files.length > 0 && (
        <fieldset className="release-files">
          <legend>Gravar a versão nestes arquivos do projeto</legend>
          {view.files.map((f) => (
            <label key={f.path}>
              <input type="checkbox" checked={files.includes(f.path)} onChange={() => toggle(f.path)} /> {f.path} <small>hoje {f.version}</small>
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}
