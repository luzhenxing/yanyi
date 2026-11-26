import type Database from 'better-sqlite3';
import type {
  AllusionRow,
  IndexData,
  PersonDetail,
  PersonPassageRef,
  PersonRow,
  QuoteRow,
  RelationRow,
  TimelineRow,
} from '../types.ts';
import { many } from './rows.ts';

/**
 * M4 索引層（人物／關係／出場段落／典故／名句／年表）。
 *
 * 這些表全部由 `data/seeds/*.yaml` 重建：`replaceIndexData()` 先清空再寫入，
 * 因此 seeds 是唯一編輯入口（設計 §6.3「真源約定」）。重建與 chunks 重算無關，
 * 但 chunks 的 kind=person/allusion/quote 塊依賴這裡的 id，順序是 seeds → chunks。
 */

interface PersonSqlRow {
  id: string;
  name: string;
  name_s: string | null;
  zi: string | null;
  alias: string | null;
  camp: string | null;
  first_chapter: number | null;
  last_chapter: number | null;
  summary: string;
  deeds: string | null;
  reviewed: number;
}

interface AllusionSqlRow {
  id: string;
  name: string;
  name_s: string | null;
  chapter_from: number | null;
  chapter_to: number | null;
  passage_id: string | null;
  text: string;
  meaning: string;
  reviewed: number;
}

interface QuoteSqlRow {
  id: number;
  text: string;
  from_label: string;
  passage_id: string | null;
  meaning: string | null;
  reviewed: number;
}

interface TimelineSqlRow {
  id: number;
  year: string;
  event: string;
  chapter_no: number | null;
}

interface RelationSqlRow {
  person_id: string;
  name: string;
  person_ref: string | null;
  type: string;
}

interface PersonPassageSqlRow {
  person_id: string;
  passage_id: string;
  chapter_no: number;
  seq: number;
  text: string;
}

function parseDeeds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

function mapPerson(r: PersonSqlRow): PersonRow {
  return {
    id: r.id,
    name: r.name,
    nameS: r.name_s ?? '',
    zi: r.zi,
    alias: r.alias,
    camp: r.camp,
    firstChapter: r.first_chapter,
    lastChapter: r.last_chapter,
    summary: r.summary,
    deeds: parseDeeds(r.deeds),
    reviewed: r.reviewed === 1 ? 1 : 0,
  };
}

const PERSON_COLS = `id, name, name_s, zi, alias, camp, first_chapter, last_chapter, summary, deeds, reviewed`;

export function listPersons(db: Database.Database): PersonRow[] {
  return many<PersonSqlRow>(
    db.prepare(`SELECT ${PERSON_COLS} FROM persons ORDER BY first_chapter IS NULL, first_chapter, id`),
  ).map(mapPerson);
}

export function getPerson(db: Database.Database, id: string): PersonRow | null {
  const row = db.prepare(`SELECT ${PERSON_COLS} FROM persons WHERE id = ?`).get(id) as
    PersonSqlRow | undefined;
  return row ? mapPerson(row) : null;
}

export function listRelations(db: Database.Database, personId: string): RelationRow[] {
  return many<RelationSqlRow>(
    db.prepare(`SELECT person_id, name, person_ref, type FROM relations WHERE person_id = ? ORDER BY id`),
    personId,
  ).map((r) => ({ personId: r.person_id, name: r.name, personRef: r.person_ref, type: r.type }));
}

/** 出場段落：依回號、段序排序；excerpt 取段落前 120 字（前端列表夠用）。 */
export function listPersonPassages(db: Database.Database, personId: string, limit = 60): PersonPassageRef[] {
  return many<PersonPassageSqlRow>(
    db.prepare(
      `SELECT pp.person_id, pp.passage_id, p.chapter_no, p.seq, p.text
         FROM person_passages pp
         JOIN passages p ON p.id = pp.passage_id
        WHERE pp.person_id = ?
        ORDER BY p.chapter_no, p.seq
        LIMIT ?`,
    ),
    personId,
    limit,
  ).map((r) => ({
    passageId: r.passage_id,
    chapterNo: r.chapter_no,
    seq: r.seq,
    excerpt: r.text.length > 120 ? `${r.text.slice(0, 120)}…` : r.text,
  }));
}

export function getPersonDetail(db: Database.Database, id: string): PersonDetail | null {
  const person = getPerson(db, id);
  if (!person) return null;
  return {
    person,
    relations: listRelations(db, id),
    passages: listPersonPassages(db, id),
  };
}

const ALLUSION_COLS = `id, name, name_s, chapter_from, chapter_to, passage_id, text, meaning, reviewed`;

export function listAllusions(db: Database.Database): AllusionRow[] {
  return many<AllusionSqlRow>(
    db.prepare(`SELECT ${ALLUSION_COLS} FROM allusions ORDER BY chapter_from IS NULL, chapter_from, id`),
  ).map((r) => ({
    id: r.id,
    name: r.name,
    nameS: r.name_s ?? '',
    chapterFrom: r.chapter_from,
    chapterTo: r.chapter_to,
    passageId: r.passage_id,
    text: r.text,
    meaning: r.meaning,
    reviewed: r.reviewed === 1 ? 1 : 0,
  }));
}

