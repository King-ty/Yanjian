// Deterministic canonical JSON helpers shared across serialization, merge and diff.

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(rec)
        .filter((k) => rec[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(rec[k]))
        .join(',') +
      '}'
    );
  }
  return value === undefined ? 'null' : (JSON.stringify(value) ?? 'null');
}

function sortKeysDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      out[k] = sortKeysDeep((v as Record<string, unknown>)[k]);
    }
    return out;
  }
  return v;
}

export function prettyCanonicalJson(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value), null, 2) + '\n';
}

export function canonicalJsonEqual(aText: string, bText: string): boolean {
  try {
    return canonical(JSON.parse(aText)) === canonical(JSON.parse(bText));
  } catch {
    return false;
  }
}
