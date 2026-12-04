/**
 * yanyi HTTP 服務層（設計 §7.5 API 契約、§10 降級）。
 *
 * 只依賴 core 的介面（結構型別）與 storage 的 Store，測試用 `fastify.inject` 即可，
 * 不必真的開埠（設計 §9.3 明確要求 API 契約用 inject 測）。
 *
 * 三個端點（M2 範圍）：
 *   POST /api/ask    問答，SSE 串流（sources → delta* → done）
 *   GET  /api/meta   產品元信息（收錄範圍、校對比例）
 *   GET  /api/health 健康檢查（DB 可讀、向量擴展、模型是否配置好）
 *
 * 錯誤一律 `{error:{code,message}}`（設計 §7.5 約定）；未知路徑 404；空問題 400；
 * 模型超時 504 —— 但 **SSE 已經開始吐字之後就無法再改 HTTP 狀態**，
 * 所以這裡刻意把 `sources` 事件扣住，等第一個 `delta`（或 `done`）才送出回應頭。
 * 這樣「模型超時」在常見情形（一個字都還沒吐）能老實回 504，
 * 已經吐過字之後才失敗則以 SSE `error` 事件收尾（前端顯示重試提示）。
 */
import Fastify from 'fastify';
import type { FastifyError, FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { extname } from 'node:path';

import type { AnswerOptions, AnswerSource, ChatOptions, ChatRunner, CoverageCounts } from '@yanyi/core';
import { answerStream, chatOnce, passageSeq, readChatConfig, toAnswerSource } from '@yanyi/core';
import type { ChunkKind, MetaCounts, Store } from '@yanyi/storage';

export interface BuildServerOptions {
  store: Store;
  /** Fastify logger 設定；測試傳 false 保持輸出乾淨 */
  logger?: boolean | Record<string, unknown>;
  /** 需要跨域時給來源（開發時 Vite 用 proxy，正式部署建議同源） */
  corsOrigin?: string | null;
  /** 注入假的生成器（測試不聯網） */
  chatRunner?: ChatRunner;
  /** 聊天配置覆寫（預設由 llm.ts 讀 .env） */
  chat?: ChatOptions;
  /** 透傳給 answer.ts 的選項（評估與測試：skipVector、minScore、topN…） */
  answer?: Partial<AnswerOptions>;
  /** 拒答文案要顯示的收錄範圍計數 */
  coverage?: CoverageCounts;
  /**
   * 前端建置產物目錄（apps/web/dist）。有值且目錄存在時，由同一個服務提供靜態檔與
   * SPA 回退（非 /api 且無副檔名的路徑一律回 index.html），正式部署只需一個進程。
   */
  staticRoot?: string | null;
  now?: () => number;
  trustProxy?: boolean;
}

const SCOPES: readonly ChunkKind[] = ['passage', 'person', 'allusion', 'quote'];
const ASK_HISTORY_MAX = 12;
const SEARCH_LIMIT = 20;

interface AskBody {
  question?: unknown;
  history?: unknown;
  scope?: unknown;
  script?: unknown;
}

interface FeedbackBody {
  kind?: unknown;
  code?: unknown;
  message?: unknown;
  question?: unknown;
  page?: unknown;
}

/** 使用者回報的欄位上限（避免有人塞整本書進來）。 */
const FEEDBACK_MAX = { message: 500, question: 500, page: 300, code: 60, userAgent: 300 };

interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

function parseHistory(input: unknown): HistoryTurn[] {
  if (!Array.isArray(input)) return [];
  const out: HistoryTurn[] = [];
  for (const item of input) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as { role?: unknown; content?: unknown };
    const role = record.role;
    const content = record.content;
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') continue;
    if (content.trim() === '') continue;
    out.push({ role, content });
  }
  return out.slice(-ASK_HISTORY_MAX);
}

function parseScope(input: unknown): ChunkKind | 'all' | undefined {
  if (input === 'all' || input === undefined) return input === 'all' ? 'all' : undefined;
  if (typeof input === 'string' && (SCOPES as readonly string[]).includes(input)) {
    return input as ChunkKind;
  }
  return undefined;
}

/** /api/meta 的說明文案：沒上線的部分要老實講（設計系統 §「標註」）。 */
export function buildNotice(counts: MetaCounts): string {
  const pending: string[] = [];
  if (counts.persons === 0) pending.push('人物檔案');
  if (counts.allusions === 0) pending.push('典故索引');
  if (counts.quotes === 0) pending.push('名句');
  if (counts.timeline === 0) pending.push('年表');
  const base = '原文取自維基文庫公版《三國演義》，只做標點與段落整理。';
  if (pending.length === 0) return `${base}白話、註釋與問答由 AI 整理生成。`;
  return `${base}白話、註釋與問答由 AI 整理生成；${pending.join('、')}尚未上線。`;
}

