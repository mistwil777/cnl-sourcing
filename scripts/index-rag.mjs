#!/usr/bin/env node
/**
 * index-rag.mjs — Découpe les documents RAG (markdown) en sections et génère le SQL de la table rag_chunks.
 * Zéro dépendance, zéro appel IA. Ré-exécutable à volonté (TRUNCATE + INSERT dans une transaction).
 *
 * Usage (depuis la racine du repo) :
 *   node scripts/index-rag.mjs | ssh root@51.158.109.135 "docker exec -i cnl_postgres psql -v ON_ERROR_STOP=1 -U cnl_user -d cnlsourcing"
 *
 * Langue : suffixe _fr / _en / _vi du fichier, sinon français.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const DOCS_DIR  = join(dirname(fileURLToPath(import.meta.url)), "..", "backend", "rag", "documents", "static");
const CFG       = { fr: "french", en: "english", vi: "simple" };
const MAX_CHARS = 2500; // au-delà, on redécoupe par paragraphes

const sql = (s) => `'${String(s).replace(/'/g, "''")}'`;

function langueOf(file) {
  const m = file.match(/_(fr|en|vi)\.md$/);
  return m ? m[1] : "fr";
}

/** Découpe par titres ## et ### ; le texte sous un ## avant le premier ### forme sa propre section. */
function chunk(markdown) {
  const out = [];
  let h2 = "", h3 = "", buf = [];
  const flush = () => {
    const text = buf.join("\n").replace(/^-{3,}$/gm, "").trim();
    buf = [];
    if (text.length < 40) return;
    const section = [h2, h3].filter(Boolean).join(" › ");
    if (text.length <= MAX_CHARS) { out.push({ section, text }); return; }
    let part = "";
    for (const p of text.split(/\n{2,}/)) {
      if (part && (part.length + p.length) > MAX_CHARS) { out.push({ section, text: part.trim() }); part = ""; }
      part += p + "\n\n";
    }
    if (part.trim()) out.push({ section, text: part.trim() });
  };
  for (const line of markdown.split(/\r?\n/)) {
    if (/^#\s/.test(line))   { flush(); continue; }                       // titre du document
    if (/^##\s/.test(line))  { flush(); h2 = line.replace(/^##\s+/, ""); h3 = ""; continue; }
    if (/^###+\s/.test(line)) { flush(); h3 = line.replace(/^#+\s+/, ""); continue; }
    buf.push(line);
  }
  flush();
  return out;
}

const rows = [];
for (const file of readdirSync(DOCS_DIR).filter(f => f.endsWith(".md")).sort()) {
  const langue = langueOf(file);
  const cfg    = CFG[langue];
  for (const { section, text } of chunk(readFileSync(join(DOCS_DIR, file), "utf8"))) {
    rows.push(
      `(${sql(file)}, ${sql(langue)}, '${cfg}', ${sql(section)}, ${sql(text)}, ` +
      `setweight(to_tsvector('${cfg}', unaccent(${sql(section)})), 'A') || ` +
      `setweight(to_tsvector('${cfg}', unaccent(${sql(text)})), 'B'))`
    );
  }
}

process.stdout.write(
  "BEGIN;\nTRUNCATE rag_chunks RESTART IDENTITY;\n" +
  "INSERT INTO rag_chunks (source, langue, cfg, section, contenu, tsv) VALUES\n" +
  rows.join(",\n") + ";\n" +
  "TRUNCATE rag_common_terms;\n" +
  "INSERT INTO rag_common_terms (langue, lexeme)\n" +
  "  SELECT n.langue, s.word FROM (SELECT langue, count(*) AS tot FROM rag_chunks GROUP BY langue) n\n" +
  "  CROSS JOIN LATERAL ts_stat(format('SELECT tsv FROM rag_chunks WHERE langue = %L', n.langue)) s\n" +
  "  WHERE s.ndoc > 0.35 * n.tot;\n" +
  "COMMIT;\n"
);
process.stderr.write(`[index-rag] ${rows.length} sections générées\n`);
