import { saidaNarrativaJsonSchema } from "./contratos.js";
export interface MensagemModelo { role: "system" | "developer" | "user"; content: string; }

const MAX_RESPOSTA_PROVEDOR_BYTES = 128 * 1024;

async function lerJsonLimitado(response: Response): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const declarado = Number(contentLength);
    if (Number.isFinite(declarado) && declarado > MAX_RESPOSTA_PROVEDOR_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new ErroProvedorIA("resposta_invalida", "A resposta do provedor excedeu o limite de 128 KiB.");
    }
  }

  if (!response.body) {
    throw new ErroProvedorIA("resposta_invalida", "O provedor retornou uma resposta vazia.");
  }

  const reader = response.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPOSTA_PROVEDOR_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new ErroProvedorIA("resposta_invalida", "A resposta do provedor excedeu o limite de 128 KiB.");
      }
      partes.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const parte of partes) {
    bytes.set(parte, offset);
    offset += parte.byteLength;
  }

  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new ErroProvedorIA("resposta_invalida", "O provedor retornou JSON inválido.");
  }
}
export interface ResultadoModelo {
  content: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
}
export class ErroProvedorIA extends Error {
  constructor(
    public readonly codigo: "nao_configurado" | "timeout" | "indisponivel" | "resposta_invalida",
    message: string,
  ) { super(message); this.name = "ErroProvedorIA"; }
}
interface ConfigProvedor {
  apiKey: string; baseUrl: string; model: string; timeoutMs: number; maxTokens: number;
}
export function lerConfigProvedor(env: NodeJS.ProcessEnv = process.env): ConfigProvedor | null {
  if (env.IA_MESTRA_HABILITADA !== "true" || env.IA_MESTRA_PERMITIR_ENVIO_EXTERNO !== "true") return null;
  const apiKey = env.IA_MESTRA_API_KEY?.trim();
  const model = env.IA_MESTRA_MODEL?.trim();
  if (!apiKey || !model) return null;
  const baseUrl = (env.IA_MESTRA_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
  let url: URL;
  try { url = new URL(baseUrl); }
  catch { throw new ErroProvedorIA("nao_configurado", "IA Mestra: URL do provedor inválida."); }
  const hostLocal = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && hostLocal)) {
    throw new ErroProvedorIA("nao_configurado", "IA Mestra: o provedor deve usar HTTPS (HTTP somente em localhost).");
  }
  const timeoutMs = Math.min(90000, Math.max(5000, Number(env.IA_MESTRA_TIMEOUT_MS) || 45000));
  const maxTokens = Math.min(4000, Math.max(400, Number(env.IA_MESTRA_MAX_TOKENS) || 1800));
  return { apiKey, baseUrl, model, timeoutMs, maxTokens };
}
export interface FormatoJSONEstruturado {
  name: string;
  schema: Record<string, unknown>;
}

const FORMATO_NARRATIVA_PADRAO: FormatoJSONEstruturado = {
  name: "ia_mestra_narrativa",
  schema: saidaNarrativaJsonSchema,
};

export async function gerarComModelo(
  mensagens: MensagemModelo[],
  formato: FormatoJSONEstruturado = FORMATO_NARRATIVA_PADRAO,
): Promise<ResultadoModelo> {
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(formato.name)) {
    throw new ErroProvedorIA("nao_configurado", "Nome do contrato estruturado inválido.");
  }
  const config = lerConfigProvedor();
  if (!config) {
    throw new ErroProvedorIA(
      "nao_configurado",
      "A IA Mestra está desligada. Configure IA_MESTRA_HABILITADA=true, IA_MESTRA_PERMITIR_ENVIO_EXTERNO=true, IA_MESTRA_API_KEY e IA_MESTRA_MODEL no servidor.",
    );
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(config.baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Authorization": "Bearer " + config.apiKey, "Content-Type": "application/json" },
      signal: controller.signal,
      redirect: "error",
      body: JSON.stringify({
        model: config.model, messages: mensagens,
        max_completion_tokens: config.maxTokens,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: formato.name,
            strict: true,
            schema: formato.schema,
          },
        },
      }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ErroProvedorIA("indisponivel", "O provedor de IA recusou a solicitação (HTTP " + response.status + ").");
    }
    const payload = await lerJsonLimitado(response);
    if (!payload || typeof payload !== "object") {
      throw new ErroProvedorIA("resposta_invalida", "O provedor retornou uma resposta inválida.");
    }
    const choices = (payload as { choices?: unknown }).choices;
    const choice = Array.isArray(choices) ? choices[0] : null;
    if (!choice || typeof choice !== "object") {
      throw new ErroProvedorIA("resposta_invalida", "O provedor não retornou uma escolha de resposta.");
    }
    const finishReason = (choice as { finish_reason?: unknown }).finish_reason;
    if (finishReason === "length") {
      throw new ErroProvedorIA("resposta_invalida", "O provedor atingiu o limite de tokens antes de concluir a proposta.");
    }
    if (finishReason === "content_filter") {
      throw new ErroProvedorIA("resposta_invalida", "A resposta foi bloqueada pelo filtro de conteúdo do provedor.");
    }
    if (finishReason !== undefined && finishReason !== "stop") {
      throw new ErroProvedorIA("resposta_invalida", "O provedor encerrou a geração sem uma resposta textual concluída.");
    }
    const message = (choice as { message?: { content?: unknown; refusal?: unknown } }).message;
    if (typeof message?.refusal === "string" && message.refusal.trim()) {
      throw new ErroProvedorIA("resposta_invalida", "O provedor recusou esta solicitação narrativa.");
    }
    const content = message?.content;
    if (typeof content !== "string" || !content.trim() || content.length > 30000) {
      throw new ErroProvedorIA("resposta_invalida", "O provedor não retornou conteúdo JSON válido dentro do limite.");
    }
    const usage = (payload as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } }).usage;
    const model = (payload as { model?: unknown }).model;
    return {
      content: content.trim(),
      model: typeof model === "string" ? model.slice(0, 120) : config.model,
      promptTokens: typeof usage?.prompt_tokens === "number" ? usage.prompt_tokens : null,
      completionTokens: typeof usage?.completion_tokens === "number" ? usage.completion_tokens : null,
    };
  } catch (error) {
    if (error instanceof ErroProvedorIA) throw error;
    if (controller.signal.aborted) throw new ErroProvedorIA("timeout", "O provedor de IA excedeu o tempo limite configurado.");
    throw new ErroProvedorIA("indisponivel", "Não foi possível comunicar com o provedor de IA.");
  } finally {
    clearTimeout(timeout);
  }
}
