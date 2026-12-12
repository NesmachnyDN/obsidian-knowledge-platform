import { readFileSync } from "node:fs";

export function gold(name) {
  return JSON.parse(readFileSync(new URL("../fixtures/p1a/" + name + ".json", import.meta.url)));
}

const predicates = {
  adr: ["kind", "string", "adr"],
  note: ["kind", "string", "note"],
  boolTrue: ["enabled", "boolean", true],
  boolFalse: ["enabled", "boolean", false],
  num2: ["version", "number", 2],
  str2: ["version", "string", "2"],
  tagAlpha: ["tags", "list", "alpha"],
  tagTwo: ["tags", "list", "two words"],
  date2026: ["deadline", "date", "2026-12-02"],
  dateAsString: ["deadline", "string", "2026-12-02"],
  quotedDate2026: ["quoted_deadline", "string", "2026-12-02"],
  hex16: ["priority", "number", 16],
  flagBool: ["flags", "list", true],
  flagString: ["flags", "list", "True"],
  flagNull: ["flags", "list", null],
  flagFolded: ["flags", "list", "two words"],
  flagTrue: ["flag", "list", true],
  flagQuotedTrue: ["flag", "list", "True"],
  count16: ["count", "list", 16],
  countQuoted16: ["count", "list", "16"],
  valueNull: ["value", "list", null],
  valueQuotedNull: ["value", "list", "null"],
};

export function query([term, , name]) {
  if (name === "any") return { term };
  const [key, type, value] = predicates[name];
  return { term, predicate: { key, type, value } };
}
