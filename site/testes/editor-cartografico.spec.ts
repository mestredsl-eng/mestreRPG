import { test, expect } from "@playwright/test";

// Usuários fixos criados pelo global-setup
const MESTRE_USERNAME = "mestre_e2e";
const JOGADOR_USERNAME = "jogador_e2e";
const TEST_PASSWORD = "SenhaForte123!";
const CAMPANHA_NOME = "Campanha Teste Editor Cartografico";

// Tokens de sessão capturados no login, indexados por usuario (feito uma vez por worker)
const SESSION_TOKENS: Record<string, string> = {};

// Login com usuário conhecido
async function login(page: any, username: string) {
  const token = SESSION_TOKENS[username];
  if (token) {
    await page.context().addCookies([{ name: "mestre_rpg_session", value: token, domain: "localhost", path: "/" }]);
    await page.goto("/");
    await page.waitForURL(/.*\/$/, { timeout: 10000 });
    return;
  }
  // Autentica direto pela API para capturar o Set-Cookie
  let tentativa = 0;
  let res: any;
  for (;;) {
    res = await page.request.post("http://127.0.0.1:3001/api/auth/login", {
      data: { username, password: TEST_PASSWORD },
    });
    if (res.status() !== 429) break;
    tentativa += 1;
    if (tentativa > 6) {
      const corpo = await res.text();
      throw new Error("Falha ao fazer login via API: 429 (rate limit esgotado) " + corpo);
    }
    const retryAfter = res.headers()["retry-after"];
    const esperaMs = retryAfter ? parseInt(retryAfter, 10) * 1000 : 2000 * tentativa;
    await new Promise((r) => setTimeout(r, esperaMs));
  }
  if (!res.ok()) {
    const corpo = await res.text();
    throw new Error("Falha ao fazer login via API: " + res.status() + " " + corpo);
  }
  const setCookie = res.headers()["set-cookie"];
  const t = (setCookie || "").match(/mestre_rpg_session=([^;]+)/)?.[1];
  if (!t) {
    throw new Error("Login não retornou cookie mestre_rpg_session");
  }
  SESSION_TOKENS[username] = t;
  await page.context().addCookies([{ name: "mestre_rpg_session", value: t, domain: "localhost", path: "/" }]);

  // Ainda navega pela UI para carregar a sessão do Shell
  await page.goto("/");
  await page.waitForURL(/.*\/$/, { timeout: 10000 });
}

async function cookieHeader(page: any, username?: string): Promise<string | undefined> {
  const usuario = username ?? MESTRE_USERNAME;
  const token = SESSION_TOKENS[usuario];
  if (token) return `mestre_rpg_session=${token}`;
  const cookies = await page.context().cookies();
  const sessao = cookies.find((c: any) => c.name === "mestre_rpg_session");
  if (!sessao) return undefined;
  return `${sessao.name}=${sessao.value}`;
}

async function apiPost(page: any, url: string, data: any, username?: string) {
  return page.request.post(url, { data, headers: { Cookie: await cookieHeader(page, username) } });
}

async function apiGet(page: any, url: string, username?: string) {
  return page.request.get(url, { headers: { Cookie: await cookieHeader(page, username) } });
}

async function criarCampanhaViaAPI(page: any, username?: string): Promise<string> {
  const res = await page.request.post("/api/campaigns", {
    data: { name: CAMPANHA_NOME, description: "E2E", system: "D&D" },
    headers: { Cookie: await cookieHeader(page, username) },
  });
  if (!res.ok()) {
    const corpo = await res.text();
    throw new Error("Falha ao criar campanha via API: " + res.status() + " " + corpo);
  }
  const data = await res.json();
  return data.campanha?.id ?? data.id;
}

