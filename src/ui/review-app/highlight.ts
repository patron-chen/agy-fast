// Lightweight zero-dependency syntax highlighter and URI helpers for the Review MCP App.

export function escapeHtml(raw: string): string
{
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Converts a local Windows or POSIX absolute file path into a valid file:// URI
 * compatible with Antigravity's com.google.antigravity/toggle-aux-pane.
 */
export function pathToFileUri(absPath: string): string
{
  const normalized = absPath.replace(/\\/g, "/");
  if (/^[A-Za-z]:\//.test(normalized))
  {
    const drive = normalized.slice(0, 2);
    const rest = normalized
      .slice(2)
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    return `file:///${drive}${rest}`;
  }
  const rest = normalized
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `file://${rest.startsWith("/") ? "" : "/"}${rest}`;
}

type LangFamily = "c_like" | "js_ts" | "python" | "json" | "markup" | "shell" | "plain";

const C_LIKE_KEYWORDS = new Set([
  "auto", "bool", "break", "case", "catch", "char", "class", "const", "constexpr",
  "continue", "default", "delete", "do", "double", "else", "enum", "explicit",
  "extern", "false", "final", "float", "for", "friend", "goto", "if", "inline",
  "int", "int8", "int16", "int32", "int64", "long", "mutable", "namespace", "new",
  "noexcept", "nullptr", "operator", "override", "private", "protected", "public",
  "return", "short", "signed", "sizeof", "static", "struct", "switch", "template",
  "this", "throw", "true", "try", "typedef", "typename", "uint8", "uint16", "uint32",
  "uint64", "union", "unsigned", "using", "virtual", "void", "volatile", "while",
  // Common Unreal Engine / C# / Rust / Go keywords
  "UCLASS", "USTRUCT", "UENUM", "UPROPERTY", "UFUNCTION", "GENERATED_BODY", "FORCEINLINE",
  "fn", "let", "mut", "pub", "impl", "trait", "match", "func", "package", "defer", "go",
  "async", "await", "var", "string", "interface", "sealed", "readonly", "internal",
]);

const JS_TS_KEYWORDS = new Set([
  "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
  "debugger", "declare", "default", "delete", "do", "else", "enum", "export",
  "extends", "false", "finally", "for", "from", "function", "get", "if", "implements",
  "import", "in", "infer", "instanceof", "interface", "is", "keyof", "let", "new",
  "null", "number", "object", "of", "private", "protected", "public", "readonly",
  "return", "satisfies", "set", "static", "string", "super", "switch", "this",
  "throw", "true", "try", "type", "typeof", "undefined", "unknown", "var", "void",
  "while", "yield", "boolean",
]);

const PYTHON_KEYWORDS = new Set([
  "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
  "del", "elif", "else", "except", "False", "finally", "for", "from", "global",
  "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass",
  "raise", "return", "True", "try", "while", "with", "yield", "self", "match", "case",
]);

const SHELL_KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "case",
  "esac", "function", "return", "export", "local", "echo", "exit", "set", "unset",
  "param", "foreach", "try", "catch", "finally",
]);

export function detectLanguageFamily(relPath: string): LangFamily
{
  const lower = relPath.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  switch (ext)
  {
    case "c":
    case "cc":
    case "cpp":
    case "cxx":
    case "h":
    case "hh":
    case "hpp":
    case "hxx":
    case "inl":
    case "usf":
    case "ush":
    case "hlsl":
    case "glsl":
    case "cs":
    case "java":
    case "kt":
    case "rs":
    case "go":
    case "swift":
      return "c_like";
    case "ts":
    case "tsx":
    case "mts":
    case "cts":
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
    case "vue":
    case "svelte":
      return "js_ts";
    case "py":
    case "pyw":
    case "gd":
      return "python";
    case "json":
    case "jsonc":
      return "json";
    case "html":
    case "htm":
    case "xml":
    case "svg":
    case "css":
    case "scss":
    case "less":
      return "markup";
    case "sh":
    case "bash":
    case "zsh":
    case "ps1":
    case "psm1":
    case "bat":
    case "cmd":
      return "shell";
    default:
      return "plain";
  }
}

