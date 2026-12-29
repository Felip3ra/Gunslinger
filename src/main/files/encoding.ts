/** Cada byte de Windows-1252 e o caractere dele, nos dois sentidos. */
const legacy = new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i));
const legacyBytes = new Map([...legacy].map((c, i) => [c, i]));
export const BOM = '\uFEFF';

/** null se algum caractere não existe em Windows-1252. */
export function toLegacy(text: string): Buffer | null {
  const bytes = Buffer.alloc(text.length);
  let i = 0;
  for (const c of text) {
    const byte = legacyBytes.get(c);
    if (byte === undefined) return null;
    bytes[i++] = byte;
  }
  return bytes;
}

/** null se os bytes não são UTF-8. O BOM continua no texto. */
export function utf8(bytes: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}
