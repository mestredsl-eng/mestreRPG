import { test, expect, type Page } from "@playwright/test";

// Usuários fixos criados pelo global-setup
const MESTRE_USERNAME = "mestre_e2e";
const JOGADOR_USERNAME = "jogador_e2e";
const TEST_PASSWORD = "SenhaForte123!";
const CAMPANHA_NOME = "Campanha Teste Editor Cartografico";
const CAMPAIGN_ID = "c-editor-cartografico-teste";

// Tokens de sessão capturados no login, indexados por usuario (feito uma vez por worker)
const SESSION_TOKENS: Record<string, string> = {};

// Login com usuário conhecido
async function login(page: Page, username: string) {
  const { baseURL } = test.info().project.use;
  const token = SESSION_TOKENS[username];
  if (token) {
    await page.context().addCookies([{ name: "mestre_rpg_session", value: token, url: baseURL ?? "http://localhost:5173" }]);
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
  await page.context().addCookies([{ name: "mestre_rpg_session", value: t, url: baseURL ?? "http://localhost:5173" }]);

  // Ainda navega pela UI para carregar a sessão do Shell
  await page.goto("/");
  await page.waitForURL(/.*\/$/, { timeout: 10000 });
}

async function cookieHeader(page: Page, username?: string): Promise<string | undefined> {
  const usuario = username ?? MESTRE_USERNAME;
  const token = SESSION_TOKENS[usuario];
  if (token) return `mestre_rpg_session=${token}`;
  const cookies = await page.context().cookies();
  const sessao = cookies.find((c: any) => c.name === "mestre_rpg_session");
  if (!sessao) return undefined;
  return `${sessao.name}=${sessao.value}`;
}

async function apiGet(page: Page, url: string, username?: string) {
  return page.request.get(url, { headers: { Cookie: await cookieHeader(page, username) } });
}

async function criarLugarViaAPI(page: Page, campaignId: string, nome: string, username?: string) {
  const res = await page.request.post(
    `/api/campaigns/${campaignId}/lugares`,
    { data: { tipo: "estabelecimento", nome, posX: null, posY: null }, headers: { Cookie: await cookieHeader(page, username) } }
  );
  if (!res.ok()) {
    const corpo = await res.text();
    throw new Error("Falha ao criar lugar via API: " + res.status() + " " + corpo);
  }
  const data = await res.json();
  return data.lugar.id as string;
}

// Navega pela UI: entra na aba Campanhas e abre a campanha existente
async function abrirCampanhaPelaUI(page: Page) {
  await page.goto("/");
  await page.click('button:has-text("Campanhas")');
  // Espera a lista de campanhas carregar e o card da campanha criada aparecer
  await page.waitForSelector(`text="${CAMPANHA_NOME}"`, { timeout: 15000 });
  await page.click(`text="${CAMPANHA_NOME}"`);
}

async function abrirLugares(page: Page) {
  await abrirCampanhaPelaUI(page);
  await page.getByRole("tab", { name: "Lugares", exact: true }).click();
  await expect(page.locator("#painel-lugares")).toBeVisible();
}

test("mestre posiciona e remove um lugar sem apagar seu registro", async ({ page }, testInfo) => {
  await login(page, MESTRE_USERNAME);
  const nome = `Taverna sem posição (${testInfo.project.name}-${testInfo.workerIndex}-${testInfo.retry}-${Date.now()})`;
  const lugarId = await criarLugarViaAPI(page, CAMPAIGN_ID, nome);
  const rota = `/api/campaigns/${CAMPAIGN_ID}/lugares/${lugarId}`;
  const lerLugar = async () => {
    const res = await apiGet(page, rota);
    expect(res.ok()).toBe(true);
    return (await res.json()).lugar;
  };
  expect(await lerLugar()).toMatchObject({ id: lugarId, posX: null, posY: null });

  await abrirLugares(page);
  await page.getByRole("button", { name: "Editor do mapa" }).click();
  const mapa = page.getByRole("region", { name: "Mapa da campanha" });
  const pendente = page.locator(".pendente-item").filter({ hasText: nome });
  await expect(pendente).toBeVisible();
  await pendente.scrollIntoViewIfNeeded();
  const origem = (await pendente.boundingBox())!;
  const destino = (await mapa.boundingBox())!;
  expect(destino.height).toBeGreaterThan(100);
  const inicio = { x: origem.x + origem.width / 2, y: origem.y + origem.height / 2 };
  const fim = { x: destino.x + destino.width * 0.3, y: destino.y + destino.height * 0.8 };
  const gravacoes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && new URL(r.url()).pathname === rota) gravacoes.push(r.method());
  });
  if (testInfo.project.name === "mobile-chrome") {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [inicio] });
    expect(await lerLugar()).toMatchObject({ posX: null, posY: null });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [fim] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  } else {
    await page.mouse.move(inicio.x, inicio.y);
    await page.mouse.down();
    expect(await lerLugar()).toMatchObject({ posX: null, posY: null });
    await page.mouse.move(fim.x, fim.y, { steps: 8 });
    await page.mouse.up();
  }
  await expect(page.getByRole("status").filter({ hasText: "Posição salva no mapa." })).toBeVisible();
  const posicionado = await lerLugar();
  expect(posicionado.posX).toBeCloseTo(0.3, 2);
  expect(posicionado.posY).toBeCloseTo(0.8, 2);
  expect(gravacoes).toHaveLength(1);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: `Remover posição de ${nome}` }).click();
  await expect(pendente).toBeVisible();
  expect(await lerLugar()).toMatchObject({ id: lugarId, nome, posX: null, posY: null });
  expect(gravacoes).toHaveLength(2);

  if (testInfo.project.name === "chromium") {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ZsAAAAASUVORK5CYII=", "base64");
    const mapas: string[] = [];
    for (const arquivo of ["norte.png", "sul.png"]) {
      const res = await page.request.post(`/api/campaigns/${CAMPAIGN_ID}/arquivos/upload`, {
        data: png, headers: {
          "content-type": "application/octet-stream", "x-file-name": arquivo, "x-file-mime": "image/png",
          Cookie: (await cookieHeader(page))!,
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
      mapas.push((await res.json()).id);
    }

    await page.getByRole("button", { name: "Fechar editor" }).click();
    await page.getByRole("button", { name: "Editor do mapa" }).click();
    const seletor = page.getByLabel("Arquivo de mapa");
    await seletor.selectOption(mapas[1]);
    const imagem = mapa.getByRole("img");
    await expect(imagem).toHaveAttribute("src", new RegExp(`/${mapas[1]}$`));
    await expect.poll(() => imagem.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

    await pendente.scrollIntoViewIfNeeded();
    const item = (await pendente.boundingBox())!;
    const area = (await imagem.boundingBox())!;
    const apontar = async () => {
      await page.mouse.move(item.x + item.width / 2, item.y + item.height / 2);
      await page.mouse.down();
      await page.mouse.move(area.x + area.width * 0.25, area.y + area.height * 0.8, { steps: 8 });
      await page.mouse.up();
    };
    await page.route(rota, (route) => route.fulfill({ status: 500, json: { erro: "Falha simulada" } }), { times: 1 });
    await apontar();
    await expect(page.getByRole("status").filter({ hasText: "Falha simulada" })).toBeVisible();
    await expect(pendente).toBeVisible();
    await expect(mapa.locator(".marcador")).toHaveCount(0);
    expect(await lerLugar()).toMatchObject({ posX: null, posY: null });

    await apontar();
    const remover = page.getByRole("button", { name: `Remover posição de ${nome}` });
    await expect(remover).toBeEnabled();
    expect(await lerLugar()).toMatchObject({ mapaFileId: mapas[1] });
    // Mesmo com uma única imagem e todos os pontos nela, é possível trocar
    // para a superfície sem imagem.
    await page.route(`/api/campaigns/${CAMPAIGN_ID}/arquivos`, async (route) => {
      const resposta = await route.fetch();
      const dados = await resposta.json();
      dados.arquivos = dados.arquivos.filter((arquivo: { id: string }) => arquivo.id === mapas[1]);
      await route.fulfill({ response: resposta, json: dados });
    }, { times: 1 });
    const fecharEditor = page.getByRole("button", { name: "Fechar editor" });
    const abrirEditor = page.getByRole("button", { name: "Editor do mapa" });
    await fecharEditor.click();
    await abrirEditor.click();
    await expect(seletor).toHaveValue(mapas[1]);
    await expect(seletor.locator("option")).toHaveCount(2);
    await seletor.selectOption({ label: "Sem imagem" });
    await expect(remover).toHaveCount(0);
    await fecharEditor.click();
    await abrirEditor.click();

    await seletor.selectOption(mapas[0]);
    await expect(remover).toHaveCount(0);
    await seletor.selectOption(mapas[1]);
    page.once("dialog", (dialog) => dialog.accept());
    await remover.click();
    await expect(pendente).toBeVisible();
  }
});

test("jogador ativo não recebe controles administrativos do editor", async ({ page }) => {
  await login(page, JOGADOR_USERNAME);
  await abrirLugares(page);
  await expect(page.getByRole("heading", { name: "Lugares físicos" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editor do mapa" })).toHaveCount(0);
});

test("editor cartográfico permite posicionar pendente por teclado", async ({ page }, testInfo) => {
  if (testInfo.project.name !== "chromium") testInfo.skip();
  await login(page, MESTRE_USERNAME);
  const nomeLugar = `Lugar por teclado ${testInfo.workerIndex}-${testInfo.retry}-${Date.now()}`;
  const lugarId = await criarLugarViaAPI(page, CAMPAIGN_ID, nomeLugar);

  await abrirLugares(page);
  let liberarListagem!: () => void;
  const listagem = new Promise<void>((resolve) => { liberarListagem = resolve; });
  await page.route(`/api/campaigns/${CAMPAIGN_ID}/arquivos`, async (route) => {
    await listagem;
    await route.fulfill({ status: 500, json: { erro: "Falha simulada" } });
  }, { times: 1 });

  const abrir = page.getByRole("button", { name: "Editor do mapa" });
  const pendente = page.locator(".pendente-item").filter({ hasText: nomeLugar });
  await abrir.click();
  try {
    await expect(page.getByText("Carregando imagens do mapa…")).toBeVisible();
    await expect(pendente).toHaveCount(0);
  } finally {
    liberarListagem();
  }
  await expect(page.getByRole("alert").filter({ hasText: "Não foi possível carregar as imagens" })).toBeVisible();
  await expect(pendente).toHaveCount(0);
  await page.getByRole("button", { name: "Fechar editor" }).click();
  await abrir.click();

  await expect(pendente).toHaveCount(1);
  await pendente.focus();
  await pendente.press("Enter");
  await expect(pendente).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("spinbutton", { name: "Coordenada X" }).fill("0.99");
  await page.getByRole("spinbutton", { name: "Coordenada Y" }).fill("0.75");
  await page.getByRole("button", { name: "Salvar posição" }).click();

  await expect.poll(async () => {
    const lista = await (await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares?limite=50`)).json();
    const lugar = (Array.isArray(lista) ? lista : lista.lugares ?? []).find((l: any) => l.id === lugarId);
    return lugar ? [lugar.posX, lugar.posY] : null;
  }, { timeout: 15000 }).toEqual([0.99, 0.75]);

  const mover = page.getByRole("button", { name: new RegExp(`^Mover marcador ${nomeLugar}`) });
  await mover.focus();
  await mover.press("Enter");
  await mover.press("ArrowRight");
  await mover.press("Enter");
  await expect.poll(async () => {
    const { lugar } = await (await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares/${lugarId}`)).json();
    return lugar.posX;
  }).toBe(1);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: `Remover posição de ${nomeLugar}` }).click();
  await expect(pendente).toBeVisible();
});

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
  await abrirLugares(page);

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


test("editor cartográfico cria conexão lógica explícita entre dois lugares", async ({ page }, testInfo) => {
  if (testInfo.project.name !== "chromium") testInfo.skip();
  await login(page, MESTRE_USERNAME);
  const origemNome = `Origem caminho ${Date.now()}`;
  const destinoNome = `Destino caminho ${Date.now()}`;
  const origemId = await criarLugarViaAPI(page, CAMPAIGN_ID, origemNome);
  const destinoId = await criarLugarViaAPI(page, CAMPAIGN_ID, destinoNome);

  await abrirLugares(page);
  await page.getByRole("button", { name: "Editor do mapa" }).click();
  const conexoes = page.getByRole("region", { name: "Conexões físicas do mapa" });
  await expect(conexoes.getByRole("heading", { name: "Caminhos e conexões" })).toBeVisible();
  await page.getByRole("button", { name: "Novo caminho" }).click();
  await page.getByRole("combobox", { name: "Origem", exact: true }).selectOption(origemId);
  await page.getByRole("combobox", { name: "Destino", exact: true }).selectOption(destinoId);
  await page.getByRole("combobox", { name: "Tipo de caminho", exact: true }).selectOption("trilha");
  await page.getByRole("combobox", { name: "Sentido", exact: true }).selectOption("origem_para_destino");
  await page.getByRole("button", { name: "Criar conexão" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Caminho criado" })).toBeVisible();

  const resposta = await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/caminhos`);
  expect(resposta.ok()).toBe(true);
  const dados = await resposta.json();
  const caminho = (dados.caminhos ?? []).find((r: any) =>
    r.origemPlaceId === origemId && r.destinoPlaceId === destinoId);
  expect(caminho).toMatchObject({
    origemPlaceId: origemId,
    destinoPlaceId: destinoId,
    tipo: "trilha",
    sentido: "origem_para_destino",
    acesso: "livre",
    visibilidade: "publica",
    mapaFileId: null,
    geometria: [],
    arquivado: false,
  });
  await expect(conexoes.getByText(origemNome, { exact: true })).toBeVisible();
  await expect(conexoes.getByText(destinoNome, { exact: true })).toBeVisible();
});


test("editor cartográfico atualiza endpoints após posicionar lugares sem reabrir", async ({ page }, testInfo) => {
  if (testInfo.project.name !== "chromium") testInfo.skip();
  await login(page, MESTRE_USERNAME);

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ZsAAAAASUVORK5CYII=", "base64");
  const upload = await page.request.post(`/api/campaigns/${CAMPAIGN_ID}/arquivos/upload`, {
    data: png,
    headers: {
      "content-type": "application/octet-stream",
      "x-file-name": `mapa-endpoints-${Date.now()}.png`,
      "x-file-mime": "image/png",
      Cookie: (await cookieHeader(page))!,
    },
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  const mapaId = (await upload.json()).id as string;

  const origemNome = `Origem pendente ${Date.now()}`;
  const destinoNome = `Destino pendente ${Date.now()}`;
  const origemId = await criarLugarViaAPI(page, CAMPAIGN_ID, origemNome);
  const destinoId = await criarLugarViaAPI(page, CAMPAIGN_ID, destinoNome);

  await abrirLugares(page);
  await page.getByRole("button", { name: "Editor do mapa" }).click();
  const seletor = page.getByLabel("Arquivo de mapa");
  await expect(seletor).toBeVisible();
  await seletor.selectOption(mapaId);
  const mapa = page.getByRole("region", { name: "Mapa da campanha" });
  const imagem = mapa.getByRole("img");
  await expect(imagem).toHaveAttribute("src", new RegExp(`/${mapaId}import { test, expect, type Page } from "@playwright/test";

// Usuários fixos criados pelo global-setup
const MESTRE_USERNAME = "mestre_e2e";
const JOGADOR_USERNAME = "jogador_e2e";
const TEST_PASSWORD = "SenhaForte123!";
const CAMPANHA_NOME = "Campanha Teste Editor Cartografico";
const CAMPAIGN_ID = "c-editor-cartografico-teste";

// Tokens de sessão capturados no login, indexados por usuario (feito uma vez por worker)
const SESSION_TOKENS: Record<string, string> = {};

// Login com usuário conhecido
async function login(page: Page, username: string) {
  const { baseURL } = test.info().project.use;
  const token = SESSION_TOKENS[username];
  if (token) {
    await page.context().addCookies([{ name: "mestre_rpg_session", value: token, url: baseURL ?? "http://localhost:5173" }]);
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
  await page.context().addCookies([{ name: "mestre_rpg_session", value: t, url: baseURL ?? "http://localhost:5173" }]);

  // Ainda navega pela UI para carregar a sessão do Shell
  await page.goto("/");
  await page.waitForURL(/.*\/$/, { timeout: 10000 });
}

async function cookieHeader(page: Page, username?: string): Promise<string | undefined> {
  const usuario = username ?? MESTRE_USERNAME;
  const token = SESSION_TOKENS[usuario];
  if (token) return `mestre_rpg_session=${token}`;
  const cookies = await page.context().cookies();
  const sessao = cookies.find((c: any) => c.name === "mestre_rpg_session");
  if (!sessao) return undefined;
  return `${sessao.name}=${sessao.value}`;
}

async function apiGet(page: Page, url: string, username?: string) {
  return page.request.get(url, { headers: { Cookie: await cookieHeader(page, username) } });
}

async function criarLugarViaAPI(page: Page, campaignId: string, nome: string, username?: string) {
  const res = await page.request.post(
    `/api/campaigns/${campaignId}/lugares`,
    { data: { tipo: "estabelecimento", nome, posX: null, posY: null }, headers: { Cookie: await cookieHeader(page, username) } }
  );
  if (!res.ok()) {
    const corpo = await res.text();
    throw new Error("Falha ao criar lugar via API: " + res.status() + " " + corpo);
  }
  const data = await res.json();
  return data.lugar.id as string;
}

// Navega pela UI: entra na aba Campanhas e abre a campanha existente
async function abrirCampanhaPelaUI(page: Page) {
  await page.goto("/");
  await page.click('button:has-text("Campanhas")');
  // Espera a lista de campanhas carregar e o card da campanha criada aparecer
  await page.waitForSelector(`text="${CAMPANHA_NOME}"`, { timeout: 15000 });
  await page.click(`text="${CAMPANHA_NOME}"`);
}

async function abrirLugares(page: Page) {
  await abrirCampanhaPelaUI(page);
  await page.getByRole("tab", { name: "Lugares", exact: true }).click();
  await expect(page.locator("#painel-lugares")).toBeVisible();
}

test("mestre posiciona e remove um lugar sem apagar seu registro", async ({ page }, testInfo) => {
  await login(page, MESTRE_USERNAME);
  const nome = `Taverna sem posição (${testInfo.project.name}-${testInfo.workerIndex}-${testInfo.retry}-${Date.now()})`;
  const lugarId = await criarLugarViaAPI(page, CAMPAIGN_ID, nome);
  const rota = `/api/campaigns/${CAMPAIGN_ID}/lugares/${lugarId}`;
  const lerLugar = async () => {
    const res = await apiGet(page, rota);
    expect(res.ok()).toBe(true);
    return (await res.json()).lugar;
  };
  expect(await lerLugar()).toMatchObject({ id: lugarId, posX: null, posY: null });

  await abrirLugares(page);
  await page.getByRole("button", { name: "Editor do mapa" }).click();
  const mapa = page.getByRole("region", { name: "Mapa da campanha" });
  const pendente = page.locator(".pendente-item").filter({ hasText: nome });
  await expect(pendente).toBeVisible();
  await pendente.scrollIntoViewIfNeeded();
  const origem = (await pendente.boundingBox())!;
  const destino = (await mapa.boundingBox())!;
  expect(destino.height).toBeGreaterThan(100);
  const inicio = { x: origem.x + origem.width / 2, y: origem.y + origem.height / 2 };
  const fim = { x: destino.x + destino.width * 0.3, y: destino.y + destino.height * 0.8 };
  const gravacoes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && new URL(r.url()).pathname === rota) gravacoes.push(r.method());
  });
  if (testInfo.project.name === "mobile-chrome") {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [inicio] });
    expect(await lerLugar()).toMatchObject({ posX: null, posY: null });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [fim] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  } else {
    await page.mouse.move(inicio.x, inicio.y);
    await page.mouse.down();
    expect(await lerLugar()).toMatchObject({ posX: null, posY: null });
    await page.mouse.move(fim.x, fim.y, { steps: 8 });
    await page.mouse.up();
  }
  await expect(page.getByRole("status").filter({ hasText: "Posição salva no mapa." })).toBeVisible();
  const posicionado = await lerLugar();
  expect(posicionado.posX).toBeCloseTo(0.3, 2);
  expect(posicionado.posY).toBeCloseTo(0.8, 2);
  expect(gravacoes).toHaveLength(1);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: `Remover posição de ${nome}` }).click();
  await expect(pendente).toBeVisible();
  expect(await lerLugar()).toMatchObject({ id: lugarId, nome, posX: null, posY: null });
  expect(gravacoes).toHaveLength(2);

  if (testInfo.project.name === "chromium") {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ZsAAAAASUVORK5CYII=", "base64");
    const mapas: string[] = [];
    for (const arquivo of ["norte.png", "sul.png"]) {
      const res = await page.request.post(`/api/campaigns/${CAMPAIGN_ID}/arquivos/upload`, {
        data: png, headers: {
          "content-type": "application/octet-stream", "x-file-name": arquivo, "x-file-mime": "image/png",
          Cookie: (await cookieHeader(page))!,
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
      mapas.push((await res.json()).id);
    }

    await page.getByRole("button", { name: "Fechar editor" }).click();
    await page.getByRole("button", { name: "Editor do mapa" }).click();
    const seletor = page.getByLabel("Arquivo de mapa");
    await seletor.selectOption(mapas[1]);
    const imagem = mapa.getByRole("img");
    await expect(imagem).toHaveAttribute("src", new RegExp(`/${mapas[1]}$`));
    await expect.poll(() => imagem.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

    await pendente.scrollIntoViewIfNeeded();
    const item = (await pendente.boundingBox())!;
    const area = (await imagem.boundingBox())!;
    const apontar = async () => {
      await page.mouse.move(item.x + item.width / 2, item.y + item.height / 2);
      await page.mouse.down();
      await page.mouse.move(area.x + area.width * 0.25, area.y + area.height * 0.8, { steps: 8 });
      await page.mouse.up();
    };
    await page.route(rota, (route) => route.fulfill({ status: 500, json: { erro: "Falha simulada" } }), { times: 1 });
    await apontar();
    await expect(page.getByRole("status").filter({ hasText: "Falha simulada" })).toBeVisible();
    await expect(pendente).toBeVisible();
    await expect(mapa.locator(".marcador")).toHaveCount(0);
    expect(await lerLugar()).toMatchObject({ posX: null, posY: null });

    await apontar();
    const remover = page.getByRole("button", { name: `Remover posição de ${nome}` });
    await expect(remover).toBeEnabled();
    expect(await lerLugar()).toMatchObject({ mapaFileId: mapas[1] });
    // Mesmo com uma única imagem e todos os pontos nela, é possível trocar
    // para a superfície sem imagem.
    await page.route(`/api/campaigns/${CAMPAIGN_ID}/arquivos`, async (route) => {
      const resposta = await route.fetch();
      const dados = await resposta.json();
      dados.arquivos = dados.arquivos.filter((arquivo: { id: string }) => arquivo.id === mapas[1]);
      await route.fulfill({ response: resposta, json: dados });
    }, { times: 1 });
    const fecharEditor = page.getByRole("button", { name: "Fechar editor" });
    const abrirEditor = page.getByRole("button", { name: "Editor do mapa" });
    await fecharEditor.click();
    await abrirEditor.click();
    await expect(seletor).toHaveValue(mapas[1]);
    await expect(seletor.locator("option")).toHaveCount(2);
    await seletor.selectOption({ label: "Sem imagem" });
    await expect(remover).toHaveCount(0);
    await fecharEditor.click();
    await abrirEditor.click();

    await seletor.selectOption(mapas[0]);
    await expect(remover).toHaveCount(0);
    await seletor.selectOption(mapas[1]);
    page.once("dialog", (dialog) => dialog.accept());
    await remover.click();
    await expect(pendente).toBeVisible();
  }
});

test("jogador ativo não recebe controles administrativos do editor", async ({ page }) => {
  await login(page, JOGADOR_USERNAME);
  await abrirLugares(page);
  await expect(page.getByRole("heading", { name: "Lugares físicos" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editor do mapa" })).toHaveCount(0);
});

test("editor cartográfico permite posicionar pendente por teclado", async ({ page }, testInfo) => {
  if (testInfo.project.name !== "chromium") testInfo.skip();
  await login(page, MESTRE_USERNAME);
  const nomeLugar = `Lugar por teclado ${testInfo.workerIndex}-${testInfo.retry}-${Date.now()}`;
  const lugarId = await criarLugarViaAPI(page, CAMPAIGN_ID, nomeLugar);

  await abrirLugares(page);
  let liberarListagem!: () => void;
  const listagem = new Promise<void>((resolve) => { liberarListagem = resolve; });
  await page.route(`/api/campaigns/${CAMPAIGN_ID}/arquivos`, async (route) => {
    await listagem;
    await route.fulfill({ status: 500, json: { erro: "Falha simulada" } });
  }, { times: 1 });

  const abrir = page.getByRole("button", { name: "Editor do mapa" });
  const pendente = page.locator(".pendente-item").filter({ hasText: nomeLugar });
  await abrir.click();
  try {
    await expect(page.getByText("Carregando imagens do mapa…")).toBeVisible();
    await expect(pendente).toHaveCount(0);
  } finally {
    liberarListagem();
  }
  await expect(page.getByRole("alert").filter({ hasText: "Não foi possível carregar as imagens" })).toBeVisible();
  await expect(pendente).toHaveCount(0);
  await page.getByRole("button", { name: "Fechar editor" }).click();
  await abrir.click();

  await expect(pendente).toHaveCount(1);
  await pendente.focus();
  await pendente.press("Enter");
  await expect(pendente).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("spinbutton", { name: "Coordenada X" }).fill("0.99");
  await page.getByRole("spinbutton", { name: "Coordenada Y" }).fill("0.75");
  await page.getByRole("button", { name: "Salvar posição" }).click();

  await expect.poll(async () => {
    const lista = await (await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares?limite=50`)).json();
    const lugar = (Array.isArray(lista) ? lista : lista.lugares ?? []).find((l: any) => l.id === lugarId);
    return lugar ? [lugar.posX, lugar.posY] : null;
  }, { timeout: 15000 }).toEqual([0.99, 0.75]);

  const mover = page.getByRole("button", { name: new RegExp(`^Mover marcador ${nomeLugar}`) });
  await mover.focus();
  await mover.press("Enter");
  await mover.press("ArrowRight");
  await mover.press("Enter");
  await expect.poll(async () => {
    const { lugar } = await (await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares/${lugarId}`)).json();
    return lugar.posX;
  }).toBe(1);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: `Remover posição de ${nomeLugar}` }).click();
  await expect(pendente).toBeVisible();
});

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
  await abrirLugares(page);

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


test("editor cartográfico cria conexão lógica explícita entre dois lugares", async ({ page }, testInfo) => {
  if (testInfo.project.name !== "chromium") testInfo.skip();
  await login(page, MESTRE_USERNAME);
  const origemNome = `Origem caminho ${Date.now()}`;
  const destinoNome = `Destino caminho ${Date.now()}`;
  const origemId = await criarLugarViaAPI(page, CAMPAIGN_ID, origemNome);
  const destinoId = await criarLugarViaAPI(page, CAMPAIGN_ID, destinoNome);

  await abrirLugares(page);
  await page.getByRole("button", { name: "Editor do mapa" }).click();
  const conexoes = page.getByRole("region", { name: "Conexões físicas do mapa" });
  await expect(conexoes.getByRole("heading", { name: "Caminhos e conexões" })).toBeVisible();
  await page.getByRole("button", { name: "Novo caminho" }).click();
  await page.getByRole("combobox", { name: "Origem", exact: true }).selectOption(origemId);
  await page.getByRole("combobox", { name: "Destino", exact: true }).selectOption(destinoId);
  await page.getByRole("combobox", { name: "Tipo de caminho", exact: true }).selectOption("trilha");
  await page.getByRole("combobox", { name: "Sentido", exact: true }).selectOption("origem_para_destino");
  await page.getByRole("button", { name: "Criar conexão" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Caminho criado" })).toBeVisible();

  const resposta = await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/caminhos`);
  expect(resposta.ok()).toBe(true);
  const dados = await resposta.json();
  const caminho = (dados.caminhos ?? []).find((r: any) =>
    r.origemPlaceId === origemId && r.destinoPlaceId === destinoId);
  expect(caminho).toMatchObject({
    origemPlaceId: origemId,
    destinoPlaceId: destinoId,
    tipo: "trilha",
    sentido: "origem_para_destino",
    acesso: "livre",
    visibilidade: "publica",
    mapaFileId: null,
    geometria: [],
    arquivado: false,
  });
  await expect(conexoes.getByText(origemNome, { exact: true })).toBeVisible();
  await expect(conexoes.getByText(destinoNome, { exact: true })).toBeVisible();
});


));
  await expect.poll(() => imagem.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

  const posicionar = async (nome: string, id: string, fracaoX: number, fracaoY: number) => {
    const pendente = page.locator(".pendente-item").filter({ hasText: nome });
    await expect(pendente).toBeVisible();
    await pendente.click();
    const caixa = await mapa.boundingBox();
    expect(caixa).not.toBeNull();
    await mapa.click({
      position: { x: Math.round(caixa!.width * fracaoX), y: Math.round(caixa!.height * fracaoY) },
    });
    await expect.poll(async () => {
      const resposta = await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/lugares/${id}`);
      const { lugar } = await resposta.json();
      return !!lugar && lugar.posX > 0 && lugar.posY > 0 && lugar.mapaFileId === mapaId;
    }, { timeout: 15000 }).toBe(true);
    await expect(pendente).toHaveCount(0);
  };

  await posicionar(origemNome, origemId, 0.2, 0.3);
  await posicionar(destinoNome, destinoId, 0.8, 0.7);

  // Sem fechar/reabrir o editor, os endpoints selecionados devem refletir
  // as coordenadas devolvidas pelo servidor e permitir desenhar o traçado.
  await page.getByRole("button", { name: "Novo caminho" }).click();
  await page.getByRole("combobox", { name: "Origem", exact: true }).selectOption(origemId);
  await page.getByRole("combobox", { name: "Destino", exact: true }).selectOption(destinoId);
  const caixa = await mapa.boundingBox();
  expect(caixa).not.toBeNull();
  await mapa.click({
    position: { x: Math.round(caixa!.width * 0.5), y: Math.round(caixa!.height * 0.5) },
  });
  await page.getByRole("button", { name: "Criar conexão" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Caminho criado" })).toBeVisible();

  const resposta = await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/caminhos`);
  expect(resposta.ok()).toBe(true);
  const dados = await resposta.json();
  const caminho = (dados.caminhos ?? []).find((r: any) =>
    r.origemPlaceId === origemId && r.destinoPlaceId === destinoId);
  expect(caminho?.mapaFileId).toBe(mapaId);
  expect(caminho?.geometria).toHaveLength(3);
});

test("editor cartográfico desenha geometria sem confundir traçado com endpoints", async ({ page }, testInfo) => {
  if (testInfo.project.name !== "chromium") testInfo.skip();
  await login(page, MESTRE_USERNAME);

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ZsAAAAASUVORK5CYII=", "base64");
  const upload = await page.request.post(`/api/campaigns/${CAMPAIGN_ID}/arquivos/upload`, {
    data: png,
    headers: {
      "content-type": "application/octet-stream",
      "x-file-name": `mapa-caminhos-${Date.now()}.png`,
      "x-file-mime": "image/png",
      Cookie: (await cookieHeader(page))!,
    },
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  const mapaId = (await upload.json()).id as string;

  const origemId = await criarLugarViaAPI(page, CAMPAIGN_ID, `Origem desenhada ${Date.now()}`);
  const destinoId = await criarLugarViaAPI(page, CAMPAIGN_ID, `Destino desenhado ${Date.now()}`);
  for (const [id, posX, posY] of [[origemId, 0.15, 0.2], [destinoId, 0.85, 0.8]] as const) {
    const patch = await page.request.patch(`/api/campaigns/${CAMPAIGN_ID}/lugares/${id}`, {
      data: { posX, posY, mapaFileId: mapaId },
      headers: { Cookie: (await cookieHeader(page))! },
    });
    expect(patch.ok(), await patch.text()).toBe(true);
  }

  await abrirLugares(page);
  await page.getByRole("button", { name: "Editor do mapa" }).click();
  const seletor = page.getByLabel("Arquivo de mapa");
  await expect(seletor).toBeVisible();
  await seletor.selectOption(mapaId);
  const mapa = page.getByRole("region", { name: "Mapa da campanha" });
  const imagem = mapa.getByRole("img");
  await expect(imagem).toHaveAttribute("src", new RegExp(`/${mapaId}$`));
  await expect.poll(() => imagem.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Novo caminho" }).click();
  await page.getByRole("combobox", { name: "Origem", exact: true }).selectOption(origemId);
  await page.getByRole("combobox", { name: "Destino", exact: true }).selectOption(destinoId);
  await page.getByRole("combobox", { name: "Visibilidade", exact: true }).selectOption("mestre");
  await mapa.click();

  await page.getByRole("button", { name: "Criar conexão" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Caminho criado" })).toBeVisible();
  const resposta = await apiGet(page, `/api/campaigns/${CAMPAIGN_ID}/caminhos`);
  expect(resposta.ok()).toBe(true);
  const dados = await resposta.json();
  const caminho = (dados.caminhos ?? []).find((r: any) =>
    r.origemPlaceId === origemId && r.destinoPlaceId === destinoId);
  expect(caminho?.mapaFileId).toBe(mapaId);
  expect(caminho?.geometria).toHaveLength(3);
  expect(caminho.geometria[0]).toEqual({ x: 0.15, y: 0.2 });
  expect(caminho.geometria[2]).toEqual({ x: 0.85, y: 0.8 });
  await expect(mapa.locator(".caminhos-overlay polyline")).toHaveCount(1);
});
