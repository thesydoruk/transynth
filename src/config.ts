import './loadEnv';
import { resolveDatabaseUrl } from './databaseUrl';
import { log } from './logger';
import {
  parseVllmServersJson,
  resolveVllmServers,
  totalVllmChatParallel,
  type VllmServerEntry,
} from './llm/vllmServerConfig';

export type LLMProviderName = 'vllm' | 'openai';

/** Optional multipart upload cap from env; unset = no practical application-level limit. */
const parseUploadMaxFileSizeBytes = (mbValue: string | undefined): number | undefined => {
  if (mbValue == null || mbValue.trim() === '') return undefined;
  const parsedMb = Number.parseInt(mbValue, 10);
  if (!Number.isFinite(parsedMb) || parsedMb <= 0) return undefined;
  return parsedMb * 1024 * 1024;
};

/**
 * Effective upload byte cap for Fastify/multipart.
 * @fastify/multipart falls back to Fastify `bodyLimit` (default 1 MiB) when fileSize is omitted.
 */
const resolvedUploadMaxFileSizeBytes = parseUploadMaxFileSizeBytes(
  process.env.UPLOAD_MAX_FILE_SIZE_MB,
);
export const UPLOAD_FILE_SIZE_LIMIT_BYTES =
  resolvedUploadMaxFileSizeBytes ?? Number.MAX_SAFE_INTEGER;

const parseMaxParallel = (value: string | undefined, defaultValue: number, max = 32): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 1) return defaultValue;
  return Math.min(parsed, max);
};

const parseLlmMaxTokens = (value: string | undefined): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 256) return 16_384;
  return Math.min(parsed, 131_072);
};

/** Per HTTP request timeout for OpenAI SDK (default 600 s = 10 min, same as the SDK). */
const parseLlmRequestTimeoutMs = (value: string | undefined): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 600_000;
  return Math.min(parsed, 3_600) * 1000;
};

const parsePositiveInt = (value: string | undefined, defaultValue: number, max: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 1) return defaultValue;
  return Math.min(parsed, max);
};

const parseTemperature = (value: string | undefined, defaultValue: number): number => {
  const parsed = Number.parseFloat(value ?? '');
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 2) return defaultValue;
  return parsed;
};

const parseTemperatureDecay = (value: string | undefined, defaultValue: number): number => {
  const parsed = Number.parseFloat(value ?? '');
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return defaultValue;
  return parsed;
};

/** Unified DB pagination / bulk-write size (translate, verify, skip-detect, TM, mod import). */
const resolveDbChunkSize = (): number => {
  if (process.env.DB_CHUNK_SIZE) {
    return parsePositiveInt(process.env.DB_CHUNK_SIZE, 5000, 20_000);
  }
  for (const key of [
    'MOD_IMPORT_BATCH_SIZE',
    'SKIP_DETECT_DB_CHUNK_SIZE',
    'TM_APPLY_CHUNK_SIZE',
    'LLM_VERIFY_DB_CHUNK_SIZE',
    'LLM_TRANSLATE_DB_CHUNK_SIZE',
  ]) {
    const legacy = process.env[key];
    if (legacy) return parsePositiveInt(legacy, 5000, 20_000);
  }
  return 5000;
};

const legacyLlmMaxParallel = parseMaxParallel(process.env.LLM_MAX_PARALLEL, 2);

const vllmServersFromEnv = resolveVllmServers({
  serversJson: process.env.VLLM_SERVERS,
  baseUrl: process.env.VLLM_BASE_URL || 'http://localhost:8000',
  apiKey: process.env.VLLM_API_KEY || '',
  maxParallel: legacyLlmMaxParallel,
});

const vllmMultiServer = parseVllmServersJson(process.env.VLLM_SERVERS) != null;

