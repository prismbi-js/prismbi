import type { Row } from '../data/types';

export interface FetchOptions {
  /** Extra request headers (auth tokens etc.). Sensitive headers are stripped when pagination follows a cross-origin `next` URL. */
  headers?: Record<string, string>;
  /** Cancel the request. */
  signal?: AbortSignal;
  /** Custom fetch implementation (tests, proxies, node < 18). Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Maximum response size in bytes for buffered loads (default 100 MB). Streaming loads enforce it only when set. */
  maxBytes?: number;
  /** Abort the request (including reading the body) after this many milliseconds. */
  timeoutMs?: number;
}

export const DEFAULT_MAX_BYTES = 100 * 1024 * 1024;
const SENSITIVE_HEADER = /^(authorization|cookie|x-api-key|api-key)$/i;

/** Headers for `url`: sensitive ones are dropped when `url` is cross-origin relative to `base`. */
function headersFor(url: string, base: string | undefined, opts: FetchOptions): Record<string, string> | undefined {
  if (!opts.headers) return undefined;
  if (!base) return opts.headers;
  try {
    if (new URL(url).origin === new URL(base).origin) return opts.headers;
  } catch {
    return opts.headers; // relative URL: same origin by construction
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.headers)) if (!SENSITIVE_HEADER.test(k)) out[k] = v;
  return out;
}

function getFetch(opts: FetchOptions): typeof fetch {
  const f = opts.fetch ?? (globalThis as { fetch?: typeof fetch }).fetch;
  if (!f) throw new Error('No fetch implementation available; pass `fetch` in the options');
  return f;
}

interface FetchedBody {
  text: string;
  headers: Headers;
}

/** Fetch and read the whole body, enforcing `maxBytes` (default {@link DEFAULT_MAX_BYTES}) and `timeoutMs` while reading. */
async function fetchBody(url: string, opts: FetchOptions, init: RequestInit = {}, base?: string): Promise<FetchedBody> {
  const ctrl = opts.timeoutMs ? new AbortController() : undefined;
  const timer = ctrl && opts.timeoutMs ? setTimeout(() => ctrl.abort(new Error(`Request to ${url} timed out after ${opts.timeoutMs}ms`)), opts.timeoutMs) : undefined;
  const onAbort = () => ctrl?.abort(opts.signal?.reason);
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await getFetch(opts)(url, { ...init, headers: { ...headersFor(url, base, opts), ...(init.headers as Record<string, string>) }, signal: ctrl ? ctrl.signal : opts.signal });
    if (!res.ok) throw new Error(`Request to ${url} failed: ${res.status} ${res.statusText}`);
    const headers = res.headers;
    const max = opts.maxBytes ?? DEFAULT_MAX_BYTES;
    let text: string;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = typeof value === 'string' ? new TextEncoder().encode(value) : (value as Uint8Array);
          total += chunk.length;
          if (total > max) {
            await reader.cancel().catch(() => undefined);
            throw new Error(`Response from ${url} exceeded maxBytes (${max})`);
          }
          chunks.push(chunk);
        }
      } finally {
        reader.releaseLock();
      }
      const all = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) (all.set(c, off), (off += c.length));
      text = new TextDecoder().decode(all);
    } else if (typeof res.text === 'function') {
      text = await res.text();
      if (new TextEncoder().encode(text).length > max) throw new Error(`Response from ${url} exceeded maxBytes (${max})`);
    } else {
      text = JSON.stringify(await res.json());
    }
    return { text, headers };
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  return (await fetchBody(url, opts)).text;
}

/**
 * Read a value at a dotted path, e.g. `data.items` or `results.0.rows`.
 * An empty path returns the value itself.
 */
