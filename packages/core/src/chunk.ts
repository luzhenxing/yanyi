/**
 * 切片與檢索文本組裝（契約 §1.3 / 設計 §6.4）。
 *
 * 粒度：以段落為基本單位；段落 > MAX_CHUNK_CHARS 才按句切，塊間重疊。
 * 檢索文本：每個塊都是一段可獨立餵給 FTS 與向量的多行文本，
 * 第 1 行回目行 + 原文 + 注：… + 人物：…，任何一塊都能被「桃園結義」這類主題詞命中。
 */
import { toSimplified } from './script.ts';

export const MAX_CHUNK_CHARS = 500;
export const CHUNK_OVERLAP_RATIO = 0.15;

/** 塊間重疊的最大字數（按句對齊，不會從句中切開）。 */
const OVERLAP_CHARS = Math.floor(MAX_CHUNK_CHARS * CHUNK_OVERLAP_RATIO);

export interface NoteForChunk {
  word: string;
  pinyin?: string | null;
  meaning: string;
}
export interface PersonForChunk {
  name: string;
  zi?: string | null;
}
export interface PassageForChunk {
  id: string; // 'c001-p003'
  chapterNo: number;
  seq: number;
  text: string; // 繁體原文（canonical）
  chapterTitle?: string | null; // 繁體回目
  notes?: NoteForChunk[];
  persons?: PersonForChunk[];
}

export interface ChunkRow {
  id: string; // `${passageId}#${ord}`
  passageId: string;
  ord: number; // 從 0 起
  text: string; // 檢索文本（繁體，多行，見 §6.4 組裝規則）
  textS: string; // text 的簡體版（由 toSimplified 生成）
  chapterNo: number;
  kind: 'passage' | 'person' | 'allusion' | 'quote'; // M1 只會產生 'passage'
  refId: string | null; // M1 恒為 null
  meta: { persons: string[]; keywords: string[] };
}

const SENTENCE_ENDERS = '。！？；…';
// 句末標點後面緊跟的收尾符（含全角/半角引號與書名號）
const CLOSERS = "」』》〉）〕］】”’''\"";

function isSentenceEnder(ch: string): boolean {
  return SENTENCE_ENDERS.includes(ch);
}

function isCloser(ch: string): boolean {
  return CLOSERS.includes(ch);
}

/**
 * 中文句切：在 。！？；… 及其後緊跟的收尾引號後斷句。
 * 回傳的句子首尾不含空白，且按原文順序拼接後等於原文（去掉被丟掉的空白）。
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let buf = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    buf += ch;
    i += 1;
    if (!isSentenceEnder(ch)) continue;
    // 省略號常寫成兩個 …（或其他句末標點連寫），一起吃掉
    while (i < text.length && isSentenceEnder(text[i] as string)) {
      buf += text[i] as string;
      i += 1;
    }
    // 句末標點後緊跟的收尾符號併入本句
    while (i < text.length && isCloser(text[i] as string)) {
      buf += text[i] as string;
      i += 1;
    }
    const trimmed = buf.trim();
    if (trimmed !== '') out.push(trimmed);
    buf = '';
  }
  const tail = buf.trim();
  if (tail !== '') out.push(tail);
  return out;
}

/** 原文按空行/換行切成非空行；空行不得出現（契約 §3.1）。 */
function parseLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** 單行超長時先按 MAX_CHUNK_CHARS 開窗，避免出現超過上限的塊。 */
function toPieces(line: string): string[] {
  if (line.length <= MAX_CHUNK_CHARS) return [line];
  const pieces: string[] = [];
  for (let i = 0; i < line.length; i += MAX_CHUNK_CHARS) {
    pieces.push(line.slice(i, i + MAX_CHUNK_CHARS));
  }
  return pieces;
}

/**
 * 貪婪按句裝塊：每塊不超過 MAX_CHUNK_CHARS（硬上限）。
 * 第 2 塊起，從上一塊尾部取「合計字數 < OVERLAP_CHARS」的整句作為重疊前綴；
 * 取重疊時一併保證 carry + 本句仍在上限內，否則上限會被重疊撐破。
 */
function packBlocks(pieces: string[]): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let len = 0;

  const flush = (): void => {
    if (current.length === 0) return;
    blocks.push(current.join(''));
    current = [];
    len = 0;
  };

  for (const piece of pieces) {
    if (len > 0 && len + piece.length > MAX_CHUNK_CHARS) {
      flush();
      // 重疊：上一塊尾部的整句
      const tail = splitSentences(blocks[blocks.length - 1] as string);
      let carryLen = 0;
      const carry: string[] = [];
      for (let i = tail.length - 1; i >= 0; i -= 1) {
        const s = tail[i] as string;
        if (tail.length === 1 && i === 0) break; // 只有一句就不重疊（否則整塊重複）
        if (carryLen + s.length >= OVERLAP_CHARS) break;
        if (carryLen + s.length + piece.length > MAX_CHUNK_CHARS) break; // 保住硬上限
        carry.unshift(s);
        carryLen += s.length;
      }
      if (carry.length > 0) {
        current = carry;
        len = carryLen;
      }
    }
    current.push(piece);
    len += piece.length;
  }
  flush();
  return blocks;
}

/** 回目行；chapterTitle 缺省時寫「第{chapterNo}回 · 第{seq}段」。 */
function chapterLine(p: PassageForChunk): string {
  const title = (p.chapterTitle ?? '').trim();
  return title === '' ? `第${p.chapterNo}回 · 第${p.seq}段` : `第${p.chapterNo}回 · ${title} · 第${p.seq}段`;
}

function noteLine(note: NoteForChunk): string {
  const pinyin = (note.pinyin ?? '').trim();
  return pinyin === '' ? `注：${note.word}：${note.meaning}` : `注：${note.word}（${pinyin}）${note.meaning}`;
}

function personLine(person: PersonForChunk): string {
  const zi = (person.zi ?? '').trim();
  return zi === '' ? `人物：${person.name}` : `人物：${person.name}（${zi}）`;
}

/** 該塊命中的夾注：整段為單塊時按塊文本過濾，分塊時每塊都帶全部夾注。 */
function notesForBlock(notes: NoteForChunk[], blockText: string, single: boolean): NoteForChunk[] {
  if (single) return notes.filter((n) => blockText.includes(n.word));
  return notes;
}

/**
 * 段落 ≤500 字 → 1 塊；>500 字 → 按句切、塊間 15% 重疊。
 * 分塊時第 1 行（回目行）與「注/人物」行每個塊都帶。
 */
export function chunkPassage(p: PassageForChunk): ChunkRow[] {
  const lines = parseLines(p.text);
  if (lines.length === 0) throw new Error(`段落 ${p.id} 的 text 為空`);
  const notes = p.notes ?? [];
  const persons = p.persons ?? [];
  const pieces = lines.flatMap(toPieces);
  const blocks = packBlocks(pieces);
  const single = blocks.length === 1;
  const head = chapterLine(p);

  return blocks.map((blockText, ord) => {
    const parts: string[] = [head, blockText];
    for (const note of notesForBlock(notes, blockText, single)) parts.push(noteLine(note));
    for (const person of persons) parts.push(personLine(person));
    const text = parts.join('\n');
    return {
      id: `${p.id}#${ord}`,
      passageId: p.id,
      ord,
      text,
      textS: toSimplified(text),
      chapterNo: p.chapterNo,
      kind: 'passage',
      refId: null,
      meta: { persons: persons.map((x) => x.name), keywords: notes.map((x) => x.word) },
    };
  });
}
