/**
 * Fotografias de ambientação do Mestre RPG.
 *
 * As imagens são servidas pelo CDN oficial do Pexels e podem ser usadas
 * em projetos comerciais e modificadas sob a Licença Pexels. Créditos e
 * links individuais ficam em docs/CREDITOS-IMAGENS-AMBIENTACAO.md.
 *
 * A escolha por campanha é determinística: a mesma campanha mantém sua
 * capa entre recargas, sem persistir preferências nem alterar os dados.
 */
export interface AmbienteVisual {
  id: string;
  titulo: string;
  imagem: string;
  posicao: string;
  autor: string;
  pagina: string;
  /** Categorias de lugar para referência visual; nunca representam coordenadas ou rota. */
  tiposLugar?: readonly string[];
}

export const AMBIENTES_CAMPANHA: readonly AmbienteVisual[] = [
  {
    id: "rua-na-neblina",
    titulo: "Rua na neblina",
    imagem: "https://images.pexels.com/photos/16154272/pexels-photo-16154272/free-photo-of-fog-over-street-at-night.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 55%",
    autor: "Elina Volkova",
    pagina: "https://www.pexels.com/photo/fog-over-street-at-night-16154272/",
    tiposLugar: ["rua", "avenida", "cidade", "quadra", "logradouro", "vias", "ponte", "iluminacao_publica", "iluminacao", "centro", "territorio", "bairro", "praca"],
  },
  {
    id: "beco-noturno",
    titulo: "Beco noturno",
    imagem: "https://images.pexels.com/photos/22880023/pexels-photo-22880023/free-photo-of-a-dark-narrow-alley-in-a-city-at-night.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 55%",
    autor: "Burak Argun",
    pagina: "https://www.pexels.com/photo/a-dark-narrow-alley-in-a-city-at-night-22880023/",
    tiposLugar: ["beco","rua","cidade"],
  },
  {
    id: "hospital-abandonado",
    titulo: "Hospital abandonado",
    imagem: "https://images.pexels.com/photos/4863123/pexels-photo-4863123.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 52%",
    autor: "Jack Gittoes",
    pagina: "https://www.pexels.com/photo/hallway-in-abandoned-hospital-4863123/",
    tiposLugar: ["hospital","clinica","saude"],
  },
  {
    id: "igreja-abandonada",
    titulo: "Igreja abandonada",
    imagem: "https://images.pexels.com/photos/20272755/pexels-photo-20272755/free-photo-of-abandoned-church-hall.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 48%",
    autor: "Sonny Vermeer",
    pagina: "https://www.pexels.com/photo/abandoned-church-hall-20272755/",
    tiposLugar: ["igreja", "templo", "centro_comunitario_religioso", "comunidade_religiosa"],
  },
  {
    id: "floresta-nevoa",
    titulo: "Floresta na neblina",
    imagem: "https://images.pexels.com/photos/37127518/pexels-photo-37127518/free-photo-of-misty-forest-of-tall-evergreen-trees-in-fog.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 55%",
    autor: "eberhard grossgasteiger",
    pagina: "https://www.pexels.com/photo/misty-forest-of-tall-evergreen-trees-in-fog-37127518/",
    tiposLugar: ["floresta", "parque", "praca", "pracinha", "jardim_publico", "camping", "zona_rural", "pesqueiro", "area_de_lazer"],
  },
  {
    id: "catedral-noturna",
    titulo: "Catedral à noite",
    imagem: "https://images.pexels.com/photos/29494246/pexels-photo-29494246/free-photo-of-gothic-revival-church-architecture-at-night.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 52%",
    autor: "Liana Laur",
    pagina: "https://www.pexels.com/photo/gothic-revival-church-architecture-at-night-29494246/",
    tiposLugar: ["igreja","templo","monumento"],
  },
  {
    id: "rua-chuvosa-noite",
    titulo: "Rua movimentada à noite",
    imagem: "https://images.pexels.com/photos/30330591/pexels-photo-30330591.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 55%",
    autor: "Allen Boguslavsky",
    pagina: "https://www.pexels.com/photo/downtown-urban-street-at-night-with-traffic-lights-30330591/",
    tiposLugar: ["rua","avenida","cidade","centro"]
  },
  {
    id: "hospital-corredor-cadeiras",
    titulo: "Corredor de hospital",
    imagem: "https://images.pexels.com/photos/36883075/pexels-photo-36883075.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Van Mailian",
    pagina: "https://www.pexels.com/pt-br/foto/corredor-vazio-de-hospital-com-cadeiras-e-portas-abertas-36883075/",
    tiposLugar: ["hospital","clinica","saude"]
  },
  {
    id: "hospital-corredor-equipamentos",
    titulo: "Área clínica com equipamentos",
    imagem: "https://images.pexels.com/photos/36595248/pexels-photo-36595248.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Juan Moccagatta",
    pagina: "https://www.pexels.com/photo/empty-hospital-corridor-with-medical-equipment-36595248/",
    tiposLugar: ["hospital", "clinica", "posto_de_saude", "saude", "emergencia", "laboratorio", "laboratorio_de_analises", "ambulancia", "base_samu", "unidade_de_resgate"]
  },
  {
    id: "bairro-aereo",
    titulo: "Bairro visto de cima",
    imagem: "https://images.pexels.com/photos/33025687/pexels-photo-33025687.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Max Grakov",
    pagina: "https://www.pexels.com/photo/aerial-view-of-residential-neighborhood-with-roads-33025687/",
    tiposLugar: ["bairro", "cidade", "residencial", "territorio", "quadra", "logradouro", "terreno", "terreno_urbano", "imovel_comercial", "condominio", "imovel"]
  },
  {
    id: "vizinhanca-aerea",
    titulo: "Quadras residenciais",
    imagem: "https://images.pexels.com/photos/7937310/pexels-photo-7937310.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Pavel Danilyuk",
    pagina: "https://www.pexels.com/photo/aerial-shot-of-city-houses-and-buildings-7937310/",
    tiposLugar: ["bairro", "cidade", "residencial", "territorio", "quadra", "logradouro", "terreno", "terreno_urbano", "imovel_comercial", "condominio", "imovel"]
  },
  {
    id: "fabrica-antiga",
    titulo: "Interior de instalação industrial",
    imagem: "https://images.pexels.com/photos/40819906/pexels-photo-40819906.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 48%",
    autor: "Robert Schwarz",
    pagina: "https://www.pexels.com/photo/interior-of-an-abandoned-industrial-facility-40819906/",
    tiposLugar: ["fabrica", "industria", "instalacao", "galpao", "metalurgica", "textil", "industria_textil", "industria_alimenticia", "frigorifico", "madeireira", "industria_da_madeira", "usina", "mineracao", "extrativismo", "industria_quimica"]
  },
  {
    id: "galpao-abandonado",
    titulo: "Galpão industrial",
    imagem: "https://images.pexels.com/photos/35584369/pexels-photo-35584369.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Sergio Fdez",
    pagina: "https://www.pexels.com/photo/abandoned-industrial-warehouse-with-debris-35584369/",
    tiposLugar: ["galpao", "armazem", "deposito", "atacadista", "centro_de_distribuicao", "industria", "instalacao", "silo", "cooperativa_agro", "transportadora", "estoque", "deposito_logistico", "centro_logistico"]
  },
  {
    id: "corredor-escola",
    titulo: "Corredor de escola",
    imagem: "https://images.pexels.com/photos/35758721/pexels-photo-35758721.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Caleb Oquendo",
    pagina: "https://www.pexels.com/photo/empty-school-corridor-with-shiny-floor-35758721/",
    tiposLugar: ["escola", "universidade", "educacao", "creche", "centro_de_formacao", "centro_de_estudos", "centro_comunitario", "assistencia_social"]
  },
  {
    id: "quartel-bombeiros",
    titulo: "Garagem de bombeiros",
    imagem: "https://images.pexels.com/photos/30697913/pexels-photo-30697913.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "James Collington",
    pagina: "https://www.pexels.com/photo/fire-truck-in-station-garage-interior-shot-30697913/",
    tiposLugar: ["bombeiros","defesa_civil","quartel","emergencia","ambulancia","base_samu","unidade_de_resgate"]
  },
  {
    id: "garagem-estacionamento",
    titulo: "Garagem subterrânea",
    imagem: "https://images.pexels.com/photos/29601851/pexels-photo-29601851.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Jan van der Wolf",
    pagina: "https://www.pexels.com/photo/empty-underground-parking-garage-with-arrows-29601851/",
    tiposLugar: ["garagem", "estacionamento", "edificio", "locadora_de_veiculos", "estacionamento_publico", "garagem_publica"]
  },
  {
    id: "predio-residencial",
    titulo: "Edifício residencial",
    imagem: "https://images.pexels.com/photos/2909671/pexels-photo-2909671.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 40%",
    autor: "Emmanuel Codden",
    pagina: "https://www.pexels.com/photo/exterior-of-a-residential-block-in-city-2909671/",
    tiposLugar: ["apartamento", "moradia", "residencial", "bairro", "edificio_residencial", "condominio", "imovel_residencial"]
  },
  {
    id: "tribunal-madeira",
    titulo: "Interior de tribunal",
    imagem: "https://images.pexels.com/photos/14766052/pexels-photo-14766052.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Christian Wasserfallen",
    pagina: "https://www.pexels.com/photo/wooden-interior-of-a-courthouse-14766052/",
    tiposLugar: ["justica", "tribunal", "forum", "judiciario", "defensoria", "defensoria_publica", "cartorio", "registro_publico"]
  },
  {
    id: "camara-legislativa",
    titulo: "Câmara legislativa",
    imagem: "https://images.pexels.com/photos/32266769/pexels-photo-32266769.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Héctor Berganza",
    pagina: "https://www.pexels.com/photo/historic-legislative-assembly-chamber-interior-32266769/",
    tiposLugar: ["camara", "legislativo", "governo", "orgaos_publicos", "audiencia", "prefeitura", "orgao_municipal"]
  },
  {
    id: "estacao-metro",
    titulo: "Passagem de estação de metrô",
    imagem: "https://images.pexels.com/photos/7443603/pexels-photo-7443603.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Willian Santos",
    pagina: "https://www.pexels.com/photo/underground-hallway-of-subway-station-7443603/",
    tiposLugar: ["metro", "estacao", "transporte_publico", "mobilidade", "terminal", "onibus", "transporte_coletivo", "terminal_rodoviario"]
  },
  {
    id: "corredor-escuro",
    titulo: "Corredor institucional escuro",
    imagem: "https://images.pexels.com/photos/9358725/pexels-photo-9358725.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Julio Agreda",
    pagina: "https://www.pexels.com/photo/a-dark-hallway-of-a-building-9358725/",
    tiposLugar: ["corredor", "edificio", "predio_publico", "instituicao", "prisao", "presidio", "penitenciaria", "centro_de_detencao", "unidade_prisional"]
  },
  {
    id: "predio-abandonado-corredor",
    titulo: "Interior de prédio abandonado",
    imagem: "https://images.pexels.com/photos/1209962/pexels-photo-1209962.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Francesco Paggiaro",
    pagina: "https://www.pexels.com/photo/empty-hallway-1209962/",
    tiposLugar: ["predio","abandono","instalacao","edificio","exploracao"]

  },
  {
    id: "delegacia-moderna",
    titulo: "Fachada de delegacia moderna",
    imagem: "https://images.pexels.com/photos/35429950/pexels-photo-35429950/free-photo-of-modern-police-station-in-iceland-with-clock.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 50%",
    autor: "Zak Mir",
    pagina: "https://www.pexels.com/photo/modern-police-station-in-iceland-with-clock-35429950/",
    tiposLugar: ["policia", "delegacia", "seguranca_publica", "orgao_publico", "governo", "unidade_policial"]
  },
  {
    id: "prefeitura-fachada",
    titulo: "Fachada de prefeitura",
    imagem: "https://images.pexels.com/photos/7486749/pexels-photo-7486749.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 50%",
    autor: "Atypeek Dgn",
    pagina: "https://www.pexels.com/photo/city-hall-building-7486749/",
    tiposLugar: ["prefeitura", "governo_municipal", "orgaos_publicos", "governo", "edificio_publico", "orgao_municipal", "secretaria_municipal", "assistencia_social", "centro_comunitario"]
  },
  {
    id: "mercado-corredor",
    titulo: "Corredor de supermercado",
    imagem: "https://images.pexels.com/photos/7451936/pexels-photo-7451936.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 50%",
    autor: "Nothing Ahead",
    pagina: "https://www.pexels.com/photo/empty-hall-in-modern-supermarket-7451936/",
    tiposLugar: ["mercado", "mercearia", "supermercado", "comercio", "abastecimento", "varejo", "acougue", "peixaria", "hortifruti", "loja_de_conveniencia", "feira", "feira_informal", "mercado_informal", "cooperativa_de_credito", "caixa", "servicos_de_pagamento"]
  },
  {
    id: "farmacia-interior-historico",
    titulo: "Interior de farmácia",
    imagem: "https://images.pexels.com/photos/8667531/pexels-photo-8667531.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 50%",
    autor: "cottonbro studio",
    pagina: "https://www.pexels.com/photo/interior-of-a-vintage-pharmacy-8667531/",
    tiposLugar: ["farmacia","drogaria","comercio","saude","atendimento"]
  },
  {
    id: "terminal-onibus-noite",
    titulo: "Terminal de ônibus ao anoitecer",
    imagem: "https://images.pexels.com/photos/30164057/pexels-photo-30164057/free-photo-of-urban-bus-station-at-dusk-with-modern-architecture.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 50%",
    autor: "Yender Fonseca",
    pagina: "https://www.pexels.com/photo/urban-bus-station-at-dusk-with-modern-architecture-30164057/",
    tiposLugar: ["onibus", "terminal", "transporte_publico", "mobilidade", "estacao", "terminal_rodoviario", "transporte_coletivo"]
  },
  {
    id: "correios-caixas-postais",
    titulo: "Caixas postais de agência",
    imagem: "https://images.pexels.com/photos/12032762/pexels-photo-12032762.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 50%",
    autor: "David McElwee",
    pagina: "https://www.pexels.com/photo/room-with-lockers-12032762/",
    tiposLugar: ["correios", "agencia_postal", "servico_postal", "edificio_publico", "atendimento", "servico_de_entrega"]

  },
  {
    id: "banco-caixa-eletronico",
    titulo: "Autoatendimento bancário",
    imagem: "https://images.pexels.com/photos/36328523/pexels-photo-36328523.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Alec Adriano",
    pagina: "https://www.pexels.com/photo/modern-atm-machine-in-quiet-bank-lobby-36328523/",
    tiposLugar: ["banco", "agencia_bancaria", "financeiro", "caixa_eletronico", "servicos_financeiros", "cooperativa_de_credito", "cooperativa_credito", "seguradora", "corretora", "servicos_pagamento"]
  },
  {
    id: "restaurante-mesas",
    titulo: "Salão de restaurante",
    imagem: "https://images.pexels.com/photos/12835289/pexels-photo-12835289.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Jonathan Cooper",
    pagina: "https://www.pexels.com/photo/photo-of-a-dining-room-in-a-bar-12835289/",
    tiposLugar: ["restaurante", "lanchonete", "cafeteria", "bar", "alimentacao", "comercio", "hospitalidade", "boteco", "cafe", "bistro"]
  },
  {
    id: "estacao-ferroviaria",
    titulo: "Estação ferroviária",
    imagem: "https://images.pexels.com/photos/18324737/pexels-photo-18324737.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 55%",
    autor: "Emmanuel Codden",
    pagina: "https://www.pexels.com/photo/platform-on-train-station-18324737/",
    tiposLugar: ["trem","ferrovia","estacao","transporte_publico","mobilidade","terminal"]
  },
  {
    id: "hotel-recepcao",
    titulo: "Recepção de hotel",
    imagem: "https://images.pexels.com/photos/14025913/pexels-photo-14025913.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Quang Nguyen Vinh",
    pagina: "https://www.pexels.com/photo/reception-desk-in-hotel-lobby-14025913/",
    tiposLugar: ["hotel", "hospedagem", "pousada", "hostel", "camping", "turismo", "recepcao", "comercio", "agencia_de_turismo"]
  },
  {
    id: "terminal-aeroporto",
    titulo: "Terminal de aeroporto",
    imagem: "https://images.pexels.com/photos/36376791/pexels-photo-36376791.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "David Gan",
    pagina: "https://www.pexels.com/photo/serene-view-of-airport-terminal-interior-36376791/",
    tiposLugar: ["aeroporto","aviacao","terminal","transporte_aereo","mobilidade"]
  }
] as const;

