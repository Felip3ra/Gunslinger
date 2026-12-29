import { Plus, Trash2 } from 'lucide-react';
import { useStore } from '../../store';
import { update } from './update';

const MINUTES = [5, 10, 15, 30, 60];

export function GitSettings(): JSX.Element {
  const { openIn, autoFetchMinutes, commitTemplates } = useStore((s) => s.config!.settings.git);
  const save = (templates: typeof commitTemplates): void => void update(['git', 'commitTemplates'], templates);
  const change = (at: number, patch: Partial<(typeof commitTemplates)[number]>): void => save(commitTemplates.map((t, i) => (i === at ? { ...t, ...patch } : t)));
  return (
    <>
      <label className="field">
        <span>Abrir o painel Git</span>
        <select value={openIn} data-testid="git-open-in" onChange={(e) => void update(['git', 'openIn'], e.target.value)}>
          <option value="split">Ao lado do terminal</option>
          <option value="tab">Em uma aba só dele</option>
        </select>
        <small>Vale para o atalho e para a branch na barra de status. Com Ctrl+clique na branch, ele abre do outro jeito.</small>
      </label>
      <label className="field">
        <span>Buscar commits novos no remoto (git fetch) enquanto um painel Git estiver aberto</span>
        <select value={autoFetchMinutes} data-testid="git-auto-fetch" onChange={(e) => void update(['git', 'autoFetchMinutes'], Number(e.target.value))}>
          <option value={0}>Só quando eu clicar em Buscar</option>
          {[...new Set([...MINUTES, ...(autoFetchMinutes ? [autoFetchMinutes] : [])])]
            .sort((a, b) => a - b)
            .map((m) => (
              <option key={m} value={m}>
                A cada {m} minutos
              </option>
            ))}
        </select>
        <small>Sua branch e seus arquivos não mudam. A busca automática nunca pede senha: se o remoto precisar de uma, ela falha e o botão Buscar avisa.</small>
      </label>
      <div className="field">
        <span>Modelos de mensagem de commit</span>
        {commitTemplates.map((t, i) => (
          <div key={`${i}:${t.name}`} className="git-template">
            <input aria-label={`Nome do modelo ${i + 1}`} defaultValue={t.name} maxLength={80} onBlur={(e) => e.target.value.trim() && e.target.value !== t.name && change(i, { name: e.target.value.trim() })} />
            <textarea aria-label={`Texto do modelo ${i + 1}`} rows={3} maxLength={5000} defaultValue={t.text} onBlur={(e) => e.target.value !== t.text && change(i, { text: e.target.value })} />
            <button className="icon" title="Excluir modelo" aria-label={`Excluir o modelo ${t.name}`} onClick={() => save(commitTemplates.filter((_, n) => n !== i))}>
              <Trash2 />
            </button>
          </div>
        ))}
        <div>
          <button disabled={commitTemplates.length >= 50} data-testid="git-add-template" onClick={() => save([...commitTemplates, { name: `Modelo ${commitTemplates.length + 1}`, text: '' }])}>
            <Plus /> Novo modelo
          </button>
        </div>
        <small>Aparecem na lista Modelo, acima da mensagem do commit.</small>
      </div>
    </>
  );
}
