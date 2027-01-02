// Diretório e gestão de Órgãos Públicos (1.1.3, #411): leitura para a
// campanha; criação/edição exclusiva do Mestre, com sede em território
// da mesma campanha. Detalhe com cargos e histórico lazy; o servidor
// projeta/revalida e a UI nunca exibe JSON bruto nem ids internos.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  api,
  type AvaliacaoOrgao, type CivilEvento, type ConfiguracaoPolicialOrgao, type MembroOrgao, type OrgaoDetalhe, type OrgaoInput, type OrgaoResumo, type Territorio,
} from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";

const TIPOS_ORGAO: [string, string][] = [
  ["prefeitura", "Prefeitura"],
  ["policia", "Polícia"],
  ["justica", "Justiça"],
  ["saude", "Saúde"],
  ["educacao", "Educação"],
  ["banco", "Banco"],
  ["outro", "Outro"],
];

const ROTULO_ACAO: Record<string, string> = {
  "orgao.criar": "Órgão criado",
  "orgao.alterar": "Órgão alterado",
  "orgao.nomear": "Nomeação",
  "orgao.exonerar": "Exoneração",
  "orgao.sucessao": "Sucessão",
  "orgao.perder_sede": "Perdeu sede territorial",
};

function fmtData(ms: number | string) {
  return new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function rotuloTipo(tipo: string) {
  return TIPOS_ORGAO.find(([v]) => v === tipo)?.[1] ?? tipo;
}

interface Props {
  campaignId: string;
  souMestre: boolean;
}

export default function Orgaos({ campaignId, souMestre }: Props) {
  const [territorios, setTerritorios] = useState<Territorio[]>([]);
  const [orgaos, setOrgaos] = useState<OrgaoResumo[] | null>(null);
  const [orgaosCursor, setOrgaosCursor] = useState<string | null>(null);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState("");
  const [territoryId, setTerritoryId] = useState("");
  const [status, setStatus] = useState("");
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [detalheVersao, setDetalheVersao] = useState(0);
  const [formAberto, setFormAberto] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [formOrgao, setFormOrgao] = useState<OrgaoInput>({
    nome: "", tipo: "outro", sigla: "", territoryId: null,
  });
  const [salvando, setSalvando] = useState(false);
  const [erroForm, setErroForm] = useState<string | null>(null);
  // Latest-request-wins (Dono 7264205135): só a geração vigente pode
  // gravar estado — resposta antiga não sobrescreve lista/erro nem
  // escreve após unmount/troca de campanha.
  const geracao = useRef(0);
  const montado = useRef(true);
  // React StrictMode executa setup -> cleanup -> setup no desenvolvimento.
  // Reativar a guarda no setup evita descartar todas as respostas após esse ciclo.
  useEffect(() => {
    montado.current = true;
    return () => { montado.current = false; };
  }, []);

  const carregar = useCallback(async () => {
    const minha = ++geracao.current;
    const vigente = () => montado.current && geracao.current === minha;
    setErro(null);
    setOrgaosCursor(null);
    setCarregandoMais(false);
    try {
      const [t, o] = await Promise.all([
        api.territorios(campaignId),
        api.orgaos(campaignId, {
          q: busca.trim() || undefined,
          tipo: tipo || undefined,
          territoryId: territoryId || undefined,
          status: status || undefined,
          limite: 50,
        }),
      ]);
      if (!vigente()) return;
      setTerritorios(t.territorios);
      setOrgaos(o.orgaos);
      setOrgaosCursor(o.nextCursor ?? null);
    } catch (e) {
      if (vigente()) setErro(e instanceof Error ? e.message : "Erro ao carregar órgãos.");
    }
  }, [campaignId, busca, tipo, territoryId, status]);

  // debounce da busca textual — evita um GET por tecla
  const primeiro = useRef(true);
  useEffect(() => {
    if (primeiro.current) { primeiro.current = false; void carregar(); return; }
    const t = setTimeout(() => void carregar(), 300);
    return () => clearTimeout(t);
  }, [carregar]);

  const carregarMais = async () => {
    const cursor = orgaosCursor;
    if (!cursor || carregandoMais) return;
    const minha = geracao.current;
    const vigente = () => montado.current && geracao.current === minha;
    setCarregandoMais(true);
    try {
      const pagina = await api.orgaos(campaignId, {
        q: busca.trim() || undefined,
        tipo: tipo || undefined,
        territoryId: territoryId || undefined,
        status: status || undefined,
        limite: 50,
        cursor,
      });
      if (!vigente()) return;
      setOrgaos((atuais) => {
        const base = atuais ?? [];
        const ids = new Set(base.map((o) => o.id));
        return [...base, ...pagina.orgaos.filter((o) => !ids.has(o.id))];
      });
      setOrgaosCursor(pagina.nextCursor ?? null);
    } catch (e) {
      if (vigente()) setErro(e instanceof Error ? e.message : "Erro ao carregar mais órgãos.");
    } finally {
      if (vigente()) setCarregandoMais(false);
    }
  };

  // Trilha territorial (Dono 7264205135 item 1): cadeia parentId em
  // memória — sem chamada extra; guarda contra parent ausente e ciclo
  // defensivo; fallback para o nome terminal quando a cadeia quebra.
  const caminhoTerritorio = useCallback((id: string | null): string => {
    if (!id) return "—";
    const porId = new Map(territorios.map((t) => [t.id, t]));
    const partes: string[] = [];
    const visitados = new Set<string>();
    let cursor: Territorio | undefined = porId.get(id);
    while (cursor && !visitados.has(cursor.id)) {
      visitados.add(cursor.id);
      partes.unshift(cursor.nome);
      cursor = cursor.parentId ? porId.get(cursor.parentId) : undefined;
    }
    return partes.length ? partes.join(" › ") : porId.get(id)?.nome ?? "—";
  }, [territorios]);

  const orgaosFiltrados = orgaos ?? [];

  const abrirNovo = () => {
    setEditandoId(null);
    setFormOrgao({ nome: "", tipo: "outro", sigla: "", territoryId: null });
    setErroForm(null);
    setFormAberto(true);
  };

  const abrirEdicao = (orgao: OrgaoResumo) => {
    setEditandoId(orgao.id);
    setFormOrgao({
      nome: orgao.nome,
      tipo: orgao.tipo as OrgaoInput["tipo"],
      sigla: orgao.sigla ?? "",
      territoryId: orgao.territoryId,
    });
    setErroForm(null);
    setFormAberto(true);
  };

  const salvarOrgao = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (salvando) return;
    const nome = formOrgao.nome.trim();
    if (!nome) {
      setErroForm("Informe o nome do órgão.");
      return;
    }
    setSalvando(true);
    setErroForm(null);
    try {
      const dados: OrgaoInput = {
        nome,
        tipo: formOrgao.tipo,
        sigla: formOrgao.sigla?.trim() || null,
        territoryId: formOrgao.territoryId || null,
      };
      if (editandoId) {
        await api.atualizarOrgao(campaignId, editandoId, dados);
      } else {
        const criado = await api.criarOrgao(campaignId, dados);
        setSelecionado(criado.orgao.id);
      }
      const idAtual = editandoId;
      setFormAberto(false);
      setEditandoId(null);
      await carregar();
      if (idAtual) {
        setDetalheVersao((v) => v + 1);
        setSelecionado(idAtual);
      }
    } catch (e2) {
      setErroForm(e2 instanceof Error ? e2.message : "Não foi possível salvar o órgão.");
    } finally {
      setSalvando(false);
    }
  };

  return (
    <section className="cartao">
      <h2>Órgãos públicos</h2>
      <p className="meta">
        Diretório institucional da campanha — leitura para todos os participantes.
        {souMestre ? " Você vê a configuração completa (inclui dados internos)." : ""}
      </p>

      {souMestre && !formAberto && (
        <div className="linha">
          <button type="button" onClick={abrirNovo}>Novo órgão público</button>
        </div>
      )}

      {formAberto && souMestre && (
        <form className="formulario cartao" onSubmit={(e) => void salvarOrgao(e)}>
          <div className="linha-entre">
            <h3>{editandoId ? "Editar órgão público" : "Novo órgão público"}</h3>
          </div>
          <div className="grade-2">
            <label>
              Nome
              <input
                value={formOrgao.nome}
                onChange={(e) => setFormOrgao((v) => ({ ...v, nome: e.target.value }))}
                maxLength={200}
                required
                autoFocus
              />
            </label>
            <label>
              Tipo
              <select
                value={formOrgao.tipo}
                onChange={(e) => setFormOrgao((v) => ({ ...v, tipo: e.target.value as OrgaoInput["tipo"] }))}
              >
                {TIPOS_ORGAO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label>
              Sigla (opcional)
              <input
                value={formOrgao.sigla ?? ""}
                onChange={(e) => setFormOrgao((v) => ({ ...v, sigla: e.target.value }))}
                maxLength={20}
              />
            </label>
            <label>
              Sede territorial
              <select
                value={formOrgao.territoryId ?? ""}
                onChange={(e) => setFormOrgao((v) => ({ ...v, territoryId: e.target.value || null }))}
              >
                <option value="">Sem sede territorial</option>
                {territorios
                  .slice()
                  .sort((a, b) => caminhoTerritorio(a.id).localeCompare(caminhoTerritorio(b.id), "pt-BR"))
                  .map((t) => (
                    <option key={t.id} value={t.id}>{caminhoTerritorio(t.id)}</option>
                  ))}
              </select>
              <span className="meta">A sede é um vínculo com território existente; o órgão não vira um território.</span>
            </label>
          </div>
          {erroForm && <p className="erro" role="alert">{erroForm}</p>}
          <div className="linha">
            <button type="submit" disabled={salvando}>
              {salvando ? "Salvando…" : editandoId ? "Salvar alterações" : "Criar órgão"}
            </button>
            <button
              type="button"
              className="secundario"
              disabled={salvando}
              onClick={() => { setFormAberto(false); setErroForm(null); }}
            >Cancelar</button>
          </div>
        </form>
      )}

      <div className="linha filtros-lista">
        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome ou sigla…"
          aria-label="Buscar órgão por nome ou sigla"
        />
        <select value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Filtrar por tipo de órgão">
          <option value="">Todos os tipos</option>
          {TIPOS_ORGAO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select value={territoryId} onChange={(e) => setTerritoryId(e.target.value)} aria-label="Filtrar por território">
          <option value="">Todos os territórios</option>
          {territorios.map((t) => <option key={t.id} value={t.id}>{caminhoTerritorio(t.id)}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrar por status do órgão">
          <option value="">Todos os status</option>
          <option value="ativo">Ativos</option>
          <option value="extinto">Extintos</option>
        </select>
      </div>

      {erro && <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>}
      {!erro && orgaos === null && <EstadoCarregando>Carregando órgãos…</EstadoCarregando>}
      {!erro && orgaos !== null && orgaosFiltrados.length === 0 && (
        <EstadoVazio icone="vazio-busca">Nenhum órgão encontrado com esses filtros.</EstadoVazio>
      )}

      {!erro && orgaos !== null && orgaosFiltrados.length > 0 && (
        <ul className="lista-orgaos">
          {orgaosFiltrados.map((o) => (
            <li key={o.id}>
              <div className="linha-entre">
                <button
                  type="button"
                  className={`orgao-item ${selecionado === o.id ? "ativo" : ""}`}
                  aria-pressed={selecionado === o.id}
                  onClick={() => setSelecionado(selecionado === o.id ? null : o.id)}
                >
                  <strong>{o.nome}</strong>
                  {o.sigla && <span className="meta"> ({o.sigla})</span>}
                  <span className="meta"> · {rotuloTipo(o.tipo)} · {caminhoTerritorio(o.territoryId)}</span>
                  {o.status !== "ativo" && <span className="meta"> · {o.status}</span>}
                </button>
                {souMestre && !formAberto && (
                  <button type="button" className="mini secundario" onClick={() => abrirEdicao(o)}>
                    Editar
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!erro && orgaosCursor && (
        <button
          type="button"
          className="secundario"
          disabled={carregandoMais}
          onClick={() => void carregarMais()}
        >
          {carregandoMais ? "Carregando mais órgãos…" : "Carregar mais órgãos"}
        </button>
      )}

      {selecionado && (
        <DetalheOrgao
          key={`${selecionado}-${detalheVersao}`}
          campaignId={campaignId}
          orgaoId={selecionado}
          souMestre={souMestre}
          territorios={territorios}
          caminhoTerritorio={caminhoTerritorio}
          aoFechar={() => setSelecionado(null)}
        />
      )}
    </section>
  );
}



const DIAS_POLICIA: [number, string][] = [[0,"Dom"],[1,"Seg"],[2,"Ter"],[3,"Qua"],[4,"Qui"],[5,"Sex"],[6,"Sáb"]];
const MODOS_POLICIA: [string,string][] = [
  ["caminhada","A pé"],["bicicleta","Bicicleta"],["veiculo_proprio","Veículo próprio"],
  ["veiculo_compartilhado","Compartilhado"],["veiculo_alugado","Alugado"],
  ["app_transporte","Aplicativo"],["transporte_publico","Transporte público"],
];
function minutoRelogio(valor: string) {
  const [h,m] = valor.split(":").map(Number);
  return h * 60 + m;
}
function ConfiguracaoPolicial({ campaignId, orgaoId, territorios, membros }: {
  campaignId: string; orgaoId: string; territorios: Territorio[]; membros: MembroOrgao[];
}) {
  const [config, setConfig] = useState<ConfiguracaoPolicialOrgao | null>(null);
  const [mundoAgora, setMundoAgora] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Reusa a chave quando a mesma submissão é repetida após timeout/erro.
  const chaveEscala = useRef<{ payload: string; id: string } | null>(null);
  const [territorioId, setTerritorioId] = useState("");
  const [nome, setNome] = useState("Plantão");
  const [dias, setDias] = useState<number[]>([1,2,3,4,5]);
  const [inicio, setInicio] = useState("08:00");
  const [fim, setFim] = useState("16:00");
  const [escalados, setEscalados] = useState<string[]>([]);
  const [tipo, setTipo] = useState("assalto");
  const [missao, setMissao] = useState("resposta_inicial");
  const [cargos, setCargos] = useState("patrulheiro");
  const [veiculos, setVeiculos] = useState("");
  const [equipamentos, setEquipamentos] = useState("");
  const [modos, setModos] = useState<string[]>(["caminhada"]);
  const [prioridade, setPrioridade] = useState("50");
  const [tipoRecurso, setTipoRecurso] = useState<"veiculo"|"equipamento"|"inventario">("veiculo");
  const [idRecurso, setIdRecurso] = useState("");
  const [responsavel, setResponsavel] = useState("");
  const [membroExcecao, setMembroExcecao] = useState("");
  const [inicioAposDias, setInicioAposDias] = useState("0");
  const [duracaoHoras, setDuracaoHoras] = useState("8");
  const [tipoExcecao, setTipoExcecao] = useState<"afastamento"|"indisponivel">("afastamento");
  const [motivoExcecao, setMotivoExcecao] = useState("");
  // A API de escala/recursos aceita somente NPCs aprovados e vivos;
  // não ofereça personagens de jogadores como agentes selecionáveis.
  const ativos = membros.filter((m) => m.id && m.status === "ativo" && m.isNpc);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const [policia, relogio] = await Promise.all([
        api.orgaoPoliciaConfig(campaignId, orgaoId), api.obterRelogio(campaignId),
      ]);
      setConfig(policia);
      setMundoAgora(relogio.mundoAgora);
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao carregar configuração policial."); }
  }, [campaignId, orgaoId]);
  useEffect(() => { void carregar(); }, [carregar]);

  const executar = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setErro(null);
    try { await fn(); await carregar(); }
    catch (e) { setErro(e instanceof Error ? e.message : "Falha ao salvar."); }
    finally { setBusy(false); }
  };
  const csv = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);
  const toggleDia = (d: number) => setDias((old) => old.includes(d) ? old.filter((x) => x !== d) : [...old,d].sort());
  const toggleModo = (m: string) => setModos((old) => old.includes(m) ? old.filter((x) => x !== m) : [...old,m]);

  return <section className="cartao" aria-label="Configuração policial">
    <div className="linha-entre"><h4>Escalas, jurisdição e recursos policiais</h4>
      <button type="button" className="mini secundario" disabled={busy} onClick={() => void carregar()}>Atualizar</button>
    </div>
    <p className="meta">Plantões usam o relógio do mundo. A sede não concede jurisdição. Recursos precisam existir no patrimônio e estar associados ao órgão.</p>
    {erro && <div className="estado-feedback estado-erro" role="alert">
      <p>{erro}</p><button type="button" className="mini secundario" onClick={() => void carregar()}>Tentar novamente</button>
    </div>}
    {!config && !erro && <EstadoCarregando>Carregando configuração policial…</EstadoCarregando>}
    {config && <>
      <div className="grade-form">
        <form className="formulario" onSubmit={(e) => {
          e.preventDefault();
          void executar(() => api.orgaoPoliciaJurisdicaoAdicionar(campaignId,orgaoId,territorioId));
        }}>
          <strong>Jurisdição</strong>
          <label>Território<select value={territorioId} onChange={(e) => setTerritorioId(e.target.value)} required>
            <option value="">Selecione</option>{territorios.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
          </select></label>
          <button type="submit" disabled={busy || !territorioId}>Adicionar território</button>
          {config.jurisdicoes.map((j) => <div key={j.id} className="linha-entre">
            <span>{j.territorioNome} · {j.status}</span>
            <button type="button" className="mini secundario" disabled={busy}
              onClick={() => void executar(() => api.orgaoPoliciaJurisdicaoStatus(campaignId,orgaoId,j.id,j.status === "ativo" ? "revogado" : "ativo"))}>
              {j.status === "ativo" ? "Revogar" : "Reativar"}
            </button>
          </div>)}
        </form>
        <form className="formulario" onSubmit={(e) => {
          e.preventDefault();
          if (!escalados.length || !dias.length || minutoRelogio(inicio) === minutoRelogio(fim)) {
            setErro("Selecione dias, agentes e horários diferentes."); return;
          }
          const dadosEscala = {
            nome: nome.trim(),
            diasSemana: [...dias],
            inicioMinuto: minutoRelogio(inicio),
            fimMinuto: minutoRelogio(fim),
            orgMemberIds: [...escalados],
          };
          const payloadChave = JSON.stringify({
            ...dadosEscala,
            diasSemana: [...dadosEscala.diasSemana].sort((a, b) => a - b),
            orgMemberIds: [...dadosEscala.orgMemberIds].sort(),
          });
          const requestId = chaveEscala.current?.payload === payloadChave
            ? chaveEscala.current.id
            : crypto.randomUUID();
          chaveEscala.current = { payload: payloadChave, id: requestId };
          void executar(async () => {
            await api.orgaoPoliciaEscalaCriar(campaignId, orgaoId, { requestId, ...dadosEscala });
            if (chaveEscala.current?.id === requestId) chaveEscala.current = null;
          });
        }}>
          <strong>Novo plantão</strong>
          <label>Nome<input value={nome} onChange={(e) => setNome(e.target.value)} required maxLength={100}/></label>
          <div className="linha" role="group" aria-label="Dias do plantão">
            {DIAS_POLICIA.map(([d,l]) => <label key={d} className="checkbox">
              <input type="checkbox" checked={dias.includes(d)} onChange={() => toggleDia(d)}/>{l}
            </label>)}
          </div>
          <div className="grade-form">
            <label>Início<input type="time" value={inicio} onChange={(e) => setInicio(e.target.value)}/></label>
            <label>Fim<input type="time" value={fim} onChange={(e) => setFim(e.target.value)}/></label>
          </div>
          <label>Agentes escalados<select multiple size={Math.min(5,Math.max(2,ativos.length))} value={escalados}
            onChange={(e) => setEscalados(Array.from(e.currentTarget.selectedOptions,(o) => o.value))}>
            {ativos.map((m) => <option key={m.id} value={m.id}>{m.nome} — {m.cargo}</option>)}
          </select></label>
          <button type="submit" disabled={busy || !ativos.length}>Criar plantão</button>
        </form>
      </div>

      <div className="lista-eventos">
        <strong>Plantões cadastrados</strong>
        {config.escalas.length === 0 && <p className="meta">Nenhum plantão.</p>}
        {config.escalas.map((x) => <div key={x.id} className="linha-entre">
          <span>{x.nome} · {x.diasSemana.map((d) => DIAS_POLICIA.find(([n]) => n===d)?.[1] ?? d).join(", ")}
            {" "}· {String(Math.floor(x.inicioMinuto/60)).padStart(2,"0")}:{String(x.inicioMinuto%60).padStart(2,"0")}
            {"–"}{String(Math.floor(x.fimMinuto/60)).padStart(2,"0")}:{String(x.fimMinuto%60).padStart(2,"0")}
            {" "}· {x.membros.map((m) => m.nome).join(", ")} · {x.status}</span>
          <button type="button" className="mini secundario" disabled={busy || x.status==="arquivado"}
            onClick={() => void executar(() => api.orgaoPoliciaEscalaStatus(campaignId,orgaoId,x.id,x.status==="ativo" ? "pausado" : "ativo"))}>
            {x.status==="ativo" ? "Pausar" : "Ativar"}
          </button>
        </div>)}
      </div>

      <form className="formulario" onSubmit={(e) => {
        e.preventDefault();
        void executar(() => api.orgaoPoliciaRegraSalvar(campaignId,orgaoId,{
          occurrenceType:tipo, mission:missao.trim(), requiredCargos:csv(cargos),
          requiredVehicleKinds:csv(veiculos), requiredEquipmentKinds:csv(equipamentos),
          allowedTransportModes:modos, priorityBase:Number(prioridade),
        }));
      }}>
        <strong>Regra por ocorrência e missão</strong>
        <div className="grade-form">
          <label>Ocorrência<select value={tipo} onChange={(e) => setTipo(e.target.value)}>
            {["roubo","assalto","vandalismo","perturbacao","medica","incendio","seguranca","desastre"].map((v) => <option key={v} value={v}>{v}</option>)}
          </select></label>
          <label>Missão<input value={missao} onChange={(e) => setMissao(e.target.value)} required maxLength={80}/></label>
          <label>Cargos obrigatórios, separados por vírgula<input value={cargos} onChange={(e) => setCargos(e.target.value)} required/></label>
          <label>Tipos de veículo<input value={veiculos} onChange={(e) => setVeiculos(e.target.value)} placeholder="carro, moto"/></label>
          <label>Tipos de equipamento<input value={equipamentos} onChange={(e) => setEquipamentos(e.target.value)} placeholder="radio, kit_pericia"/></label>
          <label>Prioridade base<input type="number" min={1} max={100} value={prioridade} onChange={(e) => setPrioridade(e.target.value)}/></label>
        </div>
        <div className="linha" role="group" aria-label="Transportes permitidos">
          {MODOS_POLICIA.map(([m,l]) => <label key={m} className="checkbox">
            <input type="checkbox" checked={modos.includes(m)} onChange={() => toggleModo(m)}/>{l}
          </label>)}
        </div>
        <button type="submit" disabled={busy || !modos.length}>Salvar regra</button>
      </form>
      <div className="lista-eventos">
        <strong>Regras configuradas</strong>
        {config.regras.length === 0 && <p className="meta">Nenhuma regra por ocorrência/missão.</p>}
        {config.regras.map((r) => <div key={r.id} className="linha-entre">
          <p>
            {r.occurrenceType} / {r.mission} · prioridade {r.priorityBase} · cargos: {r.requiredCargos.join(", ")}
            {" "}· veículos: {r.requiredVehicleKinds.join(", ") || "não exigidos"}
            {" "}· equipamentos: {r.requiredEquipmentKinds.join(", ") || "não exigidos"}
            {" "}· transportes: {r.allowedTransportModes.join(", ")} · {r.status}
          </p>
          <button type="button" className="mini secundario" disabled={busy}
            onClick={() => void executar(() => api.orgaoPoliciaRegraStatus(
              campaignId, orgaoId, r.id, r.status === "ativo" ? "desativado" : "ativo",
            ))}>
            {r.status === "ativo" ? "Desativar regra" : "Reativar regra"}
          </button>
        </div>)}
      </div>
      <form className="formulario" onSubmit={(e) => {
        e.preventDefault();
        void executar(async () => {
          await api.orgaoPoliciaRecursoAssociar(campaignId,orgaoId,{
            resourceType:tipoRecurso,resourceId:idRecurso.trim(),assignedOrgMemberId:responsavel || null,
          });
          setIdRecurso("");
        });
      }}>
        <strong>Associar ativo existente</strong>
        <div className="grade-form">
          <label>Tipo<select value={tipoRecurso} onChange={(e) => setTipoRecurso(e.target.value as typeof tipoRecurso)}>
            <option value="veiculo">Veículo</option><option value="equipamento">Equipamento</option><option value="inventario">Inventário</option>
          </select></label>
          <label>ID do ativo<input value={idRecurso} onChange={(e) => setIdRecurso(e.target.value)} required maxLength={200}/></label>
          <label>{tipoRecurso === "veiculo" ? "Agente responsável (opcional)" : "Agente titular (obrigatório)"}
            <select value={responsavel} required={tipoRecurso !== "veiculo"} onChange={(e) => setResponsavel(e.target.value)}>
              <option value="">{tipoRecurso === "veiculo" ? "Sem responsável" : "Selecione o agente titular"}</option>
              {ativos.map((m) => <option key={m.id} value={m.id}>{m.nome} — {m.cargo}</option>)}
            </select>
          </label>
        </div>
        <p className="meta">
          {tipoRecurso === "veiculo"
            ? "Viatura sem agente designado permanece cadastrada, mas não entra na seleção do despacho automático."
            : "Equipamentos e itens de inventário pertencem a um personagem e precisam ser associados ao agente titular."}
        </p>
        <button type="submit" disabled={busy || !idRecurso.trim() || (tipoRecurso !== "veiculo" && !responsavel)}>
          Associar recurso
        </button>
      </form>
      <div className="lista-eventos">
        <strong>Recursos associados</strong>
        {config.recursos.length===0 && <p className="meta">Nenhum ativo associado.</p>}
        {config.recursos.map((r) => <div key={r.id} className="linha-entre">
          <span>{r.resourceType} · {r.resourceId} · {r.status}</span>
          <select aria-label={"Disponibilidade do recurso " + r.resourceId} value={r.status} disabled={busy}
            onChange={(e) => void executar(() => api.orgaoPoliciaRecursoStatus(campaignId,orgaoId,r.id,e.target.value as "disponivel"|"indisponivel"|"arquivado"))}>
            <option value="disponivel">Disponível</option><option value="indisponivel">Indisponível</option><option value="arquivado">Arquivado</option>
          </select>
        </div>)}
      </div>
      <form className="formulario" onSubmit={(e) => {
        e.preventDefault();
        const diasDepois = Number(inicioAposDias);
        const horasDuracao = Number(duracaoHoras);
        if (mundoAgora === null || !Number.isFinite(diasDepois) || diasDepois < 0
          || !Number.isFinite(horasDuracao) || horasDuracao <= 0 || !membroExcecao) {
          setErro("Defina agente, início e duração válidos."); return;
        }
        const inicioMundoMs = mundoAgora + diasDepois * 24 * 60 * 60 * 1000;
        const fimMundoMs = inicioMundoMs + horasDuracao * 60 * 60 * 1000;
        void executar(async () => {
          await api.orgaoPoliciaAfastamentoCriar(campaignId,orgaoId,{
            orgMemberId:membroExcecao,inicioMundoMs,fimMundoMs,tipo:tipoExcecao,motivo:motivoExcecao.trim() || undefined,
          });
          // Não descarte o motivo antes de a API confirmar a gravação.
          setMotivoExcecao("");
        });
      }}>
        <strong>Registrar afastamento ou indisponibilidade</strong>
        <div className="grade-form">
          <label>Agente<select value={membroExcecao} onChange={(e) => setMembroExcecao(e.target.value)} required>
            <option value="">Selecione</option>{ativos.map((m) => <option key={m.id} value={m.id}>{m.nome} — {m.cargo}</option>)}
          </select></label>
          <label>Tipo<select value={tipoExcecao} onChange={(e) => setTipoExcecao(e.target.value as typeof tipoExcecao)}>
            <option value="afastamento">Afastamento</option><option value="indisponivel">Indisponível</option>
          </select></label>
          <label>Começa após (dias do mundo)<input type="number" min={0} max={3650} value={inicioAposDias} onChange={(e) => setInicioAposDias(e.target.value)} required/></label>
          <label>Duração (horas do mundo)<input type="number" min={0.1} max={24*3650} step="0.1" value={duracaoHoras} onChange={(e) => setDuracaoHoras(e.target.value)} required/></label>
          <label>Motivo (opcional)<input value={motivoExcecao} onChange={(e) => setMotivoExcecao(e.target.value)} maxLength={500}/></label>
        </div>
        <p className="meta">{mundoAgora === null ? "Relógio do mundo indisponível." : "Início de referência do relógio: " + mundoAgora + " ms."} A regra congela com o mundo pausado.</p>
        <button type="submit" disabled={busy || mundoAgora === null || !membroExcecao}>Registrar exceção</button>
      </form>
      <div className="lista-eventos">
        <strong>Exceções de plantão ativas</strong>
        {config.excecoes.length===0 && <p className="meta">Nenhuma exceção ativa.</p>}
        {config.excecoes.map((x) => <div key={x.id} className="linha-entre">
          <span>{ativos.find((m) => m.id===x.orgMemberId)?.nome ?? x.orgMemberId}
            {" "}· {x.tipo} · {x.inicioMundoMs}–{x.fimMundoMs} · {x.motivo ?? "sem motivo"}</span>
          <button type="button" className="mini secundario" disabled={busy}
            onClick={() => void executar(() => api.orgaoPoliciaAfastamentoCancelar(campaignId,orgaoId,x.id))}>Cancelar</button>
        </div>)}
      </div>
    </>}
  </section>;
}

function DetalheOrgao({ campaignId, orgaoId, souMestre, territorios, caminhoTerritorio, aoFechar }: {
  campaignId: string;
  orgaoId: string;
  souMestre: boolean;
  territorios: Territorio[];
  caminhoTerritorio: (id: string | null) => string;
  aoFechar: () => void;
}) {
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState<OrgaoDetalhe | null>(null);
  const [historicoAberto, setHistoricoAberto] = useState(false);
  const [eventos, setEventos] = useState<CivilEvento[] | null>(null);
  const [eventosCursor, setEventosCursor] = useState<string | null>(null);
  const [carregandoMaisEventos, setCarregandoMaisEventos] = useState(false);
  const eventosGeracaoRef = useRef(0);
  const eventosCarregandoRef = useRef(false);
  const eventosMaisCarregandoRef = useRef(false);
  const [eventosErro, setEventosErro] = useState<string | null>(null);
  // Ocupantes paginados (keyset — #411): o detalhe traz a 1ª página;
  // "Carregar mais" acumula as seguintes sem materializar o quadro todo.
  const [extras, setExtras] = useState<MembroOrgao[]>([]);
  const [cursorProx, setCursorProx] = useState<string | null>(null);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [erroMais, setErroMais] = useState<string | null>(null);
  // F5b-A: ações de carreira por membro (só mestre) — avaliar/progredir
  // inline; avaliações anteriores lazy por membro expandido.
  const [acaoMembro, setAcaoMembro] = useState<{ id: string; tipo: "avaliar" | "progredir" } | null>(null);
  const [formAvaliacao, setFormAvaliacao] = useState({ periodo: "", resultado: "adequada" as AvaliacaoOrgao["resultado"], justificativa: "" });
  const [formProgressao, setFormProgressao] = useState({ novoCargo: "", justificativa: "" });
  const [salvandoAcao, setSalvandoAcao] = useState(false);
  const [erroAcao, setErroAcao] = useState<string | null>(null);
  const [avAberto, setAvAberto] = useState<string | null>(null);
  const [avList, setAvList] = useState<AvaliacaoOrgao[] | null>(null);
  const [avErro, setAvErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const d = await api.orgaoDetalhe(campaignId, orgaoId);
      setDetalhe(d);
      setExtras([]);
      setCursorProx(d.membrosCursor ?? null);
      setErroMais(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar órgão.");
    } finally {
      setCarregando(false);
    }
  }, [campaignId, orgaoId]);

  useEffect(() => { void carregar(); }, [carregar]);

  useEffect(() => {
    eventosGeracaoRef.current += 1;
    eventosCarregandoRef.current = false;
    eventosMaisCarregandoRef.current = false;
    setEventos(null);
    setEventosCursor(null);
    setCarregandoMaisEventos(false);
    setEventosErro(null);
  }, [campaignId, orgaoId]);

  const carregarEventos = useCallback(async () => {
    if (eventosCarregandoRef.current) return;
    const geracao = ++eventosGeracaoRef.current;
    eventosCarregandoRef.current = true;
    setEventos(null);
    setEventosCursor(null);
    setCarregandoMaisEventos(false);
    setEventosErro(null);
    try {
      const r = await api.civilEventos(campaignId, { organId: orgaoId, limite: 50 });
      if (geracao !== eventosGeracaoRef.current) return;
      setEventos(r.eventos);
      setEventosCursor(r.proximoCursor ?? null);
    } catch (e) {
      if (geracao === eventosGeracaoRef.current) {
        setEventosErro(e instanceof Error ? e.message : "Falha ao carregar histórico.");
      }
    } finally {
      if (geracao === eventosGeracaoRef.current) eventosCarregandoRef.current = false;
    }
  }, [campaignId, orgaoId]);

  const carregarMaisEventos = async () => {
    const cursor = eventosCursor;
    if (!cursor || carregandoMaisEventos || eventosMaisCarregandoRef.current) return;
    const geracao = eventosGeracaoRef.current;
    eventosMaisCarregandoRef.current = true;
    setCarregandoMaisEventos(true);
    setEventosErro(null);
    try {
      const r = await api.civilEventos(campaignId, { organId: orgaoId, limite: 50, cursor });
      if (geracao !== eventosGeracaoRef.current) return;
      setEventos((atuais) => {
        const base = atuais ?? [];
        const ids = new Set(base.map((evento) => evento.id));
        return [...base, ...r.eventos.filter((evento) => !ids.has(evento.id))];
      });
      setEventosCursor(r.proximoCursor ?? null);
    } catch (e) {
      if (geracao === eventosGeracaoRef.current) {
        setEventosErro(e instanceof Error ? e.message : "Falha ao carregar mais eventos.");
      }
    } finally {
      if (geracao === eventosGeracaoRef.current) {
        eventosMaisCarregandoRef.current = false;
        setCarregandoMaisEventos(false);
      }
    }
  };

  useEffect(() => {
    if (historicoAberto && eventos === null && !eventosErro) void carregarEventos();
  }, [historicoAberto, eventos, eventosErro, carregarEventos]);

  const carregarMais = useCallback(async () => {
    if (!cursorProx || carregandoMais) return;
    setCarregandoMais(true);
    setErroMais(null);
    try {
      const r = await api.orgaoMembros(campaignId, orgaoId, { cursor: cursorProx });
      setExtras((prev) => [...prev, ...r.membros]);
      setCursorProx(r.nextCursor);
    } catch (e) {
      setErroMais(e instanceof Error ? e.message : "Falha ao carregar mais ocupantes.");
    } finally {
      setCarregandoMais(false);
    }
  }, [campaignId, orgaoId, cursorProx, carregandoMais]);

  const alternarAvaliacoes = async (memberId: string) => {
    if (avAberto === memberId) { setAvAberto(null); return; }
    setAvAberto(memberId); setAvList(null); setAvErro(null);
    try {
      const r = await api.orgaoMembroAvaliacoes(campaignId, memberId);
      setAvList(r.avaliacoes);
    } catch (e) {
      setAvErro(e instanceof Error ? e.message : "Falha ao carregar avaliações.");
    }
  };

  const salvarAcao = async (memberId: string) => {
    setSalvandoAcao(true); setErroAcao(null);
    try {
      if (acaoMembro?.tipo === "avaliar") {
        await api.orgaoMembroAvaliar(campaignId, memberId, formAvaliacao);
      } else {
        await api.orgaoMembroProgredir(campaignId, memberId, formProgressao);
      }
      setAcaoMembro(null);
      setFormAvaliacao({ periodo: "", resultado: "adequada", justificativa: "" });
      setFormProgressao({ novoCargo: "", justificativa: "" });
      await carregar();
      if (avAberto === memberId) {
        const r = await api.orgaoMembroAvaliacoes(campaignId, memberId);
        setAvList(r.avaliacoes);
      }
    } catch (e) {
      setErroAcao(e instanceof Error ? e.message : "Falha ao registrar.");
    } finally {
      setSalvandoAcao(false);
    }
  };

  return (
    <section className="cartao cartao-detalhe-orgao" aria-label="Detalhe do órgão">
      <div className="linha-entre">
        <h3>{detalhe?.orgao.nome ?? "Órgão"}</h3>
        <button type="button" className="secundario" onClick={aoFechar}>Fechar</button>
      </div>

      {carregando && <EstadoCarregando>Carregando detalhe…</EstadoCarregando>}
      {erro && <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>}

      {!carregando && !erro && detalhe && (
        <>
          <dl className="grade-detalhe">
            {detalhe.orgao.sigla && <><dt>Sigla</dt><dd>{detalhe.orgao.sigla}</dd></>}
            <dt>Tipo</dt><dd>{rotuloTipo(detalhe.orgao.tipo)}</dd>
            <dt>Território</dt><dd>{caminhoTerritorio(detalhe.orgao.territoryId)}</dd>
            <dt>Status</dt><dd>{detalhe.orgao.status}</dd>
          </dl>

          {souMestre && detalhe.orgao.tipo === "policia" && (
            <ConfiguracaoPolicial campaignId={campaignId} orgaoId={orgaoId}
              territorios={territorios} membros={[...detalhe.membros, ...extras]} />
          )}
          <h4>Cargos ocupados</h4>
          {[...detalhe.membros, ...extras].length === 0 ? (
            <EstadoVazio icone="vazio-lista">Nenhum ocupante ativo.</EstadoVazio>
          ) : (
            <>
            <table className="tabela tabela-responsiva">
              <thead>
                <tr><th>Cargo</th><th>Ocupante</th><th>Início</th>{souMestre && <th>Ações</th>}</tr>
              </thead>
              <tbody>
                {[...detalhe.membros, ...extras].map((m: MembroOrgao, idx: number) => (
                  // characterId pode não existir na projeção pública —
                  // a chave é local/estável, sem expor UUID interno.
                  <tr key={`${idx}-${m.cargo}-${m.nome}-${String(m.inicio)}`}>
                    <td>{m.cargo}</td>
                    <td>
                      {m.nome}
                      {m.isNpc && <span className="meta"> (NPC)</span>}
                    </td>
                    <td>{fmtData(m.inicio)}</td>
                    {souMestre && m.id && (
                      <td className="linha">
                        <button type="button" className="mini secundario" onClick={() => { setAcaoMembro({ id: m.id!, tipo: "avaliar" }); setErroAcao(null); }}>
                          Avaliar
                        </button>
                        <button type="button" className="mini secundario" onClick={() => { setAcaoMembro({ id: m.id!, tipo: "progredir" }); setErroAcao(null); }}>
                          Progredir
                        </button>
                        <button type="button" className="mini secundario" aria-expanded={avAberto === m.id} onClick={() => void alternarAvaliacoes(m.id!)}>
                          {avAberto === m.id ? "Ocultar avaliações" : "Avaliações"}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {acaoMembro && souMestre && (
              <div className="cartao cartao-acao-membro" role="group" aria-label={acaoMembro.tipo === "avaliar" ? "Registrar avaliação" : "Progredir cargo"}>
                {acaoMembro.tipo === "avaliar" ? (
                  <form className="formulario" onSubmit={(e) => { e.preventDefault(); void salvarAcao(acaoMembro.id); }}>
                    <label>Período<input value={formAvaliacao.periodo} onChange={(e) => setFormAvaliacao({ ...formAvaliacao, periodo: e.target.value })} required maxLength={60} placeholder="Ex.: 2026-T2" /></label>
                    <label>Resultado
                      <select value={formAvaliacao.resultado} onChange={(e) => setFormAvaliacao({ ...formAvaliacao, resultado: e.target.value as AvaliacaoOrgao["resultado"] })}>
                        <option value="insuficiente">Insuficiente</option>
                        <option value="adequada">Adequada</option>
                        <option value="destaque">Destaque</option>
                      </select>
                    </label>
                    <label>Justificativa<textarea value={formAvaliacao.justificativa} onChange={(e) => setFormAvaliacao({ ...formAvaliacao, justificativa: e.target.value })} required minLength={10} maxLength={2000} rows={2} /></label>
                    <div className="linha">
                      <button type="submit" disabled={salvandoAcao}>{salvandoAcao ? "Registrando…" : "Registrar avaliação"}</button>
                      <button type="button" className="secundario" onClick={() => setAcaoMembro(null)}>Cancelar</button>
                    </div>
                  </form>
                ) : (
                  <form className="formulario" onSubmit={(e) => { e.preventDefault(); void salvarAcao(acaoMembro.id); }}>
                    <label>Novo cargo<input value={formProgressao.novoCargo} onChange={(e) => setFormProgressao({ ...formProgressao, novoCargo: e.target.value })} required maxLength={80} /></label>
                    <label>Justificativa<textarea value={formProgressao.justificativa} onChange={(e) => setFormProgressao({ ...formProgressao, justificativa: e.target.value })} required minLength={10} maxLength={2000} rows={2} /></label>
                    <div className="linha">
                      <button type="submit" disabled={salvandoAcao}>{salvandoAcao ? "Promovendo…" : "Promover"}</button>
                      <button type="button" className="secundario" onClick={() => setAcaoMembro(null)}>Cancelar</button>
                    </div>
                  </form>
                )}
                {erroAcao && <p className="erro" role="alert">{erroAcao}</p>}
              </div>
            )}
            {avAberto && souMestre && (
              <div className="cartao" aria-label="Avaliações do membro">
                {avErro && <EstadoErro aoTentarNovamente={() => void alternarAvaliacoes(avAberto)}>{avErro}</EstadoErro>}
                {!avErro && avList === null && <EstadoCarregando>Carregando avaliações…</EstadoCarregando>}
                {!avErro && avList !== null && avList.length === 0 && <p className="meta">Nenhuma avaliação registrada.</p>}
                {!avErro && avList !== null && avList.length > 0 && (
                  <ul className="lista-eventos">
                    {avList.map((a) => (
                      <li key={a.id}>
                        <span className="meta">{fmtData(a.avaliadoEm)}</span>{" "}
                        {a.periodo} — {a.resultado} — {a.justificativa}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {cursorProx && (
              <button type="button" className="secundario" disabled={carregandoMais} onClick={() => void carregarMais()}>
                {carregandoMais ? "Carregando…" : "Carregar mais ocupantes"}
              </button>
            )}
            {erroMais && <p className="erro">{erroMais}</p>}
            </>
          )}

          {detalhe.podeVerHistorico && (
            <div>
              <button
                type="button"
                className="secundario"
                aria-expanded={historicoAberto}
                onClick={() => setHistoricoAberto((v) => !v)}
              >
                {historicoAberto ? "Ocultar histórico" : "Ver histórico"}
              </button>
              {historicoAberto && (
                <div>
                  {eventosErro && <EstadoErro aoTentarNovamente={() => void carregarEventos()}>{eventosErro}</EstadoErro>}
                  {!eventosErro && eventos === null && <EstadoCarregando>Carregando histórico…</EstadoCarregando>}
                  {eventos !== null && eventos.length === 0 && (
                    <EstadoVazio icone="vazio-lista">Nenhum evento registrado.</EstadoVazio>
                  )}
                  {eventos !== null && eventos.length > 0 && (
                    <ul className="lista-eventos">
                      {eventos.map((ev) => (
                        <li key={ev.id}>
                          <span className="meta">{fmtData(ev.createdAt)}</span>{" "}
                          {ROTULO_ACAO[ev.acao] ?? ev.acao}
                        </li>
                      ))}
                    </ul>
                  )}
                  {eventos !== null && eventosCursor && (
                    <button
                      type="button"
                      className="secundario"
                      disabled={carregandoMaisEventos}
                      onClick={() => void carregarMaisEventos()}
                    >
                      {carregandoMaisEventos ? "Carregando mais eventos…" : "Carregar mais eventos"}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