/**
 * Fotografias Pexels adicionais para lugares cotidianos ainda sem
 * referência visual própria. Mantidas separadas das capas de campanha
 * para não alterar a seleção determinística já existente.
 */
export const AMBIENTES_LUGARES: readonly AmbienteVisual[] = [
  {
    id: "casa-residencial-sao-paulo",
    titulo: "Casa urbana em São Paulo",
    imagem: "https://images.pexels.com/photos/34105082/pexels-photo-34105082.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Emanuel Pedro",
    pagina: "https://www.pexels.com/photo/charming-urban-residential-facade-in-sao-paulo-34105082/",
    tiposLugar: ["casa","residencia","residencial","sobrado","moradia","imovel","imovel_residencial","moradia_unifamiliar", "casa_residencial"],
  },
  {
    id: "apartamentos-rua-moderna",
    titulo: "Apartamentos em rua residencial",
    imagem: "https://images.pexels.com/photos/34819643/pexels-photo-34819643.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Mahmoud Zakariya",
    pagina: "https://www.pexels.com/photo/modern-residential-street-with-apartment-buildings-34819643/",
    tiposLugar: ["apartamento","apartamentos","condominio","condominio_residencial","edificio_residencial","predio_residencial","conjunto_habitacional","bairro_residencial","residencial_vertical", "apartamento_residencial"],
  },
  {
    id: "posto-combustivel-noite",
    titulo: "Posto de combustível à noite",
    imagem: "https://images.pexels.com/photos/18686325/pexels-photo-18686325.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "LJs Journey",
    pagina: "https://www.pexels.com/photo/gas-station-at-night-18686325/",
    tiposLugar: ["posto", "posto_de_combustivel", "posto_de_gasolina", "combustivel", "gasolina", "diesel", "abastecimento", "estacao_de_servico", "eletroposto"],
  },
  {
    id: "oficina-mecanica",
    titulo: "Oficina mecânica",
    imagem: "https://images.pexels.com/photos/15489247/pexels-photo-15489247.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Jae Park",
    pagina: "https://www.pexels.com/photo/mechanics-at-a-car-garage-15489247/",
    tiposLugar: ["oficina", "oficina_mecanica", "mecanica", "autopecas", "borracharia", "centro_automotivo", "reparacao_automotiva", "garagem_mecanica", "auto_center", "guincho", "lava_rapido", "lavagem_automotiva", "eletroposto", "locadora_de_veiculos", "chaveiro", "grafica", "oficina_tecnica"],
  },
  {
    id: "fazenda-trator-gado",
    titulo: "Fazenda com trator e criação",
    imagem: "https://images.pexels.com/photos/37022189/pexels-photo-37022189.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Gönüldenbirkare",
    pagina: "https://www.pexels.com/photo/rustic-farm-scene-with-tractor-and-cow-in-field-37022189/",
    tiposLugar: ["fazenda", "sitio", "chacara", "ranch", "agricultura", "agropecuaria", "producao_rural", "zona_rural", "propriedade_rural", "curral", "estabulo", "haras", "criacao_animal", "granja", "laticinio", "pesqueiro", "cooperativa_agro", "consultoria_agronomica", "silo"],
  },
  {
    id: "motel-neon",
    titulo: "Motel com letreiro iluminado",
    imagem: "https://images.pexels.com/photos/35874862/pexels-photo-35874862.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Bjorn Pierre",
    pagina: "https://www.pexels.com/photo/neon-motel-sign-glowing-at-night-35874862/",
    tiposLugar: ["motel", "motel_urbano", "motel_de_estrada", "hospedagem_transitoria", "casa_prostituicao", "casa_de_prostituicao", "prostibulo", "bordel", "entretenimento_adulto"],
  },
  {
    id: "bar-noturno",
    titulo: "Bar e clube noturno",
    imagem: "https://images.pexels.com/photos/1398266/pexels-photo-1398266.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Sindre Fs",
    pagina: "https://www.pexels.com/photo/bar-interior-during-nighttime-1398266/",
    tiposLugar: ["bar", "pub", "boteco", "boate", "casa_noturna", "clube_noturno", "discoteca", "nightclub", "vida_noturna", "casa_de_show", "cabaré", "clube", "centro_esportivo", "salao_de_eventos"],
  },
  {
    id: "cemiterio-arborizado",
    titulo: "Cemitério arborizado",
    imagem: "https://images.pexels.com/photos/6841112/pexels-photo-6841112.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "RDNE Stock project",
    pagina: "https://www.pexels.com/photo/a-gravestones-in-the-cemetery-6841112/",
    tiposLugar: ["cemiterio", "cemiterio_jardim", "necropole", "campo_santo", "funeraria", "velorio", "crematorio", "jazigo", "floricultura_funeraria", "servico_funerario"],
  },
  {
    id: "concessionaria-showroom",
    titulo: "Concessionária de veículos",
    imagem: "https://images.pexels.com/photos/40895099/pexels-photo-40895099.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Vitaly Gariev",
    pagina: "https://www.pexels.com/photo/car-dealership-interaction-inside-modern-showroom-40895099/",
    tiposLugar: ["concessionaria","concessionaria_de_veiculos","revenda","revenda_de_veiculos","loja_de_veiculos","loja_veiculos","comercio_automotivo","showroom_automotivo","automoveis"],
  },
  {
    id: "padaria-artesanal",
    titulo: "Padaria e confeitaria",
    imagem: "https://images.pexels.com/photos/14220308/pexels-photo-14220308.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "merve emre",
    pagina: "https://www.pexels.com/photo/woman-working-in-bakery-14220308/",
    tiposLugar: ["padaria","panificadora","confeitaria","doceria","pao","panificacao","cafeteria_com_padaria"],
  },
  {
    id: "loja-materiais-construcao",
    titulo: "Loja de ferramentas e materiais",
    imagem: "https://images.pexels.com/photos/38575493/pexels-photo-38575493.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Joaquin Reyes Ramos",
    pagina: "https://www.pexels.com/pt-br/foto/variedade-diversificada-de-ferramentas-de-hardware-exibidas-na-loja-38575493/",
    tiposLugar: ["material_de_construcao", "materiais_de_construcao", "loja_de_material", "loja_de_ferragens", "ferragem", "ferramentas", "construcao", "home_center", "deposito_de_material", "chaveiro", "grafica", "oficina_tecnica"],
  },
  {
    id: "loja-roupas-boutique",
    titulo: "Loja de roupas e boutique",
    imagem: "https://images.pexels.com/photos/26292713/pexels-photo-26292713.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Noora",
    pagina: "https://www.pexels.com/photo/interior-of-a-clothing-store-26292713/",
    tiposLugar: ["loja_de_roupas","roupas","vestuario","boutique","moda","calcados","loja_de_calcados","acessorios","shopping_de_rua"],
  },
  {
    id: "shopping-mall-interior",
    titulo: "Shopping center",
    imagem: "https://images.pexels.com/photos/11412766/pexels-photo-11412766.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Arunodhai V",
    pagina: "https://www.pexels.com/photo/a-shopping-stores-inside-the-mall-11412766/",
    tiposLugar: ["shopping","shopping_center","shopping_mall","centro_comercial","galeria_comercial","centro_de_compras"],
  },
  {
    id: "estadio-futebol",
    titulo: "Estádio esportivo",
    imagem: "https://images.pexels.com/photos/28034625/pexels-photo-28034625.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Luiz Souza",
    pagina: "https://www.pexels.com/photo/a-soccer-stadium-with-empty-seats-and-a-green-field-28034625/",
    tiposLugar: ["estadio","estadio_de_futebol","arena","arena_esportiva","complexo_esportivo","campo_de_futebol","ginásio","ginasio","quadra_esportiva","centro_esportivo","esporte"],
  },
  {
    id: "academia-fitness",
    titulo: "Academia e centro fitness",
    imagem: "https://images.pexels.com/photos/7031705/pexels-photo-7031705.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Max Vakhtbovych",
    pagina: "https://www.pexels.com/photo/interior-of-modern-fitness-club-with-various-machines-and-equipment-7031705/",
    tiposLugar: ["academia", "academia_de_ginastica", "fitness", "musculacao", "centro_fitness", "centro_de_treinamento", "crossfit", "clube_esportivo", "clube", "centro_esportivo"],
  },
  {
    id: "obra-construcao-civil",
    titulo: "Obra de construção civil",
    imagem: "https://images.pexels.com/photos/38930448/pexels-photo-38930448.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Nguyễn Trường An Official",
    pagina: "https://www.pexels.com/photo/aerial-view-of-construction-site-with-cranes-38930448/",
    tiposLugar: ["obra","canteiro_de_obras","construtora","construcao_civil","empreendimento_imobiliario","edificio_em_construcao","loteamento","incorporadora"],
  },
  {
    id: "biblioteca-publica",
    titulo: "Biblioteca pública",
    imagem: "https://images.pexels.com/photos/6334916/pexels-photo-6334916.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "cottonbro studio",
    pagina: "https://www.pexels.com/photo/white-wooden-shelf-with-books-6334916/",
    tiposLugar: ["biblioteca","biblioteca_publica","arquivo_publico","arquivo_historico","centro_de_estudos","sala_de_leitura"],
  },
  {
    id: "porto-carga-containers",
    titulo: "Porto e terminal de cargas",
    imagem: "https://images.pexels.com/photos/28438301/pexels-photo-28438301.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Simon R. Minshall",
    pagina: "https://www.pexels.com/photo/shipping-containers-at-port-dock-workers-prepare-for-loading-28438301/",
    tiposLugar: ["porto", "porto_maritimo", "terminal_portuario", "cais", "doca", "terminal_de_cargas", "container", "logistica_portuaria", "importacao", "exportacao", "pesqueiro", "transportadora", "logistica"],
  },
  {
    id: "cinema-letreiro",
    titulo: "Cinema de rua",
    imagem: "https://images.pexels.com/photos/2927607/pexels-photo-2927607.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Darya Sannikova",
    pagina: "https://www.pexels.com/photo/movie-title-2927607/",
    tiposLugar: ["cinema","sala_de_cinema","cinema_de_rua","multiplex","sessao_de_cinema"],
  },
  {
    id: "teatro-auditorio",
    titulo: "Teatro e auditório",
    imagem: "https://images.pexels.com/photos/32704160/pexels-photo-32704160.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Miff Ibra",
    pagina: "https://www.pexels.com/photo/modern-theater-interior-with-seating-and-stage-32704160/",
    tiposLugar: ["teatro","casa_de_shows","casa_de_espetaculos","auditorio","sala_de_eventos","centro_cultural","salao_de_eventos"],
  },
  {
    id: "barbearia-salao",
    titulo: "Barbearia e salão",
    imagem: "https://images.pexels.com/photos/7518728/pexels-photo-7518728.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Pavel Danilyuk",
    pagina: "https://www.pexels.com/photo/the-interior-of-a-barber-shop-7518728/",
    tiposLugar: ["salao","salao_de_beleza","barbearia","cabeleireiro","estetica","manicure","servicos_pessoais"],
  },
  {
    id: "lavanderia-self-service",
    titulo: "Lavanderia self-service",
    imagem: "https://images.pexels.com/photos/16674237/pexels-photo-16674237.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Joaquin Carfagna",
    pagina: "https://www.pexels.com/photo/interior-of-laundromat-16674237/",
    tiposLugar: ["lavanderia","lavanderia_self_service","lavanderia_industrial","lavagem_de_roupas","tinturaria"],
  },
  {
    id: "escritorio-profissional",
    titulo: "Escritório profissional",
    imagem: "https://images.pexels.com/photos/8606292/pexels-photo-8606292.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Ryan Pilato",
    pagina: "https://www.pexels.com/photo/modern-office-interior-8606292/",
    tiposLugar: ["escritorio", "escritorio_profissional", "advocacia", "contabilidade", "consultoria", "empresa", "sede_de_empresa", "imobiliaria", "agencia_de_turismo", "cartorio", "corretora", "seguradora"],
  },
  {
    id: "estufa-producao-rural",
    titulo: "Estufa de produção agrícola",
    imagem: "https://images.pexels.com/photos/15876332/pexels-photo-15876332.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Jonathan Borba",
    pagina: "https://www.pexels.com/photo/interior-of-a-vegetable-greenhouse-15876332/",
    tiposLugar: ["plantacao","pomar","estufa","horta","horticultura","cultivo","agricultura_protegida","viveiro_de_mudas"],
  },
  {
    id: "casino-sala-jogos",
    titulo: "Salão de jogos",
    imagem: "https://images.pexels.com/photos/7594358/pexels-photo-7594358.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Pavel Danilyuk",
    pagina: "https://www.pexels.com/photo/a-group-of-people-sitting-at-a-gaming-table-7594358/",
    tiposLugar: ["cassino", "casino", "casa_de_jogos", "jogos_de_azar"],
  },
  {
    id: "subestacao-energia",
    titulo: "Subestação elétrica",
    imagem: "https://images.pexels.com/photos/28912007/pexels-photo-28912007.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Michael Pointner",
    pagina: "https://www.pexels.com/photo/high-voltage-transformers-at-austrian-power-plant-28912007/",
    tiposLugar: ["subestacao", "subestacao_eletrica", "energia", "usina", "usina_eletrica", "distribuidora_de_energia", "transformador", "rede_eletrica", "mina", "mineracao", "extrativismo", "infraestrutura_energia"],
  },
  {
    id: "clinica-veterinaria",
    titulo: "Clínica veterinária",
    imagem: "https://images.pexels.com/photos/6816859/pexels-photo-6816859.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Gustavo Fring",
    pagina: "https://www.pexels.com/photo/cat-at-the-veterinarian-6816859/",
    tiposLugar: ["veterinaria", "clinica_veterinaria", "hospital_veterinario", "pet_shop", "loja_agropecuaria", "atendimento_animal"],
  },
  {
    id: "apartamento-interior",
    titulo: "Interior de apartamento moderno",
    imagem: "https://images.pexels.com/photos/6588599/pexels-photo-6588599.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Max Vakhtbovych",
    pagina: "https://www.pexels.com/photo/interior-of-modern-apartment-living-room-6588599/",
    tiposLugar: ["apartamento_interior", "interior_apartamento", "interior_residencial", "interior_de_casa", "sala_de_estar", "sala_residencial", "imovel_mobiliado", "residencia_interior"],
  },
  {
    id: "loja-informatica",
    titulo: "Loja de informática",
    imagem: "https://images.pexels.com/photos/31145467/pexels-photo-31145467.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Andrei L",
    pagina: "https://www.pexels.com/photo/modern-computer-store-interior-with-desks-31145467/",
    tiposLugar: ["loja_de_informatica", "informatica", "loja_de_computadores", "loja_de_eletronicos", "eletronicos", "computadores", "telefonia", "loja_de_telefonia", "assistencia_tecnica", "assistencia_de_computadores"],
  },
  {
    id: "torre-telecomunicacoes",
    titulo: "Torre de telecomunicações",
    imagem: "https://images.pexels.com/photos/8719572/pexels-photo-8719572.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Ahsanjaya",
    pagina: "https://www.pexels.com/photo/a-cell-tower-8719572/",
    tiposLugar: ["telecom", "internet", "provedor_de_internet", "provedor_internet", "torre_de_telefonia", "torre_de_telecomunicacoes", "antena", "estacao_radio_base", "rede_movel", "telefonia_movel", "infraestrutura_de_comunicacao"],
  },
  {
    id: "estudio-radio-tv",
    titulo: "Estúdio de rádio e televisão",
    imagem: "https://images.pexels.com/photos/14699396/pexels-photo-14699396.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&fit=crop",
    posicao: "50% 50%",
    autor: "Isaiah Ekele",
    pagina: "https://www.pexels.com/photo/hand-on-a-broadcasting-mixer-14699396/",
    tiposLugar: ["radio", "radio_emissora", "televisao", "emissora_de_tv", "estudio_de_radio", "estudio_de_tv", "radiodifusao", "midia", "emissora", "estudio_de_comunicacao"],
  },
];