function httpStatusFor(code: string): number {
  if (code === 'bad_request') return 400;
  if (code === 'chat_timeout') return 504;
  return 502;
}

export function buildServer(options: BuildServerOptions): FastifyInstance {
  const { store } = options;
  const app = Fastify({
    logger: options.logger ?? false,
    ...(options.trustProxy === undefined ? {} : { trustProxy: options.trustProxy }),
  });

  if (options.corsOrigin !== undefined && options.corsOrigin !== null) {
    const origin = options.corsOrigin;
    app.addHook('onRequest', async (request, reply) => {
      reply.header('access-control-allow-origin', origin);
      reply.header('access-control-allow-headers', 'content-type');
      reply.header('access-control-allow-methods', 'GET,POST,OPTIONS');
    });
    app.options('/*', async (_request, reply) => reply.code(204).send());
  }

  app.post('/api/ask', async (request, reply) => {
    const body = (request.body ?? {}) as AskBody;
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (question === '') {
      return reply.code(400).send({ error: { code: 'bad_request', message: 'question 不能為空' } });
    }
    if (question.length > 500) {
      return reply.code(400).send({ error: { code: 'bad_request', message: '問題太長（上限 500 字）' } });
    }

    const stream = answerStream(store, question, {
      ...options.answer,
      history: parseHistory(body.history),
      scope: parseScope(body.scope),
      ...(options.coverage === undefined ? {} : { coverage: options.coverage }),
      ...(options.chatRunner === undefined ? {} : { chatRunner: options.chatRunner }),
      ...(options.chat === undefined ? {} : { chat: options.chat }),
      ...(options.now === undefined ? {} : { now: options.now }),
      onWarn: (message) => app.log.warn(message),
    });

    const raw = reply.raw;
    let headersSent = false;
    let pendingSources: AnswerSource[] | null = null;

    const start = (): void => {
      if (headersSent) return;
      reply.hijack();
      raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      headersSent = true;
    };
    const send = (payload: unknown): void => {
      raw.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    const flushSources = (sources: AnswerSource[]): void => {
      start();
      send({ type: 'sources', sources });
    };

    for await (const event of stream) {
      if (event.type === 'error') {
        if (!headersSent) {
          return reply
            .code(httpStatusFor(event.code))
            .send({ error: { code: event.code, message: event.message } });
        }
        send({ type: 'error', code: event.code, message: event.message });
        break;
      }

      if (event.type === 'sources') {
        // 扣住不送：等確定要 200 之後再跟第一個 delta 一起出去
        pendingSources = event.sources;
        continue;
      }

      if (event.type === 'delta') {
        if (!headersSent) flushSources(pendingSources ?? []);
        pendingSources = null;
        send({ type: 'delta', text: event.text });
        continue;
      }

      // done
      if (!headersSent) {
        flushSources(pendingSources ?? event.sources);
        // 非串流供應商（整包 JSON）只在 done 給全文：補一個 delta，前端照樣逐字渲染
        if (event.answer !== '') send({ type: 'delta', text: event.answer });
      }
      send({
        type: 'done',
        mode: event.mode,
        latencyMs: event.latencyMs,
        notice: event.notice,
        citation: {
          ok: event.citation.ok,
          badChapterRefs: event.citation.badChapterRefs,
          badQuotes: event.citation.badQuotes,
        },
      });
      break;
    }

    if (headersSent) raw.end();
    return reply;
  });

  /**
   * 使用者主動回報（頁面上的「回報問題」按鈕；m06004 要求的錯誤上報入口）。
   * 只存使用者按下去時送來的內容，沒有任何自動上報；寫進 feedback 表由站長查。
   */
  app.post('/api/feedback', async (request, reply) => {
    const body = (request.body ?? {}) as FeedbackBody;
    const clip = (value: unknown, max: number): string | null => {
      if (typeof value !== 'string') return null;
      const trimmed = value.trim();
      return trimmed === '' ? null : trimmed.slice(0, max);
    };

    const kind = body.kind === 'error' ? 'error' : 'other';
    const message = clip(body.message, FEEDBACK_MAX.message);
    const question = clip(body.question, FEEDBACK_MAX.question);
    const page = clip(body.page, FEEDBACK_MAX.page);
    const code = clip(body.code, FEEDBACK_MAX.code);
    if (kind === 'error' && message === null && code === null) {
      return reply.code(400).send({ error: { code: 'bad_request', message: '回報內容不能為空' } });
    }

    const id = store.addFeedback({
      createdAt: new Date(options.now?.() ?? Date.now()).toISOString(),
      kind,
      code,
      message,
      question,
      page,
      userAgent: clip(request.headers['user-agent'], FEEDBACK_MAX.userAgent),
    });
    return { ok: true, id };
  });

  app.get('/api/chapters', async () => {
    return { chapters: store.listChapterSummaries() };
  });

  app.get('/api/chapters/:no', async (request, reply) => {
    const params = request.params as { no?: string };
    const no = Number.parseInt(params.no ?? '', 10);
    if (!Number.isInteger(no) || no < 1 || no > 200) {
      return reply.code(400).send({ error: { code: 'bad_request', message: '回號必須是 1–200 的整數' } });
    }
    const result = store.getChapter(no);
    if (result === null) {
      return reply.code(404).send({ error: { code: 'not_found', message: `找不到第 ${no} 回` } });
    }
    return {
      chapter: result.chapter,
      passages: result.passages.map((passage) => ({
        id: passage.id,
        seq: passage.seq,
        text: passage.text,
        textS: passage.textS,
        plain: passage.plain ?? null,
        plainReviewed: passage.plainReviewed ?? 0,
        notes: store.listNotes(passage.id).map((note) => ({
          word: note.word,
          pinyin: note.pinyin ?? null,
          meaning: note.meaning,
          reviewed: note.reviewed ?? 0,
        })),
      })),
    };
  });

  app.get('/api/passages/:id', async (request, reply) => {
    const params = request.params as { id?: string };
    const id = params.id ?? '';
    const passage = store.getPassage(id);
    if (passage === null) {
      return reply.code(404).send({ error: { code: 'not_found', message: `找不到段落 ${id}` } });
    }
    const chapter = store.getChapter(passage.chapterNo);
    const siblings = chapter?.passages ?? [];
    const index = siblings.findIndex((item) => item.id === passage.id);
    const neighbour = (offset: number) => {
      const target = index === -1 ? undefined : siblings[index + offset];
      return target === undefined ? null : { id: target.id, seq: target.seq };
    };
    return {
      passage: {
        id: passage.id,
        chapterNo: passage.chapterNo,
        seq: passage.seq,
        text: passage.text,
        textS: passage.textS,
        plain: passage.plain ?? null,
        plainReviewed: passage.plainReviewed ?? 0,
      },
      chapter: chapter?.chapter ?? null,
      notes: store.listNotes(passage.id).map((note) => ({
        word: note.word,
        pinyin: note.pinyin ?? null,
        meaning: note.meaning,
        reviewed: note.reviewed ?? 0,
      })),
      previous: neighbour(-1),
      next: neighbour(1),
    };
  });

  // ---- M4 索引接口（設計 §7.5：/api/persons、/api/allusions、/api/quotes、/api/timeline） ----
  app.get('/api/persons', async () => {
    const persons = store.listPersons();
    return { count: persons.length, persons };
  });

  app.get('/api/persons/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const detail = store.getPersonDetail(id);
    if (detail === null) {
      return reply.code(404).send({ error: { code: 'not_found', message: `找不到人物：${id}` } });
    }
    return detail;
  });

  app.get('/api/allusions', async () => {
    const allusions = store.listAllusions();
    return { count: allusions.length, allusions };
  });

  app.get('/api/allusions/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const allusion = store.getAllusion(id);
    if (allusion === null) {
      return reply.code(404).send({ error: { code: 'not_found', message: `找不到典故：${id}` } });
    }
    return { allusion };
  });

  app.get('/api/quotes', async () => {
    const quotes = store.listQuotes();
    return { count: quotes.length, quotes };
  });

  app.get('/api/timeline', async () => {
    const timeline = store.listTimeline();
    return { count: timeline.length, timeline };
  });

  app.get('/api/search', async (request, reply) => {
    const query = (request.query ?? {}) as { q?: string; scope?: string; limit?: string; chapter?: string };
    const text = (query.q ?? '').trim();
    if (text === '') {
      return reply.code(400).send({ error: { code: 'bad_request', message: '缺少查詢詞 q' } });
    }
    if (text.length > 120) {
      return reply.code(400).send({ error: { code: 'bad_request', message: '查詢詞過長（上限 120 字）' } });
    }
    const scope = parseScope(query.scope);
    const parsedLimit = Number.parseInt(query.limit ?? '', 10);
    const limit = Number.isInteger(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 50) : SEARCH_LIMIT;
    const chapter = Number.parseInt(query.chapter ?? '', 10);
    const inChapter = Number.isInteger(chapter) && chapter >= 1 && chapter <= 200;
    const hits = store.searchFts(text, {
      limit,
      ...(scope === undefined || scope === 'all' ? {} : { kind: scope }),
      ...(inChapter ? { chapterFrom: chapter, chapterTo: chapter } : {}),
    });
    const chunks = store.getChunks(hits.map((hit) => hit.chunkId));
    const byChunk = new Map(chunks.map((chunk) => [chunk.id, chunk]));
    const results = hits.flatMap((hit) => {
      const chunk = byChunk.get(hit.chunkId);
      if (chunk === undefined) return [];
      const source = toAnswerSource({
        chunkId: chunk.id,
        passageId: chunk.passageId,
        chapterNo: chunk.chapterNo,
        kind: chunk.kind,
        text: chunk.text,
        score: 0,
        bm25Rank: hit.rank,
        vecRank: null,
      });
      return [
        {
          chunkId: chunk.id,
          passageId: chunk.passageId,
          seq: passageSeq(chunk.passageId),
          chapterNo: chunk.chapterNo,
          kind: chunk.kind,
          label: source.label,
          excerpt: source.excerpt,
          rank: hit.rank,
          score: hit.score,
        },
      ];
    });
    return { query: text, ...(scope === undefined ? {} : { scope }), count: results.length, results };
  });

  app.get('/api/meta', async () => {
    const counts = store.metaCounts();
    const reviewedRatio = counts.plainFilled === 0 ? 0 : counts.plainReviewed / counts.plainFilled;
    return {
      chapters: counts.chapters,
      persons: counts.persons,
      allusions: counts.allusions,
      quotes: counts.quotes,
      timeline: counts.timeline,
      reviewedRatio: Number(reviewedRatio.toFixed(4)),
      notice: buildNotice(counts),
      passages: counts.passages,
      chunks: counts.chunks,
      plainFilled: counts.plainFilled,
      plainReviewed: counts.plainReviewed,
      notesReviewed: counts.notesReviewed,
      schemaVersion: store.stats().schemaVersion,
      generatedAt: new Date().toISOString(),
    };
  });

  app.get('/api/health', async (request, reply) => {
    const query = (request.query ?? {}) as { deep?: string };
    const deep = query.deep === '1';

    let db = 'ok';
    let dbError: string | null = null;
    let chunks = 0;
    try {
      chunks = store.stats().chunks;
      store.metaCounts();
    } catch (error) {
      db = 'error';
      dbError = error instanceof Error ? error.message : String(error);
    }

    const embed = store.vecEnabled ? 'vec' : 'fts-only';
    let chat: string;
    try {
      const cfg = readChatConfig();
      chat = cfg.apiKey !== '' && cfg.baseUrl !== '' && cfg.model !== '' ? 'configured' : 'missing';
    } catch {
      // 沒有 CHAT_API_KEY 就是沒配置，不必當成錯誤
      chat = 'missing';
    }
    if (deep && chat === 'configured') {
      try {
        await chatOnce([{ role: 'user', content: 'ping' }], { maxTokens: 1, timeoutMs: 10_000 });
        chat = 'ok';
      } catch (error) {
        chat = `error: ${error instanceof Error ? error.message : String(error)}`;
      }
    }

    const ok = db === 'ok' && (deep ? chat === 'ok' : chat !== 'missing');
    return reply.code(ok ? 200 : 503).send({
      ok,
      db,
      ...(dbError === null ? {} : { dbError }),
      embed,
      chat,
      chunks,
      vecEnabled: store.vecEnabled,
      deep,
    });
  });

  const staticRoot = options.staticRoot ?? null;
  const serveStatic = staticRoot !== null && existsSync(staticRoot);
  if (serveStatic && staticRoot !== null) {
    app.register(fastifyStatic, {
      root: staticRoot,
      index: ['index.html'],
      cacheControl: true,
      maxAge: '1h',
      // 帶 hash 的建置產物可長快取；index.html 必須每次都回伺服器問（no-cache），
      // 否則重新建置後瀏覽器會拿著舊的 JS 檔名跑一整小時（2026-11-27 目錄重疊排查時踩到）。
      setHeaders(reply, filePath) {
        if (filePath.includes('assets')) {
          reply.header('cache-control', 'public, max-age=31536000, immutable');
          return;
        }
        if (filePath.endsWith('index.html')) {
          reply.header('cache-control', 'no-cache');
        }
      },
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const url = request.url.split('?')[0] ?? '';
    const isApi = url === '/api' || url.startsWith('/api/');
    // SPA 回退：非 /api 且看起來不是檔案（無副檔名）的路徑交給前端路由。
    if (serveStatic && request.method === 'GET' && !isApi && extname(url) === '') {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({
      error: { code: 'not_found', message: `找不到路徑：${request.method} ${request.url}` },
    });
  });

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    const status = typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) {
      app.log.error({ err: error }, '請求處理失敗');
      return reply.code(status).send({ error: { code: 'internal_error', message: '伺服器內部錯誤' } });
    }
    return reply.code(status).send({
      error: { code: status === 400 ? 'bad_request' : 'error', message: error.message },
    });
  });

  return app;
}
