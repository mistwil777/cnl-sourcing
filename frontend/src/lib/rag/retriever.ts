/**
 * retriever.ts — Recherche RAG en plein texte PostgreSQL (table rag_chunks, migration 013).
 *
 * Zéro embedding, zéro appel IA : tsvector + index GIN, insensible aux accents.
 * Les termes de la question sont combinés en OU puis classés par ts_rank_cd
 * (titre de section pondéré plus fort que le contenu).
 * Alimentation : node scripts/index-rag.mjs | psql (voir le script).
 * En cas d'erreur DB, retourne [] : le chatbot répond alors sans contexte.
 */

import { query } from "@/lib/db/client";

const TOP_K = parseInt(process.env.RAG_TOP_K || "5");

// ─── Types ───────────────────────────────────────────────────────────────────

export interface RagChunk {
  id:          string;
  text:        string;
  source:      string;
  langue:      string;
  type:        "static" | "dynamic";
  score:       number;
  score_final: number;
  date?:       string;
  section?:    string;
}

// ─── Détection de langue ─────────────────────────────────────────────────────

const FR_MARKERS = /\b(le|la|les|de|du|des|un|une|vous|nous|est|sont|pour|avec|comment|quels?|quelle|depuis|accord|droits?|douane|sourcing|fournisseur)\b/i;
const VI_MARKERS = /\b(thuế|nhập|khẩu|việt|nam|hàng|hóa|dệt|may|nhà|cung|cấp|như thế nào|bao nhiêu)\b/i;

export function detectLangue(query: string): "fr" | "en" | "vi" {
  if (VI_MARKERS.test(query)) return "vi";
  if (FR_MARKERS.test(query)) return "fr";
  return "en";
}

// ─── Recherche ───────────────────────────────────────────────────────────────

// Termes de la question (racinisés, sans accents) en OU, hors termes trop fréquents de la langue
const SEARCH_SQL = `
  SELECT c.id::text, c.contenu AS text, c.source, c.langue, c.section,
         ts_rank_cd(c.tsv, x.q, 32)::float AS score
  FROM rag_chunks c,
       LATERAL (
         SELECT coalesce(string_agg(quote_literal(t.lexeme), ' | '), '')::tsquery AS q
         FROM unnest(to_tsvector(c.cfg, unaccent($1))) AS t
         WHERE t.lexeme NOT IN (SELECT lexeme FROM rag_common_terms WHERE langue = c.langue)
       ) x
  WHERE c.tsv @@ x.q
  ORDER BY (c.langue = $2) DESC, score DESC
  LIMIT $3`;

export async function retrieveChunks(question: string): Promise<RagChunk[]> {
  const langue = detectLangue(question);
  try {
    const rows = await query<Omit<RagChunk, "type" | "score_final">>(
      SEARCH_SQL, [question.slice(0, 500), langue, TOP_K * 2]
    );
    // Priorité aux sections dans la langue de l'utilisateur ; sinon toutes langues
    const sameLang = rows.filter(r => r.langue === langue);
    return (sameLang.length ? sameLang : rows)
      .slice(0, TOP_K)
      .map(r => ({ ...r, type: "static" as const, score_final: r.score }));
  } catch (err) {
    console.error("[rag] recherche impossible:", err instanceof Error ? err.message : err);
    return [];
  }
}
