// Instituições e instalações (v1.1.4, COMUNIDADE-2 / contrato-mãe #623).
// Leitura pública para membros ativos; cadastro e gestão exclusivos do
// Mestre, com projeção calculada no servidor. A UI nunca inventa capacidade,
// acessibilidade, horários, prédio ou coordenada — campos sem informação
// ficam explicitamente desconhecidos.
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  api,
  DIAS_SEMANA_INSTITUICAO,
  ESTADOS_OPERACIONAIS_INSTITUICAO,
  TIPOS_INSTITUICAO,
  type AcessibilidadeInstituicao,
  type DiaSemanaInstituicao,
  type EmpresaResumo,
  type EstadoOperacionalInstituicao,
  type HorarioInstituicao,
  type InstalacaoCampanha,
  type InstalacaoInput,
  type InstituicaoCampanha,
  type InstituicaoInput,
  type LugarCampanha,
  type OrgaoResumo,
  type PersonagemResumo,
  type TipoInstituicao,
  type Territorio,
} from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";

const ROTULO_TIPO: Record<string, string> = {
  escola: "Escola",
  universidade: "Universidade",
  biblioteca: "Biblioteca",
  centro_cultural: "Centro cultural",
  museu: "Museu",
  cinema: "Cinema",
  teatro: "Teatro",
  casa_espetaculo: "Casa de espetáculo",
  estadio: "Estádio",
  academia: "Academia",
  clube: "Clube",
  associacao: "Associação",
  praca: "Praça",
  parque: "Parque",
  outro: "Outro",
};

const ROTULO_ESTADO: Record<string, string> = {
  ativa: "Ativa",
  inativa: "Inativa",
  em_manutencao: "Em manutenção",
  suspensa: "Suspensa",
  fechada: "Fechada",
  interditada: "Interditada",
};

const ROTULO_DIA: Record<DiaSemanaInstituicao, string> = {
  domingo: "Domingo",
  segunda: "Segunda-feira",
  terca: "Terça-feira",
  quarta: "Quarta-feira",
  quinta: "Quinta-feira",
  sexta: "Sexta-feira",
  sabado: "Sábado",
};

const CAMPOS_ACESSIBILIDADE = [
  ["rampa", "Rampa"],
  ["elevador", "Elevador"],
  ["banheiroAcessivel", "Banheiro acessível"],
  ["pisoTatil", "Piso tátil"],
  ["libras", "Libras"],
  ["braile", "Braile"],
  ["audioDescricao", "Audiodescrição"],
  ["leitorTela", "Leitor de tela"],
] as const;

type AcessKey = (typeof CAMPOS_ACESSIBILIDADE)[number][0];
type Tri = "" | "sim" | "nao";
type AcessForm = Record<AcessKey, Tri> & { observacoes: string };

interface HorarioForm {
  diaSemana: DiaSemanaInstituicao;
  abre: string;
  fecha: string;
  observacao: string;
}

interface Refs {
  territorios: Territorio[];
  lugares: LugarCampanha[];
  empresas: EmpresaResumo[];
  orgaos: OrgaoResumo[];
  personagens: PersonagemResumo[];
}

interface Props {
  campaignId: string;
  souMestre: boolean;
}

type ResultadoPagina<T> = {
  itens: T[];
  nextCursor?: string | null;
};

/** Consome todas as páginas de uma referência sem truncar listas grandes. */
async function carregarTodasAsPaginas<T>(
  carregarPagina: (cursor?: string) => Promise<ResultadoPagina<T>>,
): Promise<T[]> {
  const itens: T[] = [];
  const cursoresVisitados = new Set<string>();
  let cursor: string | undefined;
  while (true) {
    const pagina = await carregarPagina(cursor);
    itens.push(...pagina.itens);
    const proximo = pagina.nextCursor ?? null;
    if (!proximo) return itens;
    if (proximo === cursor || cursoresVisitados.has(proximo)) {
      throw new Error("A paginação de referências não avançou o cursor.");
    }
    cursoresVisitados.add(proximo);
    cursor = proximo;
  }
}

function erroMensagem(e: unknown, padrao: string): string {
  return e instanceof Error && e.message ? e.message : padrao;
}

function textoOuPadrao(v: string | null | undefined): string {
  return v && v.trim() ? v : "Não informado";
}

function acessFormDe(a?: AcessibilidadeInstituicao | null): AcessForm {
  const form = { observacoes: a?.observacoes ?? "" } as AcessForm;
  for (const [k] of CAMPOS_ACESSIBILIDADE) {
    const v = a?.[k];
    form[k] = v === true ? "sim" : v === false ? "nao" : "";
  }
  return form;
}

function acessInputDe(f: AcessForm): AcessibilidadeInstituicao | null {
  const out: Record<string, boolean | string> = {};
  for (const [k] of CAMPOS_ACESSIBILIDADE) {
    if (f[k] === "sim") out[k] = true;
    else if (f[k] === "nao") out[k] = false;
  }
  const obs = f.observacoes.trim();
  if (obs) out.observacoes = obs;
  return Object.keys(out).length > 0 ? out as AcessibilidadeInstituicao : null;
}

function resumirAcessibilidade(a?: AcessibilidadeInstituicao | null): string {
  if (!a) return "Não informado";
  const partes: string[] = [];
  for (const [k, rotulo] of CAMPOS_ACESSIBILIDADE) {
    const v = a[k];
    if (v === true) partes.push(`${rotulo}: sim`);
    else if (v === false) partes.push(`${rotulo}: não`);
  }
  if (a.observacoes) partes.push(a.observacoes);
  return partes.length ? partes.join(" · ") : "Não informado";
}

function horariosFormDe(h?: HorarioInstituicao[] | null): HorarioForm[] {
  return (h ?? []).map((x) => ({
    diaSemana: x.diaSemana,
    abre: x.abre,
    fecha: x.fecha,
    observacao: x.observacao ?? "",
  }));
}

