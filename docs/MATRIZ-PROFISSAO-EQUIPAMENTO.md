# MATRIZ PROFISSÃO × EQUIPAMENTO — v1.1.4 (N-EQP-1)

Contrato: TG `7418005865` (N-EQP) · Issue #522 §B · Refs #286.

Fonte de itens: `acervo/pacote-completo-cacadores-cacados.v4.json` (itens `kind:"item"` e `kind:"veiculo"`). Chaves abaixo são as `key` canônicas — **nunca inventar item**; onde o Acervo não cobre a necessidade, a lacuna está registrada nominalmente em "Lacunas".

Posse: `inventory_entries` (itens pessoais) / veículos canônicos / `equipment_entries` quando aplicável. Equipamento institucional não vira patrimônio do personagem: o gerador só poderá associá-lo após existir vínculo real e suporte de titularidade. Veículo de empresa/frota exige vínculo real (`employment`/`vehicle_rentals`/titularidade) — nunca cópia de item.

## 1. Matriz

| Profissão (key ruleset) | Equipamento de trabalho — chaves canônicas | Veículo | Observação |
|---|---|---|---|
| `advogado` | `notebook`, `smartphone_basico_de_uso_diario`, `maleta_documentos`, `fichario_universitario`, `porta_documentos_pessoal` | Não exige | Deslocamento em veículo comum; equipamento de escritório é patrimonial do escritório |
| `medico` | `kit_medico`, `estetoscopio`, `oximetro`, `termometro_digital`, `kit_primeiros_socorros`, `kit_trauma_avancado`, `oxigenio_portatil`, `maleta_rigida` | Ambulância apenas via emprego/frota (`ambulancia` é patrimônio da operadora); veículo próprio comum permitido | Equipamento hospitalar (monitor, ultrassom, ECG) é patrimonial da clínica — não do NPC |
| `engenheiro` | `estacao_total`, `nivel_laser`, `medidor_distancia_laser`, `trena_de_cinco_metros`, `nivel_de_bolha_pequeno`, `maleta_ferramentas`, `notebook_campo`, `receptor_gnss` | Não exige (deslocamento comum); `picape_4x4`/`van` quando a obra exigir | Estação total e GNSS são instrumentos de levantamento, não de escritório |
| `jornalista` | `camera_fotografica`, `gravador_video`, `gravador_audio`, `smartphone_intermediario`, `notebook` | Não exige | Microfone de estúdio é patrimônio de emissora |
| `investigador` | `kit_coleta_evidencias`, `camera_fotografica`, `gravador_depoimento`, `maleta_documentos`, `maleta_documentacao_forense`, `kit_impressao_digital`, `kit_croqui_local`, `lupa_forense`, `swab_forense` | Não exige | Kit pericial completo é material de equipe, não posse individual automática |
| `policial` | `pistola_servico` (ou `pistola_alta_capacidade`), `municao_pistola`, `colete_placas`, `capacete_operacional`, `luvas_operacionais`, `radio_ht`, `fone_comunicacao`, `tonfa`, `cassetete_profissional`, `coldre_cintura` | **Viatura = frota da corporação** (emprego); alternativa legal: `moto_policial` ou veículo comum próprio | **Lacuna:** não existe "viatura policial" canônica — não inventar; viatura é patrimônio institucional |
| `professor` | `notebook`, `smartphone_basico_de_uso_diario`, `caderno_universitario_de_200_folhas`, `mochila_escolar` | Não exige | Material didático (livros, quadro) é patrimonial da escola |
| `arquiteto` | `estacao_total`, `medidor_distancia_laser`, `nivel_laser`, `maleta_rigida`, `notebook_campo`, `tripe_profissional` | Não exige | **Lacuna:** não existe "prancheta de plantas"/"tubo porta-plantas" no Acervo — registrar; não substituir por item inventado |
| `empresario` | `notebook`, `smartphone_avancado`, `tablet_rugged` | Veículo próprio (`sedan`, `suv`, `carro_hibrido`) **ou** frota de empresa com autorização | Veículo é patrimônio da empresa quando usado em nome dela |
| `contador` | `notebook`, `smartphone_basico_de_uso_diario`, `fichario_universitario` | Não exige | **Lacuna:** não existe calculadora no Acervo — registrar; documentos fiscais são itens SUP XI (`contrato_trabalho`, guias tributárias) |
| `administrador` | `notebook`, `smartphone_basico_de_uso_diario`, `cadeira_escritorio`, `mesa_escritorio` | Não exige | Mobiliário é patrimonial do escritório |
| `mecanico` | `maleta_ferramentas`, `mult_ferramenta`, `kit_reparo_campo`, `multimetro`, `alicate_amperimetro`, `chave_inglesa_ajustavel`, `chave_phillips`, `trena_de_cinco_metros` | `picape`/`van` própria ou oficina da empresa | **Lacuna:** não existe scanner automotivo (OBD)/macaco/elevador no Acervo — registrar; elevador é patrimônio da oficina |
| `programador` | `notebook` ou `notebook_campo`, `tablet_rugged`, `ssd_externo`, `mochila_acolchoada_para_notebook` | Não exige | Equipamento de rack/servidor (`servidor_rack`, `switch_rede`) é patrimonial da empresa de TI |
| `cientista` | `maleta_instrumentos_cientificos`, `kit_pesquisa_biologica`, `caderno_campo_cientifico`, `maleta_rigida` | Não exige | Laboratório (`microscopio_laboratorio`, `centrifuga_laboratorial`, `capela_exaustao`) é patrimonial institucional |
| `artista` | `kit_desenho_profissional`, `tintas_profissionais`, `cavalete_pintura`, `kit_fotografia`, `maleta_rigida` | Não exige | Instrumentos musicais (`teclado_musical`, `violao`) só se a profissão for musicista — hoje cobertos pelo Acervo, sem profissão dedicada |
| `comerciante` | `terminal_ponto_venda`, `caixa_registradora_simples`, `leitor_codigo_barras`, `notebook`, `smartphone_basico_de_uso_diario` | `moto_urbana`/`van` para entregas, ou frota própria | PDV é patrimônio da loja; ambulante pode usar apenas smartphone |
| `cozinheiro` | `jogo_panelas_5_pecas`, `frigideira_antiaderente`, `facas` — **ver lacuna** | Não exige | **Lacuna:** não existe "jogo de facas profissionais"/"kit de cozinha profissional" no Acervo — registrar; fogão/eletrodomésticos são patrimônio do restaurante |
| `motorista` | `smartphone_basico_de_uso_diario` (GPS/app), `carteira_nacional_habilitacao` (CNH — documento, não equipamento) | **Obrigatório:** veículo próprio (`sedan`, `hatch_comum`, `picape`, `moto_urbana`) **ou** veículo de empresa/frota com autorização (`vehicle_rentals`/employment) | Regra expressa do Dono: motorista sem veículo utilizável não exerce a profissão |

