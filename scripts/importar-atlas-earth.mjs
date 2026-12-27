#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(fileURLToPath(new URL("..", import.meta.url)));
const catalogo = JSON.parse(await readFile(resolve(raiz, "fixtures/geografia/atlas-earth-locais.json"), "utf8"));
const args = new Map(process.argv.slice(2).map((arg) => {
  const [chave, ...resto] = arg.replace(/^--/, "").split("=");
  return [chave, resto.join("=") || "true"];
}));
const campanhaId = args.get("campaign-id") || process.env.MESTRE_CAMPAIGN_ID;
const cidadeFiltro = args.get("city") || "all";
const dryRun = args.has("dry");
const token = process.env.MESTRE_SESSION_TOKEN;
const apiBase = (process.env.MESTRE_API_BASE_URL || "http://localhost:3001/api").replace(/\/$/, "");

if (!campanhaId) throw new Error("Informe --campaign-id ou MESTRE_CAMPAIGN_ID.");
if (!token) throw new Error("Defina MESTRE_SESSION_TOKEN com a sessão autenticada de Mestre.");
if (!["all", "New York", "São Paulo"].includes(cidadeFiltro)) {
  throw new Error("--city aceita all, New York ou São Paulo.");
}
const cookie = `mestre_rpg_session=${encodeURIComponent(token)}`;
const normalizar = (valor) => String(valor || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("en-US");
const ascii = (valor) => String(valor).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7E]/g, "");