export function pick(value: unknown, path?: string): unknown {
  if (!path) return value;
  let cur = value;
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Turn JSON into rows: an array of objects, an array of arrays (first = header) or column arrays `{ a: [...], b: [...] }`. */
export function toRows(value: unknown, what = 'JSON'): Row[] {
  if (Array.isArray(value)) {
    if (value.length && Array.isArray(value[0])) {
      const [head, ...rest] = value as unknown[][];
      return rest.map((r) => Object.fromEntries(head.map((h, i) => [String(h), r[i] ?? null])) as Row);
    }
    return value as Row[];
  }
  if (value && typeof value === 'object') {
    const cols = Object.entries(value as Record<string, unknown>);
    if (cols.length && cols.every(([, v]) => Array.isArray(v))) {
      const n = Math.max(...cols.map(([, v]) => (v as unknown[]).length));
      return Array.from({ length: n }, (_, i) => Object.fromEntries(cols.map(([k, v]) => [k, (v as unknown[])[i] ?? null])) as Row);
    }
  }
  throw new Error(`${what} did not contain rows (expected an array of objects); use \`path\` to point at the array`);
}

export interface JsonOptions extends FetchOptions {
  /** Dotted path to the rows inside the response, e.g. `data.items`. */
  path?: string;
}

/** Fetch JSON and return its rows. */
export async function loadJson(url: string, opts: JsonOptions = {}): Promise<Row[]> {
  return toRows(pick(JSON.parse((await fetchBody(url, opts)).text), opts.path), url);
}

export type Pagination =
  /** `?page=1`, `?page=2`, … until a page comes back short or empty. */
  | { type: 'page'; param?: string; sizeParam?: string; size?: number; start?: number }
  /** `?offset=0&limit=100`, … */
  | { type: 'offset'; param?: string; limitParam?: string; limit?: number }
  /** Follow a cursor read from the response (`next` path) and sent back as `param`. */
  | { type: 'cursor'; next: string; param?: string }
  /** Follow a next-page URL found in the response body (`next` path) or the `Link: <…>; rel="next"` header. */
  | { type: 'link'; next?: string };

export interface RestOptions extends JsonOptions {
  /** Query-string parameters added to every request. */
  params?: Record<string, string | number | boolean>;
  pagination?: Pagination;
  /** Safety stop for pagination (default 1000 pages). */
  maxPages?: number;
  /** Stop once this many rows were read (default 1,000,000; pass `Infinity` to disable). */
  maxRows?: number;
  /** Map each raw record to a row (rename / flatten fields). */
  map?: (record: Record<string, unknown>) => Row;
}

function withParams(url: string, params: Record<string, string | number | boolean | undefined>): string {
  const u = new URL(url, (globalThis as { location?: { href: string } }).location?.href ?? 'http://localhost/');
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, String(v));
  return /^[a-z]+:\/\//i.test(url) ? u.toString() : u.pathname + u.search + u.hash;
}

function linkNext(header: string | null): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="?next"?/i.exec(part);
    if (m) return m[1];
  }
  return undefined;
}

/** Read every page of a REST endpoint into rows. */
export async function loadRest(url: string, opts: RestOptions = {}): Promise<Row[]> {
  const p = opts.pagination;
  const maxPages = opts.maxPages ?? 1000;
  const maxRows = opts.maxRows ?? 1_000_000;
  const rows: Row[] = [];
  let next: string | undefined = withParams(url, opts.params ?? {});
  const baseHref = (globalThis as { location?: { href: string } }).location?.href;
  // sensitive headers are stripped when a server-supplied `next` URL points cross-origin
  let originBase = next;
  try {
    originBase = new URL(next, baseHref ?? 'http://localhost/').toString();
  } catch {
    /* keep the raw first URL as the base */
  }
  let page = p?.type === 'page' ? (p.start ?? 1) : 0;
  let offset = 0;
  for (let i = 0; next && i < maxPages; i++) {
    let target: string = next;
    if (p?.type === 'page') target = withParams(next, { [p.param ?? 'page']: page, ...(p.size ? { [p.sizeParam ?? 'per_page']: p.size } : {}) });
    if (p?.type === 'offset') target = withParams(next, { [p.param ?? 'offset']: offset, [p.limitParam ?? 'limit']: p.limit ?? 100 });
    const { text, headers } = await fetchBody(target, opts, {}, originBase);
    const body = JSON.parse(text);
    const batch = toRows(pick(body, opts.path), target);
    for (const r of batch) rows.push(opts.map ? opts.map(r as Record<string, unknown>) : r);
    if (rows.length >= maxRows) return rows.slice(0, maxRows);
    if (!p || !batch.length) break;
    switch (p.type) {
      case 'page':
        if (p.size && batch.length < p.size) return rows;
        page++;
        break;
      case 'offset':
        if (batch.length < (p.limit ?? 100)) return rows;
        offset += batch.length;
        break;
      case 'cursor': {
        const cursor = pick(body, p.next);
        if (cursor === null || cursor === undefined || cursor === '') return rows;
        next = withParams(url, { ...opts.params, [p.param ?? 'cursor']: String(cursor) });
        break;
      }
      case 'link': {
        const n = p.next ? pick(body, p.next) : linkNext(headers.get('link'));
        if (typeof n === 'string' && n) {
          try {
            const resolved: URL = new URL(n, new URL(target, baseHref ?? 'http://localhost/'));
            next = resolved.protocol === 'http:' || resolved.protocol === 'https:' ? resolved.toString() : undefined;
          } catch {
            next = n; // still relative: treated as same-origin
          }
        } else next = undefined;
        break;
      }
    }
  }
  return rows;
}

export interface GraphQLOptions extends FetchOptions {
  variables?: Record<string, unknown>;
  /** Dotted path to the rows inside `data`, e.g. `orders.nodes`. */
  path?: string;
}

/** Run a GraphQL query and return the rows found at `path` inside `data`. */
export async function loadGraphQL(url: string, query: string, opts: GraphQLOptions = {}): Promise<Row[]> {
  const { text } = await fetchBody(url, opts, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables: opts.variables ?? {} }) });
  const body = JSON.parse(text) as { data?: unknown; errors?: { message: string }[] };
  if (body.errors?.length) throw new Error(`GraphQL error: ${body.errors.map((e) => e.message).join('; ')}`);
  return toRows(pick(body.data, opts.path), 'GraphQL response');
}
