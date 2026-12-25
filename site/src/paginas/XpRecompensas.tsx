import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, type ConfiguracaoRecompensaXp, type EncontroRecompensaXp, type EvidenciaEncontroXp, type PropostaRecompensaXp, type XpCriterioRecompensa } from "../api";

type Props = { campaignId: string };
type FormConfig = {
  pesos: Record<XpCriterioRecompensa, string>;
  bases: { boss: string; mvp: string; deus: string };
  multiplicadores: { dificuldade: string; risco: string };
  arredondamentoTotal: "" | "floor" | "ceil" | "round";
};
type FormContribuicao = { justificativa: string };

const CRITERIOS: { id: XpCriterioRecompensa; label: string }[] = [
  { id: "quantidade", label: "Quantidade de ações e tentativas legítimas" },
  { id: "impactoTatico", label: "Impacto tático mensurável" },
  { id: "objetivos", label: "Avanço e conclusão dos objetivos" },
  { id: "momentoCritico", label: "Momento crítico" },
  { id: "controle", label: "Controle/debuff — alvos confirmados" },
  { id: "suporte", label: "Suporte — alvos beneficiados confirmados" },
  { id: "resultadoColetivo", label: "Resultado coletivo" },
];

const formularioVazio = (): FormConfig => ({
  pesos: { quantidade: "", impactoTatico: "", objetivos: "", momentoCritico: "", controle: "", suporte: "", resultadoColetivo: "" },
  bases: { boss: "", mvp: "", deus: "" },
  multiplicadores: { dificuldade: "", risco: "" },
  arredondamentoTotal: "",
});

const contribuicaoVazia = (): FormContribuicao => ({ justificativa: "" });

function numero(value: string): number {
  return value.trim() === "" ? Number.NaN : Number(value);
}

function configParaFormulario(config: ConfiguracaoRecompensaXp | null): FormConfig {
  if (!config) return formularioVazio();
  return {
    pesos: {
      quantidade: String(config.pesos.quantidade),
      impactoTatico: String(config.pesos.impactoTatico),
      objetivos: String(config.pesos.objetivos),
      momentoCritico: String(config.pesos.momentoCritico),
      controle: String(config.pesos.controle ?? 0),
      suporte: String(config.pesos.suporte ?? 0),
      resultadoColetivo: String(config.pesos.resultadoColetivo),
    },
    bases: { boss: String(config.bases.boss), mvp: String(config.bases.mvp), deus: String(config.bases.deus) },
    multiplicadores: { dificuldade: String(config.multiplicadores.dificuldade), risco: String(config.multiplicadores.risco) },
    arredondamentoTotal: config.arredondamentoTotal,
  };
}

function moedaXp(valor: number) {
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 }).format(valor) + " XP";
}