## 2. Digital obrigatório do gerador (regra dos 90%)

Aplicável a **todo NPC gerado** (independente da profissão), exatamente `round(0.9 × N)` por lote com seed determinística por `requestId` (arredondamento explicitado no contrato N-EQP):

- Celular canônico: `celular_descartavel` (SUP I) ou `smartphone_basico_de_uso_diario`/`smartphone_intermediario`/`celular_basico_com_teclado_fisico` (SUP XII) — escolha única a fixar na geração.
- Competência na ficha: "Computador/Tecnologia" — candidatos existentes no ruleset: conhecimento `computador`, `informatica`, `computacao` ou talento `tecnologia` (`seed-regras.ts`). **Chave canônica a confirmar pelo TG** antes da geração; proposta: `tecnologia` (talento) OU `computador` (conhecimento) — documentar a escolha no PR de implementação.
- Posse ≠ competência: o gate de Internet existente (competência + dispositivo elegível) permanece intacto.
- Acesso compartilhado/frota: autorização real (`titularidade`/employment/`vehicle_rentals`), nunca cópia de item.

## 3. Lacunas do Acervo (reportar nominalmente — nunca inventar)

1. **Viatura policial** — não existe; usar patrimônio institucional ou veículo comum.
2. **Prancheta/tubo de plantas do arquiteto** — não existe.
3. **Calculadora** — não existe (contador/advogado).
4. **Scanner automotivo OBD / macaco / elevador de oficina** — não existe (mecânico).
5. **Jogo de facas profissionais / kit de cozinha profissional** — não existe (cozinheiro).
6. **Material didático do professor** (livros, quadro) — é patrimônio institucional.

## 4. Regras de geração (para N-EQP-2)

- A profissão é lida exclusivamente do campo da ficha vinculado a `kind:profissao`; texto livre não concede equipamento.
- Itens pessoais são gravados em `inventory_entries` com referência canônica `data.regra`; materiais institucionais (por exemplo, kit pericial, mobiliário de escritório e PDV de loja) não são atribuídos ao NPC sem vínculo e titularidade existentes. A arma profissional do policial é gravada em `equipment_entries`, sem duplicação no inventário e sem presumir que já esteja equipada. Cada referência pessoal exigida precisa existir e estar disponível no ruleset ativo. Se faltar qualquer item exigido, o NPC não é materializado e o item do lote fica em erro, sem patrimônio parcial.
- O motorista recebe um veículo pessoal apenas quando há uma chave `kind:veiculo` própria disponível no ruleset; sua referência fica em `vehicles.data.regra`, com `owner_type='personagem'`. O gerador não cria empresas, empregos, locações ou veículos de frota; acesso à frota exige os vínculos reais já existentes.
- Profissões sem correspondência na matriz não recebem patrimônio automático. As 18 profissões da matriz possuem itens explícitos, e apenas motorista exige veículo na geração.
- O gerador deve ser idempotente por `requestId`; lote de 40 → exatamente 36 NPCs com pacote digital. Essa distribuição digital é uma fatia separada e ainda não está implementada por esta integração.
- Persistência/restore/snapshot preservam posses (tabelas já cobertas pelo `EstadoCampanha`).
