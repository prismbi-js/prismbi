export type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);
}

/** Keys never merged from a source object: they would mutate prototypes instead of data. */
const BLOCKED_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Deep merge; `undefined` values in sources are ignored, arrays are replaced. `__proto__`/`constructor`/`prototype` keys are skipped. */
export function deepMerge<T>(base: T, ...sources: (Partial<T> | DeepPartial<T> | undefined)[]): T {
  let out: unknown = isPlainObject(base) ? { ...base } : base;
  for (const src of sources) {
    if (!isPlainObject(src)) continue;
    const o = out as Record<string, unknown>;
    for (const [k, v] of Object.entries(src)) {
      if (v === undefined || BLOCKED_MERGE_KEYS.has(k)) continue;
      o[k] = isPlainObject(v) && isPlainObject(o[k]) ? deepMerge(o[k], v) : v;
    }
    out = o;
  }
  return out as T;
}

/**
 * A URL that is safe to put in an `href`/open: `http:`, `https:`, `mailto:`, or a relative reference.
 * Everything else (`javascript:`, `data:`, `vbscript:`, protocol-relative, …) returns null.
 * With `allowDataImage`, `data:image/…` URLs are also allowed (for `<img src>` only, never for links).
 */
export function safeUrl(url: unknown, opts?: { allowDataImage?: boolean }): string | null {
  if (typeof url !== 'string') return null;
  const u = url.trim();
  if (!u || /[\t\r\n\u0000-\u001f\u007f]/.test(u)) return null;
  if (u.startsWith('//')) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(u)?.[1]?.toLowerCase();
  if (!scheme) return u; // relative reference
  if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') return u;
  if (opts?.allowDataImage && scheme === 'data' && /^data:image\/[\w.+-]+[;,]/i.test(u)) return u;
  return null;
}

/** A colour value safe to interpolate into a style string, or undefined when it is not a plain colour. */
export function safeColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim();
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v;
  if (/^(?:rgb|rgba|hsl|hsla)\(\s*[-+0-9.,%\s/deg]+\)$/i.test(v)) return v;
  if (/^var\(--[a-z0-9_-]+\)$/i.test(v)) return v;
  if (/^[a-z]+$/i.test(v)) return v; // named colour / currentColor / transparent
  return undefined;
}

let seq = 0;
export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${(++seq).toString(36)}`;
}

export class Emitter<E extends Record<string, unknown>> {
  private map = new Map<keyof E, Set<(p: never) => void>>();

  on<K extends keyof E>(event: K, fn: (payload: E[K]) => void): () => void {
    let s = this.map.get(event);
    if (!s) this.map.set(event, (s = new Set()));
    s.add(fn as (p: never) => void);
    return () => this.off(event, fn);
  }

  off<K extends keyof E>(event: K, fn: (payload: E[K]) => void): void {
    this.map.get(event)?.delete(fn as (p: never) => void);
  }

  emit<K extends keyof E>(event: K, payload: E[K]): void {
    for (const fn of this.map.get(event) ?? []) (fn as (p: E[K]) => void)(payload);
  }
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): (...a: A) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: A) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
