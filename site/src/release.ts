import { useEffect, useState } from 'react';
import '../config.js';

interface Config {
  version: string;
  sizeLabel: string;
  installerUrl: string;
  releasesApi: string;
  releasesPage: string;
}
declare global {
  // Definido em config.js, onde o workflow de release grava o número da versão.
  // eslint-disable-next-line no-var -- só `var` entra em globalThis.
  var GUNSLINGER_CONFIG: Config;
}
export const config = globalThis.GUNSLINGER_CONFIG;

export const WINDOWS = 'Gunslinger-Setup.exe';
/** Os nomes não mudam entre versões: o link sempre leva à última. */
export const assetUrl = (name: string): string => `${config.releasesPage}/latest/download/${name}`;

export interface Release {
  version: string;
  /** Tamanho por nome de arquivo. */
  sizes: Record<string, string>;
}

/** Versão e tamanhos da última release do GitHub; os valores do config.js ficam como reserva. */
export function useRelease(): Release {
  const [release, setRelease] = useState<Release>({ version: config.version, sizes: { [WINDOWS]: config.sizeLabel } });
  useEffect(() => {
    const abort = new AbortController();
    fetch(config.releasesApi, { headers: { Accept: 'application/vnd.github+json' }, signal: abort.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((found: { tag_name?: string; assets?: { name: string; size: number }[] } | null) => {
        if (!found?.tag_name) return;
        setRelease({
          version: found.tag_name.replace(/^v/, ''),
          sizes: Object.fromEntries((found.assets ?? []).map((a) => [a.name, `${Math.round(a.size / 1_000_000)} MB`])),
        });
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, []);
  return release;
}

export type System = 'windows' | 'linux' | 'mac';
/** Windows no HTML pronto; o sistema de quem visita só é conhecido no navegador. */
export function useSystem(): System {
  const [system, setSystem] = useState<System>('windows');
  useEffect(() => {
    const ua = navigator.userAgent;
    if (/Macintosh/.test(ua)) setSystem('mac');
    else if (/Linux|X11/.test(ua) && !/Android/.test(ua)) setSystem('linux');
  }, []);
  return system;
}