async function criarLugarViaAPI(page: any, campaignId: string, nome: string, username?: string) {
  const res = await page.request.post(
    `/api/campaigns/${campaignId}/lugares`,
    { data: { tipo: "estabelecimento", nome, posX: null, posY: null }, headers: { Cookie: await cookieHeader(page, username) } }
  );
  if (!res.ok()) {
    const corpo = await res.text();
    throw new Error("Falha ao criar lugar via API: " + res.status() + " " + corpo);
  }
  const data = await res.json();
  return data.id;
}

// Navega pela UI: entra na aba Campanhas e abre a campanha recém-criada
async function abrirCampanhaPelaUI(page: any, campaignId: string) {
  await page.goto("/");
  await page.click('button:has-text("Campanhas")');
  // Espera a lista de campanhas carregar e o card da campanha criada aparecer
  await page.waitForSelector(`text="${CAMPANHA_NOME}"`, { timeout: 15000 });
  await page.click(`text="${CAMPANHA_NOME}"`);
}

test("editor cartográfico: mestre abre o editor e cria lugar sem coordenadas", async ({ page }) => {
  // 1. Login como mestre
  await login(page, MESTRE_USERNAME);

  // 2. Criar campanha via API
  const campaignId = await criarCampanhaViaAPI(page);

  // 3. Criar lugar sem coordenadas via API (antes de abrir a campanha pela UI)
  const lugarId = await criarLugarViaAPI(page, campaignId, "Taverna sem posição");

  // 4. Abrir campanha pela UI e ativar a aba Lugares
  await abrirCampanhaPelaUI(page, campaignId);
  await page.click('button:has-text("Lugares")');
  await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });

  // 5. O mestre vê o botão de abrir o editor cartográfico
  await expect(page.locator('button:has-text("Editor do mapa")')).toHaveCount(1);

  // 6. O lugar criado via API existe na lista de lugares do servidor
  const lista = await (await apiGet(page, `/api/campaigns/${campaignId}/lugares?limite=50`)).json();
  const lugar = (Array.isArray(lista) ? lista : lista.lugares ?? []).find((l: any) => l.nome === "Taverna sem posição");
  expect(lugar).toBeDefined();
  expect(lugar.posX).toBeNull();
  expect(lugar.posY).toBeNull();
});

test("jogador não recebe controles administrativos do editor", async ({ page }) => {
  // 1. Login como mestre para criar uma campanha
  await login(page, MESTRE_USERNAME);
  const campaignId = await criarCampanhaViaAPI(page);

  // 2. Logout e login como jogador (não é mestre desta campanha)
  await page.context().clearCookies();
  await login(page, JOGADOR_USERNAME);

  // 3. Tentar abrir a campanha pela UI (jogador não é membro → não encontra)
  await page.goto("/");
  await page.click('button:has-text("Campanhas")');
  const temCampanha = await page.locator(`text="${CAMPANHA_NOME}"`).count();
  if (temCampanha > 0) {
    await page.click(`text="${CAMPANHA_NOME}"`);
    await page.click('button:has-text("Lugares")');
    await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });
    // 4. Jogador não mestre não deve ver o botão de abrir editor do mapa
    const botaoEditor = page.locator('button:has-text("Editor do mapa")');
    await expect(botaoEditor).toHaveCount(0);
  }
});

test("comportamento em tela móvel", async ({ page }, testInfo) => {
  // Executado apenas no projeto mobile-chrome
  if (testInfo.project.name !== "mobile-chrome") return;

  await login(page, MESTRE_USERNAME);
  const campaignId = await criarCampanhaViaAPI(page);
  const lugarId = await criarLugarViaAPI(page, campaignId, "Lugar mobile");

  await abrirCampanhaPelaUI(page, campaignId);
  await page.click('button:has-text("Lugares")');
  await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });

  // O editor deve abrir e ser usável em tela móvel
  await page.click('button:has-text("Editor do mapa")');
  await page.waitForSelector('.editor-cartografico', { timeout: 5000 });

  // O mapa e os marcadores devem estar visíveis
  const mapa = page.locator('.mapa-container').first();
  await expect(mapa).toBeVisible();
});