export default function XpRecompensas({ campaignId }: Props) {
  const [configuracao, setConfiguracao] = useState<ConfiguracaoRecompensaXp | null>(null);
  const [revisaoConfig, setRevisaoConfig] = useState(0);
  const [formConfig, setFormConfig] = useState<FormConfig>(formularioVazio);
  const [encontros, setEncontros] = useState<EncontroRecompensaXp[]>([]);
  const [cursorEncontros, setCursorEncontros] = useState<string | null>(null);
  const [temMaisEncontros, setTemMaisEncontros] = useState(false);
  const [carregandoMaisEncontros, setCarregandoMaisEncontros] = useState(false);
  const [propostas, setPropostas] = useState<{ encontroId: string; encontroNome: string; encontroRodada: number; proposta: PropostaRecompensaXp; evidenciaVerificavel: boolean }[]>([]);
  const [cursorPropostas, setCursorPropostas] = useState<string | null>(null);
  const [temMaisPropostas, setTemMaisPropostas] = useState(false);
  const [carregandoMaisPropostas, setCarregandoMaisPropostas] = useState(false);
  const [encontroId, setEncontroId] = useState("");
  const [evidencia, setEvidencia] = useState<EvidenciaEncontroXp | null>(null);
  const [desafioId, setDesafioId] = useState("");
  const [contribuicoes, setContribuicoes] = useState<Record<string, FormContribuicao>>({});
  const [ajustes, setAjustes] = useState<Record<string, Record<string, string>>>({});
  const [motivosAjuste, setMotivosAjuste] = useState<Record<string, string>>({});
  const [motivosRejeicao, setMotivosRejeicao] = useState<Record<string, string>>({});
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);

  const recarregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const [cfg, encontrosResp, propostasResp] = await Promise.all([
        api.obterConfiguracaoRecompensaXp(campaignId),
        api.listarEncontrosRecompensaXp(campaignId),
        api.listarPropostasRecompensaXp(campaignId),
      ]);
      setConfiguracao(cfg.configuracao);
      setRevisaoConfig(cfg.revisao);
      setFormConfig(configParaFormulario(cfg.configuracao ?? cfg.calibracaoInicial));
      setEncontros(encontrosResp.encontros);
      setCursorEncontros(encontrosResp.paginacao.proximoCursor);
      setTemMaisEncontros(encontrosResp.paginacao.temMais);
      setPropostas(propostasResp.propostas);
      setCursorPropostas(propostasResp.paginacao.proximoCursor);
      setTemMaisPropostas(propostasResp.paginacao.temMais);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar as recompensas XP");
    } finally {
      setCarregando(false);
    }
  }, [campaignId]);

  useEffect(() => { void recarregar(); }, [recarregar]);

  const carregarMaisEncontros = async () => {
    if (!cursorEncontros || carregandoMaisEncontros) return;
    setCarregandoMaisEncontros(true);
    setErro(null);
    try {
      const resposta = await api.listarEncontrosRecompensaXp(campaignId, cursorEncontros);
      setEncontros((atuais) => {
        const ids = new Set(atuais.map((item) => item.id));
        return [...atuais, ...resposta.encontros.filter((item) => !ids.has(item.id))];
      });
      setCursorEncontros(resposta.paginacao.proximoCursor);
      setTemMaisEncontros(resposta.paginacao.temMais);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar mais encontros");
    } finally {
      setCarregandoMaisEncontros(false);
    }
  };

  const carregarMaisPropostas = async () => {
    if (!cursorPropostas || carregandoMaisPropostas) return;
    setCarregandoMaisPropostas(true);
    setErro(null);
    try {
      const resposta = await api.listarPropostasRecompensaXp(campaignId, cursorPropostas);
      setPropostas((atuais) => {
        const ids = new Set(atuais.map((item) => item.encontroId));
        return [...atuais, ...resposta.propostas.filter((item) => !ids.has(item.encontroId))];
      });
      setCursorPropostas(resposta.paginacao.proximoCursor);
      setTemMaisPropostas(resposta.paginacao.temMais);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar mais propostas");
    } finally {
      setCarregandoMaisPropostas(false);
    }
  };

  const encontrosDisponiveis = useMemo(
    () => encontros.filter((e) => e.propostaStatus === null && e.evidenciaVerificavel),
    [encontros],
  );
  const encontrosComEvidenciaNaoVerificavel = useMemo(
    () => encontros.filter((e) => e.propostaStatus === null && !e.evidenciaVerificavel).length,
    [encontros],
  );

  const salvarConfiguracao = async (event: FormEvent) => {
    event.preventDefault();
    setSalvando(true);
    setErro(null);
    setMensagem(null);
    try {
      const nova: ConfiguracaoRecompensaXp = {
        versao: 1,
        pesos: {
          quantidade: numero(formConfig.pesos.quantidade),
          impactoTatico: numero(formConfig.pesos.impactoTatico),
          objetivos: numero(formConfig.pesos.objetivos),
          momentoCritico: numero(formConfig.pesos.momentoCritico),
          controle: numero(formConfig.pesos.controle),
          suporte: numero(formConfig.pesos.suporte),
          resultadoColetivo: numero(formConfig.pesos.resultadoColetivo),
        },
        bases: {
          boss: numero(formConfig.bases.boss),
          mvp: numero(formConfig.bases.mvp),
          deus: numero(formConfig.bases.deus),
        },
        multiplicadores: {
          dificuldade: numero(formConfig.multiplicadores.dificuldade),
          risco: numero(formConfig.multiplicadores.risco),
        },
        arredondamentoTotal: formConfig.arredondamentoTotal as ConfiguracaoRecompensaXp["arredondamentoTotal"],
      };
      const resposta = await api.salvarConfiguracaoRecompensaXp(campaignId, nova);
      setConfiguracao(resposta.configuracao);
      setRevisaoConfig(resposta.revisao);
      setFormConfig(configParaFormulario(resposta.configuracao));
      setMensagem("Configuração salva e versionada. Propostas antigas com outra revisão não podem ser aprovadas.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar a configuração");
    } finally {
      setSalvando(false);
    }
  };

  const selecionarEncontro = async (novoId: string) => {
    setEncontroId(novoId);
    setEvidencia(null);
    setDesafioId("");
    setContribuicoes({});
    if (!novoId) return;
    setErro(null);
    try {
      const resp = await api.obterEvidenciaEncontroXp(campaignId, novoId);
      setEvidencia(resp);
      setContribuicoes(Object.fromEntries(resp.participantes.map((p) => [p.characterId, contribuicaoVazia()])));
      const primeiroDesafioDerrotado = resp.desafios.find((d) => d.derrotadoDefinitivamente);
      setDesafioId(primeiroDesafioDerrotado?.characterId ?? "");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar evidências do encontro");
    }
  };

  const gerarProposta = async (event: FormEvent) => {
    event.preventDefault();
    if (!evidencia || !encontroId || !desafioId) {
      setErro("Selecione um encontro e um desafio definitivamente derrotado.");
      return;
    }
    if (!evidencia.evidencia.completa) {
      setErro("A evidência do encontro está incompleta; o servidor não permite criar proposta.");
      return;
    }
    if (!evidencia.avaliacaoXp.snapshotsCompletos) {
      setErro("Os snapshots automáticos por rodada estão ausentes ou inconsistentes; o servidor bloqueia a proposta.");
      return;
    }
    if (!evidencia.fatoresAutomaticosDisponiveis) {
      setErro("Não foi possível calcular dificuldade e risco com os snapshots: " + (evidencia.motivoFatoresAutomaticos ?? "fator indisponível"));
      return;
    }
    setSalvando(true);
    setErro(null);
    setMensagem(null);
    try {
      const body = {
        requestId: crypto.randomUUID(),
        encontroId,
        desafioCharacterId: desafioId,
        contribuicoes: evidencia.participantes.map((p) => ({
          characterId: p.characterId,
          justificativa: contribuicoes[p.characterId]?.justificativa ?? "",
        })),
      };
      await api.criarPropostaRecompensaXp(campaignId, body);
      setMensagem("Proposta calculada e apresentada na lista para revisão do Mestre. Nenhum XP foi concedido.");
      setEncontroId("");
      setEvidencia(null);
      setContribuicoes({});
      await recarregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível gerar a proposta");
    } finally {
      setSalvando(false);
    }
  };

  const salvarAjuste = async (encontro: { encontroId: string; proposta: PropostaRecompensaXp }) => {
    const parcelasBase = encontro.proposta.parcelasAjustadas ?? encontro.proposta.calculo.parcelas;
    const valores = ajustes[encontro.encontroId] ?? Object.fromEntries(parcelasBase.map((p) => [p.characterId, String(p.quantidade)]));
    const parcelas = parcelasBase.map((p) => ({ characterId: p.characterId, quantidade: numero(valores[p.characterId] ?? "") }));
    const motivo = (motivosAjuste[encontro.encontroId] ?? "").trim();
    setSalvando(true);
    setErro(null);
    try {
      await api.ajustarPropostaRecompensaXp(campaignId, encontro.encontroId, {
        requestId: crypto.randomUUID(),
        motivo,
        parcelas,
      });
      setMensagem("Ajuste salvo. O saldo de XP continua inalterado até aprovação.");
      await recarregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível ajustar a proposta");
    } finally {
      setSalvando(false);
    }
  };

  const rejeitar = async (encontroId: string) => {
    const motivo = (motivosRejeicao[encontroId] ?? "").trim();
    if (!motivo) {
      setErro("Informe o motivo da rejeição.");
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await api.rejeitarPropostaRecompensaXp(campaignId, encontroId, crypto.randomUUID(), motivo);
      // Aguarda o histórico refletir a rejeição antes de confirmar ao Mestre.
      // Isso evita que o cartão ainda apareça pendente após a mensagem de sucesso.
      await recarregar();
      setMensagem("Proposta rejeitada sem alterar XP.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível rejeitar a proposta");
    } finally {
      setSalvando(false);
    }
  };

  const aprovar = async (encontroId: string, proposta: PropostaRecompensaXp) => {
    const parcelas = proposta.parcelasAjustadas ?? proposta.calculo.parcelas;
    const total = parcelas.reduce((soma, p) => soma + p.quantidade, 0);
    if (!window.confirm("Aprovar " + moedaXp(total) + " para " + parcelas.length + " personagem(ns)? A operação lançará o XP no histórico canônico.")) return;
    setSalvando(true);
    setErro(null);
    try {
      const resultado = await api.aprovarPropostaRecompensaXp(campaignId, encontroId, crypto.randomUUID());
      // Só anuncia a confirmação depois que a lista foi relida do servidor.
      // Assim o status APROVADA e o total concedido já aparecem no cartão
      // quando a mensagem de sucesso fica visível.
      await recarregar();
      setMensagem(resultado.replay ? "Aprovação já havia sido processada; nenhum XP duplicado." : "XP concedido e registrado no histórico canônico.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível aprovar a proposta");
    } finally {
      setSalvando(false);
    }
  };

  const atualizarValorAjuste = (encontroId: string, characterId: string, value: string) => {
    setAjustes((atuais) => ({
      ...atuais,
      [encontroId]: { ...(atuais[encontroId] ?? {}), [characterId]: value },
    }));
  };

  return (
    <div>
      <section className="cartao">
        <h2>Recompensas de XP — configuração da campanha</h2>
        <p className="meta">A configuração é própria desta campanha e versionada. Quando ainda não existe configuração, o formulário recebe uma calibração inicial sugerida; nada é gravado até o Mestre revisar e clicar em “Salvar configuração”.</p>
        <form onSubmit={salvarConfiguracao}>
          <h3>Pesos dos critérios</h3>
          <p className="meta">Calibração inicial sugerida: quantidade 16%, impacto tático 28%, objetivos 16%, momento crítico 8%, Controle 10%, Suporte 10% e resultado coletivo 12%. As sete dimensões são comparadas na escala 0–10; quantidade, impacto, objetivos, momentos críticos, alvos de Controle e alvos de Suporte são normalizados automaticamente em relação ao maior valor observado no encontro. Bases: Boss 100, MVP 150 e DEUS 250 XP. Dificuldade e risco começam neutros (1,0). Revise os valores antes de salvar; todos podem ser alterados por campanha.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            {CRITERIOS.map((criterio) => (
              <label key={criterio.id}>
                {criterio.label}
                <input type="number" min="0" step="any" required value={formConfig.pesos[criterio.id]}
                  onChange={(e) => setFormConfig((f) => ({ ...f, pesos: { ...f.pesos, [criterio.id]: e.target.value } }))} />
              </label>
            ))}
          </div>
          <h3>Bases por categoria</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
            {(["boss", "mvp", "deus"] as const).map((tier) => (
              <label key={tier}>{tier.toUpperCase()} — XP base
                <input type="number" min="1" step="1" required value={formConfig.bases[tier]}
                  onChange={(e) => setFormConfig((f) => ({ ...f, bases: { ...f.bases, [tier]: e.target.value } }))} />
              </label>
            ))}
          </div>
          <h3>Multiplicadores da campanha</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <label>Dificuldade
              <input type="number" min="0.0001" max="1000" step="any" required value={formConfig.multiplicadores.dificuldade}
                onChange={(e) => setFormConfig((f) => ({ ...f, multiplicadores: { ...f.multiplicadores, dificuldade: e.target.value } }))} />
            </label>
            <label>Risco
              <input type="number" min="0.0001" max="1000" step="any" required value={formConfig.multiplicadores.risco}
                onChange={(e) => setFormConfig((f) => ({ ...f, multiplicadores: { ...f.multiplicadores, risco: e.target.value } }))} />
            </label>
          </div>
          <label>Arredondamento do total
            <select required value={formConfig.arredondamentoTotal}
              onChange={(e) => setFormConfig((f) => ({ ...f, arredondamentoTotal: e.target.value as FormConfig["arredondamentoTotal"] }))}>
              <option value="">Selecione uma regra</option>
              <option value="floor">Para baixo</option>
              <option value="round">Mais próximo</option>
              <option value="ceil">Para cima</option>
            </select>
          </label>
          <p className="meta">É obrigatório respeitar Boss menor que MVP e MVP menor que DEUS. Ao salvar, propostas antigas ficam vinculadas à revisão anterior.</p>
          <button type="submit" disabled={salvando}>{salvando ? "Salvando…" : "Salvar configuração"}</button>
          {configuracao && <span className="meta"> Revisão {revisaoConfig}</span>}
          {!configuracao && <span className="meta"> Configuração ainda não definida.</span>}
        </form>
      </section>

      <section className="cartao">
        <h2>Gerar proposta de encontro encerrado</h2>
        <p className="meta">A proposta só é habilitada após derrota definitiva do Boss/MVP/DEUS. Vampiros exigem destruição do caixão. A criação não concede XP.</p>
        {!configuracao && <p className="erro">Salve a configuração da campanha antes de gerar propostas.</p>}
        {encontrosComEvidenciaNaoVerificavel > 0 && (
          <p className="erro">{encontrosComEvidenciaNaoVerificavel} encontro(s) importado(s) de backup carregado(s) nesta lista são mantidos no histórico, mas não podem gerar novas propostas de XP porque a origem das evidências não pode ser verificada. Use “Carregar mais encontros” para consultar páginas anteriores.</p>
        )}
        <label htmlFor="xp-encontro">Encontro</label>
        <select id="xp-encontro" value={encontroId} onChange={(e) => void selecionarEncontro(e.target.value)} disabled={!configuracao}>
            <option value="">Selecione um encontro encerrado</option>
            {encontrosDisponiveis.map((encontro) => <option key={encontro.id} value={encontro.id}>{encontro.nome} — {encontro.rodada} rodada(s)</option>)}
        </select>
        {temMaisEncontros && (
          <button type="button" disabled={carregandoMaisEncontros || carregando}
            onClick={() => void carregarMaisEncontros()}>
            {carregandoMaisEncontros ? "Carregando…" : "Carregar mais encontros"}
          </button>
        )}
        {evidencia && (
          <form onSubmit={gerarProposta}>
            <p><strong>Integridade das resoluções:</strong> {evidencia.evidencia.completa ? "completa" : "incompleta"} · {evidencia.evidencia.resolucoesContadas}/{evidencia.evidencia.resolucoesLidas} resoluções válidas · {evidencia.evidencia.acoesContadas}/{evidencia.evidencia.acoesLidas} ações registradas</p>
            {!evidencia.evidencia.completa && <p className="erro">Bloqueio: {evidencia.evidencia.motivoIncompleto ?? "evidência incompleta"}.</p>}
            <p><strong>Integridade dos snapshots por rodada:</strong> {evidencia.avaliacaoXp.snapshotsCompletos ? "completa" : "incompleta"} · {evidencia.avaliacaoXp.snapshotsEncontrados}/{evidencia.avaliacaoXp.snapshotsEsperados} capturados · {evidencia.avaliacaoXp.snapshotsInvalidos} inválido(s)</p>
            {!evidencia.avaliacaoXp.snapshotsCompletos && <p className="erro">Bloqueio: {evidencia.avaliacaoXp.motivo ?? "snapshot XP ausente ou inconsistente"}.</p>}
            <h3>Retratos automáticos dos combatentes por rodada</h3>
            <p className="meta">O servidor congela a ficha usada no encontro e registra, no início de cada rodada, progressão/geração/tier, quantidade de participantes, HP/vitalidade/defesas/armadura, atributos e armas ofensivas, poderes/recursos e capacidades especiais. Os retratos são históricos, exclusivos do Mestre e protegidos por hash; mudanças posteriores não reescrevem rodadas anteriores.</p>
            <div className="lista-meta">
              {evidencia.snapshotsAvaliacaoXp.map((snapshot) => (
                <details key={snapshot.rodada} style={{ border: "1px solid var(--borda, #8885)", borderRadius: 8, padding: 10, marginBottom: 8 }}>
                  <summary>
                    Rodada {snapshot.rodada} · {snapshot.quantidadeJogadores} jogador(es) · {snapshot.quantidadeNpcs} NPC(s) · {snapshot.completa ? "snapshot íntegro" : "snapshot incompleto"}
                  </summary>
                  <p className="meta">Capturado {new Date(snapshot.capturadaEm).toLocaleString("pt-BR")} · {snapshot.origem} · hash {snapshot.hash.slice(0, 16)}…</p>
                  {snapshot.motivosIncompletude.map((motivo) => <p className="erro" key={motivo}>{motivo}</p>)}
                  {snapshot.participantes.map((p) => (
                    <article key={p.characterId} style={{ borderTop: "1px solid var(--borda, #8885)", paddingTop: 8, marginTop: 8 }}>
                      <strong>{p.tipo === "jogador" ? "Jogador" : "NPC"}: {p.nome}</strong>
                      <p className="meta">{p.tier.toUpperCase()} · Espécie {p.especie ?? "não resolvida"} · Geração {p.geracao ?? "não aplicável"} · Ficha {p.characterId}</p>
                      <p className="meta">Progressão/atributos: {p.progressao.estatisticas.map((x) => x.rotulo + ": " + x.valor).join(" · ") || "nenhum campo numérico capturado"}.</p>
                      <p className="meta">Sobrevivência: HP {p.sobrevivencia.hpAtual ?? "—"}/{p.sobrevivencia.hpMaximo ?? "—"} · Vitalidade {p.sobrevivencia.vitalidadeNome ?? p.sobrevivencia.vitalidadeNivel} · penalidade {p.sobrevivencia.penalidadeVitalidade ?? "—"} · Esquiva {p.sobrevivencia.poolEsquiva}{p.sobrevivencia.defesaGenerica ? " (genérica)" : ""} · Armadura {p.sobrevivencia.protecaoArmadura.map((x) => x.quantidade + "D" + x.lados).join(" + ") || "sem proteção equipada"} · Proteção natural {p.sobrevivencia.protecaoNatural.map((x) => x.quantidade + "D" + x.lados).join(" + ") || "nenhuma"}.</p>
                      <p className="meta">Ofensiva: {Object.entries(p.ofensiva.pools).map(([k, v]) => k + " " + v).join(" · ") || "sem pools"} · Armas: {p.ofensiva.armas.map((x) => x.nome + " (" + x.tipo + ", dano máximo " + (x.danoMaximo ?? "não cadastrado") + ", " + (x.equipada ? "equipada" : "estoque") + ")").join(" · ") || "nenhuma arma identificada"} · Poderes: {p.ofensiva.poderes.map((x) => x.rotulo + " " + x.valor).join(" · ") || "nenhum poder identificado"}.</p>
                      <p className="meta">Recursos/uso na rodada: Sangue {p.recursos.sangueValido ? (p.recursos.sangueSaldo ?? 0) + "/" + (p.recursos.sangueCapacidade ?? "capacidade indisponível") : "ledger inválido"} · munições {p.recursos.municoes.map((x) => x.nome + " (" + x.tipo + "): " + x.quantidade).join(" · ") || "nenhuma munição tipada"} · ataques {p.recursos.acoes.ataques} · defesas {p.recursos.acoes.defesas} · movimentos {p.recursos.acoes.movimentos} · testes D10 {p.recursos.acoes.testesD10} ({p.recursos.acoes.testesD10Sucesso} êxitos) · sangue gasto {p.recursos.acoes.sangueGasto} · cura efetiva {p.recursos.acoes.curaAplicada} · categorias tentadas {Object.entries(p.recursos.acoes.acoesPorCategoria).map(([k, v]) => k + " " + v).join(" · ") || "nenhuma"} · êxitos confirmados {Object.entries(p.recursos.acoes.sucessosPorCategoria).map(([k, v]) => k + " " + v).join(" · ") || "nenhum"}.</p>
                      <p className="meta">Capacidades especiais: imunidades {p.capacidadesEspeciais.imunidadesConhecidas.join(", ") || "nenhuma identificada"} · fraquezas {p.capacidadesEspeciais.fraquezasConhecidas.join(", ") || "nenhuma identificada"} · em torpor {p.capacidadesEspeciais.emTorpor ? "sim" : "não"} · caixão destruído {p.capacidadesEspeciais.caixaoDestruido ? "sim" : "não"} · poderes {p.capacidadesEspeciais.poderesAtivos.map((x) => x.rotulo).join(", ") || "nenhum"} · defeitos {p.capacidadesEspeciais.defeitos.map((x) => x.rotulo + " " + x.valor).join(", ") || "nenhum identificado"}.</p>
                    </article>
                  ))}
                </details>
              ))}
            </div>
            <label htmlFor="xp-desafio">Desafio derrotado</label>
            <select id="xp-desafio" value={desafioId} onChange={(e) => setDesafioId(e.target.value)} required>
                <option value="">Selecione um NPC Boss/MVP/DEUS derrotado</option>
                {evidencia.desafios.map((d) => (
                  <option key={d.characterId} value={d.characterId} disabled={!d.derrotadoDefinitivamente}>
                    {d.nome} — {d.tier.toUpperCase()} {d.derrotadoDefinitivamente ? "" : "(ainda não derrotado)"}
                  </option>
                ))}
            </select>
            <h3>Dificuldade e risco automáticos por rodada</h3>
            <p className="meta">O servidor calcula cada rodada pelos retratos congelados: quantidade de NPCs/jogadores, tier e progressão, HP, esquiva e proteção, pools e armas equipadas, poderes, imunidades/fraquezas, desgaste de HP e reserva de Sangue. Compara as médias NPC/jogador, combina as razões geometricamente e quantiza na escala 0,50–2,00 já usada pelo motor. Nenhum fator é digitado pelo navegador; os valores calculados ficam congelados e auditáveis na proposta.</p>
            {evidencia.fatoresAutomaticosDisponiveis ? (
              <div className="lista-meta">
                {evidencia.fatoresAutomaticosRodada.map((fator) => (
                  <p className="meta" key={fator.rodada}>
                    <strong>Rodada {fator.rodada}:</strong> dificuldade {fator.dificuldade.toFixed(2)} · risco {fator.risco.toFixed(2)}.
                  </p>
                ))}
              </div>
            ) : (
              <p className="erro">Não foi possível calcular fatores automáticos: {evidencia.motivoFatoresAutomaticos ?? "dados insuficientes"}.</p>
            )}
            <div className="lista-meta">
              {evidencia.evidenciaPorRodada.map((r) => (
                <p className="meta" key={r.rodada}>
                  <strong>Rodada {r.rodada}:</strong> {r.personagensAtuantes} personagem(ns) atuante(s), {r.ataques} ataque(s), {r.defesas} defesa(s), {r.testesAcao} teste(s) de ação ({r.testesAcaoBemSucedidos} êxito(s)), {r.movimentos} movimento(s), {r.acoesLivres} ação(ões) gratuita(s) com impacto confirmado, {r.acoesLegitimas} ação(ões) principal(is) legítima(s) sem efeito, {r.danoAplicado} HP removido, {r.danoAbsorvido} absorvido, {r.curaAplicada} recuperado, {r.alvosControleConfirmados} alvo(s) de Controle confirmado(s), {r.alvosSuporteConfirmados} alvo(s) de Suporte confirmado(s), {r.objetivosAvancados} avanço(s) de objetivo confirmado(s), {r.objetivosConcluidos} objetivo(s) concluído(s), {r.momentosCriticosConfirmados} momento(s) crítico(s) marcado(s), {r.poderesUsados} Poder(es) ({Object.entries(r.poderesPorKey).map(([key, quantidade]) => key + " × " + quantidade).join(" · ") || "sem Poder identificado"}), {r.sangueGasto} Sangue gasto, {r.municaoConsumida} munição consumida ({Object.entries(r.municoesPorTipo).map(([tipo, quantidade]) => tipo + " " + quantidade).join(" · ") || "sem tipo"}).
                  <span className="meta"> Categorias tentadas: {Object.entries(r.acoesPorCategoria).map(([categoria, quantidade]) => `${categoria} ${quantidade}`).join(" · ") || "nenhuma"} · êxitos confirmados: {Object.entries(r.sucessosPorCategoria).map(([categoria, quantidade]) => `${categoria} ${quantidade}`).join(" · ") || "nenhum"}.</span>
                </p>
              ))}
            </div>

            <h3>Contribuição por personagem</h3>
            <p className="meta">A Quantidade conta oportunidades realmente consumidas: ação principal (ataque, teste D10 ou ação legítima sem efeito), reação/defesa e movimento. Uma ação gratuita só acrescenta unidade quando o Mestre confirma impacto tático real. O piso de 1 XP é garantido por membership selecionada com ao menos uma dessas unidades. Sangue, munição e Poderes são exibidos a partir dos débitos reais e conferidos com os eventos, sem multiplicadores de custo não definidos. Absorção de dano passiva, sem reação/oportunidade ou ação gratuita com impacto, não habilita o piso sozinha; quando o personagem tem contribuição elegível, a absorção continua somando em Impacto tático. O impacto automático soma HP realmente removido, dano absorvido e cura efetiva. Objetivos, momentos críticos, Controle e Suporte usam apenas eventos e confirmações explícitas do Mestre; não inferimos complexidade, intensidade, duração ou gravidade. O resultado coletivo é 10 após a derrota definitiva do desafio comprovar a vitória do encontro.</p>
            {evidencia.participantes.map((p) => (
              <article key={p.characterId} style={{ border: "1px solid var(--borda, #8885)", borderRadius: 8, padding: 12, marginBottom: 12 }}>
                <strong>{p.nome}</strong>
                <p className="meta">Membership {p.membershipId} · Ficha {p.characterId} · Primeira ação {p.primeiraParticipacaoEm ?? "não identificada"}</p>
                <p className="meta">Calculado automaticamente pelo servidor: {p.indicadoresAutomaticos.quantidade} ação(ões) válida(s), {p.indicadoresAutomaticos.impactoTatico} HP de impacto observável e {p.indicadoresAutomaticos.objetivos} avanço(s)/conclusão(ões) de objetivo confirmado(s) e {p.indicadoresAutomaticos.momentoCritico} momento(s) crítico(s), {p.indicadoresAutomaticos.controle} alvo(s) de Controle e {p.indicadoresAutomaticos.suporte} alvo(s) de Suporte confirmados.</p>
                <p className="meta">Evidência bruta: {p.metricasObservadas.ataquesRegistrados ?? 0} ataque(s), {p.metricasObservadas.defesasTentadas ?? 0} defesa(s), {p.metricasObservadas.movimentos ?? 0} movimento(s), {p.metricasObservadas.acoesLivres ?? 0} ação(ões) gratuita(s) com impacto confirmado, {p.metricasObservadas.acoesLegitimas ?? 0} ação(ões) principal(is) legítima(s) sem efeito, {p.metricasObservadas.testesAcao ?? 0} ação(ões) D10 vinculada(s), {p.metricasObservadas.testesAcaoBemSucedidos ?? 0} êxito(s), {p.metricasObservadas.poderesUsados ?? 0} Poder(es), {p.metricasObservadas.sangueGasto ?? 0} Sangue gasto, {p.metricasObservadas.danoAplicado ?? 0} HP removido, {p.metricasObservadas.danoAbsorvido ?? 0} absorvido e {p.metricasObservadas.curaAplicada ?? 0} recuperado; {p.metricasObservadas.alvosControleConfirmados ?? 0} alvo(s) de Controle confirmado(s) e {p.metricasObservadas.alvosSuporteConfirmados ?? 0} alvo(s) de Suporte confirmado(s).</p>
                <p className="meta">Poderes identificados no encontro: {Object.entries(p.metricasObservadas.poderesPorKey).map(([key, quantidade]) => key + " × " + quantidade).join(" · ") || "nenhum uso de Poder comprovado"}.</p>
                <p className="meta">Categorias de ações e tentativas: {Object.entries(p.metricasObservadas.acoesPorCategoria).map(([categoria, quantidade]) => `${categoria} ${quantidade}`).join(" · ") || "nenhuma"} · êxitos confirmados: {Object.entries(p.metricasObservadas.sucessosPorCategoria).map(([categoria, quantidade]) => `${categoria} ${quantidade}`).join(" · ") || "nenhum"}.</p>
                <p className="meta">Ações D10 da categoria Objetivo com decisão de sucesso: {p.metricasObservadas.acoesObjetivoD10ComSucesso}. Avanços confirmados pelo Mestre: {p.metricasObservadas.objetivosAvancados ?? 0}; objetivos concluídos: {p.metricasObservadas.objetivosConcluidos ?? 0}. Esses eventos alimentam o critério Objetivos automaticamente. Momentos críticos marcados com justificativa: {p.metricasObservadas.momentosCriticosConfirmados ?? 0}. A contagem não presume complexidade do objetivo nem gravidade do momento.</p>
                <p className="meta">Contribuição mínima comprovada: {p.metricasObservadas.evidenciaContribuicaoMinima.unidades} unidade(s) · tipos: {p.metricasObservadas.evidenciaContribuicaoMinima.tiposAcoes.ataques} ataque(s), {p.metricasObservadas.evidenciaContribuicaoMinima.tiposAcoes.defesas} defesa(s), {p.metricasObservadas.evidenciaContribuicaoMinima.tiposAcoes.testesD10} teste(s) D10, {p.metricasObservadas.evidenciaContribuicaoMinima.tiposAcoes.movimentos} movimento(s), {p.metricasObservadas.evidenciaContribuicaoMinima.tiposAcoes.acoesLegitimas} ação(ões) legítima(s) sem efeito e {p.metricasObservadas.evidenciaContribuicaoMinima.tiposAcoes.acoesGratuitasComImpacto} ação(ões) gratuita(s) com impacto. Oportunidades consumidas: ação principal {p.metricasObservadas.evidenciaContribuicaoMinima.oportunidadesConsumidas.acaoPrincipal}, reação {p.metricasObservadas.evidenciaContribuicaoMinima.oportunidadesConsumidas.reacao}, movimento {p.metricasObservadas.evidenciaContribuicaoMinima.oportunidadesConsumidas.movimento}. Recursos realmente gastos: Sangue {p.metricasObservadas.evidenciaContribuicaoMinima.recursosGastos.sangue}, munição {p.metricasObservadas.evidenciaContribuicaoMinima.recursosGastos.municao}, Poderes {p.metricasObservadas.evidenciaContribuicaoMinima.recursosGastos.poderes}. Esse comprovante determina o piso; custo de recurso não multiplica XP sem coeficiente aprovado.</p>
                <p className="meta">Resultado coletivo é calculado automaticamente como 10 após a derrota definitiva do desafio. Todos os sete critérios são calculados no servidor; o navegador envia somente a justificativa contextual do Mestre.</p>
                <label>Justificativa da avaliação
                  <input type="text" maxLength={1000} required value={contribuicoes[p.characterId]?.justificativa ?? ""}
                    onChange={(e) => setContribuicoes((at) => ({
                      ...at,
                      [p.characterId]: { ...(at[p.characterId] ?? contribuicaoVazia()), justificativa: e.target.value },
                    }))} />
                </label>
              </article>
            ))}
            {evidencia.participantesSemContribuicaoMinima.length > 0 && (
              <div className="lista-meta" aria-label="Participantes sem contribuição mínima">
                <h4>Sem contribuição mínima elegível</h4>
                {evidencia.participantesSemContribuicaoMinima.map((p) => (
                  <p className="meta" key={p.characterId}>
                    <strong>{p.nome}</strong> · Ficha {p.characterId}: sem oportunidade consumida nem ação gratuita com impacto confirmado; não entra no rateio nem recebe o piso. Indicadores factuais: Quantidade {p.indicadoresAutomaticos.quantidade} · Impacto tático {p.indicadoresAutomaticos.impactoTatico} · absorção registrada permanece no histórico.
                  </p>
                ))}
              </div>
            )}
            <button type="submit" disabled={salvando || !configuracao || !evidencia.evidencia.completa || !evidencia.avaliacaoXp.snapshotsCompletos || !evidencia.fatoresAutomaticosDisponiveis || evidencia.participantes.length === 0}>
              {salvando ? "Calculando…" : "Calcular e apresentar proposta ao Mestre"}
            </button>
          </form>
        )}
      </section>

      <section className="cartao">
        <h2>Propostas de XP</h2>
        {propostas.length === 0 && <p>Nenhuma proposta registrada nesta campanha.</p>}
        {propostas.map((item) => {
          const proposta = item.proposta;
          const parcelas = proposta.parcelasAjustadas ?? proposta.calculo.parcelas;
          const total = parcelas.reduce((soma, p) => soma + p.quantidade, 0);
          return (
            <article key={item.encontroId} style={{ borderTop: "1px solid var(--borda, #8885)", paddingTop: 12, marginTop: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <div>
                  <h3>{item.encontroNome}</h3>
                  <p className="meta">{proposta.desafio.tier.toUpperCase()} — {proposta.desafio.nome} · {item.encontroRodada} rodada(s)</p>
                </div>
                <strong>{item.evidenciaVerificavel ? proposta.status.toUpperCase() : "HISTÓRICO NÃO VERIFICÁVEL"}</strong>
              </div>
              {!item.evidenciaVerificavel && (
                <p className="erro">
                  Evidência de backup externo não verificável. O histórico permanece visível, mas o status e os valores armazenados no pacote não comprovam uma concessão de XP nesta campanha. Ajuste e aprovação estão bloqueados.
                  {proposta.status === "pendente"
                    ? " Este registro importado pode ser rejeitado para organizar o histórico."
                    : " O registro está disponível somente para consulta."}
                </p>
              )}
              <p><strong>Total atual:</strong> {moedaXp(total)} · média dificuldade {proposta.calculo.mediaDificuldade.toFixed(2)} · média risco {proposta.calculo.mediaRisco.toFixed(2)} · fórmula {proposta.avaliacao.versaoFormulaRodada ? "v" + proposta.avaliacao.versaoFormulaRodada : "histórica"}</p>
              <p className="meta">Fatores congelados por rodada: {proposta.avaliacao.fatoresRodada?.map((f) => "R" + f.rodada + " dificuldade " + f.dificuldade.toFixed(2) + " / risco " + f.risco.toFixed(2)).join(" · ") || "não disponíveis em proposta histórica"}.</p>
              {proposta.avaliacao.origem === "automatica_parcial" ? (
                <p className="meta">Cálculo automático a partir de eventos e snapshots imutáveis: sete critérios de contribuição, dificuldade e risco por rodada. O Mestre ainda pode ajustar as parcelas, justificar e aprovar/rejeitar; nenhum XP é concedido antes da aprovação.</p>
              ) : (
                <p className="meta">Avaliação histórica registrada como complemento do Mestre. A proposta não altera saldo até aprovação.</p>
              )}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
                {parcelas.map((p) => {
                  const original = proposta.calculo.parcelas.find((x) => x.characterId === p.characterId);
                  const automaticos = proposta.avaliacao.indicadoresAutomaticos?.[p.characterId];
                  return (
                    <div key={p.characterId}>
                      <strong>{p.characterId}</strong>
                      <p className="meta">Pontuação calculada: {original?.pontuacao.toFixed(3) ?? "ajustada pelo Mestre"}</p>
                      {original?.contribuicaoMinimaGarantida && <p className="meta">Proteção de contribuição mínima aplicada: recebeu ao menos 1 XP por participação legítima; o excedente foi rateado sem criar XP.</p>}
                      {automaticos && <p className="meta">Evidência automática: {automaticos.quantidade} ação(ões) · {automaticos.impactoTatico} HP de impacto · {automaticos.objetivos === undefined ? "objetivos sem indicador automático (proposta histórica)" : automaticos.objetivos + " evento(s) de objetivo confirmado(s)"} · {automaticos.momentoCritico === undefined ? "momentos críticos sem indicador automático (proposta histórica)" : automaticos.momentoCritico + " momento(s) crítico(s) confirmado(s)"} · {automaticos.controle === undefined ? "Controle sem indicador automático (proposta histórica)" : automaticos.controle + " alvo(s) de Controle confirmado(s)"} · {automaticos.suporte === undefined ? "Suporte sem indicador automático (proposta histórica)" : automaticos.suporte + " alvo(s) de Suporte confirmado(s)"}.</p>}
                      {original && <p className="meta">Critérios usados no rateio: objetivos {original.valores.objetivos} · momento crítico {original.valores.momentoCritico} · Controle {original.valores.controle ?? "não disponível na proposta histórica"} · Suporte {original.valores.suporte ?? "não disponível na proposta histórica"} · resultado coletivo {original.valores.resultadoColetivo}.</p>}
                      {proposta.status === "pendente" && item.evidenciaVerificavel ? (
                        <label>XP para esta ficha
                          <input type="number" min="1" step="1"
                            value={ajustes[item.encontroId]?.[p.characterId] ?? String(p.quantidade)}
                            onChange={(e) => atualizarValorAjuste(item.encontroId, p.characterId, e.target.value)} />
                        </label>
                      ) : <p>{moedaXp(p.quantidade)}</p>}
                    </div>
                  );
                })}
              </div>
              {proposta.status === "pendente" && (
                <>
                  {item.evidenciaVerificavel && (
                    <label>Motivo do ajuste (obrigatório para salvar ajuste)
                      <input value={motivosAjuste[item.encontroId] ?? ""} onChange={(e) => setMotivosAjuste((s) => ({ ...s, [item.encontroId]: e.target.value }))} />
                    </label>
                  )}
                  <label>Motivo da rejeição
                    <input value={motivosRejeicao[item.encontroId] ?? ""} onChange={(e) => setMotivosRejeicao((s) => ({ ...s, [item.encontroId]: e.target.value }))} />
                  </label>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {item.evidenciaVerificavel && (
                      <>
                        <button type="button" disabled={salvando} onClick={() => void salvarAjuste(item)}>Salvar ajuste</button>
                        <button type="button" disabled={salvando} onClick={() => void aprovar(item.encontroId, proposta)}>Aprovar e conceder XP</button>
                      </>
                    )}
                    <button type="button" className="secundario" disabled={salvando} onClick={() => void rejeitar(item.encontroId)}>Rejeitar</button>
                  </div>
                </>
              )}
              {item.evidenciaVerificavel && proposta.status === "aprovada" && proposta.aprovacao && <p className="online">Concedidos {moedaXp(proposta.aprovacao.totalXp)} em {new Date(proposta.aprovacao.em).toLocaleString("pt-BR")}.</p>}
              {proposta.status === "rejeitada" && proposta.rejeicao && <p className="erro">Rejeitada: {proposta.rejeicao.motivo}</p>}
            </article>
          );
        })}
        {temMaisPropostas && (
          <button type="button" disabled={carregandoMaisPropostas || salvando}
            onClick={() => void carregarMaisPropostas()}>
            {carregandoMaisPropostas ? "Carregando…" : "Carregar mais propostas"}
          </button>
        )}
      </section>
      {erro && <section className="cartao"><p className="erro">{erro}</p></section>}
      {mensagem && <section className="cartao"><p className="online">{mensagem}</p></section>}
      {carregando && <p className="meta">Carregando configuração e propostas…</p>}
    </div>
  );
}
