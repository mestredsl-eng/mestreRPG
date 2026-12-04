// Cadastro e diretório dos lugares físicos da campanha.
// É separado de Território: território organiza a geografia; lugar é uma
// casa, igreja, comércio, estabelecimento ou ponto físico visitável.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, ApiError, type LugarCampanha, type LugarInput, type TipoLugar, type Territorio } from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";

interface Props { campaignId: string; souMestre: boolean; }

interface FormLugar {
  alvo: LugarCampanha | null;
  nome: string;
  placeTypeId: string;
  tipoCustom: string;
  territoryId: string;
  parentId: string;
  acesso: "livre" | "condicionado" | "restrito";
  acessoRegra: string;
  posX: string;
  posY: string;
  descricao: string;
}

const CATEGORIAS: Record<string, string> = {
  moradia_urbanismo: "Moradia e urbanismo",
  alimentacao_varejo: "Alimentação e comércio",
  lazer_social: "Lazer e vida noturna",
  hospedagem_turismo: "Hospedagem e turismo",
  servicos_pessoais: "Serviços",
  saude_educacao_comunidade: "Saúde, educação e comunidade",
  mobilidade_automoveis: "Mobilidade e automóveis",
  agricultura_pecuaria: "Agricultura e pecuária",
  industria_producao: "Indústria e produção",
};

const slugDe = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);

function formVazio(): FormLugar {
  return { alvo: null, nome: "", placeTypeId: "", tipoCustom: "", territoryId: "", parentId: "",
    acesso: "livre", acessoRegra: "", posX: "", posY: "", descricao: "" };
}

