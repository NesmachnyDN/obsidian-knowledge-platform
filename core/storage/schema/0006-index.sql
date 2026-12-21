CREATE TABLE source (
          id TEXT PRIMARY KEY, path_key TEXT NOT NULL UNIQUE, rev TEXT NOT NULL, scope TEXT NOT NULL, generation TEXT NOT NULL,
          bytes INTEGER NOT NULL, outcome TEXT NOT NULL, detail TEXT NOT NULL,
          profile TEXT NOT NULL CHECK (profile IN ('markdown-yaml-2.9.1-lines-v1','pdf-poppler-24.02.0-noble.11-native-lines-v1','docx-zip-xml-structural-v1','pdf-poppler-24.02.0-noble.11-native-lines-batched-v2'))
        );
        CREATE TABLE evidence (
          rowid INTEGER PRIMARY KEY, source TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
          unit TEXT NOT NULL, start INTEGER, end INTEGER, line INTEGER, locator TEXT,
          body TEXT NOT NULL, label TEXT, UNIQUE(source, unit),
          CHECK ((locator IS NULL AND start IS NOT NULL AND end IS NOT NULL AND line IS NOT NULL
                  AND start >= 0 AND end > start AND line >= 1)
              OR (locator IS NOT NULL AND start IS NULL AND end IS NULL AND line IS NULL))
        );
        CREATE VIRTUAL TABLE lexical USING fts5(
          body, content='evidence', content_rowid='rowid', tokenize="unicode61 tokenchars '-_.'"
        );
        CREATE TRIGGER evidence_insert AFTER INSERT ON evidence BEGIN
          INSERT INTO lexical(rowid,body) VALUES(new.rowid,new.body);
        END;
        CREATE TRIGGER evidence_delete AFTER DELETE ON evidence BEGIN
          INSERT INTO lexical(lexical,rowid,body) VALUES('delete',old.rowid,old.body);
        END;
