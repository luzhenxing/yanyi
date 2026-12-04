/**
 * 後端 API 客戶端（設計 §7.5）：自寫 composable，不引資料請求庫。
 * SSE 用 fetch + ReadableStream 手動解析（EventSource 不支援 POST）。
 */
export interface MetaResponse {
  chapters: number;
  passages: number;
  chunks: number;
  persons: number;
  allusions: number;
  quotes: number;
  timeline: number;
  reviewedRatio: number;
  notice: string;
  plainFilled: number;
  plainReviewed: number;
  notesReviewed: number;
  schemaVersion: number;
  generatedAt: string;
}

export interface HealthResponse {
  ok: boolean;
  db: 'ok' | 'error';
  dbError?: string;
  embed: 'vec' | 'fts-only';
  chat: string;
  chunks: number;
  vecEnabled: boolean;
  deep: boolean;
}

export type ChunkKind = 'passage' | 'person' | 'allusion' | 'quote';

export interface AnswerSource {
  chunkId: string;
  passageId: string;
  chapterNo: number;
  kind: ChunkKind;
  /** 回號 + 段號 + 片段標題 */
  label: string;
  excerpt: string;
  score: number;
}

export type AnswerMode = 'answered' | 'not_found' | 'unsure';

export interface AskDone {
  mode: AnswerMode;
  latencyMs: number;
  notice: string | null;
  citation: { ok: boolean; badChapterRefs: number[]; badQuotes: string[] };
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AskRequest {
  question: string;
  history?: ChatTurn[];
  script?: 't' | 's';
  scope?: ChunkKind | 'all';
  signal?: AbortSignal;
}

export interface AskHandlers {
  onSources?: (sources: AnswerSource[]) => void;
  onDelta?: (text: string) => void;
  onDone?: (done: AskDone) => void;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  let code = 'http_error';
  let message = `請求失敗（HTTP ${response.status}）`;
  try {
    const body: unknown = await response.json();
    if (body !== null && typeof body === 'object' && 'error' in body) {
      const error = (body as { error?: { code?: unknown; message?: unknown } }).error;
      if (typeof error?.code === 'string') code = error.code;
      if (typeof error?.message === 'string') message = error.message;
    }
  } catch {
    /* 回應不是 JSON（例如反向代理的錯誤頁），用預設訊息 */
  }
  return new ApiError(code, message, response.status);
}

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    headers: { accept: 'application/json' },
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) throw await toApiError(response);
  return (await response.json()) as T;
}

export function fetchMeta(signal?: AbortSignal): Promise<MetaResponse> {
  return getJson<MetaResponse>('/api/meta', signal);
}

export interface FeedbackPayload {
  kind: 'error' | 'other';
  code?: string | null;
  message?: string | null;
  question?: string | null;
  page?: string | null;
}

/**
 * 把使用者按下的「回報問題」送給伺服器（存進 feedback 表）。
 * 只有使用者主動按下才會有這一筆，沒有任何自動上報。
 */
