import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "https://swagtop411-max.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "content-type": "application/json; charset=utf-8" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !anon || !service) return reply({ error: "Configuração do servidor incompleta." }, 500);

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return reply({ error: "Sessão não encontrada. Entre novamente." }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return reply({ error: "Sessão inválida ou expirada." }, 401);

  const admin = createClient(url, service, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Não excluir contas que ainda pertençam a uma família: evita apagar dados
  // compartilhados e o grupo de outro integrante por cascata de chaves estrangeiras.
  const { data: memberships, error: membershipError } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", userData.user.id);
  if (membershipError) return reply({ error: "Não foi possível verificar a participação familiar. Nenhum dado foi apagado." }, 500);
  if (memberships?.length) {
    return reply({
      error: "Esta conta ainda participa de uma família. Antes de excluí-la, é necessário encerrar ou transferir a participação familiar com segurança. Nenhum dado foi apagado.",
    }, 409);
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(userData.user.id);
  if (deleteError) return reply({ error: "Não foi possível excluir a conta: " + deleteError.message }, 500);

  return reply({ success: true });
});
