#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { localizarCampanhaAtlas } from "./atlas-earth-campaigns.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const config = JSON.parse(await readFile(
  resolve(root, "fixtures/geografia/atlas-earth-campanhas.json"),
  "utf8",
));
const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry");
const createOnly = args.has("--create-only");
const token = process.env.MESTRE_SESSION_TOKEN;
const apiBase = (process.env.MESTRE_API_BASE_URL || "http://localhost:3001/api").replace(/\/$/, "");

if (!token) {
  throw new Error("Defina MESTRE_SESSION_TOKEN com a sessão autenticada de Mestre.");
}
const cookie = "mestre_rpg_session=" + encodeURIComponent(token);

async function request(path, options = {}) {
  const response = await fetch(apiBase + path, {
    method: options.method || "GET",
    headers: {
      cookie,
      ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(options.headers || {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) {
    throw new Error(
      (options.method || "GET") + " " + path + " retornou HTTP "
      + response.status + ": " + (typeof data === "string" ? data : JSON.stringify(data)),
    );
  }
  return data;
}

function executarImportador(campaignId, city, dry) {
  return new Promise((resolvePromise, rejectPromise) => {
    const script = resolve(root, "scripts/importar-atlas-earth.mjs");
    const childArgs = [script, "--campaign-id=" + campaignId, "--city=" + city];
    if (dry) childArgs.push("--dry");
    const child = spawn(process.execPath, childArgs, {
      cwd: root,
      env: process.env,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", rejectPromise);
    child.once("exit", (code, signal) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(
        "Importador de " + city + " terminou com "
        + (signal ? "sinal " + signal : "código " + code) + ".",
      ));
    });
  });
}

const resumo = [];
const falhas = [];
let campaigns = (await request("/campaigns")).campanhas;
if (!Array.isArray(campaigns)) {
  throw new Error("GET /campaigns não retornou a lista esperada.");
}

for (const spec of config.campaigns) {
  try {
    let campaign = localizarCampanhaAtlas(campaigns, spec);
    if (!campaign) {
      if (dryRun) {
        console.log("[DRY] Criaria campanha: " + spec.name);
        resumo.push({ city: spec.catalogCity, action: "create-preview", id: null });
        continue;
      }
      const created = await request("/campaigns", {
        method: "POST",
        body: {
          name: spec.name,
          description: spec.description + "\n\n" + spec.marker,
        },
      });
      campaign = created?.campanha;
      if (!campaign || typeof campaign.id !== "string" || !campaign.id) {
        throw new Error("POST /campaigns não devolveu um ID de campanha válido.");
      }
      console.log("CREATED " + spec.name + " — " + campaign.id);
      campaigns = [...campaigns, campaign];
    } else {
      console.log("EXISTS " + spec.name + " — " + campaign.id);
    }

    resumo.push({ city: spec.catalogCity, action: campaign ? "ready" : "create-preview", id: campaign?.id ?? null });
    if (createOnly) continue;

    console.log("\n===== " + spec.name + " =====");
    await executarImportador(campaign.id, spec.catalogCity, dryRun);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    falhas.push({ city: spec.catalogCity, error: message });
    console.error("ERRO " + spec.name + ": " + message);
  }
}

console.log("\nResumo do provisionamento:", JSON.stringify({ campaigns: resumo, failures: falhas }, null, 2));
if (falhas.length > 0) process.exitCode = 1;