export const CONFIG = {
  llmProvider: (process.env.LLM_PROVIDER || 'vllm') as LLMProviderName,
  llmFallback: (process.env.LLM_FALLBACK || 'none') as LLMProviderName | 'none',

  // vLLM / OpenAI-compatible local inference
  vllmBaseUrl: process.env.VLLM_BASE_URL || 'http://localhost:8000',
  vllmApiKey: process.env.VLLM_API_KEY || '',
  vllmModel: process.env.VLLM_MODEL || '',
  /**
   * Chat endpoints — bootstrapped from env; overridden at runtime by
   * project setting `llm.vllm_servers` (see syncLlmPoolFromProjectSettings).
   */
  vllmServers: vllmServersFromEnv as VllmServerEntry[],
  /** True when multi-endpoint routing is active (settings or `VLLM_SERVERS`). */
  vllmMultiServer,
  /** Embeddings may run on a separate OpenAI-compatible server (defaults to first chat host). */
  vllmEmbedBaseUrl:
    process.env.VLLM_EMBED_BASE_URL ||
    process.env.VLLM_BASE_URL ||
    vllmServersFromEnv[0]?.host ||
    'http://localhost:8000',
  vllmEmbedModel: process.env.VLLM_EMBED_MODEL || 'Snowflake/snowflake-arctic-embed-l-v2.0',

  // OpenAI
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  translateModel: process.env.OPENAI_TRANSLATE_MODEL || 'gpt-4.1-mini',
  embedModel: process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-large',

  // Database
  databaseUrl: resolveDatabaseUrl(),
  /** Max connections in the pg Pool (default 25). */
  dbPoolMax: parseInt(process.env.DB_POOL_MAX || '25', 10),
  /** Statement timeout in ms; 0 disables (default 0 — long imports). */
  dbStatementTimeoutMs: parseInt(process.env.DB_STATEMENT_TIMEOUT_MS || '0', 10),
  /** Idle-in-transaction timeout in ms; 0 disables (default 1 h). */
  dbIdleInTransactionTimeoutMs: parseInt(process.env.DB_IDLE_IN_TX_TIMEOUT_MS || '3600000', 10),

  // Optional multipart upload cap from UPLOAD_MAX_FILE_SIZE_MB; otherwise no practical limit.
  uploadMaxFileSizeBytes: resolvedUploadMaxFileSizeBytes,
  uploadFileSizeLimitBytes: UPLOAD_FILE_SIZE_LIMIT_BYTES,

  // Translation batch size
  batchSize: parseInt(process.env.BATCH_SIZE || '30', 10),

  /** Flush LLM batch when combined source text exceeds this (avoids output truncation). */
  llmBatchMaxSourceChars: parsePositiveInt(process.env.LLM_BATCH_MAX_SOURCE_CHARS, 12_000, 100_000),

  /** Solo LLM request when a single source row exceeds this length (default 500). */
  llmBatchMaxSingleSourceChars: parsePositiveInt(
    process.env.LLM_BATCH_MAX_SINGLE_SOURCE_CHARS,
    500,
    100_000,
  ),

  /** Max masked source chars per LLM call when splitting long strings (default 3500). */
  llmTranslateTextChunkMaxChars: parsePositiveInt(
    process.env.LLM_TRANSLATE_TEXT_CHUNK_MAX_CHARS,
    3500,
    50_000,
  ),

  /** Max line breaks per translate chunk — keeps ¤PHn¤ mask keys manageable (default 12). */
  llmTranslateTextChunkMaxLineBreaks: parsePositiveInt(
    process.env.LLM_TRANSLATE_TEXT_CHUNK_MAX_LINE_BREAKS,
    12,
    100,
  ),

  /** Max retry attempts for transient LLM HTTP errors and parse failures (default 5). */
  llmMaxAttempts: (() => {
    const parsed = Number.parseInt(process.env.LLM_MAX_ATTEMPTS ?? '', 10);
    return Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, 10) : 5;
  })(),

  /** Max tokens in each chat completion response (default 16384). */
  llmMaxTokens: parseLlmMaxTokens(process.env.LLM_MAX_TOKENS),

  /** OpenAI SDK HTTP timeout per request in ms (env: LLM_REQUEST_TIMEOUT_SEC). */
  llmRequestTimeoutMs: parseLlmRequestTimeoutMs(process.env.LLM_REQUEST_TIMEOUT_SEC),

  /** How often to probe each vLLM chat-pool host (env: VLLM_HEALTH_INTERVAL_SEC, default 15). */
  vllmHealthIntervalMs: parsePositiveInt(process.env.VLLM_HEALTH_INTERVAL_SEC, 15, 3600) * 1000,

  /** Per-host health probe timeout (env: VLLM_HEALTH_TIMEOUT_SEC, default 5). */
  vllmHealthTimeoutMs: parsePositiveInt(process.env.VLLM_HEALTH_TIMEOUT_SEC, 5, 120) * 1000,

  /** Max concurrent chat/translate LLM HTTP requests (sum of per-server limits). */
  llmMaxParallel: vllmMultiServer
    ? totalVllmChatParallel(vllmServersFromEnv)
    : legacyLlmMaxParallel,

  /**
   * Starting chat temperature for the first LLM request in a process (env: LLM_TEMPERATURE).
   * Kept low by default: translate/verify are constrained-format tasks and smaller local
   * models (e.g. Gemma-class) drift on placeholders and terminology at higher temperatures.
   */
  llmTemperature: parseTemperature(process.env.LLM_TEMPERATURE, 0.3),

  /** Temperature subtracted on each subsequent LLM chat request (env: LLM_TEMPERATURE_DECAY). */
  llmTemperatureDecay: parseTemperatureDecay(process.env.LLM_TEMPERATURE_DECAY, 0.02),

  /** Max concurrent embedding HTTP requests (global semaphore). */
  embedMaxParallel: parseMaxParallel(process.env.EMBED_MAX_PARALLEL, 4),

  /** Texts per RAG embed HTTP request (server may 413 if too large). */
  ragEmbedBatchSize: parsePositiveInt(process.env.RAG_EMBED_BATCH_SIZE, 8, 64),

  /** Rows per DB read/write page — translate, verify, skip-detect, TM, mod import (env: DB_CHUNK_SIZE). */
  dbChunkSize: resolveDbChunkSize(),

  /** Parallel workers per TM auto-apply chunk (default 1; each worker runs its own DB transaction). */
  tmApplyWorkers: parseMaxParallel(process.env.TM_APPLY_WORKERS, 1, 16),

  /**
   * Original takes a vocal effort analysis decodes and sends to the voice-fx service at
   * once (default 8). The service's own limit caps what it measures at a time.
   */
  voiceEffortWorkers: parseMaxParallel(process.env.VOICE_EFFORT_WORKERS, 8, 32),

  /** Parallel heuristic workers per skip-detect job (default 4). */
  skipDetectWorkers: parseMaxParallel(process.env.SKIP_DETECT_WORKERS, 4, 16),

  /** Log/SSE progress every N imported rows during mod import (default 10000). */
  modImportProgressEvery: parsePositiveInt(process.env.MOD_IMPORT_PROGRESS_EVERY, 10_000, 100_000),

  /** Parallel BA2/PEX/MCM file reads during mod import (default 4). */
  modImportIoParallel: parseMaxParallel(process.env.MOD_IMPORT_IO_PARALLEL, 4, 16),

  // ── Background job worker (BullMQ) ──────────────────────────────────────────
  // The API enqueues jobs into a BullMQ queue on Redis; the worker container
  // runs them and streams progress back through BullMQ job events.

  /** Redis connection string — BullMQ queue, job snapshots, cancellation. */
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',

  /**
   * Parallel jobs on the general queue (imports, TM apply, …). Default 8.
   * LLM and voice each have a dedicated queue that runs one job at a time.
   */
  jobConcurrency: parseMaxParallel(process.env.JOB_CONCURRENCY, 8, 32),

  /** TTL of the Redis snapshot that backs job status polling (default 2 h). */
  jobSnapshotTtlSec: parsePositiveInt(process.env.JOB_SNAPSHOT_TTL_SEC, 7200, 86_400),

  /** Rows kept in a job snapshot for reopened modals; the live SSE stream carries all of them. */
  jobSnapshotMaxRows: parsePositiveInt(process.env.JOB_SNAPSHOT_MAX_ROWS, 2000, 100_000),

  // Nexus Mods personal API key (Bearer token).
  // Obtain at: https://www.nexusmods.com/users/myaccount?tab=api
  // Required for NexusMods GraphQL API v2 queries (mod search, translations).
  // The static cover-image CDN does NOT require this key.
  nexusApiKey: process.env.NEXUS_API_KEY || '',

  /** Bearer token for remote Vortex sync CLI. Empty = routes are open (dev). */
  cliToken: process.env.TRANSYNTH_CLI_TOKEN || '',

  // Default language pair for translation.
  // SRC_LANG — source language code stored in strings.lang (e.g. 'en').
  // TGT_LANG — target translation language code (e.g. 'uk', 'pl', 'de').
  // These are used as fallback defaults when the caller does not specify a language.
  defaultSrcLang: process.env.SRC_LANG || 'en',
  defaultTgtLang: process.env.TGT_LANG || 'uk',
};

