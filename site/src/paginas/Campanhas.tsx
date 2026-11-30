import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, type CampanhaResumo, type PacoteCampanha } from "../api";
import { ModalConfirmar } from "../Modal";
import { useNotificar } from "../Notificacoes";
import { ambienteDeCampanha } from "../ambientes";
import EstadoVazio from "../EstadoVazio";
import { EstadoErro } from "../EstadoFeedback";

const STATUS_LABEL: Record<string, string> = {
  preparacao: "Em preparação",
  andamento: "Em andamento",
  pausada: "Pausada",
  concluida: "Concluída",
  arquivada: "Arquivada",
};

export const statusLabel = (s: string) => STATUS_LABEL[s] ?? s;

const PAPEL_LABEL: Record<string, string> = {
  mestre: "Mestre",
  jogador: "Jogador",
  espectador: "Espectador",
};

const papelLabel = (p: string) => PAPEL_LABEL[p] ?? p;

export default function Campanhas({ aoAbrir }: { aoAbrir: (id: string) => void }) {
  const [campanhas, setCampanhas] = useState<CampanhaResumo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [criando, setCriando] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", system: "" });
  const { notificar } = useNotificar();
  const inputImport = useRef<HTMLInputElement>(null);
  const [importPendente, setImportPendente] = useState<{ pacote: PacoteCampanha; msgErro: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const { campanhas } = await api.listarCampanhas();
      setCampanhas(campanhas);
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar campanhas");
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const criar = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const { campanha } = await api.criarCampanha({
        name: form.name,
        description: form.description || undefined,
        system: form.system || undefined,
      });
      setCriando(false);
      setForm({ name: "", description: "", system: "" });
      aoAbrir(campanha.id);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao criar campanha");
    }
  };

  const importar = async (arquivo: File) => {
    try {
      const pacote = JSON.parse(await arquivo.text()) as PacoteCampanha;
      if (pacote?.versao !== 1 || !pacote.estado) throw new Error("Arquivo não é um pacote de campanha válido.");
      try {
        await api.importarCampanha(pacote, "nova");
        notificar("Campanha importada.", "sucesso");
      } catch (e) {
        const msgErro = e instanceof Error ? e.message : "Erro ao importar";
        // identificador já existente → oferece substituição explícita (exige ser mestre da campanha)
        if (!msgErro.includes("Já existe")) throw e;
        // Issue #157: a substituição só existe para o mestre da campanha
        // alvo — para jogador/espectador (ou campanha fora do escopo do
        // usuário) o backend responderia 403; nem oferecemos a ação.
        const alvo = campanhas.find((c) => c.id === pacote.campanhaId);
        if (!alvo || alvo.meuPapel !== "mestre" || alvo.meuStatus !== "ativo") { setErro(msgErro); return; }
        setImportPendente({ pacote, msgErro });
        return;
      }
      void carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao importar pacote");
    }
  };

  const confirmarSubstituir = async () => {
    if (!importPendente || ocupado) return;
    setOcupado(true);
    try {
      await api.importarCampanha(importPendente.pacote, "substituir", importPendente.pacote.campanhaId);
      setImportPendente(null);
      notificar("Campanha substituída pelo pacote importado.", "sucesso");
      void carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao substituir campanha");
    } finally {
      setOcupado(false);
    }
  };

  const dataAtualizacao = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("pt-BR");
  };

  return (
    <>
      {/* Protótipo #132 §3 — cabeçalho de página + CTA primário. */}
      <header className="pagina-cabecalho">
        <div>
          <h1>Minhas campanhas</h1>
          <p className="pagina-subtitulo">
            {carregando && campanhas.length === 0
              ? "Carregando suas campanhas…"
              : `${campanhas.length} campanha${campanhas.length === 1 ? "" : "s"} · seu papel em cada uma`}
          </p>
        </div>
        <div className="pagina-cabecalho-acao">
          <input ref={inputImport} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importar(f); e.target.value = ""; }} />
          <button className="secundario" onClick={() => inputImport.current?.click()}>Importar campanha</button>
          <button className="primario" onClick={() => setCriando((v) => !v)}>{criando ? "Fechar" : "Nova campanha"}</button>
        </div>
      </header>

      {erro && !criando && campanhas.length > 0 && <p className="erro" role="alert">{erro}</p>}

      {criando && (
        <section className="cartao">
          {erro && <p className="erro">{erro}</p>}
          <form className="formulario grade-2" onSubmit={criar}>
            <label>Nome da campanha<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} /></label>
            <label>Sistema de RPG<input placeholder="Ex.: Caçadores & Caçados, D&D, sistema próprio…" value={form.system} onChange={(e) => setForm({ ...form, system: e.target.value })} /></label>
            <label className="grade-2-span">Descrição<textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} /></label>
            <div className="linha">
              <button type="submit">Criar campanha</button>
              <button type="button" className="secundario" onClick={() => setCriando(false)}>Cancelar</button>
            </div>
          </form>
        </section>
      )}

      {carregando && campanhas.length === 0 && (
        <div className="grade-campanhas-skeleton" aria-hidden="true">
          {[0, 1, 2].map((i) => <div key={i} className="campanha-skeleton" />)}
        </div>
      )}

      {!carregando && erro && campanhas.length === 0 && (
        <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>
      )}

      {!carregando && !erro && campanhas.length === 0 && !criando && (
        <EstadoVazio icone="campanhas">
          Nenhuma campanha ainda. Crie a primeira para começar.
        </EstadoVazio>
      )}

      {campanhas.length > 0 && (
        <div className="grade-campanhas">
          {campanhas.map((c) => {
            const ambiente = ambienteDeCampanha(c.id);
            return (
            <section
              key={c.id}
              className="cartao cartao-campanha cartao-campanha-imersivo"
              role="button"
              tabIndex={0}
              aria-label={`Abrir campanha ${c.name}`}
              onClick={() => aoAbrir(c.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  aoAbrir(c.id);
                }
              }}
            >
              <img
                className="cartao-campanha-fundo"
                src={ambiente.imagem}
                alt=""
                onError={(event) => { event.currentTarget.style.display = "none"; }}
                loading="lazy"
                decoding="async"
                style={{ objectPosition: ambiente.posicao }}
              />
              <div className="campanha-capa-badges">
                <span className={`badge badge-${c.status}`}>{statusLabel(c.status)}</span>
                <span className="badge">{papelLabel(c.meuPapel)}{c.meuStatus === "pendente" ? " · pendente" : c.meuStatus === "bloqueado" ? " · bloqueado" : ""}</span>
                {c.guildNome && <span className="badge">Guilda: {c.guildNome}</span>}
              </div>
              <div className="cartao-campanha-conteudo">
              <h3 className="cartao-campanha-nome">{c.name}</h3>
              {c.system && <p className="sistema">{c.system}</p>}
              <p className="campanha-meta">
                {dataAtualizacao(c.updatedAt) && `Atualizada em ${dataAtualizacao(c.updatedAt)}`}
              </p>
              <small className="campanha-foto-credito">Ambiente: {ambiente.autor} · Pexels</small>
              </div>
            </section>
            );
          })}
        </div>
      )}

      {importPendente && (
        <ModalConfirmar
          titulo="Substituir campanha"
          mensagem={`${importPendente.msgErro}\n\nDeseja SUBSTITUIR a campanha existente por este pacote? Um ponto de recuperação do estado atual será criado antes.`}
          rotuloConfirmar="Substituir"
          perigo
          ocupado={ocupado}
          aoConfirmar={() => void confirmarSubstituir()}
          aoCancelar={() => { if (!ocupado) { setImportPendente(null); setErro("Importação cancelada."); } }}
        />
      )}
    </>
  );
}
