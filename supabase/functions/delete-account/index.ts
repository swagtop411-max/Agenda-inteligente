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

  // Exclusão de conta: quem é o único integrante de uma família pode excluir
  // (a família vazia é removida junto). Quem participa de uma família com
  // outros integrantes precisa sair dela primeiro, na tela Família.
  const { data: memberships, error: membershipError } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", userData.user.id);
  if (membershipError) return reply({ error: "Não foi possível verificar a participação familiar. Nenhum dado foi apagado." }, 500);
  for (const m of memberships ?? []) {
    const { count, error: countError } = await admin
      .from("family_members")
      .select("id", { count: "exact", head: true })
      .eq("family_id", m.family_id);
    if (countError) return reply({ error: "Não foi possível verificar a participação familiar. Nenhum dado foi apagado." }, 500);
    if ((count ?? 0) > 1) {
      return reply({
        error: "Esta conta participa de uma família com outros integrantes. Saia da família na tela Família antes de excluir a conta. Nenhum dado foi apagado.",
      }, 409);
    }
  }
  for (const m of memberships ?? []) {
    const { error: groupError } = await admin.from("family_groups").delete().eq("id", m.family_id);
    if (groupError) return reply({ error: "Não foi possível remover a família. Nenhum dado foi apagado." }, 500);
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(userData.user.id);
  if (deleteError) return reply({ error: "Não foi possível excluir a conta: " + deleteError.message }, 500);

  return reply({ success: true });
});
