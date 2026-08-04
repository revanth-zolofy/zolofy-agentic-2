/* ------------------------------------------------------------------ */
/*  Extraction provider boundary (server-only).                        */
/*                                                                     */
/*  OpenRouter is the only implementation today; the interface exists  */
/*  so another inference provider can be added without touching the    */
/*  extraction rules, routes, or UI. The API key never reaches the     */
/*  browser — callers receive only the structured extraction result.   */
/* ------------------------------------------------------------------ */

import { ImportError } from './security';

export type ExtractionRequest = {
  system: string;
  user: string;
  /** strict JSON schema the model output must satisfy */
  schema: Record<string, unknown>;
  schemaName: string;
};

export interface ExtractionProvider {
  readonly id: string;
  /** Returns the model's JSON payload — parsed, but NOT yet validated.
   *  Callers must re-validate locally before accepting it. */
  extract(req: ExtractionRequest): Promise<unknown>;
}

/* Inference timeout — deliberately separate from the ingestion (Firecrawl)
 * timeout in ./provider.ts, because generation latency and crawl latency have
 * nothing to do with each other. A structured extraction routinely runs tens of
 * seconds: ~1.8k output tokens at ~55 tok/s is already >30s of generation, on
 * top of OpenRouter routing/queue time. Floor of 90s; override with
 * OC_EXTRACT_TIMEOUT_MS. */
const MIN_TIMEOUT_MS = 90_000;
const DEFAULT_TIMEOUT_MS = 120_000;

function timeoutMs(): number {
  const raw = Number(process.env.OC_EXTRACT_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.max(MIN_TIMEOUT_MS, raw);
}

/* Transient-failure retries (429/5xx). A timeout is NEVER retried: the upstream
 * generation may still be running and completing, so a retry bills a second
 * generation for a request the merchant already paid for. */
const RETRIES = 1;

const DEFAULT_MODEL = 'deepseek/deepseek-v4-flash';

class OpenRouterProvider implements ExtractionProvider {
  readonly id = 'openrouter';

  private headers(): Record<string, string> {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) {
      throw new ImportError(503, 'extractor_not_configured',
        'OPENROUTER_API_KEY is not set. Configure it to run extraction.');
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      /* optional attribution headers */
      'X-OpenRouter-Title': 'Zolofy OpenCommerce',
      'X-Title': 'Zolofy OpenCommerce',
    };
    if (process.env.OC_APP_URL) headers['HTTP-Referer'] = process.env.OC_APP_URL;
    return headers;
  }

  async extract(req: ExtractionRequest): Promise<unknown> {
    const model = process.env.OC_EXTRACT_MODEL || DEFAULT_MODEL;
    const body = JSON.stringify({
      model,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: req.schemaName, strict: true, schema: req.schema },
      },
      /* only route to backends that support all requested parameters
       * (structured outputs) — never silently drop the schema */
      provider: { require_parameters: true },
    });

    const budget = timeoutMs();
    let lastError: ImportError | null = null;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 2000));
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, budget);
      try {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: this.headers(),
          body,
          signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          throw new ImportError(502, 'extractor_auth', 'OpenRouter rejected the API key.');
        }
        if (res.status === 429 || res.status >= 500) {
          lastError = new ImportError(502, 'extractor_unavailable',
            `OpenRouter returned ${res.status} for model "${model}".`);
          continue;
        }
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          throw new ImportError(502, 'extractor_error',
            `OpenRouter error ${res.status} for model "${model}": ${detail.slice(0, 300)}`);
        }
        const payload = await res.json() as {
          choices?: { message?: { content?: string } }[];
          error?: { message?: string };
        };
        if (payload.error?.message) {
          throw new ImportError(502, 'extractor_error', `OpenRouter error: ${payload.error.message.slice(0, 300)}`);
        }
        const content = payload.choices?.[0]?.message?.content;
        if (!content) {
          throw new ImportError(502, 'extractor_bad_output', 'OpenRouter returned no completion content.');
        }
        try {
          return JSON.parse(content);
        } catch {
          throw new ImportError(502, 'extractor_bad_output', 'Extraction returned unparseable JSON.');
        }
      } catch (e) {
        if (e instanceof ImportError) {
          if (e.code === 'extractor_unavailable') { lastError = e; continue; }
          throw e;
        }
        /* Timeout is terminal — do not retry. The upstream generation may still
         * be running to completion, and a retry would bill a second one. */
        if (timedOut || (e instanceof Error && e.name === 'AbortError')) {
          throw new ImportError(504, 'extraction_timeout',
            `Compiling timed out after ${Math.round(budget / 1000)}s. The model may still be finishing upstream — the crawled pages are kept, so you can try compiling again without re-reading the website.`);
        }
        lastError = new ImportError(502, 'extractor_unreachable', 'OpenRouter request failed.');
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new ImportError(502, 'extractor_unavailable', 'Extraction failed.');
  }
}

const providers: Record<string, ExtractionProvider> = {
  openrouter: new OpenRouterProvider(),
};

export function getExtractionProvider(id = 'openrouter'): ExtractionProvider {
  const p = providers[id];
  if (!p) throw new ImportError(400, 'unknown_extractor', `Unknown extraction provider "${id}".`);
  return p;
}
