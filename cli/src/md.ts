// Lightweight HTML → Markdown for LeetCode problem statements (no dependencies).

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, g) => {
    if (g[0] === "#") {
      const hex = g[1] === "x" || g[1] === "X";
      const code = parseInt(hex ? g.slice(2) : g.slice(1), hex ? 16 : 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return NAMED[g] ?? m;
  });
}

export function htmlToMarkdown(html: string): string {
  if (!html) return "";
  let s = html.replace(/\r\n?/g, "\n");

  // Pull <pre> blocks out first so their whitespace and tags survive untouched.
  const blocks: string[] = [];
  s = s.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner: string) => {
    let code = inner.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "");
    code = decodeEntities(code).replace(/^\n+|\n+$/g, "");
    const token = `\u0000CODE${blocks.length}\u0000`;
    blocks.push("```\n" + code + "\n```");
    return `\n${token}\n`;
  });

  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/(p|div|h[1-6]|li|tr|ul|ol)>/gi, "\n");
  s = s.replace(/<li[^>]*>/gi, "- ");
  s = s.replace(/<h[1-6][^>]*>/gi, "\n## ");
  s = s.replace(/<strong[^>]*>|<b[^>]*>/gi, "**").replace(/<\/strong>|<\/b>/gi, "**");
  s = s.replace(/<em[^>]*>|<i[^>]*>/gi, "*").replace(/<\/em>|<\/i>/gi, "*");
  s = s.replace(/<\/t[dh]>/gi, " | ");
  s = s.replace(/<code[^>]*>/gi, "`").replace(/<\/code>/gi, "`");
  s = s.replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  s = s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
  blocks.forEach((b, i) => {
    s = s.replace(`\u0000CODE${i}\u0000`, b);
  });
  return s.trim() + "\n";
}
