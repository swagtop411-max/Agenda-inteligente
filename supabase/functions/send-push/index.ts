import { createClient } from "npm:@supabase/supabase-js@2";
// web-push é um módulo CommonJS sem export default; o empacotador do deploy
// via Management API rejeita `import webpush from ...`, então use o namespace.
import * as webpush from "npm:web-push";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
// Chave service_role: usada SOMENTE para o acesso ao banco dentro da função.
// NUNCA use esta chave como segredo do cron — quem tiver a service_role tem
// acesso total ao banco, ignorando o RLS.
const serviceRoleKey = Deno.env.get("APP_SERVICE_ROLE_KEY") ?? "";
// Segredo dedicado do cron: um valor aleatório criado só para autenticar as
// chamadas do agendador (cabeçalho x-app-secret). Deve ser o mesmo valor
// configurado como APP_CRON_SECRET nos secrets da função e guardado no Vault
// pelo push_setup.sql. Gere com: openssl rand -hex 32
const cronSecret = Deno.env.get("APP_CRON_SECRET") ?? "";
const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

// Paginação das leituras: o cliente Supabase JS devolve no máximo 1000
// linhas por consulta quando não há .range() — com mais inscrições ou
// registros que isso, parte dos avisos seria silenciosamente perdida.
// build(from, to) deve devolver uma consulta nova a cada página.
const PAGE_SIZE = 500;
async function fetchAllPages(
  build: (from: number, to: number) => any,
): Promise<any[]> {
  const rows: any[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

// Envio em lotes pequenos em paralelo: enviar um a um, em sequência, não
// cabe no timeout de 60 s do cron quando há muitos destinatários.
const SEND_BATCH_SIZE = 5;

if (!supabaseUrl || !serviceRoleKey || !cronSecret || !vapidPublicKey || !vapidPrivateKey) {
  console.error("Configuração incompleta: confira os secrets da Edge Function.");
}

const db = supabaseUrl && serviceRoleKey
  ? createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

if (vapidPublicKey && vapidPrivateKey) {
  webpush.setVapidDetails(
    "mailto:suporte@agenda-inteligente.app",
    vapidPublicKey,
    vapidPrivateKey,
  );
}

function localParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function dateLabel(date: string) {
  return new Date(date + "T12:00:00Z").toLocaleDateString("pt-BR", {
    timeZone: "UTC",
  });
}

function daysBetween(date: string, today: string) {
  return Math.round(
    (Date.parse(date + "T12:00:00Z") -
      Date.parse(today + "T12:00:00Z")) / 86400000,
  );
}

Deno.serve(async (req) => {
  // Verificação de status usada pelo aplicativo para avisar se o envio já
  // foi configurado. Não exige autenticação e não expõe nenhum segredo:
  // responde apenas se a configuração está completa ou não, mais a
  // impressão digital SHA-256 da chave pública VAPID do servidor, para o
  // aplicativo comparar com a chave embutida nele e avisar se divergirem.
  if (req.method === "GET") {
    let vapidFingerprint: string | null = null;
    if (vapidPublicKey) {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(vapidPublicKey),
      );
      vapidFingerprint = [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    return json({
      configured: Boolean(
        supabaseUrl && serviceRoleKey && cronSecret && vapidPublicKey && vapidPrivateKey,
      ),
      vapid_public_key_fingerprint: vapidFingerprint,
    });
  }

  if (req.method !== "POST") {
    return json({ error: "Use o método POST." }, 405);
  }

  if (!supabaseUrl || !serviceRoleKey || !cronSecret || !vapidPublicKey || !vapidPrivateKey || !db) {
    return json({
      error: "Configuração incompleta. Confira APP_SERVICE_ROLE_KEY, APP_CRON_SECRET, VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY nos secrets.",
    }, 500);
  }

  // A função deve ser publicada com a verificação JWT do gateway desativada.
  // O segredo é validado aqui por um cabeçalho próprio, usado somente pelo cron.
  // APP_CRON_SECRET é um segredo aleatório dedicado a esse uso: NUNCA use a
  // chave service_role (APP_SERVICE_ROLE_KEY) como segredo do cron.
  const suppliedSecret = req.headers.get("x-app-secret") ?? "";
  if (!suppliedSecret || suppliedSecret !== cronSecret) {
    return json({ error: "Não autorizado." }, 401);
  }

  try {
    const now = localParts();
    const today = `${now.year}-${now.month}-${now.day}`;
    const currentMinutes = Number(now.hour) * 60 + Number(now.minute);

    const subscriptions = await fetchAllPages((from, to) =>
      db
        .from("push_subscriptions")
        .select("user_id, endpoint, subscription")
        .range(from, to)
    );

    if (!subscriptions?.length) {
      return json({ sent: 0, skipped: 0, evaluated: 0, message: "Nenhuma inscrição push cadastrada." });
    }

    const userIds = [...new Set(subscriptions.map((item) => item.user_id))];

    // Include family-owned records when any subscribed device belongs to that family.
    const memberships = await fetchAllPages((from, to) =>
      db
        .from("family_members")
        .select("user_id, family_id")
        .in("user_id", userIds)
        .range(from, to)
    );

    const familyMembersById = new Map<string, string[]>();
    for (const member of memberships ?? []) {
      const list = familyMembersById.get(member.family_id) ?? [];
      list.push(member.user_id);
      familyMembersById.set(member.family_id, list);
    }

    const familyIds = [...familyMembersById.keys()];

    let ownBills: Array<Record<string, any>> = [];
    let ownEvents: Array<Record<string, any>> = [];
    let familyColumnsAvailable = true;

    try {
      [ownBills, ownEvents] = await Promise.all([
        fetchAllPages((from, to) =>
          db.from("bills").select("id, user_id, family_id, title, date, amount, paid").in("user_id", userIds).eq("paid", false).range(from, to)
        ),
        fetchAllPages((from, to) =>
          db.from("events").select("id, user_id, family_id, title, date, time").in("user_id", userIds).range(from, to)
        ),
      ]);
    } catch (err) {
      if ((err as { code?: string })?.code === "42703") {
        // Backward-compatible while the family_sharing.sql migration is not yet applied.
        familyColumnsAvailable = false;
        [ownBills, ownEvents] = await Promise.all([
          fetchAllPages((from, to) =>
            db.from("bills").select("id, user_id, title, date, amount, paid").in("user_id", userIds).eq("paid", false).range(from, to)
          ),
          fetchAllPages((from, to) =>
            db.from("events").select("id, user_id, title, date, time").in("user_id", userIds).range(from, to)
          ),
        ]);
      } else {
        throw err;
      }
    }

    let familyBills: Array<Record<string, any>> = [];
    let familyEvents: Array<Record<string, any>> = [];
    if (familyColumnsAvailable && familyIds.length) {
      [familyBills, familyEvents] = await Promise.all([
        fetchAllPages((from, to) =>
          db.from("bills").select("id, user_id, family_id, title, date, amount, paid").in("family_id", familyIds).eq("paid", false).range(from, to)
        ),
        fetchAllPages((from, to) =>
          db.from("events").select("id, user_id, family_id, title, date, time").in("family_id", familyIds).range(from, to)
        ),
      ]);
    }

    const bills = [...new Map([...ownBills, ...familyBills].map((row) => [row.id, row])).values()];
    const events = [...new Map([...ownEvents, ...familyEvents].map((row) => [row.id, row])).values()];
    type PushJob = {
      user_id: string;
      record_key: string;
      reminder_key: string;
      title: string;
      body: string;
    };

    const jobs: PushJob[] = [];

    for (const bill of bills ?? []) {
      const delta = daysBetween(bill.date, today);

      if ([3, 1, 0].includes(delta)) {
        const label = delta === 0 ? "vence hoje" : `vence em ${delta} dia(s)`;
        const amount = Number(bill.amount || 0).toFixed(2).replace(".", ",");

        const recipients = bill.family_id
          ? (familyMembersById.get(bill.family_id) ?? [bill.user_id])
          : [bill.user_id];
        for (const recipientId of recipients) {
          jobs.push({
            user_id: recipientId,
            record_key: "bill:" + bill.id,
            reminder_key: "bill:" + delta,
            title: "Conta próxima do vencimento",
            body: `${bill.title}: ${label} (${dateLabel(bill.date)}) — R$ ${amount}`,
          });
        }
      } else if (delta < 0) {
        const recipients = bill.family_id
          ? (familyMembersById.get(bill.family_id) ?? [bill.user_id])
          : [bill.user_id];
        for (const recipientId of recipients) {
          jobs.push({
            user_id: recipientId,
            record_key: "bill:" + bill.id,
            reminder_key: "overdue:" + today,
            title: "Conta em atraso",
            body: `${bill.title}: vencida em ${dateLabel(bill.date)}. Confira no Agenda Inteligente.`,
          });
        }
      }
    }

    for (const event of events ?? []) {
      const delta = daysBetween(event.date, today);

      if (delta === 1) {
        const recipients = event.family_id
          ? (familyMembersById.get(event.family_id) ?? [event.user_id])
          : [event.user_id];
        for (const recipientId of recipients) {
          jobs.push({
            user_id: recipientId,
            record_key: "event:" + event.id,
            reminder_key: "event:1day",
            title: "Compromisso amanhã",
            body: `${event.title} — ${dateLabel(event.date)}${event.time ? " às " + event.time : ""}`,
          });
        }
      }

      if (delta === 0 && event.time) {
        const match = String(event.time).match(/^(\d{1,2}):(\d{2})/);

        if (match) {
          const eventMinutes = Number(match[1]) * 60 + Number(match[2]);
          const minutesUntil = eventMinutes - currentMinutes;

          if (minutesUntil >= 0 && minutesUntil <= 60) {
            const recipients = event.family_id
              ? (familyMembersById.get(event.family_id) ?? [event.user_id])
              : [event.user_id];
            for (const recipientId of recipients) {
              jobs.push({
                user_id: recipientId,
                record_key: "event:" + event.id,
                reminder_key: "event:1hour",
                title: "Compromisso em breve",
                body: `${event.title} começa às ${event.time}.`,
              });
            }
          }
        }
      }
    }

    let sent = 0;
    let skipped = 0;

    for (const job of jobs) {
      const { data: alreadySent, error: logCheckError } = await db
        .from("push_notification_log")
        .select("id")
        .eq("user_id", job.user_id)
        .eq("record_key", job.record_key)
        .eq("reminder_key", job.reminder_key)
        .maybeSingle();

      if (logCheckError) throw logCheckError;

      if (alreadySent) {
        skipped++;
        continue;
      }

      const targets = subscriptions.filter((item) => item.user_id === job.user_id);
      let delivered = false;

      // Envio em lotes de 5 em paralelo (o envio sequencial não cabia no
      // timeout do cron com muitos destinatários). A URL "./" é resolvida
      // pelo service worker contra o escopo do app (…/Agenda-inteligente/).
      for (let i = 0; i < targets.length; i += SEND_BATCH_SIZE) {
        const batch = targets.slice(i, i + SEND_BATCH_SIZE);
        const outcomes = await Promise.all(batch.map(async (target) => {
          try {
            await webpush.sendNotification(
              target.subscription,
              JSON.stringify({
                title: job.title,
                body: job.body,
                url: "./",
                tag: job.record_key + "-" + job.reminder_key,
              }),
            );
            return { target, ok: true as const };
          } catch (error) {
            return { target, ok: false as const, error };
          }
        }));
        for (const outcome of outcomes) {
          if (outcome.ok) {
            delivered = true;
            sent++;
            continue;
          }
          const status = Number((outcome.error as { statusCode?: number }).statusCode || 0);

          if (status === 404 || status === 410) {
            const { error: deleteError } = await db
              .from("push_subscriptions")
              .delete()
              .eq("user_id", outcome.target.user_id)
              .eq("endpoint", outcome.target.endpoint);

            if (deleteError) console.error("Erro ao remover inscrição expirada:", deleteError);
          }

          console.error("Falha ao enviar push:", status, outcome.error);
        }
      }

      if (delivered) {
        const { error: logError } = await db
          .from("push_notification_log")
          .insert({
            user_id: job.user_id,
            record_key: job.record_key,
            reminder_key: job.reminder_key,
          });

        if (logError && logError.code !== "23505") {
          console.error("Erro ao registrar envio:", logError);
        }
      }
    }

    return json({ sent, skipped, evaluated: jobs.length });
  } catch (error) {
    console.error("Erro na função send-push:", error);
    return json({ error: String(error) }, 500);
  }
});
