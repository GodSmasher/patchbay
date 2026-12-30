/**
 * Source-language classification for the directory probe.
 *
 * SOURCE_EXT is the file gate for the working-tree scan: only those files
 * are opened for secrets, env usage and JS/Python shell sinks. That gate
 * mixes programming languages with config formats and silently drops every
 * other language. This map names the source languages the walker sees so
 * SRC-COVERAGE-001 can say "not checked" instead of letting a Rust or Go
 * repository read as all clean.
 *
 * Config formats (.json, .yaml, .yml, .env) are deliberately absent: they
 * are scanned as files, not counted as source languages.
 */
export const READABLE_SOURCE_LANGUAGES = ['JavaScript', 'Python', 'TypeScript'] as const

const LANGUAGE_BY_EXT: Record<string, string> = {
  // Languages whose files the working-tree source checks parse.
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.js': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.jsx': 'JavaScript',
  '.py': 'Python',

  // Source languages seen by the walker but not parsed by source checks.
  '.rs': 'Rust',
  '.go': 'Go',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.kts': 'Kotlin',
  '.cs': 'C#',
  '.c': 'C',
  '.h': 'C',
  '.cc': 'C++',
  '.cpp': 'C++',
  '.cxx': 'C++',
  '.hpp': 'C++',
  '.hh': 'C++',
  '.hxx': 'C++',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.swift': 'Swift',
  '.scala': 'Scala',
  '.sc': 'Scala',
  '.ex': 'Elixir',
  '.exs': 'Elixir',
  '.erl': 'Erlang',
  '.hrl': 'Erlang',
  '.hs': 'Haskell',
  '.zig': 'Zig',
  '.dart': 'Dart',
  '.lua': 'Lua',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.zsh': 'Shell',
  '.fish': 'Shell',
  '.ps1': 'PowerShell',
  '.psm1': 'PowerShell',
  '.sql': 'SQL',
  '.sol': 'Solidity',
  '.r': 'R',
  '.vue': 'Vue',
  '.svelte': 'Svelte',
  '.clj': 'Clojure',
  '.cljs': 'Clojure',
  '.cljc': 'Clojure',
  '.fs': 'F#',
  '.fsx': 'F#',
  '.ml': 'OCaml',
  '.mli': 'OCaml',
  '.pl': 'Perl',
  '.pm': 'Perl',
  '.nim': 'Nim',
  '.groovy': 'Groovy',
}

export function sourceLanguageForExtension(ext: string): string | null {
  return LANGUAGE_BY_EXT[ext.toLowerCase()] ?? null
}
