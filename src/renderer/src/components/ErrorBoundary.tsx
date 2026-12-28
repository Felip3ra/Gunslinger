import { Component, type ErrorInfo, type ReactNode } from 'react';
import { api } from '../api';
import { reportError } from '../report-error';

interface Props {
  /** Nome da parte da tela, usado na mensagem e no log. */
  area: string;
  /** `overlay`: aparece como aviso flutuante (diálogos), em vez de ocupar o lugar da parte. */
  overlay?: boolean;
  children: ReactNode;
}

/**
 * Um erro de renderização fica preso à parte da tela em que aconteceu. Os terminais vivem fora do React
 * (TerminalRegistry) e continuam rodando; "Tentar de novo" monta a parte outra vez.
 */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    reportError(this.props.area, `${error.stack ?? error.message}\nComponentes:${info.componentStack ?? ''}`);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className={`error-boundary ${this.props.overlay ? 'overlay' : ''}`} role="alert" data-testid="error-boundary">
        <strong>{this.props.area}: algo deu errado</strong>
        <small>{error.message}</small>
        <p>Os terminais continuam rodando.</p>
        <div className="row-actions">
          <button className="primary" onClick={() => this.setState({ error: null })}>
            Tentar de novo
          </button>
          <button onClick={() => void api.invoke('diagnostics:copy').catch(() => undefined)}>Copiar diagnóstico</button>
        </div>
      </div>
    );
  }
}
