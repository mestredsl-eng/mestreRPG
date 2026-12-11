import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Carrega servidor/.env sem sobrescrever variáveis já fornecidas pelo processo. */
export function carregarEnvServidor(repoDir, env = process.env) {
  const arquivo = resolve(repoDir, "servidor", ".env");
  if (!existsSync(arquivo)) return;
  const conteudo = readFileSync(arquivo, "utf8");
  for (const linha of conteudo.split(/\r?\n/)) {
    const texto = linha.trim();
    if (!texto || texto.startsWith("#")) continue;
    const entrada = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(texto);
    if (!entrada || env[entrada[1]] !== undefined) continue;
    const bruto = entrada[2];
    const aspas = bruto[0];
    let valor = bruto;
    if (aspas === '"' || aspas === "'") {
      let fechamento = -1;
      for (let i = 1; i < bruto.length; i++) {
        if (aspas === '"' && bruto[i] === "\\") { i++; continue; }
        if (bruto[i] === aspas) { fechamento = i; break; }
      }
      if (fechamento < 0) continue;
      const restante = bruto.slice(fechamento + 1).trim();
      if (restante && !restante.startsWith("#")) continue;
      valor = bruto.slice(1, fechamento);
      if (aspas === '"') {
        const escapes = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };
        valor = valor.replace(/\\(["\\nrt])/g, (_sequencia, escape) => escapes[escape]);
      }
    } else {
      valor = bruto.replace(/(?:^|\s+)#.*$/, "").trim();
    }
    env[entrada[1]] = valor;
  }
}
