import type Database from 'better-sqlite3';
import type { NoteRow } from '../types.ts';
import { many } from './rows.ts';

const SQL = `INSERT INTO notes(passage_id, word, pinyin, meaning, reviewed)
  VALUES (@passageId, @word, @pinyin, @meaning, @reviewed)
  ON CONFLICT(passage_id, word) DO UPDATE SET
    pinyin   = excluded.pinyin,
    meaning  = excluded.meaning,
    reviewed = excluded.reviewed`;

interface NoteSqlRow {
  passage_id: string;
  word: string;
  pinyin: string | null;
  meaning: string;
  reviewed: number;
}

export function mapNote(r: NoteSqlRow): NoteRow {
  return {
    passageId: r.passage_id,
    word: r.word,
    pinyin: r.pinyin,
    meaning: r.meaning,
    reviewed: r.reviewed === 1 ? 1 : 0,
  };
}

/** 契約 §2.2：先清掉該段全部夾注再寫入（replaceNotes 語意）。 */
export function replaceNotes(db: Database.Database, passageId: string, notes: NoteRow[]): void {
  db.prepare(`DELETE FROM notes WHERE passage_id = ?`).run(passageId);
  if (notes.length === 0) return;
  const stmt = db.prepare(SQL);
  for (const n of notes) {
    stmt.run({
      // 以函式參數為準：呼叫方傳的 notes 不必重複帶 passageId
      passageId: n.passageId ?? passageId,
      word: n.word,
      pinyin: n.pinyin ?? null,
      meaning: n.meaning,
      reviewed: n.reviewed ?? 0,
    });
  }
}

export function listNotes(db: Database.Database, passageId: string): NoteRow[] {
  return many<NoteSqlRow>(
    db.prepare(
      `SELECT passage_id, word, pinyin, meaning, reviewed FROM notes WHERE passage_id = ? ORDER BY word`,
    ),
    passageId,
  ).map(mapNote);
}

/**
 * 依「詞 → 是否已人工審定」更新既有夾注的 reviewed 旗標（不動釋義、不調模型）。
 * 用途：人工審完 glossary.yaml 的某個詞後，把它改成 reviewed: true，再跑一次同步即可。
 */
export function syncNotesReviewed(db: Database.Database, words: string[], reviewed: boolean): number {
  if (words.length === 0) return 0;
  const stmt = db.prepare(`UPDATE notes SET reviewed = ? WHERE word = ?`);
  let changed = 0;
  for (const word of words) {
    changed += stmt.run(reviewed ? 1 : 0, word).changes;
  }
  return changed;
}
