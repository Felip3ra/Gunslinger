import type { ConfigIssue } from '@shared/model';

export interface DiagnosticsInfo {
  appVersion: string;
  packaged: boolean;
  platform: string;
  osVersion: string;
  versions: { electron?: string; chrome?: string; node?: string };
  shells: { name: string; available: boolean }[];
  issues: ConfigIssue[];
  log: string;
}

/** Troca a pasta do usuário por `~`: o texto costuma ser colado em conversas e issues. */
export function hideHome(text: string, home: string): string {
  if (!home) return text;
  const variants = [home, home.replace(/\\/g, '/'), home.replace(/\\/g, '\\\\')];
  return variants.reduce((t, v) => t.replace(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '~'), text);
}

/** Texto do "Copiar diagnóstico": versões, shells, problemas de configuração e o fim do log. */
export function buildDiagnostics(info: DiagnosticsInfo, home: string): string {
  const text = [
    `Gunslinger ${info.appVersion}${info.packaged ? '' : ' (desenvolvimento)'}`,
    `Sistema: ${info.platform} ${info.osVersion}`,
    `Electron ${info.versions.electron ?? '?'} · Chrome ${info.versions.chrome ?? '?'} · Node ${info.versions.node ?? '?'}`,
    `Shells: ${info.shells.map((s) => `${s.name}${s.available ? '' : ' (indisponível)'}`).join(', ') || 'nenhum'}`,
    '',
    'Problemas de configuração:',
    ...(info.issues.length > 0 ? info.issues.map((i) => `- ${i.file}${i.line ? `:${i.line}` : ''} ${i.path.join('.')}: ${i.message}`) : ['- nenhum']),
    '',
    'Log:',
    info.log || '(vazio)',
  ].join('\n');
  return hideHome(text, home);
}
