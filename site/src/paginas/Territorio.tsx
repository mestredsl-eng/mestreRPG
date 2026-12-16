// Gestão Territorial (1.1.3 F4, #411): árvore hierárquica de
// territórios da campanha — leitura para todos os papéis; CRUD só
// mestre (UI esconde ações; servidor é a barreira real).
// Zoneamento/urbanismo são chaves canônicas de `data` — PATCH
// substitui `data` inteiro, então SEMPRE mesclamos {...atual.data}.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  api, ApiError,
  type Territorio, type TerritorioInput,
} from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";
import { Modal } from "../Modal";
import { ModalConfirmar } from "../Modal";
import { ambienteParaLugar } from "../ambientes";

function slugDe(nome: string) {
  return nome
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

type RegraZoneamento = { tipo: string; valor: string | number; descricao?: string };

function usoDoZoneamento(valor: unknown): string {
  // Compatibilidade de leitura: territórios legados ainda podem ter texto.
  if (typeof valor === "string") return valor;
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return "";
  const regras = (valor as { zone_rules?: unknown }).zone_rules;
  if (!Array.isArray(regras)) return "";
  const regraUso = regras.find((regra): regra is RegraZoneamento =>
    !!regra && typeof regra === "object"
      && (regra as RegraZoneamento).tipo === "uso"
      && typeof (regra as RegraZoneamento).valor === "string");
  return regraUso?.valor as string ?? "";
}

/** Atualiza somente a regra de uso; preserva altura, recuo e max_lotes. */
function zoneamentoComUso(valor: string, atual: unknown): Record<string, unknown> | undefined {
  const original = atual && typeof atual === "object" && !Array.isArray(atual)
    ? atual as Record<string, unknown>
    : {};
  const regrasAnteriores = Array.isArray(original.zone_rules)
    ? original.zone_rules.filter((regra): regra is RegraZoneamento =>
        !!regra && typeof regra === "object"
          && typeof (regra as RegraZoneamento).tipo === "string"
          && (regra as RegraZoneamento).tipo !== "uso"
          && (typeof (regra as RegraZoneamento).valor === "string"
            || typeof (regra as RegraZoneamento).valor === "number"))
    : [];
  const uso = valor.trim();
  const regras = uso
    ? [...regrasAnteriores, { tipo: "uso", valor: uso }]
    : regrasAnteriores;
  return regras.length ? { ...original, zone_rules: regras } : undefined;
}

interface FormTerritorio {
  modo: "criar" | "editar";
  alvo: Territorio | null;
  parentFixo: string | null;
  nome: string;
  slug: string;
  tipo: string;
  parentId: string; // "" = raiz
  zoneamento: string;
  urbanismo: string;
}

interface Props {
  campaignId: string;
  souMestre: boolean;
}

export default function TerritorioPagina({ campaignId, souMestre }: Props) {
  const [territorios, setTerritorios] = useState<Territorio[] | null>(null);
  const [orgaosPorTerritorio, setOrgaosPorTerritorio] = useState<Map<string, number>>(() => new Map());
  const [erro, setErro] = useState<string | null>(null);
  const [recolhidos, setRecolhidos] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<FormTerritorio | null>(null);
  const [excluindo, setExcluindo] = useState<Territorio | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erroForm, setErroForm] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const [t, resumo] = await Promise.all([
        api.territorios(campaignId),
        api.orgaosResumoTerritorios(campaignId),
      ]);
      setTerritorios(t.territorios);
      setOrgaosPorTerritorio(new Map(resumo.contagens.map((item) => [item.territoryId, item.total])));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar territórios.");
    }
  }, [campaignId]);

  useEffect(() => { void carregar(); }, [carregar]);

  // ---------- árvore client-side ----------
  const filhosDe = useMemo(() => {
    const mapa = new Map<string | null, Territorio[]>();
    for (const t of territorios ?? []) {
      const k = t.parentId ?? null;
      if (!mapa.has(k)) mapa.set(k, []);
      mapa.get(k)!.push(t);
    }
    for (const lista of mapa.values()) lista.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    return mapa;
  }, [territorios]);

  const raizes = filhosDe.get(null) ?? [];

  // descendentes de um nó (para excluir do select de parentId)
  const descendentesDe = useCallback((id: string): Set<string> => {
    const s = new Set<string>([id]);
    const fila = [id];
    while (fila.length) {
      const cur = fila.pop()!;
      for (const f of filhosDe.get(cur) ?? []) {
        if (!s.has(f.id)) { s.add(f.id); fila.push(f.id); }
      }
    }
    return s;
  }, [filhosDe]);

  // lista achatada p/ select hierárquico (indentação por profundidade)
  const opcoesParent = useCallback((excluir?: Set<string>) => {
    const out: { id: string; rotulo: string }[] = [];
    const visitar = (lista: Territorio[], prof: number) => {
      for (const t of lista) {
        if (!excluir?.has(t.id)) out.push({ id: t.id, rotulo: `${"  ".repeat(prof)}${t.nome}` });
        visitar(filhosDe.get(t.id) ?? [], prof + 1);
      }
    };
    visitar(raizes, 0);
    return out;
  }, [filhosDe, raizes]);

  const alternar = (id: string) => {
    setRecolhidos((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  };

  // ---------- ações mestre ----------
  const abrirCriar = (parentId: string | null) => {
    setErroForm(null);
    setForm({
      modo: "criar", alvo: null, parentFixo: parentId,
      nome: "", slug: "", tipo: "", parentId: "", zoneamento: "", urbanismo: "",
    });
  };
  const abrirEditar = (t: Territorio) => {
    setErroForm(null);
    setForm({
      modo: "editar", alvo: t, parentFixo: null,
      nome: t.nome, slug: t.slug, tipo: t.tipo ?? "",
      parentId: t.parentId ?? "",
      zoneamento: usoDoZoneamento(t.data?.zoneamento),
      urbanismo: typeof t.data?.urbanismo === "string" ? t.data.urbanismo : "",
    });
  };

  const salvar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!form || ocupado) return;
    setOcupado(true);
    setErroForm(null);
    try {
      if (form.modo === "criar") {
        const dados: TerritorioInput = {
          nome: form.nome, slug: form.slug || slugDe(form.nome),
          parentId: form.parentFixo ?? (form.parentId || null),
          tipo: form.tipo || null,
          data: {
            ...(zoneamentoComUso(form.zoneamento, undefined)
              ? { zoneamento: zoneamentoComUso(form.zoneamento, undefined) }
              : {}),
            ...(form.urbanismo ? { urbanismo: form.urbanismo } : {}),
          },
        };
        await api.territorioCriar(campaignId, dados);
      } else if (form.alvo) {
        const alvo = form.alvo;
        // data substituída inteira no PATCH → mescla SEMPRE
        const dataMesclado: Record<string, unknown> = { ...(alvo.data ?? {}) };
        const zoneamentoAtualizado = zoneamentoComUso(form.zoneamento, alvo.data?.zoneamento);
        if (zoneamentoAtualizado) dataMesclado.zoneamento = zoneamentoAtualizado;
        else delete dataMesclado.zoneamento;
        if (form.urbanismo) dataMesclado.urbanismo = form.urbanismo;
        else delete dataMesclado.urbanismo;
        await api.territorioAtualizar(campaignId, alvo.id, {
          nome: form.nome,
          parentId: form.parentId || null,
          tipo: form.tipo || null,
          data: dataMesclado,
        });
      }
      setForm(null);
      await carregar();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setErroForm("Slug já está em uso nesta campanha. Escolha outro.");
      } else if (err instanceof ApiError && err.status === 400) {
        setErroForm("Dados inválidos — verifique nome, slug e hierarquia.");
      } else {
        setErroForm(err instanceof Error ? err.message : "Erro ao salvar território.");
      }
    } finally {
      setOcupado(false);
    }
  };

  const confirmarExcluir = async () => {
    if (!excluindo || ocupado) return;
    setOcupado(true);
    try {
      await api.territorioExcluir(campaignId, excluindo.id);
      setExcluindo(null);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao excluir território.");
      setExcluindo(null);
    } finally {
      setOcupado(false);
    }
  };

  // impacto da exclusão (P3 TG 7260852877): ON DELETE SET NULL afeta
  // SÓ os filhos diretos — eles viram raízes; netos+ mantêm o pai
  // (que passa a ser raiz). Órgãos da sede perdem territoryId.
  const impactoExclusao = (t: Territorio) => {
    const filhosDiretos = (filhosDe.get(t.id) ?? []).length;
    const nOrgaos = orgaosPorTerritorio.get(t.id) ?? 0;
    return { filhosDiretos, orgaos: nOrgaos };
  };

  const renderNo = (t: Territorio, prof: number): React.ReactNode => {
    const filhos = filhosDe.get(t.id) ?? [];
    const nOrgaos = orgaosPorTerritorio.get(t.id) ?? 0;
    const recolhido = recolhidos.has(t.id);
    const ambiente = t.tipo ? ambienteParaLugar([t.tipo], t.id) : null;
    return (
      <li key={t.id}>
        <div className="territorio-no" style={{ paddingLeft: `${prof * 1.25}rem` }}>
          {filhos.length > 0 ? (
            <button
              type="button"
              className="mini secundario"
              aria-expanded={!recolhido}
              aria-label={`${recolhido ? "Expandir" : "Recolher"} ${t.nome}`}
              onClick={() => alternar(t.id)}
            >{recolhido ? "▸" : "▾"}</button>
          ) : <span className="territorio-vazio" aria-hidden="true" />}
          {ambiente && (
            <img
              className="territorio-miniatura"
              src={ambiente.imagem}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              onError={(event) => { event.currentTarget.style.display = "none"; }}
            />
          )}
          <span className="territorio-nome">
            <strong>{t.nome}</strong>
            {t.tipo && <span className="meta"> · {t.tipo}</span>}
            <span className="meta">
              {" "}· {filhos.length} filho{filhos.length === 1 ? "" : "s"}
              {nOrgaos > 0 ? ` · ${nOrgaos} órgão${nOrgaos === 1 ? "" : "ãos"}` : ""}
            </span>
          </span>
          {souMestre && (
            <span className="territorio-acoes">
              <button type="button" className="mini" onClick={() => abrirCriar(t.id)}>+ Filho</button>
              <button type="button" className="mini secundario" onClick={() => abrirEditar(t)}>Editar</button>
              <button type="button" className="mini perigo" onClick={() => setExcluindo(t)}>Excluir</button>
            </span>
          )}
        </div>
        {filhos.length > 0 && !recolhido && (
          <ul className="territorio-filhos">{filhos.map((f) => renderNo(f, prof + 1))}</ul>
        )}
      </li>
    );
  };

  const emEdicao = form?.modo === "editar" ? form.alvo : null;
  const parentOptions = form
    ? opcoesParent(form.modo === "editar" && form.alvo ? descendentesDe(form.alvo.id) : undefined)
    : [];

  return (
    <section className="cartao">
      <div className="linha-entre">
        <div>
          <h2>Território</h2>
          <p className="meta">
            Divisões do mundo da campanha. {souMestre ? "Você pode criar, editar e excluir." : "Somente leitura."}
          </p>
        </div>
        {souMestre && <button type="button" className="mini" onClick={() => abrirCriar(null)}>+ Território raiz</button>}
      </div>

      {erro && <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>}
      {!erro && territorios === null && <EstadoCarregando>Carregando território…</EstadoCarregando>}
      {!erro && territorios !== null && territorios.length === 0 && (
        <EstadoVazio icone="vazio-lista">
          Nenhum território cadastrado.
          {souMestre && " Crie o primeiro para organizar o mundo."}
        </EstadoVazio>
      )}

      {!erro && territorios !== null && territorios.length > 0 && (
        <ul className="territorio-arvore" role="tree" aria-label="Hierarquia de territórios">
          {raizes.map((t) => renderNo(t, 0))}
        </ul>
      )}

      {/* Formulário criar/editar */}
      {form && (
        <Modal
          titulo={form.modo === "criar" ? "Novo território" : `Editar ${emEdicao?.nome ?? "território"}`}
          aoFechar={() => setForm(null)}
          ocupado={ocupado}
          acoes={<>
            <button type="button" className="secundario" onClick={() => setForm(null)} disabled={ocupado}>Cancelar</button>
            <button type="submit" form="form-territorio" className="primario" disabled={ocupado}>
              {ocupado ? "Salvando…" : form.modo === "criar" ? "Criar" : "Salvar"}
            </button>
          </>}
        >
          <form id="form-territorio" className="formulario" onSubmit={salvar}>
            {erroForm && <p className="erro" role="alert">{erroForm}</p>}
            <label>Nome
              <input
                value={form.nome}
                onChange={(e) => {
                  const nome = e.target.value;
                  setForm((f) => f ? { ...f, nome, slug: f.modo === "criar" ? slugDe(nome) : f.slug } : f);
                }}
                required minLength={2} maxLength={200}
              />
            </label>
            {form.modo === "criar" && (
              <label>Slug
                <input
                  value={form.slug}
                  onChange={(e) => setForm((f) => f ? { ...f, slug: e.target.value } : f)}
                  placeholder={slugDe(form.nome) || "slug-kebab-case"}
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  title="Letras minúsculas, números e hífens"
                />
              </label>
            )}
            <label>Tipo
              <input
                value={form.tipo}
                onChange={(e) => setForm((f) => f ? { ...f, tipo: e.target.value } : f)}
                placeholder="país, estado, cidade, bairro…"
                maxLength={50}
              />
            </label>
            <label>Território pai
              <select
                value={form.modo === "criar" ? (form.parentFixo ?? form.parentId) : form.parentId}
                onChange={(e) => setForm((f) => f ? { ...f, parentId: e.target.value } : f)}
                disabled={form.modo === "criar" && form.parentFixo !== null}
              >
                <option value="">— Raiz (sem pai) —</option>
                {parentOptions.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
              </select>
            </label>
            <label>Uso do solo (regra de zoneamento)
              <textarea
                value={form.zoneamento}
                onChange={(e) => setForm((f) => f ? { ...f, zoneamento: e.target.value } : f)}
                rows={2}
                placeholder="Ex.: residencial, comercial, industrial…"
              />
            </label>
            <label>Urbanismo
              <textarea
                value={form.urbanismo}
                onChange={(e) => setForm((f) => f ? { ...f, urbanismo: e.target.value } : f)}
                rows={2}
                placeholder="Gabarito, ocupação, observações urbanísticas…"
              />
            </label>
          </form>
        </Modal>
      )}

      {/* Confirmação de exclusão com impacto */}
      {excluindo && (() => {
        const imp = impactoExclusao(excluindo);
        return (
          <ModalConfirmar
            titulo={`Excluir ${excluindo.nome}?`}
            mensagem={
              `O território "${excluindo.nome}" será removido permanentemente. ` +
              `${imp.filhosDiretos} filho(s) direto(s) virarão raízes` +
              ` (demais descendentes mantêm a hierarquia sob o novo pai)` +
              `${imp.orgaos > 0 ? ` e ${imp.orgaos} órgão(s) perderão a sede` : ""}. ` +
              `A ação fica registrada no histórico civil.`
            }
            rotuloConfirmar="Excluir"
            perigo
            ocupado={ocupado}
            aoConfirmar={() => void confirmarExcluir()}
            aoCancelar={() => setExcluindo(null)}
          />
        );
      })()}
    </section>
  );
}