function horariosInputDe(rows: HorarioForm[]): HorarioInstituicao[] | null {
  if (!rows.length) return null;
  return rows.map((r) => ({
    diaSemana: r.diaSemana,
    abre: r.abre.trim(),
    fecha: r.fecha.trim(),
    ...(r.observacao.trim() ? { observacao: r.observacao.trim() } : {}),
  }));
}

function validarHorariosForm(rows: HorarioForm[]): string | null {
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].abre.trim() || !rows[i].fecha.trim()) {
      return `Informe abertura e fechamento na janela de horário ${i + 1}.`;
    }
  }
  return null;
}

function resumirHorarios(h?: HorarioInstituicao[] | null): string {
  if (!h || h.length === 0) return "Não informado";
  return h.map((x) => `${ROTULO_DIA[x.diaSemana]}: ${x.abre}–${x.fecha}${x.observacao ? ` (${x.observacao})` : ""}`).join(" · ");
}

function nomeTerritorio(refs: Refs, id: string | null | undefined): string {
  if (!id) return "Não informado";
  return refs.territorios.find((t) => t.id === id)?.nome ?? "Território não listado";
}

function nomeLugar(refs: Refs, id: string | null | undefined): string {
  if (!id) return "Não informado";
  return refs.lugares.find((l) => l.id === id)?.nome ?? "Lugar referenciado";
}

function nomeMantenedora(inst: InstituicaoCampanha, refs: Refs): string {
  if (inst.mantenedoraNome && inst.mantenedoraNome.trim()) return inst.mantenedoraNome;
  if (inst.mantenedoraCompanyId) {
    return refs.empresas.find((e) => e.id === inst.mantenedoraCompanyId)?.name ?? "Empresa não listada";
  }
  if (inst.mantenedoraOrganId) {
    return refs.orgaos.find((o) => o.id === inst.mantenedoraOrganId)?.nome ?? "Órgão não listado";
  }
  return "Não informado";
}

function nomeResponsavel(inst: InstituicaoCampanha, refs: Refs): string {
  if (inst.responsavelNome && inst.responsavelNome.trim()) return inst.responsavelNome;
  if (inst.responsavelCharacterId) {
    return refs.personagens.find((p) => p.id === inst.responsavelCharacterId)?.name ?? "Personagem não listado";
  }
  return "Não informado";
}

function tipoValido(v: string | undefined): TipoInstituicao {
  return TIPOS_INSTITUICAO.includes(v as TipoInstituicao) ? (v as TipoInstituicao) : "outro";
}

function estadoValido(v: string | undefined): EstadoOperacionalInstituicao {
  return ESTADOS_OPERACIONAIS_INSTITUICAO.includes(v as EstadoOperacionalInstituicao)
    ? (v as EstadoOperacionalInstituicao)
    : "ativa";
}

function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (<><dt>{rotulo}</dt><dd>{children}</dd></>);
}