const CATALOGO_AMBIENTES_LUGARES: readonly AmbienteVisual[] = [
  ...AMBIENTES_CAMPANHA,
  ...AMBIENTES_LUGARES,
];

export const AMBIENTE_LOGIN = AMBIENTES_CAMPANHA[0]!;

function hashAmbiente(valor: string): number {
  let hash = 2166136261;
  for (let i = 0; i < valor.length; i += 1) {
    hash ^= valor.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

/** Associa uma capa estável à campanha sem usar Math.random().
 *  O catálogo inclui ambientes urbanos, rurais, comerciais e institucionais. */
export function ambienteDeCampanha(campanhaId: string): AmbienteVisual {
  return CATALOGO_AMBIENTES_LUGARES[hashAmbiente(campanhaId) % CATALOGO_AMBIENTES_LUGARES.length]!;
}

/**
 * Escolhe uma referência visual compatível com um tipo de lugar.
 * A imagem é ilustrativa: não contém coordenadas, endereços ou geometria
 * e jamais pode ser usada como fonte de rota ou localização física.
 */
export function ambienteParaLugar(tipos: readonly string[], referencia = ""): AmbienteVisual | null {
  const normalizarTipo = (tipo: string) => tipo
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  // Tipos cadastrados podem vir como "casa residencial" ou "oficina mecânica";
  // compare também cada palavra para não perder a imagem por uma variação de escrita.
  const entradas = tipos.map(normalizarTipo).filter(Boolean);
  const procurados = new Set(
    entradas.flatMap((normalizado) =>
      [normalizado, ...normalizado.split("_")].filter((parte) => parte.length >= 3)
    ),
  );
  // Correspondência exata sempre vence a aproximação por palavras.
  // Assim "casa residencial" não cai aleatoriamente numa foto genérica de bairro.
  const exatos = CATALOGO_AMBIENTES_LUGARES.filter((ambiente) =>
    ambiente.tiposLugar?.some((tipo) => entradas.includes(normalizarTipo(tipo)))
  );
  const candidatos = exatos.length
    ? exatos
    : CATALOGO_AMBIENTES_LUGARES.filter((ambiente) =>
        ambiente.tiposLugar?.some((tipo) => {
          const normalizado = normalizarTipo(tipo);
          return normalizado.split("_").some((parte) => procurados.has(parte));
        })
      );
  if (!candidatos.length) return null;
  const chave = referencia + "|" + [...entradas].sort().join(",");
  return candidatos[hashAmbiente(chave) % candidatos.length]!;
}
