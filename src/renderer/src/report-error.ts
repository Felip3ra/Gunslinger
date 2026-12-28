import { api } from './api';

/** Envia um erro da janela para o log local (nunca lança: é chamado de dentro de tratadores de erro). */
export function reportError(source: string, err: unknown): void {
  const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
  try {
    api.send('log:error', { source, message: message.slice(0, 8000) });
  } catch {
    // sem canal com o main: resta o console
  }
}

export function installErrorReporting(): void {
  window.addEventListener('error', (e) => {
    // Aviso inofensivo do navegador, repetido a cada redimensionamento.
    if (e.message.startsWith('ResizeObserver loop')) return;
    reportError('erro não tratado', e.error ?? e.message);
  });
  window.addEventListener('unhandledrejection', (e) => reportError('promise rejeitada', e.reason));
}
