-- Migration 013 : RAG en recherche plein texte PostgreSQL (remplace LanceDB + API Python jamais déployée)
-- Alimentée par : node scripts/index-rag.mjs | docker exec -i cnl_postgres psql -U cnl_user -d cnlsourcing
-- Zéro embedding, zéro appel IA : tsvector + index GIN, insensible aux accents.

CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE TABLE IF NOT EXISTS rag_chunks (
  id         SERIAL PRIMARY KEY,
  source     TEXT        NOT NULL,             -- nom du fichier, ex. faq_fr.md
  langue     TEXT        NOT NULL,             -- fr | en | vi
  cfg        REGCONFIG   NOT NULL,             -- french | english | simple
  section    TEXT,                             -- « Titre ## › Titre ### »
  contenu    TEXT        NOT NULL,
  tsv        TSVECTOR    NOT NULL,             -- titre (poids A) + contenu (poids B)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rag_chunks_tsv    ON rag_chunks USING GIN (tsv);
CREATE INDEX IF NOT EXISTS idx_rag_chunks_langue ON rag_chunks (langue);

-- Termes présents dans > 35 % des sections d'une langue (« vietnam », « sourcing »…) :
-- retirés des questions, sinon ils noient les termes discriminants. Recalculés à chaque indexation.
CREATE TABLE IF NOT EXISTS rag_common_terms (
  langue TEXT NOT NULL,
  lexeme TEXT NOT NULL,
  PRIMARY KEY (langue, lexeme)
);