export default function Instituicoes({ campaignId, souMestre }: Props) {
  const [refs, setRefs] = useState<Refs>({
    territorios: [], lugares: [], empresas: [], orgaos: [], personagens: [],
  });
  const [busca, setBusca] = useState("");
  const [buscaAplicada, setBuscaAplicada] = useState("");
  const [tipoFiltro, setTipoFiltro] = useState("");
  const [estadoFiltro, setEstadoFiltro] = useState("");
  const [territorioFiltro, setTerritorioFiltro] = useState("");
  const [mostrarArquivadas, setMostrarArquivadas] = useState(false);
  const [instituicoes, setInstituicoes] = useState<InstituicaoCampanha[] | null>(null);
  const [total, setTotal] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [formAberto, setFormAberto] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const geracao = useRef(0);
  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    return () => { montado.current = false; };
  }, []);

  useEffect(() => {
    let ativo = true;
    const base: Promise<[Territorio[], LugarCampanha[]]> = Promise.all([
      api.territorios(campaignId).then((r) => r.territorios).catch(() => [] as Territorio[]),
      carregarTodasAsPaginas(async (cursor) => {
        const pagina = await api.lugares(campaignId, { limite: 200, cursor });
        return { itens: pagina.lugares, nextCursor: pagina.nextCursor };
      }).catch(() => [] as LugarCampanha[]),
    ]);
    const extras: Promise<[EmpresaResumo[], OrgaoResumo[], PersonagemResumo[]]> = souMestre
      ? Promise.all([
          api.empresasListar(campaignId).then((r) => r.empresas).catch(() => [] as EmpresaResumo[]),
          carregarTodasAsPaginas(async (cursor) => {
            const pagina = await api.orgaos(campaignId, { limite: 100, cursor });
            return { itens: pagina.orgaos, nextCursor: pagina.nextCursor };
          }).catch(() => [] as OrgaoResumo[]),
          carregarTodasAsPaginas(async (cursor) => {
            const pagina = await api.listarPersonagens(campaignId, false, { limite: 100, cursor });
            return { itens: pagina.personagens, nextCursor: pagina.nextCursor };
          }).catch(() => [] as PersonagemResumo[]),
        ])
      : Promise.resolve([[] as EmpresaResumo[], [] as OrgaoResumo[], [] as PersonagemResumo[]]);
    void Promise.all([base, extras]).then(([[territorios, lugares], [empresas, orgaos, personagens]]) => {
      if (ativo) setRefs({ territorios, lugares, empresas, orgaos, personagens });
    });
    return () => { ativo = false; };
  }, [campaignId, souMestre]);

  useEffect(() => {
    const t = setTimeout(() => setBuscaAplicada(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);

  const carregar = useCallback(async (anexar: boolean, offset: number) => {
    const g = ++geracao.current;
    const vigente = () => montado.current && geracao.current === g;
    if (!anexar) setErro(null);
    try {
      const r = await api.instituicoes(campaignId, {
        q: buscaAplicada || undefined,
        tipo: tipoFiltro || undefined,
        estadoOperacional: estadoFiltro || undefined,
        territoryId: territorioFiltro || undefined,
        arquivados: souMestre && mostrarArquivadas ? true : undefined,
        limite: 50,
        offset,
      });
      if (!vigente()) return;
      setTotal(r.total);
      setInstituicoes((prev) => {
        if (!anexar) return r.instituicoes;
        const base = prev ?? [];
        const ids = new Set(base.map((x) => x.id));
        return [...base, ...r.instituicoes.filter((x) => !ids.has(x.id))];
      });
    } catch (e) {
      if (vigente()) setErro(erroMensagem(e, "Não foi possível carregar as instituições."));
    } finally {
      if (vigente()) setCarregandoMais(false);
    }
  }, [campaignId, buscaAplicada, tipoFiltro, estadoFiltro, territorioFiltro, mostrarArquivadas, souMestre]);

  useEffect(() => {
    setInstituicoes(null);
    setTotal(0);
    setErro(null);
    setSelecionado(null);
    setFormAberto(false);
    void carregar(false, 0);
  }, [carregar]);

  const carregarMais = async () => {
    if (carregandoMais || !instituicoes || instituicoes.length >= total) return;
    setCarregandoMais(true);
    await carregar(true, instituicoes.length);
  };

  const aoAlterarLista = useCallback(() => {
    void carregar(false, 0);
  }, [carregar]);

  const criarInstituicao = async (dados: InstituicaoInput) => {
    const r = await api.instituicaoCriar(campaignId, dados);
    setFormAberto(false);
    setSelecionado(r.instituicao.id);
    await carregar(false, 0);
  };

  return (
    <section className="cartao">
      <h2>Instituições e instalações</h2>
      <p className="meta">
        Cadastro operacional de escolas, bibliotecas, museus, espaços culturais e esportivos da campanha.
        {souMestre
          ? " Você vê a configuração completa, incluindo dados internos. As alterações ficam registradas na auditoria da campanha."
          : " Você vê apenas a projeção pública; informações internas do Mestre não são exibidas."}
      </p>

      {souMestre && !formAberto && (
        <div className="linha">
          <button type="button" onClick={() => setFormAberto(true)}>Nova instituição</button>
        </div>
      )}

      {souMestre && formAberto && (
        <FormInstituicao
          inicial={null}
          refs={refs}
          onSalvar={criarInstituicao}
          onCancelar={() => setFormAberto(false)}
        />
      )}

      <div className="linha filtros-lista">
        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar instituição por nome…"
          aria-label="Buscar instituição por nome"
        />
        <select value={tipoFiltro} onChange={(e) => setTipoFiltro(e.target.value)} aria-label="Filtrar por tipo de instituição">
          <option value="">Todos os tipos</option>
          {TIPOS_INSTITUICAO.map((t) => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
        </select>
        <select value={estadoFiltro} onChange={(e) => setEstadoFiltro(e.target.value)} aria-label="Filtrar por estado operacional">
          <option value="">Todos os estados</option>
          {ESTADOS_OPERACIONAIS_INSTITUICAO.map((e) => <option key={e} value={e}>{ROTULO_ESTADO[e]}</option>)}
        </select>
        <select value={territorioFiltro} onChange={(e) => setTerritorioFiltro(e.target.value)} aria-label="Filtrar por território">
          <option value="">Todos os territórios</option>
          {refs.territorios.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
        </select>
        {souMestre && (
          <label className="check">
            <input
              type="checkbox"
              checked={mostrarArquivadas}
              onChange={(e) => setMostrarArquivadas(e.target.checked)}
            />
            Mostrar arquivadas
          </label>
        )}
      </div>

      {erro && <EstadoErro aoTentarNovamente={() => void carregar(false, 0)}>{erro}</EstadoErro>}
      {!erro && instituicoes === null && <EstadoCarregando>Carregando instituições…</EstadoCarregando>}
      {!erro && instituicoes !== null && instituicoes.length === 0 && (
        <EstadoVazio icone="vazio-busca">
          {busca || tipoFiltro || estadoFiltro || territorioFiltro || mostrarArquivadas
            ? "Nenhuma instituição encontrada com esses filtros."
            : "Nenhuma instituição cadastrada ainda."}
        </EstadoVazio>
      )}
      {!erro && instituicoes !== null && instituicoes.length > 0 && (
        <>
          <p className="meta">{total} instituição(ões) encontrada(s).</p>
          <ul className="lista-orgaos">
            {instituicoes.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  className={`orgao-item ${selecionado === i.id ? "ativo" : ""}`}
                  aria-pressed={selecionado === i.id}
                  onClick={() => setSelecionado(selecionado === i.id ? null : i.id)}
                >
                  <strong>{i.nome}</strong>
                  <span className="meta"> · {ROTULO_TIPO[i.tipo] ?? i.tipo} · {ROTULO_ESTADO[i.estadoOperacional] ?? i.estadoOperacional}</span>
                  {i.territoryId && <span className="meta"> · {nomeTerritorio(refs, i.territoryId)}</span>}
                  {i.arquivado && <span className="meta"> · Arquivada</span>}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {!erro && instituicoes !== null && instituicoes.length < total && (
        <button
          type="button"
          className="secundario"
          disabled={carregandoMais}
          onClick={() => void carregarMais()}
        >
          {carregandoMais ? "Carregando mais instituições…" : "Carregar mais instituições"}
        </button>
      )}

      {selecionado && (
        <DetalheInstituicao
          key={selecionado}
          campaignId={campaignId}
          instituicaoId={selecionado}
          souMestre={souMestre}
          refs={refs}
          aoAlterarLista={aoAlterarLista}
          aoFechar={() => setSelecionado(null)}
        />
      )}
    </section>
  );
}

function CamposAcessibilidade({ valor, onChange }: {
  valor: AcessForm;
  onChange: (v: AcessForm) => void;
}) {
  return (
    <fieldset className="cartao">
      <legend>Acessibilidade</legend>
      <p className="meta">
        Desconhecido é o padrão. Marque "Sim" ou "Não" apenas quando houver informação concreta — o sistema não presume valores.
      </p>
      <div className="grade-2">
        {CAMPOS_ACESSIBILIDADE.map(([k, rotulo]) => (
          <label key={k}>
            {rotulo}
            <select
              value={valor[k]}
              onChange={(e) => onChange({ ...valor, [k]: e.target.value as Tri })}
            >
              <option value="">Desconhecido</option>
              <option value="sim">Sim</option>
              <option value="nao">Não</option>
            </select>
          </label>
        ))}
        <label>
          Observações de acessibilidade
          <input
            value={valor.observacoes}
            onChange={(e) => onChange({ ...valor, observacoes: e.target.value })}
            maxLength={300}
          />
        </label>
      </div>
    </fieldset>
  );
}

function CamposHorarios({ horarios, onChange }: {
  horarios: HorarioForm[];
  onChange: (h: HorarioForm[]) => void;
}) {
  const adicionar = () => onChange([
    ...horarios,
    { diaSemana: "segunda", abre: "", fecha: "", observacao: "" },
  ]);
  const remover = (indice: number) => onChange(horarios.filter((_, i) => i !== indice));
  const mudarDia = (indice: number, dia: DiaSemanaInstituicao) => onChange(
    horarios.map((h, i) => i === indice ? { ...h, diaSemana: dia } : h),
  );
  const mudarHorario = (indice: number, campo: "abre" | "fecha" | "observacao", valor: string) => onChange(
    horarios.map((h, i) => i === indice ? { ...h, [campo]: valor } : h),
  );
  return (
    <fieldset className="cartao">
      <legend>Horários de funcionamento</legend>
      <p className="meta">Sem horários informados = desconhecido; o sistema não presume funcionamento.</p>
      {horarios.map((h, i) => (
        <div key={i} className="linha">
          <select
            aria-label={`Dia da janela ${i + 1}`}
            value={h.diaSemana}
            onChange={(e) => mudarDia(i, e.target.value as DiaSemanaInstituicao)}
          >
            {DIAS_SEMANA_INSTITUICAO.map((d) => <option key={d} value={d}>{ROTULO_DIA[d]}</option>)}
          </select>
          <input
            type="time"
            aria-label={`Abertura da janela ${i + 1}`}
            value={h.abre}
            onChange={(e) => mudarHorario(i, "abre", e.target.value)}
            required
          />
          <input
            type="time"
            aria-label={`Fechamento da janela ${i + 1}`}
            value={h.fecha}
            onChange={(e) => mudarHorario(i, "fecha", e.target.value)}
            required
          />
          <input
            aria-label={`Observação da janela ${i + 1}`}
            value={h.observacao}
            onChange={(e) => mudarHorario(i, "observacao", e.target.value)}
            placeholder="Observação (opcional)"
            maxLength={200}
          />
          <button type="button" className="mini secundario" onClick={() => remover(i)}>Remover</button>
        </div>
      ))}
      <button type="button" className="secundario" onClick={adicionar}>Adicionar janela de horário</button>
    </fieldset>
  );
}

interface InstFormState {
  nome: string;
  tipo: TipoInstituicao;
  unidade: string;
  descricao: string;
  endereco: string;
  territoryId: string;
  worldPlaceId: string;
  mantenedoraNome: string;
  mantenedoraCompanyId: string;
  mantenedoraOrganId: string;
  responsavelNome: string;
  responsavelCharacterId: string;
  capacidadeTotal: string;
  estadoOperacional: EstadoOperacionalInstituicao;
  notasMestre: string;
  acessibilidade: AcessForm;
  horarios: HorarioForm[];
}

function formInstituicaoDe(inicial: InstituicaoCampanha | null): InstFormState {
  return {
    nome: inicial?.nome ?? "",
    tipo: tipoValido(inicial?.tipo),
    unidade: inicial?.unidade ?? "",
    descricao: inicial?.descricao ?? "",
    endereco: inicial?.endereco ?? "",
    territoryId: inicial?.territoryId ?? "",
    worldPlaceId: inicial?.worldPlaceId ?? "",
    mantenedoraNome: inicial?.mantenedoraNome ?? "",
    mantenedoraCompanyId: inicial?.mantenedoraCompanyId ?? "",
    mantenedoraOrganId: inicial?.mantenedoraOrganId ?? "",
    responsavelNome: inicial?.responsavelNome ?? "",
    responsavelCharacterId: inicial?.responsavelCharacterId ?? "",
    capacidadeTotal: inicial?.capacidadeTotal != null ? String(inicial.capacidadeTotal) : "",
    estadoOperacional: estadoValido(inicial?.estadoOperacional),
    notasMestre: inicial?.notasMestre ?? "",
    acessibilidade: acessFormDe(inicial?.acessibilidade),
    horarios: horariosFormDe(inicial?.horarios),
  };
}

function FormInstituicao({ inicial, refs, onSalvar, onCancelar }: {
  inicial: InstituicaoCampanha | null;
  refs: Refs;
  onSalvar: (dados: InstituicaoInput) => Promise<void>;
  onCancelar: () => void;
}) {
  const editando = inicial !== null;
  // Cada instância (criação e edição) precisa de um id próprio para o label Tipo.
  const tipoSelectId = useId();
  const [form, setForm] = useState<InstFormState>(() => formInstituicaoDe(inicial));
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  function mudarCampo<K extends keyof InstFormState>(campo: K, valor: InstFormState[K]) {
    setForm((atual) => ({ ...atual, [campo]: valor }));
  }

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (salvando) return;
    const nome = form.nome.trim();
    if (!nome) { setErro("Informe o nome da instituição."); return; }
    if (editando && !motivo.trim()) { setErro("Informe o motivo da alteração."); return; }
    const erroHorarios = validarHorariosForm(form.horarios);
    if (erroHorarios) { setErro(erroHorarios); return; }
    const capacidadeTexto = form.capacidadeTotal.trim();
    let capacidadeTotal: number | null = null;
    if (capacidadeTexto) {
      const n = Number(capacidadeTexto);
      if (!Number.isInteger(n) || n <= 0) {
        setErro("Capacidade total deve ser um número inteiro positivo ou ficar em branco.");
        return;
      }
      capacidadeTotal = n;
    }
    const dados: InstituicaoInput = {
      nome,
      tipo: form.tipo,
      estadoOperacional: form.estadoOperacional,
      unidade: form.unidade.trim() || null,
      descricao: form.descricao.trim() || null,
      endereco: form.endereco.trim() || null,
      territoryId: form.territoryId || null,
      worldPlaceId: form.worldPlaceId || null,
      mantenedoraNome: form.mantenedoraNome.trim() || null,
      mantenedoraCompanyId: form.mantenedoraCompanyId || null,
      mantenedoraOrganId: form.mantenedoraOrganId || null,
      responsavelNome: form.responsavelNome.trim() || null,
      responsavelCharacterId: form.responsavelCharacterId || null,
      capacidadeTotal,
      acessibilidade: acessInputDe(form.acessibilidade),
      horarios: horariosInputDe(form.horarios),
      notasMestre: form.notasMestre.trim() || null,
    };
    if (editando) dados.motivo = motivo.trim();
    setSalvando(true);
    setErro(null);
    try {
      await onSalvar(dados);
    } catch (err) {
      setErro(erroMensagem(err, "Não foi possível salvar a instituição."));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <form className="formulario cartao" onSubmit={(e) => void enviar(e)}>
      <h3>{editando ? "Editar instituição" : "Nova instituição"}</h3>
      <div className="grade-2">
        <label>
          Nome
          <input value={form.nome} onChange={(e) => mudarCampo("nome", e.target.value)} maxLength={160} required autoFocus />
        </label>
        <label htmlFor={tipoSelectId}>
          Tipo
          <select
            id={tipoSelectId}
            value={form.tipo}
            onChange={(e) => mudarCampo("tipo", e.target.value as TipoInstituicao)}
          >
            {TIPOS_INSTITUICAO.map((t) => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
          </select>
        </label>
        <label>
          Estado operacional
          <select
            value={form.estadoOperacional}
            onChange={(e) => mudarCampo("estadoOperacional", e.target.value as EstadoOperacionalInstituicao)}
          >
            {ESTADOS_OPERACIONAIS_INSTITUICAO.map((v) => <option key={v} value={v}>{ROTULO_ESTADO[v]}</option>)}
          </select>
        </label>
        <label>
          Unidade (opcional)
          <input value={form.unidade} onChange={(e) => mudarCampo("unidade", e.target.value)} maxLength={160} />
        </label>
        <label>
          Território (opcional)
          <select value={form.territoryId} onChange={(e) => mudarCampo("territoryId", e.target.value)}>
            <option value="">Sem território</option>
            {refs.territorios.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
          </select>
        </label>
        <label>
          Lugar físico existente (opcional)
          <select value={form.worldPlaceId} onChange={(e) => mudarCampo("worldPlaceId", e.target.value)}>
            <option value="">Sem lugar físico</option>
            {refs.lugares.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
          </select>
        </label>
        <label>
          Endereço (opcional)
          <input value={form.endereco} onChange={(e) => mudarCampo("endereco", e.target.value)} maxLength={300} />
        </label>
        <label>
          Capacidade total (opcional)
          <input
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={form.capacidadeTotal}
            onChange={(e) => mudarCampo("capacidadeTotal", e.target.value)}
            placeholder="Desconhecida"
          />
        </label>
        <label>
          Mantenedora — nome livre (opcional)
          <input value={form.mantenedoraNome} onChange={(e) => mudarCampo("mantenedoraNome", e.target.value)} maxLength={160} />
        </label>
        <label>
          Mantenedora — empresa (opcional)
          <select
            value={form.mantenedoraCompanyId}
            onChange={(e) => setForm((atual) => ({
              ...atual,
              mantenedoraCompanyId: e.target.value,
              mantenedoraOrganId: e.target.value ? "" : atual.mantenedoraOrganId,
            }))}
          >
            <option value="">Nenhuma empresa</option>
            {refs.empresas.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
          </select>
        </label>
        <label>
          Mantenedora — órgão público (opcional)
          <select
            value={form.mantenedoraOrganId}
            onChange={(e) => setForm((atual) => ({
              ...atual,
              mantenedoraOrganId: e.target.value,
              mantenedoraCompanyId: e.target.value ? "" : atual.mantenedoraCompanyId,
            }))}
          >
            <option value="">Nenhum órgão</option>
            {refs.orgaos.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
          </select>
        </label>
        <label>
          Responsável — nome livre (opcional)
          <input value={form.responsavelNome} onChange={(e) => mudarCampo("responsavelNome", e.target.value)} maxLength={160} />
        </label>
        <label>
          Responsável — personagem (opcional)
          <select value={form.responsavelCharacterId} onChange={(e) => mudarCampo("responsavelCharacterId", e.target.value)}>
            <option value="">Sem personagem</option>
            {refs.personagens.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>
          Descrição (opcional)
          <textarea value={form.descricao} onChange={(e) => mudarCampo("descricao", e.target.value)} rows={2} maxLength={2000} />
        </label>
        <label>
          Notas do Mestre (opcional, internas)
          <textarea value={form.notasMestre} onChange={(e) => mudarCampo("notasMestre", e.target.value)} rows={2} maxLength={2000} />
        </label>
      </div>
      <p className="meta">
        Capacidade, acessibilidade, horários e referências ficam desconhecidos quando deixados em branco — o sistema não inventa valores.
      </p>
      <CamposAcessibilidade valor={form.acessibilidade} onChange={(v) => mudarCampo("acessibilidade", v)} />
      <CamposHorarios horarios={form.horarios} onChange={(h) => mudarCampo("horarios", h)} />
      {editando && (
        <label>
          Motivo da alteração
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} required maxLength={300} />
        </label>
      )}
      {erro && <p className="erro" role="alert">{erro}</p>}
      <div className="linha">
        <button type="submit" disabled={salvando}>
          {salvando ? "Salvando…" : editando ? "Salvar alterações" : "Criar instituição"}
        </button>
        <button type="button" className="secundario" disabled={salvando} onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

interface InstalacaoFormState {
  nome: string;
  tipo: string;
  descricao: string;
  worldPlaceId: string;
  capacidade: string;
  estadoOperacional: EstadoOperacionalInstituicao;
  notasMestre: string;
  acessibilidade: AcessForm;
  horarios: HorarioForm[];
}

function formInstalacaoDe(inicial: InstalacaoCampanha | null): InstalacaoFormState {
  return {
    nome: inicial?.nome ?? "",
    tipo: inicial?.tipo ?? "",
    descricao: inicial?.descricao ?? "",
    worldPlaceId: inicial?.worldPlaceId ?? "",
    capacidade: inicial?.capacidade != null ? String(inicial.capacidade) : "",
    estadoOperacional: estadoValido(inicial?.estadoOperacional),
    notasMestre: inicial?.notasMestre ?? "",
    acessibilidade: acessFormDe(inicial?.acessibilidade),
    horarios: horariosFormDe(inicial?.horarios),
  };
}

function FormInstalacao({ inicial, refs, onSalvar, onCancelar }: {
  inicial: InstalacaoCampanha | null;
  refs: Refs;
  onSalvar: (dados: InstalacaoInput) => Promise<void>;
  onCancelar: () => void;
}) {
  const editando = inicial !== null;
  const [form, setForm] = useState<InstalacaoFormState>(() => formInstalacaoDe(inicial));
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  function mudarCampo<K extends keyof InstalacaoFormState>(campo: K, valor: InstalacaoFormState[K]) {
    setForm((atual) => ({ ...atual, [campo]: valor }));
  }

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (salvando) return;
    const nome = form.nome.trim();
    const tipo = form.tipo.trim();
    if (!nome) { setErro("Informe o nome da instalação."); return; }
    if (!tipo) { setErro("Informe o tipo da instalação."); return; }
    if (editando && !motivo.trim()) { setErro("Informe o motivo da alteração."); return; }
    const erroHorarios = validarHorariosForm(form.horarios);
    if (erroHorarios) { setErro(erroHorarios); return; }
    const capTexto = form.capacidade.trim();
    let capacidade: number | null = null;
    if (capTexto) {
      const n = Number(capTexto);
      if (!Number.isInteger(n) || n <= 0) {
        setErro("Capacidade deve ser um número inteiro positivo ou ficar em branco.");
        return;
      }
      capacidade = n;
    }
    const dados: InstalacaoInput = {
      nome,
      tipo,
      estadoOperacional: form.estadoOperacional,
      descricao: form.descricao.trim() || null,
      worldPlaceId: form.worldPlaceId || null,
      capacidade,
      acessibilidade: acessInputDe(form.acessibilidade),
      horarios: horariosInputDe(form.horarios),
      notasMestre: form.notasMestre.trim() || null,
    };
    if (editando) dados.motivo = motivo.trim();
    setSalvando(true);
    setErro(null);
    try {
      await onSalvar(dados);
    } catch (err) {
      setErro(erroMensagem(err, "Não foi possível salvar a instalação."));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <form className="formulario cartao" onSubmit={(e) => void enviar(e)}>
      <h4>{editando ? "Editar instalação" : "Nova instalação"}</h4>
      <div className="grade-2">
        <label>
          Nome
          <input value={form.nome} onChange={(e) => mudarCampo("nome", e.target.value)} maxLength={160} required autoFocus />
        </label>
        <label>
          Tipo
          <input
            value={form.tipo}
            onChange={(e) => mudarCampo("tipo", e.target.value)}
            maxLength={80}
            required
            placeholder="Ex.: auditório, sala, quadra"
          />
        </label>
        <label>
          Estado operacional
          <select
            value={form.estadoOperacional}
            onChange={(e) => mudarCampo("estadoOperacional", e.target.value as EstadoOperacionalInstituicao)}
          >
            {ESTADOS_OPERACIONAIS_INSTITUICAO.map((v) => <option key={v} value={v}>{ROTULO_ESTADO[v]}</option>)}
          </select>
        </label>
        <label>
          Lugar físico existente (opcional)
          <select value={form.worldPlaceId} onChange={(e) => mudarCampo("worldPlaceId", e.target.value)}>
            <option value="">Sem lugar físico</option>
            {refs.lugares.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
          </select>
        </label>
        <label>
          Capacidade (opcional)
          <input
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={form.capacidade}
            onChange={(e) => mudarCampo("capacidade", e.target.value)}
            placeholder="Desconhecida"
          />
        </label>
        <label>
          Descrição (opcional)
          <textarea value={form.descricao} onChange={(e) => mudarCampo("descricao", e.target.value)} rows={2} maxLength={2000} />
        </label>
        <label>
          Notas do Mestre (opcional, internas)
          <textarea value={form.notasMestre} onChange={(e) => mudarCampo("notasMestre", e.target.value)} rows={2} maxLength={2000} />
        </label>
      </div>
      <CamposAcessibilidade valor={form.acessibilidade} onChange={(v) => mudarCampo("acessibilidade", v)} />
      <CamposHorarios horarios={form.horarios} onChange={(h) => mudarCampo("horarios", h)} />
      {editando && (
        <label>
          Motivo da alteração
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} required maxLength={300} />
        </label>
      )}
      {erro && <p className="erro" role="alert">{erro}</p>}
      <div className="linha">
        <button type="submit" disabled={salvando}>
          {salvando ? "Salvando…" : editando ? "Salvar alterações" : "Criar instalação"}
        </button>
        <button type="button" className="secundario" disabled={salvando} onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

function FormMotivo({ titulo, rotuloConfirmar, onConfirmar, onCancelar }: {
  titulo: string;
  rotuloConfirmar: string;
  onConfirmar: (motivo: string) => Promise<void>;
  onCancelar: () => void;
}) {
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const texto = motivo.trim();
    if (!texto) { setErro("Informe o motivo."); return; }
    setSalvando(true);
    setErro(null);
    try {
      await onConfirmar(texto);
    } catch (err) {
      setErro(erroMensagem(err, "Não foi possível concluir a operação."));
    } finally {
      setSalvando(false);
    }
  };
  return (
    <form className="formulario cartao" onSubmit={(e) => void enviar(e)}>
      <h4>{titulo}</h4>
      <p className="meta">A transição exige motivo e fica registrada na auditoria com o relógio do mundo.</p>
      <label>
        Motivo
        <input value={motivo} onChange={(e) => setMotivo(e.target.value)} required maxLength={300} autoFocus />
      </label>
      {erro && <p className="erro" role="alert">{erro}</p>}
      <div className="linha">
        <button type="submit" disabled={salvando}>{salvando ? "Registrando…" : rotuloConfirmar}</button>
        <button type="button" className="secundario" disabled={salvando} onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}

function DetalheInstituicao({ campaignId, instituicaoId, souMestre, refs, aoAlterarLista, aoFechar }: {
  campaignId: string;
  instituicaoId: string;
  souMestre: boolean;
  refs: Refs;
  aoAlterarLista: () => void;
  aoFechar: () => void;
}) {
  const [detalhe, setDetalhe] = useState<{ instituicao: InstituicaoCampanha; instalacoes: InstalacaoCampanha[] } | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const [transicao, setTransicao] = useState<"arquivar" | "desarquivar" | null>(null);
  const [formInstalacao, setFormInstalacao] = useState<{ modo: "nova" } | { modo: "editar"; instalacao: InstalacaoCampanha } | null>(null);
  const [transicaoInstalacao, setTransicaoInstalacao] = useState<{ acao: "arquivar" | "desarquivar"; instalacao: InstalacaoCampanha } | null>(null);
  const geracao = useRef(0);
  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    return () => { montado.current = false; };
  }, []);

  const carregar = useCallback(async (silencioso = false) => {
    const g = ++geracao.current;
    if (!silencioso) setCarregando(true);
    setErro(null);
    try {
      const r = await api.instituicaoDetalhe(campaignId, instituicaoId, { arquivados: souMestre });
      if (!montado.current || geracao.current !== g) return;
      setDetalhe(r);
    } catch (e) {
      if (montado.current && geracao.current === g) {
        setErro(erroMensagem(e, "Não foi possível carregar a instituição."));
      }
    } finally {
      if (montado.current && geracao.current === g) setCarregando(false);
    }
  }, [campaignId, instituicaoId, souMestre]);

  useEffect(() => { void carregar(); }, [carregar]);

  const salvarEdicao = async (dados: InstituicaoInput) => {
    await api.instituicaoAtualizar(campaignId, instituicaoId, dados);
    setEditando(false);
    await carregar(true);
    aoAlterarLista();
  };

  const transitarInstituicao = async (arquivar: boolean, motivo: string) => {
    if (arquivar) await api.instituicaoArquivar(campaignId, instituicaoId, { motivo });
    else await api.instituicaoDesarquivar(campaignId, instituicaoId, { motivo });
    setTransicao(null);
    await carregar(true);
    aoAlterarLista();
  };

  const salvarInstalacao = async (dados: InstalacaoInput, instalacaoId?: string) => {
    if (instalacaoId) await api.instalacaoAtualizar(campaignId, instituicaoId, instalacaoId, dados);
    else await api.instalacaoCriar(campaignId, instituicaoId, dados);
    setFormInstalacao(null);
    await carregar(true);
    aoAlterarLista();
  };

  const transitarInstalacao = async (instalacaoId: string, arquivar: boolean, motivo: string) => {
    if (arquivar) await api.instalacaoArquivar(campaignId, instituicaoId, instalacaoId, { motivo });
    else await api.instalacaoDesarquivar(campaignId, instituicaoId, instalacaoId, { motivo });
    setTransicaoInstalacao(null);
    await carregar(true);
    aoAlterarLista();
  };

  if (carregando && !detalhe) {
    return (
      <section className="cartao cartao-detalhe-orgao" aria-label="Detalhe da instituição">
        <EstadoCarregando>Carregando instituição…</EstadoCarregando>
      </section>
    );
  }
  if (erro && !detalhe) {
    return (
      <section className="cartao cartao-detalhe-orgao" aria-label="Detalhe da instituição">
        <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>
      </section>
    );
  }
  if (!detalhe) {
    return (
      <section className="cartao cartao-detalhe-orgao" aria-label="Detalhe da instituição">
        <p className="meta">Instituição não encontrada.</p>
        <button type="button" className="secundario" onClick={aoFechar}>Fechar</button>
      </section>
    );
  }

  const inst = detalhe.instituicao;
  return (
    <section className="cartao cartao-detalhe-orgao" aria-label="Detalhe da instituição">
      <div className="linha-entre">
        <div>
          <h3>{inst.nome}</h3>
          <p className="meta">
            {ROTULO_TIPO[inst.tipo] ?? inst.tipo} · {ROTULO_ESTADO[inst.estadoOperacional] ?? inst.estadoOperacional}
            {inst.arquivado ? " · Arquivada" : ""}
          </p>
        </div>
        <button type="button" className="secundario" onClick={aoFechar}>Fechar</button>
      </div>

      {erro && <p className="erro" role="alert">{erro}</p>}

      {editando ? (
        <FormInstituicao
          inicial={inst}
          refs={refs}
          onSalvar={salvarEdicao}
          onCancelar={() => setEditando(false)}
        />
      ) : (
        <>
          {souMestre && (
            <div className="linha">
              <button
                type="button"
                className="secundario"
                disabled={transicao !== null}
                onClick={() => { setTransicao(null); setEditando(true); }}
              >
                Editar instituição
              </button>
              <button
                type="button"
                className="secundario"
                disabled={transicao !== null}
                onClick={() => setTransicao(inst.arquivado ? "desarquivar" : "arquivar")}
              >
                {inst.arquivado ? "Desarquivar instituição" : "Arquivar instituição"}
              </button>
            </div>
          )}
          {transicao && (
            <FormMotivo
              titulo={transicao === "arquivar" ? "Arquivar instituição" : "Desarquivar instituição"}
              rotuloConfirmar={transicao === "arquivar" ? "Arquivar" : "Desarquivar"}
              onConfirmar={(motivo) => transitarInstituicao(transicao === "arquivar", motivo)}
              onCancelar={() => setTransicao(null)}
            />
          )}
          <dl className="grade-detalhe">
            <Campo rotulo="Tipo">{ROTULO_TIPO[inst.tipo] ?? inst.tipo}</Campo>
            <Campo rotulo="Estado operacional">{ROTULO_ESTADO[inst.estadoOperacional] ?? inst.estadoOperacional}</Campo>
            <Campo rotulo="Unidade">{textoOuPadrao(inst.unidade)}</Campo>
            <Campo rotulo="Descrição">{textoOuPadrao(inst.descricao)}</Campo>
            <Campo rotulo="Endereço">{textoOuPadrao(inst.endereco)}</Campo>
            <Campo rotulo="Território">{nomeTerritorio(refs, inst.territoryId)}</Campo>
            <Campo rotulo="Lugar físico">{nomeLugar(refs, inst.worldPlaceId)}</Campo>
            <Campo rotulo="Mantenedora">{nomeMantenedora(inst, refs)}</Campo>
            <Campo rotulo="Responsável">{nomeResponsavel(inst, refs)}</Campo>
            <Campo rotulo="Capacidade total">
              {inst.capacidadeTotal != null ? String(inst.capacidadeTotal) : "Não informado"}
            </Campo>
            <Campo rotulo="Acessibilidade">{resumirAcessibilidade(inst.acessibilidade)}</Campo>
            <Campo rotulo="Horários">{resumirHorarios(inst.horarios)}</Campo>
            {souMestre && <Campo rotulo="Notas do Mestre">{textoOuPadrao(inst.notasMestre)}</Campo>}
          </dl>

          <h4>Instalações</h4>
          {souMestre && inst.arquivado && (
            <p className="meta">Instituição arquivada: desarquive-a para criar, editar ou arquivar instalações.</p>
          )}
          {souMestre && !inst.arquivado && !formInstalacao && (
            <div className="linha">
              <button
                type="button"
                onClick={() => { setTransicaoInstalacao(null); setFormInstalacao({ modo: "nova" }); }}
              >
                Nova instalação
              </button>
            </div>
          )}
          {formInstalacao?.modo === "nova" && (
            <FormInstalacao
              inicial={null}
              refs={refs}
              onSalvar={(dados) => salvarInstalacao(dados)}
              onCancelar={() => setFormInstalacao(null)}
            />
          )}
          {detalhe.instalacoes.length === 0 ? (
            <EstadoVazio icone="vazio-lista">Nenhuma instalação cadastrada.</EstadoVazio>
          ) : (
            <ul className="lista-orgaos">
              {detalhe.instalacoes.map((s) => {
                const editandoEsta = formInstalacao?.modo === "editar" && formInstalacao.instalacao.id === s.id;
                const transicionandoEsta = transicaoInstalacao?.instalacao.id === s.id;
                return (
                  <li key={s.id} className="cartao">
                    <div className="linha-entre">
                      <strong>{s.nome}</strong>
                      <span className="meta">
                        {s.tipo} · {ROTULO_ESTADO[s.estadoOperacional] ?? s.estadoOperacional}
                        {s.arquivado ? " · Arquivada" : ""}
                      </span>
                    </div>
                    {editandoEsta && souMestre ? (
                      <FormInstalacao
                        inicial={s}
                        refs={refs}
                        onSalvar={(dados) => salvarInstalacao(dados, s.id)}
                        onCancelar={() => setFormInstalacao(null)}
                      />
                    ) : (
                      <>
                        <dl className="grade-detalhe">
                          <Campo rotulo="Descrição">{textoOuPadrao(s.descricao)}</Campo>
                          <Campo rotulo="Lugar físico">{nomeLugar(refs, s.worldPlaceId)}</Campo>
                          <Campo rotulo="Capacidade">
                            {s.capacidade != null ? String(s.capacidade) : "Não informado"}
                          </Campo>
                          <Campo rotulo="Acessibilidade">{resumirAcessibilidade(s.acessibilidade)}</Campo>
                          <Campo rotulo="Horários">{resumirHorarios(s.horarios)}</Campo>
                          {souMestre && <Campo rotulo="Notas do Mestre">{textoOuPadrao(s.notasMestre)}</Campo>}
                        </dl>
                        {souMestre && transicionandoEsta && transicaoInstalacao && (
                          <FormMotivo
                            titulo={transicaoInstalacao.acao === "arquivar" ? "Arquivar instalação" : "Desarquivar instalação"}
                            rotuloConfirmar={transicaoInstalacao.acao === "arquivar" ? "Arquivar" : "Desarquivar"}
                            onConfirmar={(motivo) => transitarInstalacao(s.id, transicaoInstalacao.acao === "arquivar", motivo)}
                            onCancelar={() => setTransicaoInstalacao(null)}
                          />
                        )}
                        {souMestre && !transicionandoEsta && !inst.arquivado && (
                          <div className="linha">
                            {!s.arquivado && (
                              <>
                                <button
                                  type="button"
                                  className="mini secundario"
                                  disabled={formInstalacao !== null || transicaoInstalacao !== null}
                                  onClick={() => {
                                    setTransicaoInstalacao(null);
                                    setFormInstalacao({ modo: "editar", instalacao: s });
                                  }}
                                >
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  className="mini secundario"
                                  disabled={formInstalacao !== null || transicaoInstalacao !== null}
                                  onClick={() => {
                                    setFormInstalacao(null);
                                    setTransicaoInstalacao({ acao: "arquivar", instalacao: s });
                                  }}
                                >
                                  Arquivar
                                </button>
                              </>
                            )}
                            {s.arquivado && (
                              <button
                                type="button"
                                className="mini secundario"
                                disabled={formInstalacao !== null || transicaoInstalacao !== null}
                                onClick={() => {
                                  setFormInstalacao(null);
                                  setTransicaoInstalacao({ acao: "desarquivar", instalacao: s });
                                }}
                              >
                                Desarquivar
                              </button>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
