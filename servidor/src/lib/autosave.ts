import { eq, and, desc } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { campaigns, snapshots } from "../db/schema.js";
import { exportarCampanha } from "./estado.js";
import { lerGeracaoRestauracao } from "./io.js";
import { criarExecutorAutosaveComFila, exportarEGravarSeGeracaoAtual } from "./autosave-fila.js";

/**
 * Lê a variável de ambiente MESTRE_AUTOSAVE_DEBOUNCE_MS com as regras:
 * - Ausente, vazia ou apenas espaços: 15000 ms (padrão).
 * - Valor explícito "0": mantém 0 ms (configuração intencional válida).
 * - Valores numéricos válidos entre 0 e 60000: respeita o valor.
 * - Valor inválido ou fora do intervalo: 15000 ms.
 */
function lerDebounceAutosave(): number {
  const raw = process.env.MESTRE_AUTOSAVE_DEBOUNCE_MS;
  // Ausente, vazia ou apenas espaços → padrão
  if (raw === undefined || raw.trim() === "") return 15_000;
  // Tenta converter para número
  const valor = Number(raw);
  // NaN ou não inteiro seguro → padrão
  if (!Number.isSafeInteger(valor)) return 15_000;
  // Fora do intervalo permitido → padrão
  if (valor < 0 || valor > 60_000) return 15_000;
  // Valor válido (inclui 0 explícito)
  return valor;
}

const DEBOUNCE_MS = lerDebounceAutosave();
/** Quantos snapshots automáticos manter por campanha (os mais antigos são removidos). */
const MAX_AUTOMATICOS = 20;

type Pendente = { timeout: NodeJS.Timeout; geracao: number };
const pendentes = new Map<string, Pendente>();

/**
 * Agenda um snapshot automático da campanha (Etapa 12 — salvamento automático).
 * Chamado a partir de emitirCampanha: qualquer mutação visível por socket agenda
 * um ponto de recuperação; rajadas de eventos colapsam numa única gravação.
 *
 * A geração de restauração é capturada NO MOMENTO DO AGENDAMENTO, não na
 * execução. Assim, se uma restauração avançar a geração entre o agendamento
 * e a execução do debounce, o snapshot agendado está obsoleto e é descartado
 * — impedindo que um autosave em voo sobrescreva o estado restaurado.
 */
export function agendarAutosave(campaignId: string) {
  const atual = pendentes.get(campaignId);
  if (atual) clearTimeout(atual.timeout);
  const geracao = lerGeracaoRestauracao(campaignId);
  pendentes.set(campaignId, {
    timeout: setTimeout(() => {
      pendentes.delete(campaignId);
      void executarAutosave(campaignId, geracao).catch((e) => console.error("[autosave] falha:", e));
    }, DEBOUNCE_MS),
    geracao,
  });
  // não segura o processo vivo só por causa do autosave
  pendentes.get(campaignId)!.timeout.unref?.();
}

/**
 * Exporta e grava um snapshot automático com barreira de geração.
 *
 * `geracaoEsperada` é a geração capturada no agendamento. Se a geração corrente
 * da campanha é diferente (uma restauração avançou entre o agendamento e agora),
 * o snapshot está obsoleto e NÃO é gravado.
 *
 * A verificação de geração ocorre em TRÊS momentos:
 * 1. No agendamento (captura a geração atual).
 * 2. Antes de exportar (início da execução).
 * 3. APÓS exportarCampanha e IMEDIATAMENTE antes de inserir o snapshot.
 *    Isso cobre exportações já iniciadas que atravessam uma restauração.
 */
async function persistirAutosave(campaignId: string, geracaoEsperada: number) {
  // 1. Verificação antes de exportar: geração não mudou desde o agendamento.
  if (lerGeracaoRestauracao(campaignId) !== geracaoEsperada) return;
  const db = getDb();
  const [campanha] = await db.select({ ownerId: campaigns.ownerId }).from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (!campanha) return;
  // A barreira compartilhada confirma a geração depois da exportação
  // e imediatamente antes do INSERT. Se o restore avançou, nada é gravado.
  const gravou = await exportarEGravarSeGeracaoAtual(
    geracaoEsperada,
    () => lerGeracaoRestauracao(campaignId),
    () => exportarCampanha(campaignId),
    async (dados) => {
      const id = crypto.randomUUID();
      await db.insert(snapshots).values({
        id, campaignId, kind: "automatico",
        description: `Automático — ${new Date().toLocaleString("pt-BR")}`,
        data: dados as never, createdBy: campanha.ownerId,
        createdAt: new Date(),
      });
    },
  );
  if (!gravou) return;
  // retenção: mantém apenas os MAX_AUTOMATICOS mais recentes
  const antigos = await db.select({ id: snapshots.id }).from(snapshots)
    .where(and(eq(snapshots.campaignId, campaignId), eq(snapshots.kind, "automatico")))
    .orderBy(desc(snapshots.createdAt));
  for (const s of antigos.slice(MAX_AUTOMATICOS)) {
    await db.delete(snapshots).where(eq(snapshots.id, s.id));
  }

}

const executarAutosave = criarExecutorAutosaveComFila(persistirAutosave);
