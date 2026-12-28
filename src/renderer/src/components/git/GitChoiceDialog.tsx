import { useEffect, useRef, useState } from 'react';
import type { GitAction, GitPreview } from '@shared/git/actions';
import type { Picture as PictureData } from '@shared/git/join';
import { api } from '../../api';
import { errorText, insertCommand } from '../../git';
import { runSteps } from '../../git-history';
import { useStore } from '../../store';
import type { GitChoice } from '../../store/git-slice';
import { useArmedAfterKeyup, useBlockUnarmedKeys } from '../use-armed';

const STEP = 26;
const LABEL_WIDTH = 170;
const TOP = 26;
const LANE = 24;

/** Desenho simplificado: círculo vazado é commit novo, apagado é o que saiu da branch. */
function Picture({ title, data }: { title: string; data: PictureData }): JSX.Element {
  const cx = (i: number): number => 10 + data.dots[i]!.x * STEP;
  const cy = (i: number): number => TOP + data.dots[i]!.lane * LANE;
  const firstLabel = data.dots.findIndex((d) => d.lane === 0 && d.labels.length > 0);
  const width = 10 + Math.max(...data.dots.map((d) => d.x)) * STEP + LABEL_WIDTH;
  return (
    <figure className="git-picture">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${width} 72`} width={width} height={72} role="img" aria-label={`${title}: ${data.dots.flatMap((d) => d.labels).join(', ')}`}>
        {data.lines.map(([a, b]) => (
          <path key={`${a}-${b}`} d={`M${cx(a)} ${cy(a)}L${cx(b)} ${cy(b)}`} className={data.dots[b]!.faded ? 'faded' : ''} />
        ))}
        {data.dots.map((d, i) => (
          <g key={i} className={d.faded ? 'faded' : d.fresh ? 'fresh' : ''}>
            <circle cx={cx(i)} cy={cy(i)} r={5} />
            {d.labels.length > 0 && (
              <text x={cx(i) - 5} y={i === firstLabel ? TOP - 12 : cy(i) + 18}>
                {d.labels.map((l) => (l.length > 24 ? `${l.slice(0, 23)}…` : l)).join(' = ')}
              </text>
            )}
          </g>
        ))}
      </svg>
    </figure>
  );
}

function Body({ choice }: { choice: GitChoice }): JSX.Element {
  const { key, title, options } = choice;
  const panelId = useStore((s) => s.gitPanels[key]?.panelId);
  const [id, setId] = useState(options[0]!.id);
  const [loaded, setLoaded] = useState<{ id: string; previews: GitPreview[]; error?: string } | null>(null);
  const [keep, setKeep] = useState(true);
  const cancel = useRef<HTMLButtonElement>(null);
  const armed = useArmedAfterKeyup(true);
  useBlockUnarmedKeys(true, armed);
  const close = (): void => useStore.setState({ gitChoice: null });
  const option = options.find((o) => o.id === id)!;

  useEffect(() => {
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      useStore.setState({ gitChoice: null });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  useEffect(() => {
    if (!panelId) return;
    let gone = false;
    Promise.all(option.steps.map((action) => api.invoke('git:preview', { panelId, action })))
      .then((previews) => !gone && setLoaded({ id: option.id, previews }))
      .catch((err) => !gone && setLoaded({ id: option.id, previews: [], error: errorText(err) }));
    return () => {
      gone = true;
    };
  }, [panelId, option]);

  const ready = loaded?.id === id && !loaded.error ? loaded.previews : null;
  const preview = ready?.at(-1);
  const about = preview && option.describe(preview);
  const losing = preview?.losing?.files.length ? preview.losing : null;
  const stash: GitAction | null = losing && keep ? { type: 'stashPush', message: `Antes de: ${title}`, untracked: losing.untracked } : null;
  const steps = [...(stash ? [stash] : []), ...option.steps];
  const commands = ready ? [...(stash ? [`git stash push${losing!.untracked ? ' --include-untracked' : ''}`] : []), ...ready.map((p) => p.command)] : [];
  return (
    <div className="modal-backdrop">
      <div className="modal git-choice" role="dialog" aria-modal="true" aria-labelledby="git-choice-title" data-testid="git-choice">
        <h2 id="git-choice-title">{title}</h2>
        <fieldset>
          {options.map((o) => (
            <label key={o.id}>
              <input type="radio" name="git-choice" checked={o.id === id} onChange={() => setId(o.id)} /> {o.label}
            </label>
          ))}
        </fieldset>
        {loaded?.id === id && loaded.error && <p className="field-error">{loaded.error}</p>}
        {about && (
          <>
            <p data-testid="git-choice-text">{about.text}</p>
            {about.warnings?.map((w) => (
              <p key={w} className="git-warning">
                ⚠ {w}
              </p>
            ))}
            {!about.nothing && about.picture && (
              <div className="git-pictures">
                <Picture title="Antes" data={about.picture.before} />
                <Picture title="Depois" data={about.picture.after} />
              </div>
            )}
            {about.lists?.map((l) => (
              <details key={l.title} open={l.items.length <= 8}>
                <summary>{l.title}</summary>
                <pre className="dialog-detail">{l.items.join('\n')}</pre>
              </details>
            ))}
            {losing && (
              <label>
                <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Guardar essas alterações em um stash antes
              </label>
            )}
            {!about.nothing && <pre className="dialog-detail">{commands.join('\n')}</pre>}
          </>
        )}
        <div className="modal-actions">
          <button ref={cancel} onClick={close}>
            Cancelar
          </button>
          {steps.length === 1 && (
            <button
              disabled={!about || about.nothing}
              onClick={() => {
                close();
                void insertCommand(key, steps[0]!);
              }}
            >
              Inserir na linha de comando
            </button>
          )}
          <button
            className="danger"
            disabled={!about || about.nothing}
            onClick={() => {
              close();
              void runSteps(key, steps);
            }}
          >
            {option.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Confirmação com mais de um jeito de fazer: mostra o antes e o depois de cada um. */
export function GitChoiceDialog(): JSX.Element | null {
  const choice = useStore((s) => s.gitChoice);
  return choice && <Body choice={choice} />;
}
