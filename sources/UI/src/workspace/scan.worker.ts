import { Parser, Language, type Node } from 'web-tree-sitter';
import wasm from 'web-tree-sitter/tree-sitter.wasm?url';
import language0 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm?url';
import language1 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-javascript.wasm?url';
import language2 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-typescript.wasm?url';
import language3 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-tsx.wasm?url';
import language4 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-go.wasm?url';
import language5 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-java.wasm?url';
import language6 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-php.wasm?url';
import language7 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-rust.wasm?url';
import language8 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-ruby.wasm?url';
import language9 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-cpp.wasm?url';
import language10 from '@vscode/tree-sitter-wasm/wasm/tree-sitter-c-sharp.wasm?url';
import { unzipSync } from 'fflate';
import { parse } from 'yaml';
import { buildMap, type SymbolInfo, type Unit } from './map';

const grammar: Record<string, string> = {
  python: language0,
  javascript: language1,
  typescript: language2,
  tsx: language3,
  go: language4,
  java: language5,
  php: language6,
  rust: language7,
  ruby: language8,
  cpp: language9,
  'c-sharp': language10,
};
const types: Record<string, string> = {
  py: 'python',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'tsx',
  go: 'go',
  java: 'java',
  php: 'php',
  rs: 'rust',
  rb: 'ruby',
  cpp: 'cpp',
  cc: 'cpp',
  cs: 'c-sharp',
};
const manifests = new Map(
  Object.entries({
    'package.json': 'Node.js',
    'go.mod': 'Go',
    'pyproject.toml': 'Python',
    'requirements.txt': 'Python',
    'pom.xml': 'Java',
    'build.gradle': 'Gradle',
    'Cargo.toml': 'Rust',
    Gemfile: 'Ruby',
    Dockerfile: 'Docker',
    'composer.json': 'PHP',
  }),
);
const compose = /^(docker-)?compose\.ya?ml$/i;
const isCode = (path: string) => types[path.split('.').pop()!.toLowerCase()];
const definitions = [
  'class_definition',
  'class_declaration',
  'function_declaration',
  'method_definition',
  'method_declaration',
  'function_definition',
  'function_item',
  'method',
  'arrow_function',
  'type_spec',
  'struct_item',
  'interface_declaration',
  'class_specifier',
  'class',
];
const callForms = [
  'call',
  'call_expression',
  'method_invocation',
  'invocation_expression',
  'new_expression',
];
function extract(node: Node, file: string, language: string) {
  const result: SymbolInfo[] = [];
  for (const item of node.descendantsOfType(definitions)) {
    if (!item) continue;
    const label =
      item.type === 'arrow_function'
        ? item.parent?.childForFieldName('name')
        : (item.childForFieldName('name') ??
          item
            .childForFieldName('declarator')
            ?.childForFieldName('declarator'));
    if (!label || label.text.length > 100) continue;
    const kind = /class|struct|interface|type_spec/.test(item.type)
      ? 'class'
      : 'function';
    const calls = new Set<string>();
    if (kind === 'function') {
      for (const call of item.descendantsOfType(callForms)) {
        const target =
          call?.childForFieldName('function') ??
          call?.childForFieldName('name') ??
          call?.childForFieldName('constructor') ??
          call?.childForFieldName('method');
        if (!target) continue;
        const id =
          target.childForFieldName('attribute') ??
          target.childForFieldName('property') ??
          target.childForFieldName('field') ??
          target;
        if (id.text.length <= 100) calls.add(id.text);
      }
    }
    result.push({
      name: label.text,
      kind,
      language,
      source: file,
      line: item.startPosition.row + 1,
      calls: [...calls],
    });
    if (result.length >= 250) break;
  }
  return result;
}

