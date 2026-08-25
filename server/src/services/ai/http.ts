import { config } from '../../config.js';
import { ProviderError } from './providerTypes.js';

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export interface RetryOpts {
  retries?: number;
  baseDelayMs?: number;
  onRetry?: (attempt: number, err: Error, delayMs: number) => void;
}

/** Exponential backoff with jitter. Retries only retryable errors. */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOpts = {}): Promise<T> {
  const retries = opts.retries ?? config.aiMaxRetries;
  const base = opts.baseDelayMs ?? 500;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const pe = e instanceof ProviderError ? e : null;
      if (!pe?.retryable || attempt === retries) throw e;
      const delay = base * Math.pow(2, attempt) + Math.random() * 250;
      opts.onRetry?.(attempt + 1, e as Error, delay);
      await sleep(delay);
    }
  }
  throw lastErr;
}

/**
 * Runs ONE provider call under an ACTIVITY-BASED deadline, and wires the
 * result into the retry loop safely:
 *
 * - The abort timer resets on every streamed token (`bump`), so a healthy
 *   long generation is never killed mid-flight; only a genuinely stalled
 *   stream (no bytes for `timeoutMs`) is aborted. A hard ceiling of
 *   10x timeoutMs still bounds worst-case resource usage.
 * - If any token was already emitted to the consumer, errors become
 *   NON-retryable — otherwise a retry would replay the partial text and
 *   duplicate everything already streamed downstream.
 */
export function streamedAttempt<T>(
  opts: { timeoutMs?: number },
  attempt: (ctx: { signal: AbortSignal; bump: () => void }) => Promise<T>
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? config.aiTimeoutMs;
  const hardCeilingMs = timeoutMs * 10;
  return withRetry(async () => {
    let emitted = 0;
    const ac = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const startedAt = Date.now();
    const armTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(
        () => ac.abort(new Error(`Provider idle for ${timeoutMs}ms`)),
        timeoutMs
      );
      // Absolute cap so a chatty-but-endless stream cannot live forever.
      const remaining = startedAt + hardCeilingMs - Date.now();
      setTimeout(() => {
        if (!ac.signal.aborted && Date.now() - startedAt >= hardCeilingMs) {
          ac.abort(new Error(`Provider exceeded hard deadline of ${hardCeilingMs}ms`));
        }
      }, Math.max(remaining, 0)).unref?.();
    };
    armTimer();
    try {
      return await attempt({
        signal: ac.signal,
        bump: () => {
          emitted++;
          armTimer(); // reset the idle window on every token
        },
      });
    } catch (e: any) {
      if (ac.signal.aborted) {
        throw new ProviderError(`Provider timed out after ${timeoutMs}ms without progress`, {
          retryable: emitted === 0,
        });
      }
      if (e instanceof ProviderError) {
        if (emitted > 0) e.retryable = false;
        throw e;
      }
      if (emitted > 0) {
        throw new ProviderError(`Stream interrupted mid-response: ${e?.message ?? 'unknown'}`, {
          retryable: false,
        });
      }
      const networkish =
        /fetch failed|network|ECONN|ENOTFOUND|EAI_AGAIN|UND_ERR|terminated|other side closed|socket hang up|aborted/i.test(
          String(e?.message)
        ) || /ECONN|UND_ERR|TERMINATED/i.test(String(e?.cause ?? ''));
      throw new ProviderError(`Network error: ${e?.message ?? 'unknown'}`, { retryable: networkish });
    } finally {
      if (timer) clearTimeout(timer);
    }
  });
}

/** Maps a failed provider Response into a rich ProviderError. */
export async function httpError(res: Response): Promise<ProviderError> {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text);
      detail = json?.error?.message ?? json?.message ?? text;
    } catch {
      detail = text;
    }
  } catch {
    /* ignore */
  }
  detail = detail.slice(0, 500);
  return new ProviderError(`Provider HTTP ${res.status}: ${detail}`, { status: res.status });
}

/** Parses an SSE byte stream, yielding each `data:` payload. */
export async function* sseIterator(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (line.startsWith('data:')) yield line.slice(5).trim();
      }
    }
    // flush remaining buffered line
    const rest = buffer.trim();
    if (rest.startsWith('data:')) yield rest.slice(5).trim();
  } finally {
    // Cancel the underlying body on early exit ([DONE], error, abort) so the
    // socket returns to the pool instead of leaking until the server closes it.
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
    reader.releaseLock();
  }
}
