import "../src/config.js";
import { ErroProvedorIA, gerarComModelo } from "../src/ia-mestra/provedor.js";
import { saidaNarrativaSchema } from "../src/ia-mestra/contratos.js";

const mensagens = [
  {
    role: "developer" as const,
    content: [
      "Você está executando um teste técnico de integração da IA Mestra.",
      "Retorne somente um objeto JSON válido, sem markdown.",
      "O objeto deve conter: title, summary, narrative, sections, hooks, npcProposals, consequences, possibleEndings, openQuestions.",
      "Use um título curto, resumo curto, narrativa com uma frase e arrays vazios para todas as listas.",
    ].join("\n"),
  },
  {
    role: "user" as const,
    content: "Responda com uma proposta mínima de teste de conexão para a IA Mestra Narrativa.",
  },
];

async function main(): Promise<void> {
  try {
    const result = await gerarComModelo(mensagens);
    const decoded: unknown = JSON.parse(result.content);
    const validated = saidaNarrativaSchema.parse(decoded);

    console.log("[IA Mestra] PROVEDOR REAL: OK");
    console.log("Modelo confirmado: " + result.model);
    console.log("Contrato narrativo: válido");
    console.log("Tokens de entrada: " + (result.promptTokens ?? "não informado"));
    console.log("Tokens de saída: " + (result.completionTokens ?? "não informado"));
    console.log("Título de diagnóstico: " + validated.title);
    console.log("Nenhum dado de campanha foi consultado ou persistido.");
  } catch (error) {
    if (error instanceof ErroProvedorIA) {
      console.error("[IA Mestra] PROVEDOR REAL: FALHOU (" + error.codigo + ")");
      console.error(error.message);
    } else {
      console.error("[IA Mestra] PROVEDOR REAL: RESPOSTA FORA DO CONTRATO");
      console.error(error instanceof Error ? error.message : "Falha desconhecida.");
    }
    process.exitCode = 1;
  }
}

await main();
