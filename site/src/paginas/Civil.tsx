// Registro Civil (1.1.3 F2, #411): documento institucional do
// personagem, módulo do detalhe em Personagens.tsx — NÃO é ficha de
// jogo (characters.data intocado). DP-civil:
//  - campos públicos visíveis a quem tem acesso ao módulo;
//  - dadosRestritos SÓ renderiza quando o servidor o devolve
//    (titular/Mestre) — nunca vai para DOM/log de terceiros;
//  - titular auto-declara ⇒ registro_pendente (aviso explícito) e só
//    edita nomeSocial + dados restritos; campos formais são do Mestre;
//  - falecido/arquivado ⇒ somente leitura;
//  - histórico lazy (sem socket) via GET /civil/eventos?characterId=.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  api, ApiError,
  type CivilEvento, type CivilRegistro, type CivilRegistroInput, type SituacaoCivil,
} from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";

interface Props {
  characterId: string;
  campaignId: string;
  souMestre: boolean;
  /** Titular atual do personagem (personagem.ehEu). */
  ehEu: boolean;
  /** Personagem arquivado — módulo somente leitura. */
  somenteLeitura: boolean;
}

interface FormCivil {
  nomeCivil: string;
  nomeSocial: string;
  dataNascimento: string;
  sexo: string;
  genero: string;
  estadoCivil: string;
  nacionalidade: string;
  endereco: string;
  documento: string;
  filiacao: string;
  observacao: string;
  situacao: SituacaoCivil;
}

const FORM_VAZIO: FormCivil = {
  nomeCivil: "", nomeSocial: "", dataNascimento: "", sexo: "", genero: "",
  estadoCivil: "", nacionalidade: "", endereco: "", documento: "",
  filiacao: "", observacao: "", situacao: "ativo",
};

function registroParaForm(r: CivilRegistro): FormCivil {
  const dr = (r.dadosRestritos ?? {}) as Record<string, string | undefined>;
  return {
    nomeCivil: r.nomeCivil,
    nomeSocial: r.nomeSocial ?? "",
    dataNascimento: r.dataNascimento ?? "",
    sexo: r.sexo ?? "",
    genero: r.genero ?? "",
    estadoCivil: r.estadoCivil ?? "",
    nacionalidade: r.nacionalidade ?? "",
    endereco: dr.endereco ?? "",
    documento: dr.documento ?? "",
    filiacao: dr.filiacao ?? "",
    observacao: dr.observacao ?? "",
    situacao: r.situacao,
  };
}

type CivilPayload = Partial<Omit<CivilRegistroInput, "characterId">>;

const CHAVES_RESTRITAS_FORM = ["endereco", "documento", "filiacao", "observacao"] as const;

function formParaPayload(f: FormCivil, mestre: boolean, criando: boolean, existente?: Record<string, unknown>): CivilPayload {
  // P2 #414: o servidor faz REPLACE total do JSON — mesclar sobre o
  // registro atual preserva chaves arbitrárias que o formulário não
  // expõe. As 4 chaves do form são recriadas do zero: limpar um campo
  // conhecido remove a chave (não reintroduz valor antigo).
  const dadosRestritos: Record<string, unknown> = { ...(existente ?? {}) };
  for (const k of CHAVES_RESTRITAS_FORM) delete dadosRestritos[k];
  for (const k of CHAVES_RESTRITAS_FORM) {
    const v = f[k].trim();
    if (v) dadosRestritos[k] = v;
  }
  // Edição do titular: allowlist estrita (nomeSocial + dadosRestritos).
  // Todo o resto (criação para qualquer papel, edição do mestre):
  // formulário completo; situacao só viaja do mestre (o servidor força
  // registro_pendente na auto-declaração de qualquer forma).
  if (!criando && !mestre) {
    return { nomeSocial: f.nomeSocial.trim() || null, dadosRestritos };
  }
  return {
    nomeCivil: f.nomeCivil.trim(),
    dataNascimento: f.dataNascimento.trim() || null,
    sexo: f.sexo.trim() || null,
    genero: f.genero.trim() || null,
    estadoCivil: f.estadoCivil.trim() || null,
    nacionalidade: f.nacionalidade.trim() || null,
    nomeSocial: f.nomeSocial.trim() || null,
    dadosRestritos,
    ...(mestre ? { situacao: f.situacao } : {}),
  };
}

const ROTULO_ACAO: Record<string, string> = {
  "civil.criar": "Registro criado",
  "civil.alterar": "Registro alterado",
  "orgao.nomear": "Nomeação em órgão",
  "orgao.exonerar": "Exoneração de órgão",
  "orgao.sucessao": "Sucessão em órgão",
  "orgao.criar": "Órgão criado",
  "orgao.alterar": "Órgão alterado",
  "territorio.criar": "Território criado",
  "territorio.alterar": "Território alterado",
  "territorio.excluir": "Território excluído",
  "territorio.rebaixar": "Território virou raiz",
  "orgao.perder_sede": "Órgão perdeu sede territorial",
};