/** @see CONFIG.dbChunkSize */
export const DB_CHUNK_SIZE = CONFIG.dbChunkSize;

/** Resolve the translation model based on provider. */
export const getTranslateModel = (): string => {
  if (CONFIG.llmProvider === 'vllm') {
    if (!CONFIG.vllmModel) throw new Error('VLLM_MODEL is required when LLM_PROVIDER=vllm');
    return CONFIG.vllmModel;
  }
  return CONFIG.translateModel;
};

/** Resolve the embedding model based on provider. */
export const getEmbedModel = (): string => {
  if (CONFIG.llmProvider === 'vllm') {
    if (!CONFIG.vllmModel && !CONFIG.vllmEmbedModel) {
      throw new Error('VLLM_MODEL or VLLM_EMBED_MODEL is required when LLM_PROVIDER=vllm');
    }
    return CONFIG.vllmEmbedModel || CONFIG.vllmModel;
  }
  return CONFIG.embedModel;
};

/** Fail-fast validation — call at CLI entry points. */
export const validateConfig = (): void => {
  log.info(
    `Config: provider=${CONFIG.llmProvider}, fallback=${CONFIG.llmFallback}, batchSize=${CONFIG.batchSize}, llmMaxParallel=${CONFIG.llmMaxParallel}, vllmServers=${CONFIG.vllmServers.length}, embedMaxParallel=${CONFIG.embedMaxParallel}, llmMaxTokens=${CONFIG.llmMaxTokens}, llmRequestTimeoutSec=${CONFIG.llmRequestTimeoutMs / 1000}`,
  );
  if (CONFIG.llmProvider === 'openai') {
    if (!CONFIG.openaiApiKey) {
      throw new Error(
        'OPENAI_API_KEY is required when LLM_PROVIDER=openai. Set it in .env or environment.',
      );
    }
  } else if (CONFIG.llmProvider === 'vllm') {
    if (!CONFIG.vllmModel) {
      throw new Error('VLLM_MODEL is required when LLM_PROVIDER=vllm.');
    }
  } else {
    throw new Error(`Unknown LLM_PROVIDER="${CONFIG.llmProvider}". Expected "vllm" or "openai".`);
  }
};
