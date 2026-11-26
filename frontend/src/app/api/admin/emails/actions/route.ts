/**
 * POST /api/admin/emails/actions — Actions groupées sur la boîte Gmail.
 * Body : { action: "read" | "unread" | "delete", uids: number[] }
 * "delete" déplace vers la corbeille Gmail (récupérable 30 jours), jamais d'effacement définitif.
 * Le cache Redis est mis à jour sur place : pas de nouvelle analyse IA.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin";
import { CACHE_KEY, CACHE_TTL, makeRedis, connectGmail } from "@/lib/email/inbox";
import type { EmailItem } from "../route";

const schema = z.object({
  action: z.enum(["read", "unread", "delete"]),
  uids:   z.array(z.number().int().positive()).min(1).max(200),
});

export async function POST(req: NextRequest) {
  if (!await requireAdmin(req)) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Données invalides" }, { status: 400 });
  }
  const { action, uids } = parsed.data;

  try {
    const client = await connectGmail();
    if (!client) return NextResponse.json({ error: "GMAIL_APP_PASSWORD non configuré" }, { status: 503 });

    const lock = await client.getMailboxLock("INBOX");
    try {
      if (action === "read")   await client.messageFlagsAdd(uids, ["\\Seen"], { uid: true });
      if (action === "unread") await client.messageFlagsRemove(uids, ["\\Seen"], { uid: true });
      if (action === "delete") {
        const boxes = await client.list();
        const trash = boxes.find(b => b.specialUse === "\\Trash")?.path ?? "[Gmail]/Trash";
        await client.messageMove(uids, trash, { uid: true });
      }
    } finally {
      lock.release();
    }
    await client.logout();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[emails/actions] IMAP error:", msg);
    return NextResponse.json({ error: "Action impossible sur la boîte mail" }, { status: 502 });
  }

  // ── Mise à jour du cache sans relancer l'analyse IA ──────────────────────
  try {
    const r = makeRedis();
    const cached = await r.get(CACHE_KEY);
    if (cached) {
      const set = new Set(uids);
      const list: EmailItem[] = JSON.parse(cached);
      const next = action === "delete"
        ? list.filter(e => !set.has(e.uid))
        : list.map(e => set.has(e.uid) ? { ...e, seen: action === "read" } : e);
      await r.setex(CACHE_KEY, CACHE_TTL, JSON.stringify(next));
    }
    r.disconnect();
  } catch {}

  return NextResponse.json({ ok: true, count: uids.length });
}