async function requisicao(path, { method = "GET", body, headers = {} } = {}) {
  const resposta = await fetch(`${apiBase}${path}`, {
    method,
    headers: { cookie, ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const texto = await resposta.text();
  let dados;
  try { dados = texto ? JSON.parse(texto) : null; } catch { dados = texto; }
  if (!resposta.ok) {
    const detalhe = typeof dados === "object" && dados ? JSON.stringify(dados) : String(dados);
    throw new Error(`${method} ${path} retornou HTTP ${resposta.status}: ${detalhe}`);
  }
  return dados;
}

async function esperar(ms) { await new Promise((resolve) => setTimeout(resolve, ms)); }

function escolherResultado(resultados, cidade, pais, nome) {
  const paisNormalizado = normalizar(pais);
  const aliasesPais = paisNormalizado === "brasil" ? ["brasil", "brazil"] : [paisNormalizado];
  const cidadeNormalizada = normalizar(cidade);
  const candidatos = resultados.filter((item) => {
    const paisResultado = normalizar(item.country) || normalizar(item.displayName);
    const paisOk = aliasesPais.some((alias) => paisResultado.includes(alias));
    const cidadeOk = normalizar(item.city).includes(cidadeNormalizada)
      || normalizar(item.displayName).includes(cidadeNormalizada);
    return paisOk && cidadeOk;
  });
  if (!candidatos.length) {
    throw new Error(`Nominatim não retornou correspondência inequívoca para ${nome} em ${cidade}, ${pais}.`);
  }
  const nomeNormalizado = normalizar(nome);
  return candidatos.find((item) => normalizar(item.displayName).includes(nomeNormalizado)) || candidatos[0];
}

async function encontrarExistente(item) {
  const qs = new URLSearchParams({ busca: item.name, limite: "200" });
  const resposta = await requisicao(`/campaigns/${campanhaId}/lugares?${qs}`);
  return (resposta.lugares || []).find((lugar) =>
    lugar.nome === item.name || lugar.data?.catalogKey === item.key) || null;
}

async function baixarImagem(foto) {
  const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(foto.fileName)}`;
  const resposta = await fetch(url, {
    headers: { "User-Agent": "MestreRPG-Atlas/1.0 (campaign map references)" },
    redirect: "follow",
  });
  if (!resposta.ok) throw new Error(`Wikimedia Commons respondeu HTTP ${resposta.status} para ${foto.fileName}.`);
  const mime = (resposta.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) {
    throw new Error(`Commons devolveu MIME não suportado (${mime || "desconhecido"}) para ${foto.fileName}.`);
  }
  const bytes = new Uint8Array(await resposta.arrayBuffer());
  if (!bytes.length) throw new Error(`Imagem vazia: ${foto.fileName}`);
  return { bytes, mime };
}

async function enviarImagem(item, bytes, mime) {
  const nomeSeguro = item.photo.fileName.replace(/[^A-Za-z0-9._-]/g, "_");
  const descricao = `Imagem de referência: ${item.name}. Autor: ${item.photo.author}. Licença: ${item.photo.license}. Fonte: ${item.photo.sourcePageUrl}`;
  const resposta = await fetch(`${apiBase}/campaigns/${campanhaId}/arquivos/upload`, {
    method: "POST",
    headers: {
      cookie,
      "content-type": "application/octet-stream",
      "x-file-name": encodeURIComponent(nomeSeguro),
      "x-file-mime": mime,
      "x-display-name": ascii(item.name),
      "x-description": ascii(descricao).slice(0, 1900),
      "x-category": "referencia-geografica",
      "x-visibility": "publica",
    },
    body: bytes,
  });
  const texto = await resposta.text();
  let dados;
  try { dados = JSON.parse(texto); } catch { dados = texto; }
  if (!resposta.ok || typeof dados?.id !== "string") {
    throw new Error(`Upload de imagem falhou para ${item.name}: HTTP ${resposta.status} ${JSON.stringify(dados)}`);
  }
  return dados.id;
}

const estatisticas = { criados: 0, atualizados: 0, ignorados: 0, falhas: 0 };
for (const cidade of catalogo.cities.filter((item) => cidadeFiltro === "all" || item.city === cidadeFiltro)) {
  console.log(`\n===== ${cidade.city}, ${cidade.country} =====`);
  for (const item of cidade.places) {
    try {
      const existente = await encontrarExistente(item);
      if (existente?.data?.catalogKey === item.key
          && typeof existente.data?.geografia?.lat === "number"
          && typeof existente.data?.geografia?.lon === "number"
          && typeof existente.data?.imagemCenaFileId === "string") {
        console.log(`SKIP ${item.name}: cadastro já completo.`);
        estatisticas.ignorados += 1;
        continue;
      }

      const qs = new URLSearchParams({ q: item.query });
      const geoResposta = await requisicao(`/campaigns/${campanhaId}/geocodificar?${qs}`);
      const geocodificado = escolherResultado(geoResposta.resultados || [], cidade.city, cidade.country, item.name);
      if (!Number.isFinite(geocodificado.lat) || !Number.isFinite(geocodificado.lon)) {
        throw new Error("Nominatim retornou coordenadas inválidas.");
      }

      if (dryRun) {
        console.log(`DRY ${existente ? "UPDATE" : "CREATE"} ${item.name} @ ${geocodificado.lat}, ${geocodificado.lon}`);
        estatisticas.ignorados += 1;
        continue;
      }

      const atualImageId = existente?.data?.imagemCenaFileId;
      let imageFileId = typeof atualImageId === "string" ? atualImageId : null;
      if (!imageFileId) {
        const imagem = await baixarImagem(item.photo);
        imageFileId = await enviarImagem(item, imagem.bytes, imagem.mime);
      }

      const dataAnterior = existente?.data && typeof existente.data === "object" ? existente.data : {};
      const payload = {
        ...(existente ? {} : { tipo: "poi" }),
        nome: item.name,
        acesso: existente?.acesso || "livre",
        imagemCenaFileId: imageFileId,
        data: {
          ...dataAnterior,
          catalogKey: item.key,
          catalogCity: cidade.city,
          categoriaPonto: item.category,
          geografia: {
            provider: "nominatim",
            lat: geocodificado.lat,
            lon: geocodificado.lon,
            city: geocodificado.city,
            country: geocodificado.country,
            catalogCity: cidade.city,
            displayName: geocodificado.displayName,
            osmType: geocodificado.osmType,
            osmId: geocodificado.osmId,
            osmClass: geocodificado.osmClass,
            osmCategory: geocodificado.osmCategory,
            precision: "feature_geocoded",
            attribution: "© OpenStreetMap contributors · ODbL",
            retrievedAt: new Date().toISOString(),
          },
          imagemReferencia: {
            source: "Wikimedia Commons",
            sourcePageUrl: item.photo.sourcePageUrl,
            author: item.photo.author,
            license: item.photo.license,
            licenseUrl: item.photo.licenseUrl,
          },
        },
      };

      if (existente) {
        await requisicao(`/campaigns/${campanhaId}/lugares/${encodeURIComponent(existente.id)}`, {
          method: "PATCH", body: payload,
        });
        estatisticas.atualizados += 1;
        console.log(`UPDATED ${item.name} @ ${geocodificado.lat.toFixed(6)}, ${geocodificado.lon.toFixed(6)}`);
      } else {
        await requisicao(`/campaigns/${campanhaId}/lugares`, { method: "POST", body: payload });
        estatisticas.criados += 1;
        console.log(`CREATED ${item.name} @ ${geocodificado.lat.toFixed(6)}, ${geocodificado.lon.toFixed(6)}`);
      }
      await esperar(1_200);
    } catch (erro) {
      estatisticas.falhas += 1;
      console.error(`ERRO ${item.name}: ${erro instanceof Error ? erro.message : String(erro)}`);
    }
  }
}

console.log("\nResumo:", JSON.stringify(estatisticas));
if (estatisticas.falhas > 0) process.exitCode = 1;
