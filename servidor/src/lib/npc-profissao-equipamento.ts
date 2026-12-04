export interface EquipamentoProfissaoNpc {
  itens: string[];
  veiculosProprios: string[];
  veiculosFrota: string[];
  veiculoObrigatorio: boolean;
  armaProfissional: boolean;
}

export const PROFISSÕES = [
  "advogado", "medico", "engenheiro", "jornalista", "investigador",
  "policial", "professor", "arquiteto", "empresario", "contador",
  "administrador", "mecanico", "programador", "cientista", "artista",
  "comerciante", "cozinheiro", "motorista",
] as const;

export type ProfissaoNpc = typeof PROFISSÕES[number];

const MATRIZ: Record<ProfissaoNpc, EquipamentoProfissaoNpc> = {
  advogado: { itens: ["notebook", "smartphone_basico_de_uso_diario", "maleta_documentos"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  medico: { itens: ["kit_medico", "estetoscopio", "oximetro", "termometro_digital"], veiculosProprios: [], veiculosFrota: ["ambulancia"], veiculoObrigatorio: false, armaProfissional: false },
  engenheiro: { itens: ["estacao_total", "nivel_laser", "medidor_distancia_laser", "trena_de_cinco_metros", "maleta_ferramentas", "notebook_campo"], veiculosProprios: ["picape_4x4", "van"], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  jornalista: { itens: ["camera_fotografica", "gravador_video", "gravador_audio", "smartphone_intermediario", "notebook"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  investigador: { itens: ["kit_coleta_evidencias", "camera_fotografica", "gravador_depoimento", "maleta_documentos", "maleta_documentacao_forense"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  policial: { itens: ["pistola_servico", "municao_pistola", "colete_placas", "radio_ht", "tonfa", "coldre_cintura"], veiculosProprios: ["moto_policial", "hatch_comum"], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: true },
  professor: { itens: ["notebook", "smartphone_basico_de_uso_diario", "caderno_universitario_de_200_folhas", "mochila_escolar"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  arquiteto: { itens: ["estacao_total", "medidor_distancia_laser", "nivel_laser", "maleta_rigida", "notebook_campo", "tripe_profissional"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  empresario: { itens: ["notebook", "smartphone_avancado", "tablet_rugged"], veiculosProprios: ["sedan", "suv", "carro_hibrido"], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  contador: { itens: ["notebook", "smartphone_basico_de_uso_diario", "fichario_universitario"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  administrador: { itens: ["notebook", "smartphone_basico_de_uso_diario", "cadeira_escritorio", "mesa_escritorio"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  mecanico: { itens: ["maleta_ferramentas", "mult_ferramenta", "kit_reparo_campo", "multimetro", "alicate_amperimetro"], veiculosProprios: ["picape", "van"], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  programador: { itens: ["notebook", "tablet_rugged", "ssd_externo", "mochila_acolchoada_para_notebook"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  cientista: { itens: ["maleta_instrumentos_cientificos", "kit_pesquisa_biologica", "caderno_campo_cientifico", "maleta_rigida"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  artista: { itens: ["kit_desenho_profissional", "tintas_profissionais", "cavalete_pintura", "kit_fotografia", "maleta_rigida"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  comerciante: { itens: ["terminal_ponto_venda", "caixa_registradora_simples", "leitor_codigo_barras", "notebook", "smartphone_basico_de_uso_diario"], veiculosProprios: ["moto_urbana", "van"], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  cozinheiro: { itens: ["jogo_panelas_5_pecas", "frigideira_antiaderente"], veiculosProprios: [], veiculosFrota: [], veiculoObrigatorio: false, armaProfissional: false },
  motorista: { itens: ["smartphone_basico_de_uso_diario"], veiculosProprios: ["sedan", "hatch_comum", "picape", "moto_urbana"], veiculosFrota: ["van", "sedan", "moto_urbana"], veiculoObrigatorio: true, armaProfissional: false },
};

export function resolverEquipamentoProfissao(profissao: string): EquipamentoProfissaoNpc | null {
  return Object.prototype.hasOwnProperty.call(MATRIZ, profissao)
    ? MATRIZ[profissao as ProfissaoNpc]
    : null;
}
