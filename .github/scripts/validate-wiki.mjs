import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

const wikiDir = resolve(process.cwd(), "wiki");
const entries = await readdir(wikiDir, { withFileTypes: true });
const markdownFiles = entries
  .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
  .map((entry) => entry.name)
  .sort();

const pageNames = new Set(markdownFiles.map((name) => name.slice(0, -3)));
const errors = [];

for (const required of ["Home", "_Sidebar"]) {
  if (!pageNames.has(required)) {
    errors.push(`Página obrigatória ausente: ${required}.md`);
  }
}

const lowerNames = new Map();
for (const name of pageNames) {
  const lower = name.toLocaleLowerCase("en-US");
  const previous = lowerNames.get(lower);
  if (previous && previous !== name) {
    errors.push(`Nomes de páginas diferem apenas por maiúsculas/minúsculas: ${previous} / ${name}`);
  } else {
    lowerNames.set(lower, name);
  }
}

const linksByPage = new Map();
let totalWikiLinks = 0;

for (const fileName of markdownFiles) {
  const pageName = fileName.slice(0, -3);
  const content = await readFile(resolve(wikiDir, fileName), "utf8");

  if (!content.trim()) {
    errors.push("Página vazia: " + fileName);
    continue;
  }

  // Ignore fenced and inline code: examples are not rendered navigation links.
  const contentForLinks = content
    .replace(/```[\\s\\S]*?```|~~~[\\s\\S]*?~~~/g, "")
    .replace(/`+[^`\\n]*`+/g, "");

  // As páginas são Markdown; [[Página|Texto]] é sintaxe MediaWiki e não é aceita aqui.
  if (contentForLinks.includes("[[") || contentForLinks.includes("]]")) {
    errors.push("Sintaxe de link não suportada em " + fileName + "; use [Texto](URL-completo-da-Wiki).");
  }

  const links = [];
  const markdownWikiLink = /\[([^\]]+)\]\(https:\/\/github\.com\/mestredsl-eng\/mestreRPG\/wiki\/([A-Za-z0-9._~-]+)(?:#[^)]+)?\)/g;

  for (const match of contentForLinks.matchAll(markdownWikiLink)) {
    const label = match[1].trim();
    let target = match[2].trim();

    if (!label) {
      errors.push("Texto de link vazio em " + fileName + ": " + match[0]);
    }

    try {
      target = decodeURIComponent(target);
    } catch {
      errors.push("Destino de link com codificação inválida em " + fileName + ": " + match[0]);
      continue;
    }

    if (target.toLowerCase().endsWith(".md")) target = target.slice(0, -3);

    if (!target || !pageNames.has(target)) {
      errors.push("Link interno inválido em " + fileName + ": " + match[0]);
    } else {
      links.push(target);
      totalWikiLinks += 1;
    }
  }

  linksByPage.set(pageName, new Set(links));
}

const homeLinks = linksByPage.get("Home") ?? new Set();
const sidebarLinks = linksByPage.get("_Sidebar") ?? new Set();

if (!sidebarLinks.has("Home")) {
  errors.push("A barra lateral precisa apontar para Home.md.");
}

for (const pageName of pageNames) {
  if (pageName === "Home" || pageName === "_Sidebar") continue;
  if (!homeLinks.has(pageName)) {
    errors.push(`Página não listada na Home: ${pageName}.md`);
  }
  if (!sidebarLinks.has(pageName)) {
    errors.push(`Página não listada na barra lateral: ${pageName}.md`);
  }
}

if (errors.length) {
  console.error("Validação da Wiki falhou:");
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  const articleCount = markdownFiles.length - 2;
  console.log("Wiki validada: " + articleCount + " artigos, Home e barra lateral; " + totalWikiLinks + " links Markdown internos sem destino quebrado.");
}
