import { test, expect } from "@playwright/test";

// Usuários fixos criados pelo global-setup
const MESTRE_USERNAME = "mestre_e2e";
const JOGADOR_USERNAME = "jogador_e2e";
const TEST_PASSWORD = "SenhaForte123!";
const CAMPANHA_NOME = "Campanha Teste Editor Cartografico";
const CAMPAIGN_ID = "c-editor-cartografico-teste";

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
  return data.lugar.id;
}

// Navega pela UI: entra na aba Campanhas e abre a campanha existente
async function abrirCampanhaPelaUI(page: any) {
  await page.goto("/");
  await page.click('button:has-text("Campanhas")');
  // Espera a lista de campanhas carregar e o card da campanha criada aparecer
  await page.waitForSelector(`text="${CAMPANHA_NOME}"`, { timeout: 15000 });
  await page.click(`text="${CAMPANHA_NOME}"`);
}

test("editor cartográfico: mestre abre o editor e cria lugar sem coordenadas", async ({ page }, testInfo) => {
  // A criação/remoção é coberta neste fluxo no desktop. O projeto mobile tem
  // cenário próprio de toque, evitando disputar a mesma fixture/campanha.
  if (testInfo.project.name !== "chromium") testInfo.skip();

  // 1. Login como mestre
  await login(page, MESTRE_USERNAME);

  // 2. Criar lugar sem coordenadas via API (campanha já existe no global-setup)
  const nomeLugar = `Taverna sem posição ${testInfo.workerIndex}-${testInfo.retry}-${Date.now()}`;
  const lugarId = await criarLugarViaAPI(page, CAMPAIGN_ID, nomeLugar);

  // 3. Abrir campanha pela UI e ativar a aba Lugares
  await abrirCampanhaPelaUI(page);
  await page.click('button:has-text("Lugares")');
  await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });

  // 4. O mestre vê o botão de abrir o editor cartográfico
  await expect(page.locator('button:has-text("Editor do mapa")')).toHaveCount(1);
  await page.click('button:has-text("Editor do mapa")');
  const pendente = page.locator(".pendente-item").filter({ hasText: nomeLugar });
  await expect(pendente).toHaveCount(1);
  await pendente.click();
  await expect(pendente).toHaveAttribute("aria-pressed", "true");
  const mapa = page.locator(".mapa-container").first();
  const mapaBox = await mapa.boundingBox();
  expect(mapaBox).not.toBeNull();
  await mapa.click({ position: { x: Math.round(mapaBox!.width * 0.4), y: Math.round(mapaBox!.height * 0.6) } });

  // A posição precisa persistir na API, não apenas aparecer otimisticamente na tela.
  await expect.poll(async () => {
    const lista = await (await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares?limite=50`)).json();
    const lugar = (Array.isArray(lista) ? lista : lista.lugares ?? []).find((l: any) => l.id === lugarId);
    return lugar?.posX ?? null;
  }, { timeout: 15000 }).toBeGreaterThan(0);
  const listaFinal = await (await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares?limite=50`)).json();
  const lugarFinal = (Array.isArray(listaFinal) ? listaFinal : listaFinal.lugares ?? []).find((l: any) => l.id === lugarId);
  expect(lugarFinal).toBeTruthy();
  expect(lugarFinal.posY).toBeGreaterThan(0);

  // Remover a posição deve preservar o lugar e devolvê-lo à lista de pendentes.
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: `Remover posição de ${nomeLugar}` }).click();
  await expect.poll(async () => {
    const resposta = await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares?limite=50`);
    const dados = await resposta.json();
    const lugar = (Array.isArray(dados) ? dados : dados.lugares ?? []).find((l: any) => l.id === lugarId);
    return lugar ? { posX: lugar.posX, posY: lugar.posY } : { ausente: true };
  }, { timeout: 15000 }).toEqual({ posX: null, posY: null });
});

test("editor cartográfico permite posicionar pendente por teclado", async ({ page }, testInfo) => {
  if (testInfo.project.name !== "chromium") testInfo.skip();
  await login(page, MESTRE_USERNAME);
  const nomeLugar = `Lugar por teclado ${testInfo.workerIndex}-${testInfo.retry}-${Date.now()}`;
  const lugarId = await criarLugarViaAPI(page, CAMPAIGN_ID, nomeLugar);

  await abrirCampanhaPelaUI(page);
  await page.click('button:has-text("Lugares")');
  await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });
  await page.click('button:has-text("Editor do mapa")');

  const pendente = page.locator(".pendente-item").filter({ hasText: nomeLugar });
  await expect(pendente).toHaveCount(1);
  await pendente.focus();
  await pendente.press("Enter");
  await expect(pendente).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("spinbutton", { name: "Coordenada X" }).fill("0.25");
  await page.getByRole("spinbutton", { name: "Coordenada Y" }).fill("0.75");
  await page.getByRole("button", { name: "Salvar posição" }).click();

  await expect.poll(async () => {
    const lista = await (await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares?limite=50`)).json();
    const lugar = (Array.isArray(lista) ? lista : lista.lugares ?? []).find((l: any) => l.id === lugarId);
    return lugar ? [lugar.posX, lugar.posY] : null;
  }, { timeout: 15000 }).toEqual([0.25, 0.75]);
});

test("jogador membro não recebe controles administrativos do editor", async ({ page }) => {
  await login(page, JOGADOR_USERNAME);
  await abrirCampanhaPelaUI(page);
  await page.click('button:has-text("Lugares")');
  await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });
  await expect(page.locator('button:has-text("Editor do mapa")')).toHaveCount(0);
  // A API também precisa negar alterações administrativas ao jogador.
  const resposta = await page.request.post(`/api/campaigns/${CAMPAIGN_ID}/lugares`, {
    data: { tipo: "estabelecimento", nome: "Tentativa indevida" },
    headers: { Cookie: await cookieHeader(page, JOGADOR_USERNAME) },
  });
  expect(resposta.status()).toBe(403);
});

test("comportamento em tela móvel", async ({ page }, testInfo) => {
  // Executado apenas no projeto mobile-chrome
  if (testInfo.project.name !== "mobile-chrome") return;

  await login(page, MESTRE_USERNAME);
  const nomeLugar = `Lugar mobile ${testInfo.workerIndex}-${testInfo.retry}-${Date.now()}`;
  const lugarId = await criarLugarViaAPI(page, CAMPAIGN_ID, nomeLugar);

  await abrirCampanhaPelaUI(page);
  await page.click('button:has-text("Lugares")');
  await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });

  // O editor deve abrir e permitir selecionar um lugar pendente por toque.
  await page.click('button:has-text("Editor do mapa")');
  await page.waitForSelector('.editor-cartografico', { timeout: 5000 });
  const pendente = page.locator(".pendente-item").filter({ hasText: nomeLugar });
  await expect(pendente).toHaveCount(1);
  await pendente.tap();
  await expect(pendente).toHaveAttribute("aria-pressed", "true");

  // O mapa e os marcadores devem estar visíveis e aceitar o segundo toque.
  const mapa = page.locator('.mapa-container').first();
  await expect(mapa).toBeVisible();
  await mapa.tap({ position: { x: 120, y: 150 } });
  await expect.poll(async () => {
    const lista = await (await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares?limite=50`)).json();
    const lugar = (Array.isArray(lista) ? lista : lista.lugares ?? []).find((l: any) => l.id === lugarId);
    return lugar?.posX ?? null;
  }, { timeout: 15000 }).toBeGreaterThan(0);
});