export function highlightCodeLine(line: string, lang: LangFamily): string
{
  if (!line || lang === "plain" || line.length > 2000)
  {
    return escapeHtml(line);
  }

  if (lang === "json")
  {
    const pattern = /("(?:\\.|[^"\\])*")\s*:|("(?:\\.|[^"\\])*")|\b(true|false|null)\b|\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/g;
    return applyTokenRegex(line, pattern, (match) =>
    {
      if (match[1] !== undefined)
      {
        const colonIdx = match[0].lastIndexOf(":");
        return `<span class="tok-prop">${escapeHtml(match[1])}</span>${escapeHtml(match[0].slice(match[1].length, colonIdx + 1))}`;
      }
      if (match[2] !== undefined) return `<span class="tok-str">${escapeHtml(match[2])}</span>`;
      if (match[3] !== undefined) return `<span class="tok-kw">${escapeHtml(match[3])}</span>`;
      if (match[4] !== undefined) return `<span class="tok-num">${escapeHtml(match[4])}</span>`;
      return escapeHtml(match[0]);
    });
  }

  if (lang === "markup")
  {
    const pattern = /(<!--[\s\S]*?-->)|(\/\*[\s\S]*?\*\/)|(<\/?[A-Za-z][\w:-]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g;
    return applyTokenRegex(line, pattern, (match) =>
    {
      if (match[1] || match[2]) return `<span class="tok-com">${escapeHtml(match[0])}</span>`;
      if (match[3]) return `<span class="tok-kw">${escapeHtml(match[0])}</span>`;
      if (match[4]) return `<span class="tok-str">${escapeHtml(match[0])}</span>`;
      return escapeHtml(match[0]);
    });
  }

  const hashComment = lang === "python" || lang === "shell";
  const keywords =
    lang === "js_ts"
      ? JS_TS_KEYWORDS
      : lang === "python"
        ? PYTHON_KEYWORDS
        : lang === "shell"
          ? SHELL_KEYWORDS
          : C_LIKE_KEYWORDS;

  const pattern = hashComment
    ? /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(0x[\da-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)\b/g
    : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(^\s*#[A-Za-z_]\w*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(0x[\da-fA-F]+|\d+(?:\.\d+)?[uUlLfF]*)\b|\b([A-Za-z_]\w*)\b/g;

  return applyTokenRegex(line, pattern, (match) =>
  {
    if (hashComment)
    {
      if (match[1] !== undefined) return `<span class="tok-com">${escapeHtml(match[1])}</span>`;
      if (match[2] !== undefined) return `<span class="tok-str">${escapeHtml(match[2])}</span>`;
      if (match[3] !== undefined) return `<span class="tok-num">${escapeHtml(match[3])}</span>`;
      if (match[4] !== undefined)
      {
        return keywords.has(match[4])
          ? `<span class="tok-kw">${escapeHtml(match[4])}</span>`
          : escapeHtml(match[4]);
      }
      return escapeHtml(match[0]);
    }
    if (match[1] !== undefined) return `<span class="tok-com">${escapeHtml(match[1])}</span>`;
    if (match[2] !== undefined) return `<span class="tok-pre">${escapeHtml(match[2])}</span>`;
    if (match[3] !== undefined) return `<span class="tok-str">${escapeHtml(match[3])}</span>`;
    if (match[4] !== undefined) return `<span class="tok-num">${escapeHtml(match[4])}</span>`;
    if (match[5] !== undefined)
    {
      return keywords.has(match[5])
        ? `<span class="tok-kw">${escapeHtml(match[5])}</span>`
        : escapeHtml(match[5]);
    }
    return escapeHtml(match[0]);
  });
}

function applyTokenRegex(
  line: string,
  regex: RegExp,
  renderMatch: (m: RegExpExecArray) => string,
): string
{
  let out = "";
  let lastIndex = 0;
  regex.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null)
  {
    if (m.index > lastIndex)
    {
      out += escapeHtml(line.slice(lastIndex, m.index));
    }
    out += renderMatch(m);
    lastIndex = m.index + m[0].length;
    if (m[0].length === 0)
    {
      regex.lastIndex++;
    }
  }
  if (lastIndex < line.length)
  {
    out += escapeHtml(line.slice(lastIndex));
  }
  return out;
}