export default function Lugares({ campaignId, souMestre }: Props) {
  const [lugares, setLugares] = useState<LugarCampanha[] | null>(null);
  const [tipos, setTipos] = useState<TipoLugar[]>([]);
  const [territorios, setTerritorios] = useState<Territorio[]>([]);
  const [form, setForm] = useState<FormLugar | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [incluirArquivados, setIncluirArquivados] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [arquivando, setArquivando] = useState<LugarCampanha | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const [l, t, terr] = await Promise.all([
        api.lugares(campaignId, { busca: busca.trim() || undefined, incluirArquivados, limite: 200 }),
        tipos.length ? Promise.resolve({ tipos }) : api.tiposLugar(),
        api.territorios(campaignId),
      ]);
      setLugares(l.lugares);
      setTipos(t.tipos);
      setTerritorios(terr.territorios);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar os lugares.");
    }
  }, [campaignId, busca, incluirArquivados, tipos]);

  useEffect(() => { void carregar(); }, [carregar]);

  const tipoPorId = useMemo(() => new Map(tipos.map((t) => [String(t.id), t])), [tipos]);
  const territorioPorId = useMemo(() => new Map(territorios.map((t) => [t.id, t.nome])), [territorios]);
  const grupos = useMemo(() => {
    const m = new Map<string, TipoLugar[]>();
    for (const t of tipos) {
      if (!m.has(t.categoria)) m.set(t.categoria, []);
      m.get(t.categoria)!.push(t);
    }
    return [...m.entries()].sort(([a], [b]) => (CATEGORIAS[a] ?? a).localeCompare(CATEGORIAS[b] ?? b, "pt-BR"));
  }, [tipos]);

  const abrirNovo = () => { setErroForm(null); setForm(formVazio()); };
  const abrirEditar = (l: LugarCampanha) => {
    setErroForm(null);
    const tipoConhecido = l.placeTypeId ? tipos.some((t) => t.id === l.placeTypeId) : false;
    setForm({
      alvo: l, nome: l.nome, placeTypeId: tipoConhecido ? String(l.placeTypeId) : "__custom__",
      tipoCustom: tipoConhecido ? "" : l.tipo, territoryId: l.territoryId ?? "",
      parentId: l.parentId ?? "", acesso: l.acesso,
      acessoRegra: l.acessoRegra ?? "", posX: l.posX == null ? "" : String(l.posX),
      posY: l.posY == null ? "" : String(l.posY),
      descricao: typeof l.data?.descricao === "string" ? l.data.descricao : "",
    });
  };

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || ocupado) return;
    if ((form.posX.trim() === "") !== (form.posY.trim() === "")) {
      setErroForm("Preencha X e Y juntos ou deixe os dois vazios.");
      return;
    }
    if (form.acesso === "condicionado" && !form.acessoRegra.trim()) {
      setErroForm("Explique a condição de entrada.");
      return;
    }
    const tipoSelecionado = tipoPorId.get(form.placeTypeId);
    const tipo = tipoSelecionado?.slug ?? slugDe(form.tipoCustom);
    if (!tipo) { setErroForm("Escolha um tipo do catálogo ou informe um tipo personalizado."); return; }
    const x = form.posX.trim() === "" ? null : Number(form.posX);
    const y = form.posY.trim() === "" ? null : Number(form.posY);
    if (x !== null && (!Number.isFinite(x) || x < 0 || x > 1) || y !== null && (!Number.isFinite(y) || y < 0 || y > 1)) {
      setErroForm("As posições X e Y precisam estar entre 0 e 1.");
      return;
    }
    setOcupado(true); setErroForm(null);
    try {
      const data = { ...(form.alvo?.data ?? {}) };
      if (form.descricao.trim()) data.descricao = form.descricao.trim();
      else delete data.descricao;
      const payload: LugarInput = {
        nome: form.nome.trim(), tipo,
        placeTypeId: tipoSelecionado?.id ?? null,
        territoryId: form.territoryId || null,
        parentId: form.parentId || null,
        acesso: form.acesso,
        acessoRegra: form.acesso === "condicionado" ? form.acessoRegra.trim() : null,
        posX: x, posY: y, data,
      };
      if (form.alvo) {
        // O contrato PATCH permite mudar placeTypeId, mas o tipo textual
        // é imutável após a criação; a UI mantém o tipo original no modo editar.
        const { tipo: _tipoImutavel, ...patch } = payload;
        await api.lugarAtualizar(campaignId, form.alvo.id, patch);
      } else await api.lugarCriar(campaignId, payload);
      setForm(null);
      await carregar();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setErroForm("Já existe um local com dados conflitantes. Confira o nome e tente novamente.");
      else setErroForm(e instanceof Error ? e.message : "Não foi possível salvar o lugar.");
    } finally { setOcupado(false); }
  };

  const confirmarArquivar = async () => {
    if (!arquivando || ocupado) return;
    setOcupado(true);
    try {
      await api.lugarArquivar(campaignId, arquivando.id);
      setArquivando(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível arquivar o lugar.");
    } finally { setOcupado(false); }
  };

  return (
    <div className="lugares-campanha">
      <section className="cartao">
        <div className="linha-entre">
          <div>
            <h2>Lugares físicos</h2>
            <p className="meta">Cadastre casas, apartamentos, igrejas/templos, comércios, bares, hotéis, locais de trabalho e outros pontos da cidade.</p>
          </div>
          {souMestre && <button type="button" onClick={abrirNovo}>Cadastrar lugar</button>}
        </div>
        <div className="linha-entre">
          <label>Buscar lugar<input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome do lugar…" /></label>
          {souMestre && <label className="check"><input type="checkbox" checked={incluirArquivados} onChange={(e) => setIncluirArquivados(e.target.checked)} /> Mostrar arquivados</label>}
        </div>
        {erro && <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>}
        {lugares === null && !erro && <EstadoCarregando>Carregando lugares…</EstadoCarregando>}
        {lugares !== null && lugares.length === 0 && <EstadoVazio icone="vazio-lista">Nenhum lugar cadastrado com esse filtro.</EstadoVazio>}
        {lugares !== null && lugares.length > 0 && (
          // .lista-lugares (não .cartoes-registro): esta página não tem
          // tabela .tabela-responsiva — cartoes-registro é display:none
          // no desktop por ser a contraparte mobile da tabela.
          <div className="lista-lugares">
            {lugares.map((l) => {
              const tipo = l.placeTypeId ? tipoPorId.get(String(l.placeTypeId)) : null;
              return (
                <article key={l.id} className="registro-cartao">
                  <div className="registro-campo"><span className="registro-rotulo">Lugar</span><strong>{l.nome}</strong></div>
                  <div className="registro-campo"><span className="registro-rotulo">Tipo</span><span>{tipo?.nome ?? l.tipo}</span></div>
                  <div className="registro-campo"><span className="registro-rotulo">Território</span><span>{l.territoryId ? territorioPorId.get(l.territoryId) ?? "Território não encontrado" : "Não vinculado"}</span></div>
                  <div className="registro-campo"><span className="registro-rotulo">Acesso</span><span>{l.acesso === "livre" ? "Livre" : l.acesso === "condicionado" ? `Condicionado: ${l.acessoRegra ?? "—"}` : "Restrito"}</span></div>
                  <div className="registro-campo"><span className="registro-rotulo">Posição do mapa</span><span>{l.posX == null || l.posY == null ? "Não definida (sem cálculo de distância no Uber)" : `X ${l.posX.toFixed(3)} · Y ${l.posY.toFixed(3)}`}</span></div>
                  {typeof l.data?.descricao === "string" && <p className="meta">{l.data.descricao}</p>}
                  {l.arquivado && <span className="badge">Arquivado</span>}
                  {souMestre && !l.arquivado && (
                    <div className="registro-acoes">
                      <button type="button" className="mini secundario" onClick={() => abrirEditar(l)}>Editar</button>
                      <button type="button" className="mini perigo" onClick={() => setArquivando(l)}>Arquivar</button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {form && (
        <section className="cartao">
          <h3>{form.alvo ? `Editar lugar: ${form.alvo.nome}` : "Cadastrar lugar físico"}</h3>
          <form className="formulario" onSubmit={(e) => void salvar(e)}>
            <label>Nome<input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} maxLength={200} required /></label>
            <label>Tipo de lugar
              <select value={form.placeTypeId} onChange={(e) => setForm({ ...form, placeTypeId: e.target.value, tipoCustom: "" })} required disabled={!!form.alvo}>
                <option value="">Escolha um tipo…</option>
                {grupos.map(([categoria, lista]) => (
                  <optgroup key={categoria} label={CATEGORIAS[categoria] ?? categoria}>
                    {lista.map((t) => <option key={t.id} value={String(t.id)}>{t.nome}</option>)}
                  </optgroup>
                ))}
                <option value="__custom__">Outro tipo (personalizado)</option>
              </select>
            </label>
            {form.placeTypeId === "__custom__" && (
              <label>Tipo personalizado<input value={form.tipoCustom} onChange={(e) => setForm({ ...form, tipoCustom: e.target.value })} placeholder="ex.: casa_prostituicao" maxLength={60} required disabled={!!form.alvo} /></label>
            )}
            <label>Território
              <select value={form.territoryId} onChange={(e) => setForm({ ...form, territoryId: e.target.value })}>
                <option value="">Sem território vinculado</option>
                {territorios.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
              </select>
            </label>
            <label>Dentro de outro lugar (opcional)
              <select value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
                <option value="">Nenhum</option>
                {(lugares ?? []).filter((l) => !l.arquivado && l.id !== form.alvo?.id).map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
              </select>
            </label>
            <label>Acesso
              <select value={form.acesso} onChange={(e) => setForm({ ...form, acesso: e.target.value as FormLugar["acesso"] })}>
                <option value="livre">Livre</option>
                <option value="condicionado">Condicionado</option>
                <option value="restrito">Restrito</option>
              </select>
            </label>
            {form.acesso === "condicionado" && <label>Condição de entrada<input value={form.acessoRegra} onChange={(e) => setForm({ ...form, acessoRegra: e.target.value })} maxLength={500} required /></label>}
            <label>Descrição<textarea value={form.descricao} onChange={(e) => setForm({ ...form, descricao: e.target.value })} rows={3} maxLength={2000} /></label>
            <fieldset>
              <legend>Posição no mapa (opcional)</legend>
              <p className="meta">Use valores normalizados de 0 a 1. A posição é usada para estimar distâncias do Uber. Deixe os dois campos vazios se o local ainda não tiver posição.</p>
              <div className="grade-2">
                <label>Coordenada X<input type="number" step="0.001" min="0" max="1" value={form.posX} onChange={(e) => setForm({ ...form, posX: e.target.value })} /></label>
                <label>Coordenada Y<input type="number" step="0.001" min="0" max="1" value={form.posY} onChange={(e) => setForm({ ...form, posY: e.target.value })} /></label>
              </div>
            </fieldset>
            {erroForm && <p className="erro" role="alert">{erroForm}</p>}
            <div className="linha">
              <button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : form.alvo ? "Salvar alterações" : "Cadastrar lugar"}</button>
              <button type="button" className="secundario" disabled={ocupado} onClick={() => setForm(null)}>Cancelar</button>
            </div>
          </form>
        </section>
      )}

      {arquivando && (
        <section className="cartao" role="alertdialog" aria-label="Confirmar arquivamento">
          <h3>Arquivar lugar?</h3>
          <p>O lugar {arquivando.nome} sairá da listagem ativa. O registro histórico será preservado.</p>
          <div className="linha">
            <button type="button" className="perigo" disabled={ocupado} onClick={() => void confirmarArquivar()}>Confirmar arquivamento</button>
            <button type="button" className="secundario" disabled={ocupado} onClick={() => setArquivando(null)}>Cancelar</button>
          </div>
        </section>
      )}
    </div>
  );
}