function fmtData(ms: number | string) {
  return new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export default function Civil({ characterId, campaignId, souMestre, ehEu, somenteLeitura }: Props) {
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [semRegistro, setSemRegistro] = useState(false);
  const [registro, setRegistro] = useState<CivilRegistro | null>(null);
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState<FormCivil>(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [historicoAberto, setHistoricoAberto] = useState(false);
  const [eventos, setEventos] = useState<CivilEvento[] | null>(null);
  const [eventosCursor, setEventosCursor] = useState<string | null>(null);
  const [carregandoMaisEventos, setCarregandoMaisEventos] = useState(false);
  const eventosGeracaoRef = useRef(0);
  const eventosCarregandoRef = useRef(false);
  const eventosMaisCarregandoRef = useRef(false);
  const [eventosErro, setEventosErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const r = await api.civilDoPersonagem(campaignId, characterId);
      setRegistro(r.registro);
      setSemRegistro(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setRegistro(null);
        setSemRegistro(true);
      } else {
        setErro(e instanceof Error ? e.message : "Falha ao carregar registro civil.");
      }
    } finally {
      setCarregando(false);
    }
  }, [campaignId, characterId]);

  useEffect(() => { void carregar(); }, [carregar]);

  useEffect(() => {
    // Nunca reaproveitar eventos/cursor da ficha anterior ao trocar de alvo.
    eventosGeracaoRef.current += 1;
    eventosCarregandoRef.current = false;
    eventosMaisCarregandoRef.current = false;
    setEventos(null);
    setEventosCursor(null);
    setCarregandoMaisEventos(false);
    setEventosErro(null);
  }, [campaignId, characterId]);

  const carregarEventos = useCallback(async () => {
    if (eventosCarregandoRef.current) return;
    const geracao = ++eventosGeracaoRef.current;
    eventosCarregandoRef.current = true;
    setEventos(null);
    setEventosCursor(null);
    setCarregandoMaisEventos(false);
    setEventosErro(null);
    try {
      const r = await api.civilEventos(campaignId, { characterId, limite: 50 });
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
  }, [campaignId, characterId]);

  const carregarMaisEventos = async () => {
    const cursor = eventosCursor;
    if (!cursor || carregandoMaisEventos || eventosMaisCarregandoRef.current) return;
    const geracao = eventosGeracaoRef.current;
    eventosMaisCarregandoRef.current = true;
    setCarregandoMaisEventos(true);
    setEventosErro(null);
    try {
      const r = await api.civilEventos(campaignId, { characterId, limite: 50, cursor });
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

  const somenteLeituraEfetiva = somenteLeitura || registro?.situacao === "falecido";
  // titular = ehEu && !souMestre? Não — mestre pode ser titular também.
  // O servidor decide o que o PATCH aceita; aqui o form segue o papel
  // da campanha: mestre edita tudo; não-mestre só allowlist.
  const podeEditar = !somenteLeituraEfetiva && (souMestre || ehEu);
  const veRestritos = registro?.dadosRestritos !== undefined;

  const salvar = async () => {
    setSalvando(true);
    setErro(null);
    setMsg(null);
    try {
      if (!registro) {
        // criação: formulário completo para todos — o servidor força
        // registro_pendente na auto-declaração do jogador.
        const payload = formParaPayload(form, souMestre, true);
        await api.civilCriar(campaignId, {
          characterId,
          ...payload,
          nomeCivil: payload.nomeCivil ?? form.nomeCivil.trim(),
        });
        setMsg(souMestre ? "Registro civil criado." : "Auto-declaração enviada — fica pendente até o Mestre validar.");
      } else {
        await api.civilAtualizar(campaignId, registro.id, formParaPayload(form, souMestre, false, registro.dadosRestritos));
        setMsg("Registro civil atualizado.");
      }
      setEditando(false);
      setSemRegistro(false);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao salvar registro civil.");
    } finally {
      setSalvando(false);
    }
  };

  const campo = (rotulo: string, chave: keyof FormCivil, opts: { somenteMestre?: boolean } = {}) => {
    // Campos formais: na CRIAÇÃO todos preenchem (auto-declaração);
    // na EDIÇÃO só o Mestre — o PATCH do titular é allowlist.
    if (opts.somenteMestre && !souMestre && registro) return null;
    return (
      <label key={chave} className="campo">
        <span>{rotulo}</span>
        <input
          value={form[chave]}
          onChange={(e) => setForm((f) => ({ ...f, [chave]: e.target.value }))}
          disabled={!podeEditar || salvando}
        />
      </label>
    );
  };

  const renderForm = () => (
    <div className="grade-form">
      {campo("Nome civil", "nomeCivil", { somenteMestre: true })}
      {campo("Nome social", "nomeSocial")}
      {campo("Data de nascimento (AAAA ou AAAA-MM-DD)", "dataNascimento", { somenteMestre: true })}
      {campo("Sexo", "sexo", { somenteMestre: true })}
      {campo("Gênero", "genero", { somenteMestre: true })}
      {campo("Estado civil", "estadoCivil", { somenteMestre: true })}
      {campo("Nacionalidade", "nacionalidade", { somenteMestre: true })}
      <fieldset className="campo">
        <legend>Dados restritos (só você e o Mestre veem)</legend>
        {campo("Endereço", "endereco")}
        {campo("Documento", "documento")}
        {campo("Filiação", "filiacao")}
        {campo("Observações", "observacao")}
      </fieldset>
      {souMestre && (
        <label className="campo">
          <span>Situação</span>
          <select
            value={form.situacao}
            onChange={(e) => setForm((f) => ({ ...f, situacao: e.target.value as SituacaoCivil }))}
            disabled={!podeEditar || salvando}
          >
            <option value="ativo">Ativo</option>
            <option value="registro_pendente">Registro pendente</option>
            <option value="falecido">Falecido</option>
          </select>
        </label>
      )}
      {podeEditar && (
        <div className="linha">
          <button className="primario" onClick={() => void salvar()} disabled={salvando}>
            {salvando ? "Salvando…" : registro ? "Salvar alterações" : "Enviar declaração"}
          </button>
          {registro && <button className="secundario" onClick={() => { setEditando(false); setForm(registroParaForm(registro)); }}>Cancelar</button>}
        </div>
      )}
    </div>
  );

  return (
    <section className="cartao" aria-label="Registro civil">
      <h3>Registro civil</h3>
      {carregando && <EstadoCarregando>Carregando registro civil…</EstadoCarregando>}
      {erro && <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>}
      {msg && <p className="ok" role="status">{msg}</p>}

      {!carregando && !erro && semRegistro && (
        <>
          <EstadoVazio icone="vazio-lista">
            {souMestre
              ? "Nenhum registro civil para este personagem. Crie ou regularize abaixo."
              : "Nenhum registro civil ainda. Envie sua auto-declaração — ela fica pendente até o Mestre validar."}
          </EstadoVazio>
          {(souMestre || ehEu) && !somenteLeitura && (
            <>
              {!souMestre && <p className="meta">Auto-declaração: campos formais ficam com o Mestre; você informa nome civil e dados restritos.</p>}
              {renderForm()}
            </>
          )}
        </>
      )}

      {!carregando && !erro && registro && !editando && (
        <>
          {registro.situacao === "registro_pendente" && (
            <p className="meta" role="note">
              Auto-declaração pendente de validação pelo Mestre{souMestre ? " — revise e ajuste a situação." : "."}
            </p>
          )}
          <dl className="grade-dados">
            <div><dt>Nome civil</dt><dd>{registro.nomeCivil}</dd></div>
            {registro.nomeSocial && <div><dt>Nome social</dt><dd>{registro.nomeSocial}</dd></div>}
            {registro.dataNascimento && <div><dt>Nascimento</dt><dd>{registro.dataNascimento}</dd></div>}
            {registro.estadoCivil && <div><dt>Estado civil</dt><dd>{registro.estadoCivil}</dd></div>}
            {registro.nacionalidade && <div><dt>Nacionalidade</dt><dd>{registro.nacionalidade}</dd></div>}
            <div><dt>Situação</dt><dd>{registro.situacao}</dd></div>
          </dl>
          {/* dadosRestritos: o servidor só envia para titular/Mestre —
              a ausência da chave é a barreira, não CSS/JS. */}
          {veRestritos && registro.dadosRestritos && Object.keys(registro.dadosRestritos).length > 0 && (
            <details>
              <summary>Dados restritos (visíveis só para você e o Mestre)</summary>
              <dl className="grade-dados">
                {Object.entries(registro.dadosRestritos).map(([k, v]) => (
                  <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>
                ))}
              </dl>
            </details>
          )}
          <div className="linha">
            {podeEditar && (
              <button className="secundario" onClick={() => { setForm(registroParaForm(registro)); setEditando(true); }}>
                Editar
              </button>
            )}
            <button
              className="secundario"
              aria-expanded={historicoAberto}
              onClick={() => setHistoricoAberto((v) => !v)}
            >
              {historicoAberto ? "Ocultar histórico" : "Ver histórico"}
            </button>
          </div>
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
        </>
      )}

      {!carregando && !erro && registro && editando && renderForm()}
    </section>
  );
}
