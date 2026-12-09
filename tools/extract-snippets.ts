// Collects the code between "@snippet <name>" and "@end" markers in backends/ and frontends/,
// so the web page can show the exact code that answered a request. Highlighting happens here,
// at build time, so the page ships no highlighter.
// Usage: bun tools/extract-snippets.ts [output]   (default dist/www/snippets.json)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Glob } from "bun";
import hljs from "highlight.js/lib/common";

const root = join(import.meta.dir, "..");
const output = process.argv[2] ?? join(root, "dist", "www", "snippets.json");
const sourceFiles = new Glob("{backends,frontends}/*/**/*.{ts,tsx,js,php,java,cs,cpp,hpp,h,html,py}");
const ignored = /(^|\/)(node_modules|dist|build|bin|obj|vendor|target)\//;
const languages: Record<string, string> = {
  ts: "typescript", tsx: "typescript", js: "javascript", php: "php", java: "java", cs: "csharp",
  cpp: "cpp", hpp: "cpp", h: "cpp", html: "xml", py: "python",
};

interface Snippet {
  file: string;
  startLine: number; // first line of code, 1-based, after the @snippet marker
  endLine: number;
  code: string;
  html: string; // highlight.js output: the code escaped and wrapped in <span class="hljs-...">
}
// snippets[name][stack], where stack is e.g. "backends/php" or "frontends/react"
const snippets: Record<string, Record<string, Snippet>> = {};
const problems: string[] = [];

for (const file of [...sourceFiles.scanSync({ cwd: root })].sort()) {
  if (ignored.test(file)) continue;
  const stack = file.split("/").slice(0, 2).join("/");
  const lines = readFileSync(join(root, file), "utf8").split("\n");
  let open: { name: string; start: number } | null = null;

  lines.forEach((line, index) => {
    const start = line.match(/@snippet\s+([a-z0-9-]+)/);
    if (start) {
      if (open) problems.push(`${file}:${index + 1}: @snippet ${start[1]} inside ${open.name}`);
      open = { name: start[1], start: index + 1 };
    } else if (/@end\b/.test(line)) {
      if (!open) return problems.push(`${file}:${index + 1}: @end without @snippet`);
      const { name, start: begin } = open;
      snippets[name] ??= {};
      if (snippets[name][stack]) problems.push(`${file}:${index + 1}: duplicate snippet ${name} in ${stack}`);
      const code = dedent(lines.slice(begin, index));
      snippets[name][stack] = {
        file: relative(root, join(root, file)),
        startLine: begin + 1,
        endLine: index,
        code,
        html: hljs.highlight(code, { language: languages[file.split(".").pop()!], ignoreIllegals: true }).value,
      };
      open = null;
    }
  });
  if (open) problems.push(`${file}: @snippet ${(open as { name: string }).name} never closed`);
}

// Methods inside a class are indented: drop the common indentation so the code reads flush left.
function dedent(block: string[]): string {
  const indents = block.filter((line) => line.trim()).map((line) => line.match(/^ */)![0].length);
  const common = Math.min(...indents);
  return block.map((line) => line.slice(common)).join("\n");
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(snippets, null, 2) + "\n");
const summary = Object.entries(snippets).map(([name, stacks]) => `${name} (${Object.keys(stacks).length})`);
console.log(`${relative(root, output)}: ${summary.join(", ")}`);
