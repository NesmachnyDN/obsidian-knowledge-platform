// Positional counts reuse the existing FTS5 index. The only other FTS table
// holds the bounded query, in memory, to obtain the identical tokenizer terms.
import { DatabaseSync } from "node:sqlite";

const MAX_ROWS = 4096;
const MAX_POSTINGS = 100000;

function tokenize(phrases) {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE VIRTUAL TABLE query USING fts5(body, tokenize="unicode61 tokenchars '-_.'");
      CREATE VIRTUAL TABLE words USING fts5vocab(query,instance)`);
    const insert = db.prepare("INSERT INTO query(body) VALUES (?)");
    for (const phrase of phrases) insert.run(phrase);
    const rows = db.prepare("SELECT term,doc FROM words ORDER BY doc,offset").all();
    return [...Map.groupBy(rows, (row) => row.doc).values()].map((group) =>
      group.map((row) => row.term),
    );
  } finally {
    db.close();
  }
}

// Enumerate bounded row IDs through the existing UNIQUE(source,unit) index,
// not through a corpus MATCH. Only positional postings can prove occurrences.
// IDs are already matched by the ranked page in the same validated snapshot.
function collectRows(db, ids, maxRows) {
  const sources = new Map();
  const positions = new Map();
  const source = db.prepare("SELECT outcome FROM source WHERE id=?");
  const query = db.prepare("SELECT rowid FROM evidence WHERE source=? LIMIT ?");
  for (const id of ids) {
    const rows = query.all(id, maxRows + 1);
    const entry = {
      rows: [],
      complete: rows.length <= maxRows && source.get(id)?.outcome === "complete",
    };
    for (const { rowid } of rows.slice(0, maxRows)) {
      const row = new Map();
      positions.set(rowid, row);
      entry.rows.push(row);
    }
    sources.set(id, entry);
  }
  return { sources, positions };
}

function collectPositions(db, tokens, positions, maxPostings) {
  if (positions.size === 0) return true;
  // Connection-local virtual view; no changes to the main schema/index.
  db.exec(
    "CREATE VIRTUAL TABLE IF NOT EXISTS temp.okp_positions USING fts5vocab(main,lexical,instance)",
  );
  const query = db.prepare("SELECT doc,offset FROM temp.okp_positions WHERE term=?");
  let visited = 0;
  for (const token of tokens) {
    for (const { doc, offset } of query.iterate(token)) {
      if (++visited > maxPostings) return false;
      const row = positions.get(doc);
      if (!row) continue;
      if (!row.has(token)) row.set(token, new Set());
      row.get(token).add(offset);
    }
  }
  return true;
}

function countRow(row, phrases) {
  let total = 0;
  for (const phrase of phrases) {
    for (const offset of row.get(phrase[0]) ?? []) {
      if (phrase.every((token, index) => row.get(token)?.has(offset + index))) total++;
    }
  }
  return total;
}

function sourceCount(entry, tokenized, complete) {
  let count = 0;
  for (const row of entry.rows) count += countRow(row, tokenized);
  // A selected source has a ranked MATCH even if its matching row or
  // postings are outside the counting budget. That proves only one.
  return { count: Math.max(1, count), complete: complete && entry.complete && count > 0 };
}

export function countSourcePhrases(
  db,
  phrases,
  ids,
  maxRows = MAX_ROWS,
  maxPostings = MAX_POSTINGS,
) {
  if (ids.length === 0) return new Map();
  const tokenized = tokenize(phrases);
  const tokens = new Set(tokenized.flat());
  const { sources, positions } = collectRows(db, ids, maxRows);
  const complete = collectPositions(db, tokens, positions, maxPostings);
  return new Map([...sources].map(([id, entry]) => [id, sourceCount(entry, tokenized, complete)]));
}
