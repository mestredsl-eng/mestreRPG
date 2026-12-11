import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
// config.ts fica em servidor/src (dev) ou servidor/dist (build).
const RAIZ = resolve(__dirname, "..", "..");
const ARQUIVO_CONFIG = resolve(RAIZ, "configuracao", "servidor.json");
const ARQUIVO_ENV = resolve(__dirname, "..", ".env");

/**
 * Aplica o .env local sem sobrescrever variáveis já definidas pelo processo.
 * Suporta linhas KEY=valor, comentários, "export KEY=", aspas simples/duplas
 * e valores com "=". Não faz expansão de variáveis nem executa conteúdo.
 */
export function aplicarVariaveisEnv(conteudo: string, destino: NodeJS.ProcessEnv = process.env): void {
  for (const linha of conteudo.split(/\r?\n/)) {
    const texto = linha.trim();
    if (!texto || texto.startsWith("#")) continue;
    const entrada = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(texto);
    if (!entrada) continue;
    const chave = entrada[1];
    if (destino[chave] !== undefined) continue;
    const bruto = entrada[2];
    const aspas = bruto[0];
    let valor = bruto;
    if (aspas === '"' || aspas === "'") {
      // Encontra o fechamento real das aspas; um comentário externo
      // (\"valor\" # comentário) não pode virar parte do valor.
      let fechamento = -1;
      for (let i = 1; i < bruto.length; i++) {
        if (aspas === '"' && bruto[i] === "\\" ) { i++; continue; }
        if (bruto[i] === aspas) { fechamento = i; break; }
      }
      if (fechamento < 0) continue;
      const restante = bruto.slice(fechamento + 1).trim();
      if (restante && !restante.startsWith("#")) continue;
      valor = bruto.slice(1, fechamento);
      if (aspas === '"') {
        const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };
        valor = valor.replace(/\\(["\\nrt])/g, (_sequencia, escape: string) => escapes[escape]);
      }
    } else {
      valor = bruto.replace(/(?:^|\s+)#.*$/, "").trim();
    }
    destino[chave] = valor;
  }
}

// O .env é opcional; quando existe, deve ser carregado antes dos módulos
// que calculam caminhos/abrem SQLite. Variáveis do serviço/shell têm prioridade.
if (existsSync(ARQUIVO_ENV)) {
  aplicarVariaveisEnv(readFileSync(ARQUIVO_ENV, "utf8"));
}

interface ConfigServidor {
  host: string;
  porta: number;
  sitePorta: number;
  caminhos: { banco: string; arquivos: string; backups: string };
  arquivos: { tamanhoMaxMb: number; formatosExtras: string[] };
  acesso: { dominioPublico: string; proxyHops: number; https: boolean };
}

const hostAmbiente = process.env.MESTRE_HOST?.trim();

const padrao: ConfigServidor = {
  host: hostAmbiente || "0.0.0.0",
  porta: Number(process.env.MESTRE_PORTA) || 3001,
  sitePorta: 5173,
  caminhos: { banco: "banco/mestre-rpg.db", arquivos: "arquivos/campanhas", backups: "backups" },
  arquivos: { tamanhoMaxMb: 25, formatosExtras: [] },
  acesso: { dominioPublico: "", proxyHops: 0, https: false },
};

function carregar(): ConfigServidor {
  let cfg: ConfigServidor;
  if (!existsSync(ARQUIVO_CONFIG)) {
    cfg = padrao;
  } else {
    try {
      const json = JSON.parse(readFileSync(ARQUIVO_CONFIG, "utf-8")) as Partial<ConfigServidor>;
      cfg = {
        host: hostAmbiente || json.host || padrao.host,
        // Prioridade efetiva histórica: MESTRE_PORTA (env) > servidor.json > 3001.
        // O env precisa vencer o JSON — é o contrato usado por todos os
        // harness/testes e por quem sobe instâncias em portas alternativas.
        porta: Number(process.env.MESTRE_PORTA) || json.porta || padrao.porta,
        sitePorta: json.sitePorta ?? padrao.sitePorta,
        caminhos: { ...padrao.caminhos, ...(json.caminhos ?? {}) },
        arquivos: { ...padrao.arquivos, ...(json.arquivos ?? {}) },
        acesso: { ...padrao.acesso, ...(json.acesso ?? {}) },
      };
    } catch {
      console.warn("[config] configuracao/servidor.json inválido — usando padrões.");
      cfg = padrao;
    }
  }
  // Fail-closed idêntico a scripts/boot-lock.mjs resolverPortaServidor:
  // porta efetiva tem que ser inteiro 1–65535. Sem isso, um json.porta
  // como "abc" faria listen() tratar a string como socket Unix no POSIX
  // (processo vivo sem TCP) — divergindo do lock, que aborta.
  if (!Number.isInteger(cfg.porta) || cfg.porta < 1 || cfg.porta > 65535) {
    throw new Error(
      `[config] porta inválida: ${String(cfg.porta)} — ajuste MESTRE_PORTA ou configuracao/servidor.json (inteiro 1–65535).`,
    );
  }
  return cfg;
}

export const config = carregar();
export const RAIZ_PROJETO = RAIZ;
