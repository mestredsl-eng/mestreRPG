// Povoamento institucional NYC — campanha Caçadores & Caças.
// Cria NPCs via fábrica canônica (/npc/lotes) e vincula cada um a um
// órgão (org_members), à sede (current_place_id) e dá identidade.
// Uso: node _povoamento-nyc.mjs [--dry] [--so-lote] [--so-vincular]
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";

const CID = "7a1c9c2e-3c7a-4805-9145-d8622d755a36";
const TERR = "3662cc91-ab17-4a31-893c-690b0011b83c";
const API = "http://localhost:3001/api";
const DRY = process.argv.includes("--dry");
const SO_LOTE = process.argv.includes("--so-lote");
const SO_VINCULAR = process.argv.includes("--so-vincular");
const token = readFileSync("_devin-token.txt", "utf8").trim();
const cookie = "mestre_rpg_session=" + encodeURIComponent(token);
const db = new Database("banco/mestre-rpg.db", { readonly: true });

async function api(metodo, path, body) {
  const r = await fetch(API + path, {
    method: metodo,
    headers: { cookie, "content-type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await r.json(); } catch { }
  return { status: r.status, json };
}

// ---------- efetivos por órgão ----------
// [sigla, efetivo] — ordem = ordem de consumo dos NPCs do lote.
const EFETIVOS = [
  // Executivo / controle
  ["P.N.Y", 8], ["NYCC", 11], ["Comptroller", 3], ["Public Advocate", 3],
  ["IBO", 2], ["City Clerk", 3], ["MOCJ", 3], ["OCB", 2], ["NYCEDC", 3],
  ["SCA", 3], ["HDC", 3], ["Borough Presidents", 4], ["Community Boards", 3],
  // Segurança / justiça municipal
  ["NYPD", 12], ["FDNY", 10], ["NYCEM", 4], ["DOC", 6], ["DOP", 4],
  ["DOI", 4], ["LAW", 6], ["OATH", 3], ["CCRB", 3],
  // Saúde / assistência
  ["DOHMH", 8], ["H+H", 6], ["HRA/DSS", 5], ["DHS", 5], ["ACS", 5],
  ["NYC Aging", 4], ["DYCD", 4], ["DVS", 3],
  // Educação / cultura
  ["DOE", 10], ["CUNY", 5], ["DCLA", 3], ["SBS", 4], ["DCWP", 5],
  // Infraestrutura
  ["DOT", 6], ["DEP", 5], ["DSNY", 6], ["DDC", 4], ["DOB", 5], ["DCP", 4],
  ["HPD", 5], ["NYCHA", 4], ["NYC Parks", 4], ["TLC", 3], ["LPC", 3],
  // Administração / finanças
  ["DOF", 4], ["DCAS", 4], ["OMB", 4], ["OTI", 3], ["DORIS", 3],
  ["BIC", 2], ["COIB", 2], ["CFB", 2],
  // Legado municipal sem sede própria
  ["G.M", 4], ["S.O.I", 4],
  // Condais
  ["NY County DA", 3], ["Kings County DA", 3], ["Queens County DA", 3],
  ["Bronx County DA", 3], ["Richmond County DA", 3],
  // Estaduais
  ["NYSP", 6], ["DOCCS", 4], ["DCJS", 3], ["NYS AG", 4], ["NYSDOH", 4],
  ["NYSED", 4], ["NYSDOL", 3], ["UCS", 6],
  // Federais
  ["FBI NY", 6], ["USAO-SDNY", 5], ["ATF", 3], ["DEA NY", 3], ["ICE", 4],
  ["BOP", 3], ["SSA", 3], ["VA", 3], ["FEMA", 2], ["USPS", 4],
];

// cargos por família — títulos distintos dentro do órgão (regra: 1 ativo por cargo)
const CARGOS = {
  prefeitura: ["prefeito", "primeiro-subsídio", "secretário-chefe", "subprefeito", "assessor executivo", "analista de gabinete", "assessor de imprensa", "agente de protocolo", "assistente administrativo"],
  legislativo: ["presidente da câmara", "líder da maioria", "líder da minoria", "vereador", "vereador sênior", "assessor legislativo", "clerk da câmara", "analista de comissões", "assessor jurídico", "recepcionista", "agente de protocolo"],
  policia: ["comandante", "chefe de detectives", "chefe de patrulha", "detetive", "detetive sênior", "oficial", "sargento", "agente", "agente sênior", "motorista de viatura", "analista criminal", "despachante", "recepcionista", "clerk"],
  bombeiros: ["chefe de departamento", "comandante de batallhão", "capitão", "tenente", "bombeiro", "bombeiro sênior", "motorista de escada", "paramédico", "analista de emergências", "despachante", "clerk"],
  emergencia: ["coordenador", "chefe de operações", "especialista em desastres", "analista de risco", "comunicador de emergência", "motorista", "clerk"],
  justica_municipal: ["secretário", "vice-secretário", "procurador-chefe", "procurador", "advogado sênior", "advogado", "analista jurídico", "clerk", "recepcionista", "agente de serviço"],
  tribunal: ["juiz administrativo", "juiz administrativo sênior", "procurador do tribunal", "advogado", "analista de casos", "clerk", "recepcionista", "agente de serviço"],
  prisao: ["warden", "diretor assistente", "capitão de guarda", "guarda penitenciário", "guarda sênior", "clerk de registros", "assistente social", "motorista", "recepcionista", "analista de classificação"],
  probacao: ["diretor", "supervisor de probation", "oficial de probation", "oficial sênior", "analista de casos", "clerk", "recepcionista", "agente de campo"],
  investigacao: ["comissário", "deputy comissário", "investigador-chefe", "investigador", "analista forense", "clerk", "recepcionista"],
  saude: ["comissário de saúde", "vice-comissário", "diretor hospitalar", "diretor médico", "médico", "médico sênior", "enfermeiro-chefe", "enfermeiro", "técnico de enfermagem", "administrador hospitalar", "analista de saúde pública", "epidemiologista", "nutricionista", "clerk", "recepcionista"],
  educacao: ["chanceler", "vice-chanceler", "superintendente", "diretor escolar", "diretor assistente", "professor", "professor sênior", "coordenador pedagógico", "orientador educacional", "bibliotecário", "administrador escolar", "clerk", "recepcionista"],
  assistencia: ["comissário", "vice-comissário", "diretor de serviços", "supervisor de caso", "assistente social", "técnico em assistência", "agente de campo", "coordenador de programa", "clerk", "recepcionista"],
  cultura: ["comissário", "diretor de programa", "curador", "coordenador cultural", "especialista em arte", "agente de eventos", "clerk", "recepcionista"],
  desenvolvimento: ["presidente", "vice-presidente", "diretor de desenvolvimento", "analista econômico", "agente de negócios", "clerk", "recepcionista"],
  planejamento: ["diretor de planejamento", "urbanista sênior", "planejador urbano", "analista de zoneamento", "clerk", "recepcionista"],
  obras: ["comissário", "vice-comissário", "diretor de obras", "engenheiro-chefe", "engenheiro", "inspetor de obras", "arquiteto", "clerk", "recepcionista"],
  habitação: ["presidente", "vice-presidente", "diretor de habitação", "agente habitacional", "inspetor de moradia", "analista de financiamento", "clerk", "recepcionista"],
  transporte: ["comissário", "vice-comissário", "diretor de trânsito", "engenheiro de tráfego", "inspetor de trânsito", "planejador de rotas", "agente de campo", "clerk", "recepcionista"],
  saneamento: ["comissário", "diretor de tratamento", "engenheiro ambiental", "técnico de saneamento", "inspetor de águas", "operador de estação", "clerk", "recepcionista"],
  residuos: ["comissário", "diretor de operações", "supervisor de rotas", "motorista de coleta", "operador de usina", "reciclador", "clerk", "recepcionista"],
  finanças: ["comissário de finanças", "vice-comissário", "controlador", "auditor", "analista orçamentário", "agente de arrecadação", "clerk", "recepcionista"],
  administracao: ["diretor de serviços gerais", "diretor de pessoal", "gerente de compras", "analista administrativo", "clerk", "recepcionista", "motorista"],
  tecnologia: ["diretor de tecnologia", "chefe de inovação", "engenheiro de software", "analista de dados", "suporte técnico", "clerk"],
  arquivos: ["diretor de registros", "arquivista-chefe", "arquivista", "clerk de registros", "digitador", "recepcionista"],
  fiscalizacao: ["comissário", "diretor de fiscalização", "inspetor", "agente de fiscalização", "analista de licenças", "clerk", "recepcionista"],
  regulamentacao: ["comissário", "diretor de licenças", "agente de licenciamento", "inspetor", "analista de regras", "clerk", "recepcionista"],
  patrimonio: ["presidente", "diretor executivo", "diretor de ativos", "analista financeiro", "clerk", "recepcionista"],
  bolsa: ["executivo-chefe", "vice-presidente", "analista de bolsas", "agente de auxílio", "clerk", "recepcionista"],
  etnias: ["executivo regional", "diretor de campo", "agente especial", "analista", "clerk", "recepcionista"],
  condal_da: ["district attorney", "primeiro-assistente do da", "assistente do da", "deputy do da", "investigador do da", "clerk do da", "recepcionista"],
  estadual_policial: ["superintendente", "primeiro-capitão", "capitão", "tenente", "sargento", "trooper", "investigador estadual", "analista", "despachante", "clerk"],
  estadual_justica: ["comissário", "vice-comissário", "advogado-chefe", "advogado sênior", "advogado", "analista jurídico", "clerk", "recepcionista"],
  estadual_saude: ["comissário", "diretor de programa", "epidemiologista", "médico", "enfermeiro", "analista", "clerk", "recepcionista"],
  estadual_educacao: ["chanceler", "superintendente", "diretor de distrito", "professor", "analista de currículo", "clerk", "recepcionista"],
  estadual_trabalho: ["comissário", "diretor de enforcement", "investigador trabalhista", "analista de casos", "agente de campo", "clerk", "recepcionista"],
  estadual_correcoes: ["comissário", "diretor de", "superintendente de prisão", "capitão de guarda", "guarda", "clerk", "recepcionista"],
  estadual_courts: ["administrador judicial", "juiz supervisor", "juiz", "clerk-chefe", "clerk", "recepcionista", "agente de segurança"],
  federal_agencia: ["diretor de campo", "subdiretor", "agente especial", "agente sênior", "agente", "analista", "despachante", "clerk", "agente de suporte"],
  federal_usa: ["united states attorney", "primeiro-assistente", "assistente do us attorney", "deputy", "investigador federal", "analista", "clerk", "recepcionista"],
  federal_prisao: ["warden", "diretor assistente", "capitão", "guarda federal", "clerk", "recepcionista", "assistente social"],
  federal_social: ["comissário regional", "diretor de campo", "agente de serviço", "analista de benefícios", "clerk", "recepcionista"],
  federal_va: ["diretor regional", "chefe de serviços", "especialista em benefícios", "enfermeiro", "clerk", "recepcionista"],
  federal_emergencia: ["coordenador regional", "especialista em desastres", "analista de risco", "agente de campo", "clerk", "recepcionista"],
  federal_correios: ["gerente de estação", "supervisor de rota", "carteiro", "motorista", "clerk", "recepcionista"],
};

// família de cargos por sigla
const FAMILIA = {
  "P.N.Y": "prefeitura", "NYCC": "legislativo", "Comptroller": "finanças",
  "Public Advocate": "justica_municipal", "IBO": "finanças", "City Clerk": "arquivos",
  "MOCJ": "justica_municipal", "OCB": "negociacao", "NYCEDC": "desenvolvimento",
  "SCA": "obras", "HDC": "habitação", "Borough Presidents": "executivo_bairro",
  "Community Boards": "comunitario", "NYPD": "policia", "FDNY": "bombeiros",
  "NYCEM": "emergencia", "DOC": "prisao", "DOP": "probacao", "DOI": "investigacao",
  "LAW": "justica_municipal", "OATH": "tribunal", "CCRB": "fiscalizacao",
  "DOHMH": "saude", "H+H": "saude", "HRA/DSS": "assistencia", "DHS": "assistencia",
  "ACS": "assistencia", "NYC Aging": "assistencia", "DYCD": "assistencia",
  "DVS": "assistencia", "DOE": "educacao", "CUNY": "educacao", "DCLA": "cultura",
  "SBS": "desenvolvimento", "DCWP": "regulamentacao", "DOT": "transporte",
  "DEP": "saneamento", "DSNY": "residuos", "DDC": "obras", "DOB": "obras",
  "DCP": "planejamento", "HPD": "habitação", "NYCHA": "habitação",
  "NYC Parks": "parques", "TLC": "regulamentacao", "LPC": "patrimonio",
  "DOF": "finanças", "DCAS": "administracao", "OMB": "finanças", "OTI": "tecnologia",
  "DORIS": "arquivos", "BIC": "fiscalizacao", "COIB": "fiscalizacao", "CFB": "finanças",
  "G.M": "policia", "S.O.I": "obras",
  "NY County DA": "condal_da", "Kings County DA": "condal_da", "Queens County DA": "condal_da",
  "Bronx County DA": "condal_da", "Richmond County DA": "condal_da",
  "NYSP": "estadual_policial", "DOCCS": "estadual_correcoes", "DCJS": "estadual_justica",
  "NYS AG": "estadual_justica", "NYSDOH": "estadual_saude", "NYSED": "estadual_educacao",
  "NYSDOL": "estadual_trabalho", "UCS": "estadual_courts",
  "FBI NY": "federal_agencia", "ATF": "federal_agencia", "DEA NY": "federal_agencia",
  "ICE": "federal_agencia", "USAO-SDNY": "federal_usa", "BOP": "federal_prisao",
  "SSA": "federal_social", "VA": "federal_va", "FEMA": "federal_emergencia",
  "USPS": "federal_correios",
};

// famílias sem lista própria → listas genéricas de fallback
CARGOS.negociacao = ["diretor de negociações", "negociador-chefe", "negociador sênior", "negociador", "analista trabalhista", "clerk", "recepcionista"];
CARGOS.executivo_bairro = ["presidente do borough", "vice-presidente do borough", "diretor de operações", "agente comunitário", "clerk", "recepcionista"];
CARGOS.comunitario = ["coordenador comunitário", "membro de conselho", "agente de participação", "analista de necessidades", "clerk", "recepcionista"];
CARGOS.parques = ["administrador de parques", "diretor de parque", "guardião de parque", "jardineiro-chefe", "recepcionista", "agente de eventos"];

// nomes NYC-diversos (first + last), determinístico
const NOMES = ["James","Mary","Robert","Patricia","John","Jennifer","Michael","Linda","David","Elizabeth","William","Barbara","Richard","Susan","Joseph","Jessica","Thomas","Sarah","Charles","Karen","Christopher","Nancy","Daniel","Lisa","Matthew","Margaret","Anthony","Betty","Mark","Sandra","Donald","Ashley","Steven","Dorothy","Paul","Kimberly","Andrew","Emily","Joshua","Michelle","Kevin","Carol","Brian","Amanda","George","Melissa","Timothy","Deborah","Ronald","Stephanie","Edward","Rebecca","Jason","Laura","Jeffrey","Sharon","Ryan","Cynthia","Jacob","Kathleen","Gary","Amy","Nicholas","Angela","Eric","Shirley","Jonathan","Anna","Stephen","Brenda","Larry","Pamela","Justin","Emma","Scott","Nicole","Brandon","Helen","Benjamin","Samantha","Samuel","Katherine","Gregory","Christine","Alexander","Debra","Patrick","Rachel","Frank","Carolyn","Raymond","Janet","Jack","Carmen","Dennis","Maria","Jerry","Olivia","Tyler","Heather","Aaron","Diane","Jose","Julie","Adam","Joyce","Nathan","Victoria","Henry","Ruth","Douglas","Virginia","Zachary","Lauren","Peter","Kelly","Kyle","Christina","Walter","Joan","Ethan","Evelyn","Jeremy","Judith","Harold","Andrea","Keith","Hannah","Christian","Meghan","Roger","Cheryl","Terry","Jacqueline","Austin","Martha","Sean","Madison","Gerald","Teresa","Carl","Gloria","Harold","Sara","Dylan","Janice","Arthur","Ann","Lawrence","Abigail","Jordan","Sophia","Jesse","Frances","Bryan","Jean","Billy","Alice","Bruce","Judy","Gabriel","Isabella","Logan","Julia","Alan","Amber","Juan","Denise","Wayne","Danielle","Elijah","Marilyn","Randy","Beverly","Roy","Charlotte","Vincent","Natalie","Ralph","Theresa","Eugene","Diana","Russell","Brittany","Bobby","Alexis","Mason","Lori","Philip","Kayla","Louis","Megan","Willie","Alicia","Walter","Norma","Joe","Sara","Casey","Autumn","Hank","Sophie","George","Destiny","Alex","Faith","Abel","Jacqueline","Emma","Grace","Leo","Ruby","Owen","Hazel","Lucas","Lily","Caleb","Ava","Isaac","Olivia","Gabriel","Chloe","Mateo","Penelope","Julian","Layla","Jonah","Nora","Hudson","Zoe","Asher","Stella","Ezra","Aurora","Nathan","Naomi","Silas","Elena","Axel","Aria","Roman","Maya","Damian","Ivy","Nicolas","Eva","Emilio","Luna","Javier","Quinn","Adrian","Mila","Marcus","Skylar","Felix","Aubrey","Hugo","Elise","Joaquin","Athena","Rafael","Nova","Theo","Savannah","Oliver","Claire","Elian","Sadie","Leonardo","Bella","Samuel","Aaliyah","Mateo","Camila","Diego","Gianna","Santiago","Arianna","Enzo","Lydia","Dante","Ryleigh","Andres","Emery","Bautista","Cora","Emmanuel","Delilah","Thiago","Vivian","Valentin","Mackenzie","Breno","Melanie","Heitor","Jocelyn","Iker","Jaliyah","Alexandre","Tessa","Ignacio","Mia","Silas","Lina","Maximiliano","Nevaeh","Kevin","Sadie"];
const APELLIDOS = ["Smith","Johnson","Williams","Brown","Jones","Garcia","Miller","Davis","Rodriguez","Martinez","Hernandez","Lopez","Gonzalez","Wilson","Anderson","Thomas","Taylor","Moore","Jackson","Martin","Lee","Perez","Thompson","White","Harris","Sanchez","Clark","Ramirez","Lewis","Robinson","Walker","Young","Allen","King","Wright","Scott","Torres","Nguyen","Hill","Flores","Green","Adams","Nelson","Baker","Hall","Rivera","Campbell","Mitchell","Carter","Roberts","Gomez","Phillips","Evans","Turner","Diaz","Parker","Cruz","Edwards","Collins","Reyes","Stewart","Morris","Morales","Murphy","Cook","Rogers","Gutierrez","Ortiz","Morgan","Cooper","Peterson","Bailey","Reed","Kelly","Howard","Ramos","Kim","Cox","Ward","Richardson","Watson","Brooks","Chavez","Wood","James","Bennett","Gray","Mendoza","Ruiz","Hughes","Price","Alvarez","Castillo","Sanders","Patel","Myers","Long","Ross","Foster","Jimenez","Powell","Jenkins","Perry","Russell","Sullivan","Bell","Coleman","Butler","Henderson","Barnes","Gonzales","Fisher","Vasquez","Simmons","Romero","Jordan","Patterson","Alexander","Hamilton","Graham","Reynolds","Griffin","Wallace","Moreno","West","Cole","Hayes","Bryant","Herrera","Gibson","Ellis","Tran","Medina","Aguilar","Stevens","Murray","Ford","Castro","Marshall","Owens","Harrison","Fernandez","Mcdonald","Woods","Washington","Kennedy","Wells","Vargas","Henry","Chen","Freeman","Webb","Tucker","Guzman","Burns","Crawford","Olson","Simpson","Porter","Hunter","Gordon","Mendez","Silva","Shaw","Snyder","Mason","Dixon","Munoz","Hunt","Hicks","Holmes","Palmer","Wagner","Black","Robertson","Boyd","Rose","Stone","Salazar","Fox","Warren","Mills","Meyer","Rice","Schmidt","Garza","Daniels","Ferguson","Nichols","Stephens","Sutton","Weaver","Ryan","Gardner","Payne","Grant","Dunn","Kelley","Spencer","Hawkins","Arnold","Pierce","Vazquez","Hansen","Peters","Santos","Hart","Bradley","Knight","Elliott","Cunningham","Duncan","Armstrong","Hudson","Carroll","Lane","Riley","Andrews","Alvarado","Ray","Delgado","Berry","Perkins","Hoffman","Johnston","Matthews","Pena","Richards","Contreras","Willis","Carpenter","Lawrence","Sandoval","Guerrero","George","Chapman","Rios","Estrada","Ortega","Watkins","Greene","Nunez","Wheeler","Valdez","Harper","Burke","Larson","Santiago","Maldonado","Morales","Mcdaniel","Campos","Castaneda","Parks","Dawson","Flores","Washington","Serrano","Mckinney","Mullins","Whitney","Barker","Vega","Cannon","Lane","Pope","Reyes","Hayes","Herrera","Walters","Kane","Chambers","Daniels","Lawson","Osborne","Porter","Pruitt","Frost","Becker","Soto","Reeves","Conley","Palmer","Dawson","Pope","Hines","Juarez","Cervantes","Salinas","Escobar","Villarreal","Parrish","Powers","Mays","Duran","Rivas","Stokes","Mora","Williamson","Barajas","Jennings","Santana","Rocha","Hoover","Maynard","Joseph","Booker","Vazquez","Gallegos","Ochoa","Pratt","Underwood","Hodges","Morrow","Berry","Goodwin","Holt","Orr","Spence","Aiken","Mcdowell","Beck","Miller","Newton","Dorsey","Snow","Bauer","Norris","Hoffman","Wiggins","Pittman","Norman","Pollard","Pena","Haynes","Tapia","Frost","Underwood","Ochoa","Melendez","Hendricks","Sweeney","Parson","Franco","Villarreal","Hines","Hoffman","Becker","Burris","Riggs","Schneider","Bond","Mccoy","Buchanan","Hutchinson","Bridges","Hooper","Salazar","Gardner","Curry","Barton","Pruitt","Blankenship","Todd","Deleon","Pierce","Salas","Nguyen","Henson","Shelton","Barber","Mcdaniel","Pruitt","Dominguez","Cortes","Chambers","Koch","Lang","Massey","Riddle","Conner","Blair","Mayfield","Gross","Vaughn","Calderon","Cruz","Monroe","Hood","Ellison","Walls","Byrd","Hahn","Thompson","Heath","Blanco","Thomas","Landry","Rich","Doyle","Guerrero","Kent","Bollinger","Griffith","Golden","Robles","Hogan","Wolfe","Robbins","Pineda","Carter","Valentin","Chase","Villanueva","Camacho","Quinn","Brennan","Leonard","Yates","Blackburn","Marks","Drake","Johnston","Raymond","Shepherd","Edwards","Calhoun","Oconnor","Reese","Melton","Holden","Irwin","Hebert","Hampton","Mcbride","Butler","Huffman","Mcintyre","Mccormick","Stuart","Crane","Hardin","Bond","Becker","Cane","Valentine","Ferguson","Keller","Bowers","Duffy","McLaughlin","Pace","Quintana","Lamb","Bullock","Mcfarland","Wolff","Barger","Middleton","Pugh","Spikes","Odonnell","Odom","Hutchings","Bates","Boyce","Reyes","Caldwell","Bowman","Boyd","Herrera","McLean","Rodriquez","Ashton","Colon","Rose","Ramsey","Harmon","Covington","Cobb","Lynn","Pemberton","Boswell","Wiggins","Garrett","Huffman","Harrington","Griffin","Leach","Casas","Burke","Sims","Love","Heaton","Marks","Choi","Brunson","Guzman","Schaefer","Montoya","Chevalier","Carney","Merritt","Lowe","Beavers","Burnett","Mcintyre","Dinh","Lara","Bridges","Whitehead","Sosa","English","Martinez","Sweeney","Holland","Irwin","Huff","Gray","Trujillo","Koch","Cheng","Bowen","Pruitt","Golden","Vincent","Fleming","Schultz","Warner","Avery","Parrish","Coke","Durham","Hubbard","Cohen","Doyle","Edmonds","Hahn","Bell","Mcallister","Hines","Tate","Adams","Padilla","Henderson","Oliver","Vaughn","Dutton","Malone","Hancock","Bailey","Birch","Brantley","Boone","Browning","Brady","Hollis","Delgado","Erickson","Bobby","Moreno","Cassidy","Mcmillan","Lott","Lambert","Barrera","Shea","Holt","Bone","Beavers","Short","Cruz","Pena","Blair","Fowler","Meadows","Mcgee","Noble","Herrera","Stark","Collier","Crown","Wagner","Vasquez","Cervantes","Franco","Mcclain","Barlow","Salinas","Watkins","Mcculloch","Stephenson","Dunlap","Hess","Burt","Harris","Brantley","Minor","Drummond","Mills","Harmon","Bastidas","Mcdonald","Harrington","Mejia","Dorsey","Carver","Mcintyre","Bagley","Mercado","Brower","Emerson","Dupree","Wyatt","Quintana","Duffy","Serrano","Hutchins","Ayers","Rose","Cannon","Cook","Brooks","Osborne","Reid","Jones","Short","Bowers","Snider","Fields","Ramirez","Bowers","Roth","Burnett","Powers","Ernst","Castillo","Sexton","Grimes","Davis","Schmitt","Townsend","Hood","Kaufman","Cantrell","Cooper","Quinn","Figueroa","Burns","Mckinney","Walker","Kirk","Johnston","Oconnell","Hopkins","Anderson","Ochoa","Sparks","Beasley","Oconnor","Green","Pinkerton","Fletcher","Mcneil","Ferris","Lamb","Snow","Solis","Aguirre","Moon","Sanford","Mayfield","White","Villarreal","Townsend","Chavez","Valdez","Whitaker","Braun","Sisson","Porter","Bush","Mcclellan","Solomon","Mcconnell","Carney","Bishop","Bennett","Bond","Russell","Levine","Potts","Wilder","Lara","Koch","Singleton","Vaughn","Meadows","Carter","Swafford","Henley","Mcconnell","Hayward","Malone","Malone","Conley","Huggins","Briceno","Hanson","Riddle","Woods","Armstrong","Collins","Gibson","Brewer","Mullen","Chang","Lowe","Cochran","Curran","Calhoun","Langley","Perdue","Hobbs","Crawford","Voss","Dean","Baugh","Curry","Eaton","Pruitt","Sawyer","Choi","Obrien","Rivers","Acker","Decker","Stewart","Potts","Knox","Dooley","Nash","Whitt","Kirkland","Cannon","Barbosa","Springer","Iverson","Skidmore","Longoria","Harper","Collier","Hickman","Joshi","Montgomery","Briseno","Rosales","Whitney","Oswald","Hampton","Brennan","Beckett","Moran","Rinaldi","Whitmire","Streeter","Homan","Marquez","Haslam","Krebs","Pike","Calloway","Lowe","Briones","Mercer","Chalmers","Flynn","Beeler","Lockwood","Frost","Hatcher","Green","Normand","Box","Wagner","Stallings","Forbes","Chambers","May","Daniel","Krueger","Prince","Aguayo","White","Harrison","Gray","Blake","Lang","Morse","Mansfield","Barrett","Vine","Blackwell","Hawkins","Crowe","Koch","Lott","Petty","Burch","Moon","Hunt","Jacobson","Ayala","Lombardi","Brady","Massey","Huang","Mills","Isaacs","Turner","Summers","Strickland","Curtis","Warfield","Pate","Parsons","Short","Brackett","Moody","Mcfadden","Mckenzie","Dunbar","Grimes","Choi","Ponce","Hartley","Rios","Doyle","Ellery","Sawyer","Lowe","Briggs","Hart","Dominguez","Vazquez","Farmer","Bentley","Kidd","Stout","Davis","Meyer","Santos","Mciver","Cherry","Blanchard","Moreland","Roe","Browning","Black","Bobo","Boudreaux","Levitt","Langan","Rood","Jablonski","Beall","Traylor","Brawner","Caraway","Bacon","Soileau","Mantz","Pfeifer","Sabin","Teel","Dill","Beavers","Snead","Lacy","Creel","Lowrey","Tullis","Gunter","Thibodeaux","Hebert","Landry","Fontenot","Delcambre","Broussard","Juneau","Amedee","Rabalais","Robichaux","Mouton","Boudreaux","Cormier","Sam","Labbe","Schmieder","Chimento","Ryals","Cabrera","Burroughs","Pena","Gutter","Amador","Sanchez","Quintero","Leal","Deanda","Serna","Maldonado","Trevino","Cantú","Padilla","Galvan","Villarreal","Rocha","Salinas","Pena","Hinojosa","Medrano","Carrillo","De La Cruz","Duran","Ayala","Lozano","Valenzuela","Chapa","Rosas","Nieto","Martinez","Martinez","Cisneros","Santos","Barrientos","Maldonado","Sanchez","Ramos","Quintana","Nieves","Acosta","Arriaga","Baca","Cervantes","Chavarria","Escalante","Gallegos","Gonzales","Herrera","Ibarra","Jimenez","Lemus","Mata","Nava","Olivas","Peralta","Pineda","Ponce","Quintero","Rios","Romo","Salgado","Sierra","Soliz","Tapia","Torres","Trujillo","Uresti","Valdez","Vargas","Velasquez","Villanueva","Zavala","Zepeda","Acuna","Arellano","Avila","Baeza","Banuelos","Barajas","Becerra","Benavides","Benitez","Blanco","Bonilla","Bravo","Cabral","Camacho","Castaneda","Cepeda","Cervantes","Chairez","Cobos","Contreras","Coronado","Cortez","Cortez","Covarrubias","Cruz","Cuevas","Delgado","Duenas","Duron","Elizondo","Enciso","Ernst","Escobedo","Estrada","Fajardo","Farias","Figueroa","Flores","Fuentes","Gaona","Garcia","Garza","Godines","Gomez","Gonzalez","Guajardo","Guevara","Guzman","Hinojosa","Huerta","Ibarra","Iniguez","Jaimes","Jasso","Lara","Ledesma","Levario","Llamas","Lobato","Loera","Lomeli","Luna","Maldonado","Manriquez","Marquez","Martin","Mata","Medina","Mejia","Mendez","Molina","Mora","Morales","Morin","Muro","Navarro","Nava","Nieves","Olvera","Orozco","Ortega","Pacheco","Padilla","Palacios","Palomo","Parra","Parson","Pena","Perales","Pineda","Polanco","Ponce","Potts","Proa","Quiroz","Quintero","Quintanilla","Rangel","Razo","Reyes","Rincon","Robles","Rodriguez","Rojas","Rosales","Salcedo","Salinas","Sanchez","Sandoval","Santos","Sarmiento","Segura","Serrano","Sifuentes","Solorzano","Sosa","Tapia","Tejada","Tijerina","Toledo","Trejo","Trevino","Trujillo","Uresti","Valdivia","Valenzuela","Valles","Vazquez","Velasco","Vela","Villalobos","Villanueva","Ybarra","Yzaguirre","Zavala","Zelaya","Zuniga","Zuniga"];

// ---- nomes NYC-diversos adicionais (sobrenomes de outras origens)
const SOBRENOMES_NYC = ["Novak","Petrov","Kowalski","Novak","Schmidt","Weber","Muller","Schneider","Fischer","Weber","Meyer","Wagner","Becker","Hoffmann","Schulz","Koch","Richter","Klein","Wolf","Schroder","Neumann","Schwarz","Zimmermann","Braun","Kruger","Hofmann","Hartmann","Lange","Schmitt","Werner","Schmitz","Krause","Meier","Lehmann","Schmid","Schulze","Maier","Kohler","Herrmann","Konig","Walter","Mayer","Huber","Kaiser","Fuchs","Peters","Lang","Scholz","Moller","Weiss","Jung","Hahn","Vogel","Friedrich","Keller","Guichard","Moreau","Laurent","Simon","Michel","Lefebvre","Leroy","Roux","David","Bertrand","Morel","Fournier","Girard","Bonnet","Dupont","Lambert","Fontaine","Rousseau","Vincent","Muller","Faure","Andre","Mercier","Blanc","Guerin","Boyer","Garnier","Chevalier","Francois","Legrand","Gauthier","Perez","Gutierrez","Morales","Jimenez","Ruiz","Hernandez","Gonzalez","Gonzales","Torres","Flores","Rivera","Gomez","Diaz","Reyes","Cruz","Ortiz","Gutierrez","Chavez","Ramos","Guerrero","Mendoza","Castillo","Jimenez","Ruiz","Alvarez","Castillo","Morales","Gutierrez","Rodriguez","Martinez","Lopez","Gonzalez","Hernandez","Perez","Sanchez","Ramirez","Cruz","Flores","Rivera","Gomez","Diaz","Reyes","Morales","Ortiz","Gutierrez","Chavez","Ramos","Guerrero","Mendoza","Castillo","Jimenez","Ruiz","Alvarez","Castillo","Morales","Gutierrez","Rodriguez","Martinez","Lopez","Gonzalez","Hernandez","Perez","Sanchez","Ramirez","Cruz","Flores","Rivera","Gomez","Diaz","Reyes","Morales","Ortiz","Gutierrez","Chavez","Ramos","Guerrero","Mendoza","Castillo","Jimenez","Ruiz","Alvarez","Castillo"];

const SOBRENOMES = [...new Set([...APELLIDOS, ...SOBRENOMES_NYC])];

// ---- rotina/expediente por família (persistido em data.__institucional)
const ROTINA = {
  prefeitura: "Seg–sex 9h–17h, City Hall; gabinete do prefeito.",
  legislativo: "Seg–sex 9h–18h, Council Chambers; sessões às terças/ quartas.",
  policia: "Turnos 8h rotativos (4×4 ou 5×2); plantão na sede.",
  bombeiros: "Escala 24h/48h; quartel-base na sede do corpo.",
  emergencia: "Plantão 24h; acionamento por NYCEM.",
  justica_municipal: "Seg–sex 9h–17h; protocolo no 100 Church Street.",
  tribunal: "Audiências seg–sex; expediente 9h–17h.",
  prisao: "Turnos carcerários 8h/16h; ronda interna.",
  probacao: "Seg–sex 9h–17h; visitas de campo agendadas.",
  investigacao: "Inquéritos sob demanda; escritório irregular.",
  saude: "Turnos hospitalares 7h/15h/23h; ambulatório seg–sex.",
  educacao: "Ano letivo; expediente 8h–16h30; recessos escolares.",
  assistencia: "Seg–sex 9h–17h; plantão de acolhida.",
  cultura: "Seg–sex 9h–17h; eventos noturnos/fins de semana.",
  desenvolvimento: "Seg–sex 9h–17h; missões externas.",
  planejamento: "Seg–sex 9h–17h; audiências públicas.",
  obras: "Seg–sex 7h–15h; vistoria de canteiro.",
  habitação: "Seg–sex 9h–17h; visitas a unidades.",
  transporte: "Turnos operacionais; inspeção viária.",
  saneamento: "Turnos de estação; ronda de rede.",
  residuos: "Coleta noturna/diurna por rota; usina 24h.",
  finanças: "Seg–sex 9h–17h; fechamento mensal.",
  administracao: "Seg–sex 9h–17h; plantão de instalações.",
  tecnologia: "Seg–sex 9h–18h; plantão de sistemas.",
  arquivos: "Seg–sex 9h–17h; janela de protocolo.",
  fiscalizacao: "Seg–sex 9h–17h; fiscalização externa.",
  regulamentacao: "Seg–sex 9h–17h; balcão de licenças.",
  patrimonio: "Seg–sex 9h–17h; assembleias de cotistas.",
  bolsa: "Seg–sex 9h–17h; atendimento a beneficiários.",
  etnias: "Turnos de operação; acionamento tático.",
  condal_da: "Seg–sex 9h–17h; audiências nos fóruns condais.",
  estadual_policial: "Turnos 8h rotativos; destacamentos regionais.",
  estadual_justica: "Seg–sex 9h–17h; Albany/sede regional.",
  estadual_saude: "Plantão epidemiológico; campanhas sazonais.",
  estadual_educacao: "Ano letivo; supervisão de distritos.",
  estadual_trabalho: "Seg–sex 9h–17h; fiscalização de campo.",
  estadual_correcoes: "Turnos carcerários; gestão de unidades.",
  estadual_courts: "Audiências diárias; expediente forense.",
  federal_agencia: "Turnos 8h; operações e inquéritos.",
  federal_usa: "Seg–sex 9h–17h; tribunal federal.",
  federal_prisao: "Gestão de unidade; turnos de custódia.",
  federal_social: "Seg–sex 9h–17h; agências de campo.",
  federal_va: "Seg–sex 8h–16h30; atendimento a veteranos.",
  federal_emergencia: "Plantão 24h; resposta a desastres.",
  federal_correios: "Turnos de triagem/entrega; rota diária.",
};

// ---------- execução ----------
const total = EFETIVOS.reduce((s, [, n]) => s + n, 0);
console.log("Total de NPCs planejados:", total);

// 1) garantir lote com NPCs suficientes
let loteId = null;
if (!SO_VINCULAR) {
  const r = await api("POST", `/campaigns/${CID}/npc/lotes`, {
    quantidade: total, perfil: "profissional",
    escopo: { territorios: [TERR] },
    seed: "povoamento-nyc-v1",
    blocoTamanho: 250,
    diretorioPadrao: "catalogo",
    requestId: "povoamento-nyc-v1",
  });
  if (r.status >= 400) { console.error("criar lote falhou:", r.status, JSON.stringify(r.json)); process.exit(1); }
  loteId = r.json.lote.id;
  console.log("lote:", loteId, r.json.lote.status, "replay:", r.json.replay);
  const c = await api("POST", `/campaigns/${CID}/npc/lotes/${loteId}/commit`, { limiteBlocos: 10 });
  console.log("commit:", c.status, JSON.stringify(c.json).slice(0, 300));
}

// 2) coletar characterIds do lote (materializados)
const itens = db.prepare(
  "select character_id, indice from npc_lote_itens where lote_id=? and status_item='materializado' order by indice"
).all(loteId ?? db.prepare("select id from npc_lotes where campaign_id=? order by created_at desc limit 1").get(CID).id);
console.log("NPCs materializados:", itens.length);

// 3) mapa órgão → {id, lugares[]}
const orgaos = db.prepare("select id, sigla, nome from public_organs where campaign_id=?").all(CID);
const porSigla = new Map(orgaos.map((o) => [o.sigla, o]));
const lugares = db.prepare("select id, nome, organ_id from world_places where campaign_id=? and organ_id is not null order by created_at").all(CID);
const lugPorOrgao = new Map();
for (const l of lugares) {
  if (!lugPorOrgao.has(l.organ_id)) lugPorOrgao.set(l.organ_id, []);
  lugPorOrgao.get(l.organ_id).push(l);
}

// 4) vincular
let cursor = 0, ok = 0, falhas = [];
const relatorio = [];
for (const [sigla, n] of EFETIVOS) {
  const orgao = porSigla.get(sigla);
  if (!orgao) { falhas.push(`${sigla}: órgão não encontrado`); continue; }
  const familia = FAMILIA[sigla] ?? "justica_municipal";
  const cargos = CARGOS[familia] ?? CARGOS.justica_municipal;
  const lugaresOrg = lugPorOrgao.get(orgao.id) ?? [];
  const rotina = ROTINA[familia] ?? "Seg–sex 9h–17h.";
  let colocados = 0;
  for (let i = 0; i < n && cursor < itens.length; i++, cursor++) {
    const item = itens[cursor];
    const charId = item.character_id;
    if (DRY) { colocados++; continue; }
    const cargo = cargos[i % cargos.length] + (i >= cargos.length ? ` ${i + 1}` : "");
    // nome NYC-diverso determinístico
    const nome = `${NOMES[(cursor * 7 + 3) % NOMES.length]} ${SOBRENOMES[(cursor * 11 + 5) % SOBRENOMES.length]}`;
    // renomear
    const rp = await api("PATCH", `/campaigns/${CID}/characters/${charId}`, { name: nome });
    if (rp.status >= 400) falhas.push(`${sigla}/${cargo}: rename ${rp.status}`);
    // dados institucionais (rotina/cargo em __institucional — chave extra em data)
    const rd = await api("PATCH", `/campaigns/${CID}/characters/${charId}`, {
      data: { __institucional: { orgaoSigla: sigla, cargo, rotina, familia } },
    });
    if (rd.status >= 400) falhas.push(`${sigla}/${cargo}: data ${rd.status} ${JSON.stringify(rd.json).slice(0, 120)}`);
    // vínculo org_members
    const rm = await api("POST", `/campaigns/${CID}/orgaos/${orgao.id}/membros`, { characterId: charId, cargo });
    if (rm.status >= 400) falhas.push(`${sigla}/${cargo}: membro ${rm.status} ${JSON.stringify(rm.json).slice(0, 120)}`);
    else colocados++;
    // sede (round-robin entre lugares do órgão, se houver)
    if (lugaresOrg.length) {
      const lugar = lugaresOrg[i % lugaresOrg.length];
      const rl = await api("POST", `/campaigns/${CID}/personagens/${charId}/reposicionar`, { placeId: lugar.id });
      if (rl.status >= 400) falhas.push(`${sigla}/${cargo}: lugar ${rl.status}`);
    }
  }
  relatorio.push(`${sigla}: ${colocados}/${n}`);
  ok += colocados;
}
console.log("vinculados:", ok, "de", total);
console.log(relatorio.join("\n"));
if (falhas.length) { console.log("FALHAS:", falhas.length); console.log(falhas.slice(0, 30).join("\n")); }
