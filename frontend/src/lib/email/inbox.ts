/**
 * inbox.ts — Accès partagé à la boîte Gmail (IMAP) et au cache Redis des emails.
 * Utilisé par /api/admin/emails (lecture) et /api/admin/emails/actions (lu / non lu / corbeille).
 */
import Redis from "ioredis";

export const CACHE_KEY = "emails:inbox:v1";
export const CACHE_TTL = 15 * 60; // 15 minutes

export function makeRedis() {
  return new Redis({
    host:                 process.env.REDIS_HOST     || "localhost",
    port:                 parseInt(process.env.REDIS_PORT || "6379"),
    password:             process.env.REDIS_PASSWORD || undefined,
    lazyConnect:          true,
    enableReadyCheck:     false,
    maxRetriesPerRequest: 1,
    connectTimeout:       3000,
  });
}

/** Ouvre une connexion IMAP Gmail (null si le mot de passe d'application est absent). */
export async function connectGmail() {
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!pass) return null;
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({
    host:   "imap.gmail.com",
    port:   993,
    secure: true,
    auth:   { user: process.env.GMAIL_FROM_ADDRESS ?? "cnlsourcingvn@gmail.com", pass },
    logger: false,
  });
  await client.connect();
  return client;
}
