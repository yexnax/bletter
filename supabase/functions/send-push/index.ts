// 브레터 웹푸시 — chat_messages INSERT → 상대방의 push_subscriptions 로 Web Push 발송
// Supabase Edge Function: send-push
//
// Secrets (Supabase Edge Function Secrets 에만 저장 — 코드·저장소에 비밀키 금지):
//   VAPID_PUBLIC_KEY  : VAPID 공개키 (base64url, 65바이트 P-256)
//   VAPID_PRIVATE_KEY : VAPID 비밀키 (base64url, 32바이트)
//   VAPID_SUBJECT     : mailto:ad@bletter.kr
// Supabase 기본 제공 시크릿: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// 호출 방법: Database Webhook (public.chat_messages INSERT) 또는 직접 POST
//   { "type": "INSERT", "table": "chat_messages", "record": { "room_id": "...", "sender_id": "...", "body": "..." } }

import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

type ChatMessageRecord = {
  id?: number | string;
  room_id: string;
  sender_id: string;
  body: string;
  created_at?: string;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

// 메시지 미리보기 — 공백 정리 후 최대 80자
function makePreview(body: string): string {
  const text = String(body || "").replace(/\s+/g, " ").trim();
  if (text.length <= 80) return text;
  return text.slice(0, 79) + "…";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
  const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
  const vapidSubject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:ad@bletter.kr";

  if (req.method === "GET") {
    return json({
      ok: true,
      service: "send-push",
      vapidConfigured: !!(vapidPublicKey && vapidPrivateKey),
    });
  }
  if (req.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);

  if (!vapidPublicKey || !vapidPrivateKey) {
    return json({ ok: false, error: "VAPID secrets are not configured" }, 500);
  }

  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return json({ ok: false, error: "invalid JSON" }, 400);
  }

  // Database Webhook payload: { type, table, schema, record, old_record }
  // 직접 호출 호환: { record } 또는 record 자체
  if (payload && payload.type && payload.type !== "INSERT") {
    return json({ ok: true, skipped: `type=${payload.type}` });
  }
  const record: ChatMessageRecord = payload?.record ?? payload;
  if (!record?.room_id || !record?.sender_id) {
    return json({ ok: false, error: "record.room_id / record.sender_id required" }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
    Deno.env.get("SUPABASE_SECRET_KEY") ?? "";
  if (!serviceKey) return json({ ok: false, error: "service role key missing" }, 500);
  const sb = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  // 1) 채팅방 참여자 확인 → 수신자(receiver) = 발신자가 아닌 쪽
  const { data: room, error: roomErr } = await sb
    .from("chat_rooms")
    .select("id, buyer_id, seller_id")
    .eq("id", record.room_id)
    .maybeSingle();
  if (roomErr) return json({ ok: false, error: roomErr.message }, 500);
  if (!room) return json({ ok: false, error: "room not found" }, 404);

  let receiverId: string | null = null;
  if (record.sender_id === room.buyer_id) receiverId = room.seller_id;
  else if (record.sender_id === room.seller_id) receiverId = room.buyer_id;
  if (!receiverId) {
    return json({ ok: false, error: "sender is not a room participant" }, 400);
  }

  // 2) 발신자 닉네임 · 수신자 구독 조회 (병렬)
  const [{ data: senderProfile }, { data: subs, error: subsErr }] =
    await Promise.all([
      sb.from("profiles").select("nickname").eq("id", record.sender_id)
        .maybeSingle(),
      sb.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq(
        "user_id",
        receiverId,
      ),
    ]);
  if (subsErr) return json({ ok: false, error: subsErr.message }, 500);

  const sender = (senderProfile?.nickname || "크리에이터").slice(0, 30);
  const preview = makePreview(record.body);
  const roomId = room.id;
  const pushPayload = JSON.stringify({
    title: sender,
    body: preview,
    sender,
    preview,
    roomId,
    url: `./lounge.html?chat=${encodeURIComponent(roomId)}`,
  });

  if (!subs || subs.length === 0) {
    return json({
      ok: true,
      sent: 0,
      failed: 0,
      removed: 0,
      reason: "no subscriptions",
    });
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  let sent = 0;
  let failed = 0;
  let removed = 0;
  const expiredIds: string[] = [];
  const errors: string[] = [];

  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        pushPayload,
        { TTL: 60 * 60 * 24 },
      );
      sent++;
    } catch (err: any) {
      const status = err?.statusCode ?? err?.status ?? 0;
      if (status === 404 || status === 410) {
        expiredIds.push(sub.id);
        removed++;
      } else {
        failed++;
        errors.push(
          `${status}: ${
            String(err?.body || err?.message || err).slice(0, 200)
          }`,
        );
      }
    }
  }

  // 3) 404/410 만료 구독 자동 삭제
  if (expiredIds.length > 0) {
    const { error: delErr } = await sb.from("push_subscriptions").delete().in(
      "id",
      expiredIds,
    );
    if (delErr) errors.push(`cleanup: ${delErr.message}`);
  }

  return json({ ok: true, sent, failed, removed, errors: errors.slice(0, 5) });
});