export async function reportFeedback(payload: FeedbackPayload): Promise<{ ok: true; id: number }> {
  const response = await fetch('/api/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await toApiError(response);
  return (await response.json()) as { ok: true; id: number };
}

/* ---------- M3：原文閱讀 ---------- */

export interface ChapterSummary {
  no: number;
  title: string;
  titleS: string;
  passages: number;
  chunks: number;
}

export interface ReaderNote {
  word: string;
  pinyin: string | null;
  meaning: string;
  reviewed: number;
}

export interface ReaderPassage {
  id: string;
  seq: number;
  text: string;
  textS: string;
  plain: string | null;
  plainReviewed: number;
  notes: ReaderNote[];
}

export interface ChapterDetail {
  chapter: { no: number; title: string; titleS: string };
  passages: ReaderPassage[];
}

export interface PassageDetail {
  passage: {
    id: string;
    chapterNo: number;
    seq: number;
    text: string;
    textS: string;
    plain: string | null;
    plainReviewed: number;
  };
  chapter: { no: number; title: string; titleS: string } | null;
  notes: ReaderNote[];
  previous: { id: string; seq: number } | null;
  next: { id: string; seq: number } | null;
}

export interface PassageSearchResult {
  chunkId: string;
  passageId: string;
  seq: number;
  chapterNo: number;
  kind: ChunkKind;
  label: string;
  excerpt: string;
  rank: number;
  score: number;
}

export interface PassageSearchResponse {
  query: string;
  scope?: ChunkKind;
  count: number;
  results: PassageSearchResult[];
}

export async function fetchChapters(signal?: AbortSignal): Promise<ChapterSummary[]> {
  const body = await getJson<{ chapters: ChapterSummary[] }>('/api/chapters', signal);
  return body.chapters;
}

export function fetchChapter(no: number, signal?: AbortSignal): Promise<ChapterDetail> {
  return getJson<ChapterDetail>(`/api/chapters/${no}`, signal);
}

export function fetchPassage(id: string, signal?: AbortSignal): Promise<PassageDetail> {
  return getJson<PassageDetail>(`/api/passages/${encodeURIComponent(id)}`, signal);
}

/** 原文內搜尋（關鍵字，不生成）。chapter 給定時只搜該回。 */
export function searchPassages(
  query: string,
  opts: { scope?: ChunkKind; chapter?: number; limit?: number; signal?: AbortSignal } = {},
): Promise<PassageSearchResponse> {
  const params = new URLSearchParams({ q: query });
  if (opts.scope !== undefined) params.set('scope', opts.scope);
  if (opts.chapter !== undefined) params.set('chapter', String(opts.chapter));
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  return getJson<PassageSearchResponse>(`/api/search?${params.toString()}`, opts.signal);
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return getJson<HealthResponse>('/api/health', signal);
}

/* ---------- M4：人物 / 典故 / 名句 / 年表 ---------- */

export interface PersonItem {
  id: string;
  name: string;
  nameS: string;
  zi: string | null;
  alias: string | null;
  camp: string | null;
  firstChapter: number | null;
  lastChapter: number | null;
  summary: string;
  deeds: string[];
  reviewed: number;
}

export interface RelationItem {
  personId: string;
  name: string;
  personRef: string | null;
  type: string;
}

export interface PersonPassageRef {
  passageId: string;
  chapterNo: number;
  seq: number;
  excerpt: string;
}

export interface PersonDetail {
  person: PersonItem;
  relations: RelationItem[];
  passages: PersonPassageRef[];
}

export interface AllusionItem {
  id: string;
  name: string;
  nameS: string;
  chapterFrom: number | null;
  chapterTo: number | null;
  passageId: string | null;
  text: string;
  meaning: string;
  reviewed: number;
}

export interface QuoteItem {
  id: number;
  text: string;
  fromLabel: string;
  passageId: string | null;
  meaning: string | null;
  reviewed: number;
}

export interface TimelineItem {
  id: number;
  year: string;
  event: string;
  chapterNo: number | null;
}

export async function fetchPersons(signal?: AbortSignal): Promise<PersonItem[]> {
  const body = await getJson<{ persons: PersonItem[] }>('/api/persons', signal);
  return body.persons;
}

export function fetchPerson(id: string, signal?: AbortSignal): Promise<PersonDetail> {
  return getJson<PersonDetail>(`/api/persons/${encodeURIComponent(id)}`, signal);
}

export async function fetchAllusions(signal?: AbortSignal): Promise<AllusionItem[]> {
  const body = await getJson<{ allusions: AllusionItem[] }>('/api/allusions', signal);
  return body.allusions;
}

export async function fetchAllusion(id: string, signal?: AbortSignal): Promise<AllusionItem> {
  const body = await getJson<{ allusion: AllusionItem }>(`/api/allusions/${encodeURIComponent(id)}`, signal);
  return body.allusion;
}

export async function fetchQuotes(signal?: AbortSignal): Promise<QuoteItem[]> {
  const body = await getJson<{ quotes: QuoteItem[] }>('/api/quotes', signal);
  return body.quotes;
}

export async function fetchTimeline(signal?: AbortSignal): Promise<TimelineItem[]> {
  const body = await getJson<{ timeline: TimelineItem[] }>('/api/timeline', signal);
  return body.timeline;
}

interface RawEvent {
  type?: unknown;
  sources?: unknown;
  text?: unknown;
  code?: unknown;
  message?: unknown;
  mode?: unknown;
  latencyMs?: unknown;
  notice?: unknown;
  citation?: unknown;
}

function dispatchEvent(raw: RawEvent, handlers: AskHandlers): void {
  switch (raw.type) {
    case 'sources':
      handlers.onSources?.((raw.sources ?? []) as AnswerSource[]);
      return;
    case 'delta':
      handlers.onDelta?.(typeof raw.text === 'string' ? raw.text : '');
      return;
    case 'done':
      handlers.onDone?.({
        mode: (raw.mode ?? 'answered') as AnswerMode,
        latencyMs: typeof raw.latencyMs === 'number' ? raw.latencyMs : 0,
        notice: typeof raw.notice === 'string' ? raw.notice : null,
        citation: (raw.citation ?? { ok: true, badChapterRefs: [], badQuotes: [] }) as AskDone['citation'],
      });
      return;
    case 'error':
      throw new ApiError(
        typeof raw.code === 'string' ? raw.code : 'chat_failed',
        typeof raw.message === 'string' ? raw.message : '模型回應失敗，請重試',
      );
    default:
      return;
  }
}

/**
 * 發問並處理 SSE 串流。錯誤以 ApiError 拋出（已吐字之後的失敗也走這裡）。
 * 呼叫方用 AbortController 在卸載時中止。
 */
export async function askStream(request: AskRequest, handlers: AskHandlers): Promise<void> {
  const body: Record<string, unknown> = { question: request.question };
  if (request.history !== undefined && request.history.length > 0) body['history'] = request.history;
  if (request.script !== undefined) body['script'] = request.script;
  if (request.scope !== undefined && request.scope !== 'all') body['scope'] = request.scope;

  const response = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(body),
    ...(request.signal === undefined ? {} : { signal: request.signal }),
  });

  if (!response.ok) throw await toApiError(response);
  if (response.body === null) throw new ApiError('no_body', '伺服器沒有回傳內容');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });

    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      for (const line of block.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '') continue;
        dispatchEvent(JSON.parse(payload) as RawEvent, handlers);
      }
      boundary = buffer.indexOf('\n\n');
    }
  }
}
