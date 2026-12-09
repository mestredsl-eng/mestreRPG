import { test, expect } from "@playwright/test";

// Helpers para criar dados de teste via API direta do servidor (localhost:3001)
async function criarUsuarioESessao(page: any, papel: "mestre" | "jogador") {
  // Cria o usuário diretamente no banco via API de signup (se existir) ou usa
  // credenciais de teste pré-existentes. Aqui usamos signup direto.
  const email = `editor-${Date.now()}-${papel}@teste.com`;
  const senha = "Teste123456";
  await page.request.post("http://localhost:3001/api/auth/cadastro", {
    data: { email, senha, papel },
  });

  // Faz login pela interface
  await page.goto("/login");
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="senha"]', senha);
  await page.click('button[type="submit"]');
  await page.waitForURL(/.*campanha.*/);
}

async function criarCampanha(page: any) {
  // Cria uma campanha via API
  const res = await page.request.post("http://localhost:3001/api/campanhas", {
    data: { nome: "Campanha Teste Editor Cartográfico" },
  });
  const campanha = await res.json();
  return campanha.id;
}

async function criarLugarSemCoordenadas(page: any, campaignId: string, nome: string) {
  const res = await page.request.post(`http://localhost:3001/api/campanhas/${campaignId}/lugares`, {
    data: { nome, posX: null, posY: null },
  });
  return (await res.json()).id;
}

test("editor cartográfico: arrastar lugar sem coordenadas, persistência e remoção", async ({ page }) => {
  // 1. Login como mestre
  await criarUsuarioESessao(page, "mestre");

  // 2. Criar campanha e lugar sem coordenadas
  const campaignId = await criarCampanha(page);
  const lugarId = await criarLugarSemCoordenadas(page, campaignId, "Taverna sem posição");

  // 3. Acessar a aba Lugares da campanha
  await page.goto(`/campanha/${campaignId}/lugares`);
  await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });

  // 4. Abrir o editor cartográfico
  await page.click('button:has-text("Editor cartográfico")');
  await page.waitForSelector('.editor-cartografico', { timeout: 5000 });

  // 5. Arraster lugar da lista de pendentes para o mapa
  // O lugar sem coordenadas aparece na lista de "pendentes"
  const itemPendente = page.locator('.lugar-pendente, [data-teste="lugar-sem-posicao"]').first();
  await expect(itemPendente).toContainText("Taverna sem posição");

  // Arraste: do item pendente para o mapa
  const mapa = page.locator('.mapa-container').first();
  await itemPendente.dragTo(mapa, { targetPosition: { x: 300, y: 400 } });

  // 6. Confirmar que o marcador aparece na posição salva
  await page.waitForSelector('.marcador', { timeout: 5000 });
  const marcador = page.locator('.marcador').first();
  await expect(marcador).toContainText("Taverna sem posição");

  // Verificar que posX/posY foram salvos (não são nulos)
  const lugarAtualizado = await page.request.get(
    `http://localhost:3001/api/campanhas/${campaignId}/lugares/${lugarId}`
  );
  const lugarJson = await lugarAtualizado.json();
  expect(lugarJson.posX).not.toBeNull();
  expect(lugarJson.posY).not.toBeNull();

  // 7. Recarregar a página e confirmar a persistência
  await page.reload();
  await page.waitForSelector('.marcador', { timeout: 5000 });
  const marcadorAposRecarga = page.locator('.marcador').first();
  await expect(marcadorAposRecarga).toContainText("Taverna sem posição");

  // 8. Remover somente a posição visual (arrastar marcador para fora / limpar)
  // Clicar no marcador para abrir opções de edição/remover posição
  await marcadorAposRecarga.click();
  await page.click('button:has-text("Remover posição"), button:has-text("Limpar posição")');
  await page.waitForTimeout(1000);

  // Confirmar que o registro do lugar continua existindo (não foi excluído)
  const lugarAindaExiste = await page.request.get(
    `http://localhost:3001/api/campanhas/${campaignId}/lugares/${lugarId}`
  );
  expect(lugarAindaExiste.ok()).toBe(true);
  const lugarDepois = await lugarAindaExiste.json();
  expect(lugarDepois.posX).toBeNull();
  expect(lugarDepois.posY).toBeNull();

  // 9. Confirmar que a operação não altera characters.currentPlaceId
  // O lugar não deve estar vinculado como local atual de nenhum personagem
  const personagens = await page.request.get(
    `http://localhost:3001/api/campanhas/${campaignId}/personagens`
  );
  const chars = await personagens.json();
  for (const c of chars) {
    expect(c.currentPlaceId).not.toBe(lugarId);
  }
});

test("jogador não recebe controles administrativos do editor", async ({ page }) => {
  // 1. Login como jogador
  await criarUsuarioESessao(page, "jogador");

  // 2. Criar campanha e lugar
  const campaignId = await criarCampanha(page);
  await criarLugarSemCoordenadas(page, campaignId, "Lugar do jogador");

  // 3. Acessar a aba Lugares
  await page.goto(`/campanha/${campaignId}/lugares`);
  await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });

  // 4. Jogador não deve ver o botão de abrir editor cartográfico
  const botaoEditor = page.locator('button:has-text("Editor cartográfico")');
  await expect(botaoEditor).toHaveCount(0);

  // 5. Mesmo tentando acessar diretamente, não deve gravar coordenadas
  await page.goto(`/campanha/${campaignId}/editor-cartografico`);
  await expect(page.locator('text=Não autorizado, text=Acesso negado, text=403')).toBeVisible({ timeout: 5000 });
});

test("comportamento em tela móvel", async ({ page }, testInfo) => {
  // Executado apenas no projeto mobile-chrome
  if (testInfo.project.name !== "mobile-chrome") return;

  await criarUsuarioESessao(page, "mestre");
  const campaignId = await criarCampanha(page);
  await criarLugarSemCoordenadas(page, campaignId, "Lugar mobile");

  await page.goto(`/campanha/${campaignId}/lugares`);
  await page.waitForSelector('[role="tabpanel"]#painel-lugares', { timeout: 10000 });

  // O editor deve abrir e ser usável em tela móvel
  await page.click('button:has-text("Editor cartográfico")');
  await page.waitForSelector('.editor-cartografico', { timeout: 5000 });

  // O mapa e os marcadores devem estar visíveis
  const mapa = page.locator('.mapa-container').first();
  await expect(mapa).toBeVisible();
});