const MB = 1024 * 1024;
async function analyze(repo: string, archive: Blob) {
  if (archive.size > 40 * MB)
    throw new Error('Choose a smaller folder or ZIP under 40 MB.');
  let count = 0,
    total = 0,
    skipped = 0;
  let files: ReturnType<typeof unzipSync>;
  try {
    files = unzipSync(new Uint8Array(await archive.arrayBuffer()), {
      filter(entry) {
        const path = entry.name;
        if (
          ++count > 30000 ||
          /(^\/|\\|(^|\/)\.\.(\/|$)|(^|\/)__proto__(\/|$))/.test(path)
        )
          throw Error();
        const base = path.split('/').pop()!;
        if (
          !base ||
          /(^|\/)(\.git|\.venv|\.cache|node_modules|__pycache__|vendor|build|dist|target|tests?|__tests__|fixtures|coverage|\.next|venv)\//i.test(
            path,
          )
        )
          return false;
        if (/(^\.env|^test_|\.d\.ts$|\.min\.|[._](test|spec)\.)/i.test(base))
          return false;
        if (
          !manifests.has(base) &&
          !compose.test(base) &&
          !Object.hasOwn(grammar, isCode(path))
        )
          return false;
        if (
          entry.originalSize > 512 * 1024 ||
          total + entry.originalSize > 16 * MB
        ) {
          skipped++;
          return false;
        }
        total += entry.originalSize;
        return true;
      },
    });
  } catch {
    throw new Error(
      'Cannot read this ZIP. Select an unencrypted project archive or a local folder.',
    );
  }
  const keys = Object.keys(files);
  const common = keys[0]?.split('/')[0] + '/';
  const trim = keys.every((k) => k.startsWith(common)) ? common.length : 0;
  const units = new Map<string, Unit>(),
    declared = new Map<string, Unit>();
  const links: {
    from: string;
    to: string;
    label: string;
    description: string;
  }[] = [];
  const sources: string[] = [];
  const decoder = new TextDecoder();
  const project = repo.split('/').pop()!;
  for (const key of keys) {
    const path = key.slice(trim);
    const parts = path.split('/'),
      base = parts.pop()!,
      dir = parts.join('/');
    if (manifests.has(base)) {
      if (!units.has(dir) || units.get(dir)?.technology === 'Docker') {
        const name = dir || project;
        units.set(dir, {
          name,
          technology: manifests.get(base)!,
          description: 'Declared in ' + path,
          container_type: 'service',
        });
      }
    } else if (compose.test(base)) {
      let config;
      try {
        config = parse(decoder.decode(files[key]), {
          maxAliasCount: 10,
          logLevel: 'silent',
        });
      } catch {
        continue;
      }
      for (const [name, value] of Object.entries(config?.services || {})) {
        if (!value || typeof value !== 'object') continue;
        const service = value as {
          depends_on?: string[] | Record<string, unknown>;
          build?: string | { context: string };
        };
        declared.set(name, {
          name,
          technology: 'Docker',
          description: 'Declared in ' + path,
          container_type: 'service',
        });
        const build =
          typeof service.build === 'string'
            ? service.build
            : service.build?.context;
        if (build) {
          const folder = [dir, build]
            .filter(Boolean)
            .join('/')
            .split('/')
            .filter((p) => p && p !== '.')
            .join('/');
          units.set(folder, declared.get(name)!);
        }
        const deps = service.depends_on || [];
        for (const target of Array.isArray(deps) ? deps : Object.keys(deps))
          if (typeof target === 'string')
            links.push({
              from: name,
              to: target,
              label: 'depends_on',
              description: name + ' depends on ' + target + ' in ' + path + '.',
            });
      }
    } else sources.push(key);
  }
  if (sources.length)
    await Parser.init({
      locateFile: () => new URL(wasm, self.location.origin).href,
    });
  const parsers = new Map<string, Parser>(),
    symbols: SymbolInfo[] = [];
  let scanned = 0;
  for (const key of sources.sort((a, b) => a.length - b.length)) {
    if (scanned >= 500 || symbols.length >= 10000) {
      skipped += sources.length - scanned;
      break;
    }
    const file = key.slice(trim),
      language = isCode(file);
    if (!parsers.has(language)) {
      const parser = new Parser();
      parser.setLanguage(
        await Language.load(
          new URL(grammar[language], self.location.origin).href,
        ),
      );
      parsers.set(language, parser);
    }
    const tree = parsers.get(language)!.parse(decoder.decode(files[key]));
    if (tree) {
      const found = extract(tree.rootNode, file, language);
      if (!found.length)
        found.push({
          name: file,
          kind: 'module',
          language,
          source: file,
          line: 1,
          calls: [],
        });
      symbols.push(...found);
      tree.delete();
    }
    scanned++;
    if (scanned % 10 === 0)
      self.postMessage({ progress: scanned / Math.min(500, sources.length) });
  }
  for (const parser of parsers.values()) parser.delete();
  return buildMap(repo, symbols, units, links, declared, scanned, skipped);
}

self.onmessage = async ({
  data,
}: {
  data: { repo: string; archive: Blob };
}) => {
  try {
    self.postMessage({ map: await analyze(data.repo, data.archive) });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    self.postMessage({
      error: /^(Choose |Cannot read|No supported|More than )/.test(message)
        ? message
        : 'Could not parse this project. Try a smaller folder or reload the workspace.',
    });
  }
};