export function getAllusion(db: Database.Database, id: string): AllusionRow | null {
  const row = db.prepare(`SELECT ${ALLUSION_COLS} FROM allusions WHERE id = ?`).get(id) as
    AllusionSqlRow | undefined;
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    nameS: row.name_s ?? '',
    chapterFrom: row.chapter_from,
    chapterTo: row.chapter_to,
    passageId: row.passage_id,
    text: row.text,
    meaning: row.meaning,
    reviewed: row.reviewed === 1 ? 1 : 0,
  };
}

export function listQuotes(db: Database.Database): QuoteRow[] {
  return many<QuoteSqlRow>(
    db.prepare(`SELECT id, text, from_label, passage_id, meaning, reviewed FROM quotes ORDER BY id`),
  ).map((r) => ({
    id: r.id,
    text: r.text,
    fromLabel: r.from_label,
    passageId: r.passage_id,
    meaning: r.meaning,
    reviewed: r.reviewed === 1 ? 1 : 0,
  }));
}

export function listTimeline(db: Database.Database): TimelineRow[] {
  return many<TimelineSqlRow>(
    db.prepare(`SELECT id, year, event, chapter_no FROM timeline ORDER BY CAST(year AS INTEGER), id`),
  ).map((r) => ({ id: r.id, year: r.year, event: r.event, chapterNo: r.chapter_no }));
}

/** 依回號與段落文字定位段落 id（seeds 校驗與關聯用）。 */
export function findPassageByText(
  db: Database.Database,
  chapterFrom: number,
  chapterTo: number,
  needle: string,
): { id: string; chapterNo: number; seq: number; text: string } | null {
  const row = db
    .prepare(
      `SELECT id, chapter_no, seq, text FROM passages
        WHERE chapter_no BETWEEN ? AND ? AND instr(text, ?) > 0
        ORDER BY chapter_no, seq LIMIT 1`,
    )
    .get(chapterFrom, chapterTo, needle) as
    { id: string; chapter_no: number; seq: number; text: string } | undefined;
  if (!row) return null;
  return { id: row.id, chapterNo: row.chapter_no, seq: row.seq, text: row.text };
}

/**
 * 以 seeds 重建整份索引（單一事務）。
 *
 * persons 先刪：relations / person_passages 有 ON DELETE CASCADE，會跟著清掉；
 * 但 relationships 在重建時是「整批換」，所以直接 DELETE FROM 全部表最單純，
 * 也保證 seeds 刪掉的條目不會留在庫裡（設計 §6.3 真源約定）。
 */
export function replaceIndexData(db: Database.Database, data: IndexData): void {
  db.exec('DELETE FROM person_passages');
  db.exec('DELETE FROM relations');
  db.exec('DELETE FROM persons');
  db.exec('DELETE FROM allusions');
  db.exec('DELETE FROM quotes');
  db.exec('DELETE FROM timeline');

  const personStmt = db.prepare(
    `INSERT INTO persons(id, name, name_s, zi, alias, camp, first_chapter, last_chapter, summary, deeds, reviewed)
     VALUES (@id, @name, @nameS, @zi, @alias, @camp, @firstChapter, @lastChapter, @summary, @deeds, @reviewed)`,
  );
  for (const p of data.persons) {
    personStmt.run({
      id: p.id,
      name: p.name,
      nameS: p.nameS,
      zi: p.zi ?? null,
      alias: p.alias ?? null,
      camp: p.camp ?? null,
      firstChapter: p.firstChapter ?? null,
      lastChapter: p.lastChapter ?? null,
      summary: p.summary,
      deeds: JSON.stringify(p.deeds ?? []),
      reviewed: p.reviewed ?? 0,
    });
  }

  const relationStmt = db.prepare(
    `INSERT OR IGNORE INTO relations(person_id, name, person_ref, type) VALUES (@personId, @name, @personRef, @type)`,
  );
  for (const r of data.relations) {
    relationStmt.run({ personId: r.personId, name: r.name, personRef: r.personRef ?? null, type: r.type });
  }

  const pairStmt = db.prepare(`INSERT OR IGNORE INTO person_passages(person_id, passage_id) VALUES (?, ?)`);
  for (const pair of data.personPassages) pairStmt.run(pair.personId, pair.passageId);

  const allusionStmt = db.prepare(
    `INSERT INTO allusions(id, name, name_s, chapter_from, chapter_to, passage_id, text, meaning, reviewed)
     VALUES (@id, @name, @nameS, @chapterFrom, @chapterTo, @passageId, @text, @meaning, @reviewed)`,
  );
  for (const a of data.allusions) {
    allusionStmt.run({
      id: a.id,
      name: a.name,
      nameS: a.nameS,
      chapterFrom: a.chapterFrom ?? null,
      chapterTo: a.chapterTo ?? null,
      passageId: a.passageId ?? null,
      text: a.text,
      meaning: a.meaning,
      reviewed: a.reviewed ?? 0,
    });
  }

  const quoteStmt = db.prepare(
    `INSERT INTO quotes(text, from_label, passage_id, meaning, reviewed)
     VALUES (@text, @fromLabel, @passageId, @meaning, @reviewed)`,
  );
  for (const q of data.quotes) {
    quoteStmt.run({
      text: q.text,
      fromLabel: q.fromLabel,
      passageId: q.passageId ?? null,
      meaning: q.meaning ?? null,
      reviewed: q.reviewed ?? 0,
    });
  }

  const timelineStmt = db.prepare(
    `INSERT INTO timeline(year, event, chapter_no) VALUES (@year, @event, @chapterNo)`,
  );
  for (const t of data.timeline) {
    timelineStmt.run({ year: t.year, event: t.event, chapterNo: t.chapterNo ?? null });
  }
}
