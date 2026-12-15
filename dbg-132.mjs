import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("dbg-132");
const BANCO = `${DIR}/mestre-rpg-teste.db`;
await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://127.0.0.1:${porta}`;
const proc = subirServidor(porta, { banco: BANCO, arquivos: `${DIR}/arq`, backups: `${DIR}/bks` });
let browser = null;
try {
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { campanha: "Crônicas X" });
  const cookie = c.cookieMestre.split("=").slice(1).join("=");
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 768, height: 1024 } });
  await ctx.addCookies([{ name: "mestre_rpg_session", value: cookie, url: BASE }]);
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  const info = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const r = (el) => el ? JSON.parse(JSON.stringify(el.getBoundingClientRect())) : null;
    const btns = [...document.querySelectorAll(".topo-nav-primaria button")].map(b => ({ t: b.textContent.trim(), rect: r(b) }));
    const camp = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Campanhas");
    const cr = camp?.getBoundingClientRect();
    const cx = cr ? cr.left + cr.width / 2 : 0, cy = cr ? cr.top + cr.height / 2 : 0;
    const hit = cr ? document.elementFromPoint(cx, cy) : null;
    return {
      topoDisplay: getComputedStyle(q(".topo")).display,
      topoFlexWrap: getComputedStyle(q(".topo")).flexWrap,
      marca: r(q(".marca")), nav: r(q(".topo-nav")), util: r(q(".topo-nav-util")), prim: r(q(".topo-nav-primaria")),
      navScroll: q(".topo-nav") ? { sw: q(".topo-nav").scrollWidth, cw: q(".topo-nav").clientWidth, sl: q(".topo-nav").scrollLeft } : null,
      campRect: cr, hitTag: hit ? hit.tagName + "." + hit.className : null,
      btns,
    };
  });
  console.log(JSON.stringify(info, null, 1));
} finally {
  if (browser) await browser.close();
  await encerrarServidor(proc);
  limparDir(DIR);
}
