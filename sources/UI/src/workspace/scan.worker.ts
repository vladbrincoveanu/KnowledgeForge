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
import { deployments } from './deployments';
import type { Coverage, SymbolInfo } from './map';
import {
  archiveLimit,
  isTest,
  fileLimit,
  scanLimit,
  includePath,
  kubernetes,
  manifests,
  isCode,
} from './sourceFiles';
import { factsFor, type Fact } from './evidence';
import { projectMap, type Source } from './project';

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
function goContext(node: Node, file: string, modules: Map<string, string>) {
  const dir = file.split('/').slice(0, -1);
  while (dir.length && !modules.has(dir.join('/'))) dir.pop();
  const root = dir.join('/');
  const module = modules.get(root);
  const goPackage = node
    .descendantsOfType('package_clause')[0]
    ?.namedChild(0)?.text;
  const qualifiers = new Map<string, string>();
  if (module) {
    for (const spec of node.descendantsOfType('import_spec')) {
      const path = spec?.childForFieldName('path')?.text.slice(1, -1);
      if (!path?.startsWith(module + '/')) continue;
      const alias =
        spec?.childForFieldName('name')?.text ?? path.split('/').pop()!;
      qualifiers.set(
        alias,
        (root ? root + '/' : '') + path.slice(module.length + 1) + '/',
      );
    }
  }
  return { goPackage, qualifiers };
}

// Imported names can be shadowed inside a Go function. Only link
// selectors for which the qualifier is unambiguous in this function.
function goBindings(item: Node) {
  const names = new Set<string>();
  for (const decl of item.descendantsOfType([
    'parameter_declaration',
    'variadic_parameter_declaration',
    'var_spec',
    'const_spec',
    'short_var_declaration',
    'range_clause',
    'receive_statement',
    'type_switch_statement',
  ])) {
    if (!decl || decl.parent?.parent?.type === 'function_type') continue;
    const left =
      decl.childForFieldName('left') ?? decl.childForFieldName('alias');
    for (const id of left?.namedChildren ?? decl.childrenForFieldName('name')) {
      if (id?.type === 'identifier') names.add(id.text);
    }
  }
  return names;
}

function extract(
  node: Node,
  file: string,
  language: string,
  modules: Map<string, string>,
) {
  const result: SymbolInfo[] = [];
  const go = language === 'go' ? goContext(node, file, modules) : undefined;
  const goPackage = go?.goPackage;
  for (const item of node.descendantsOfType(definitions)) {
    if (result.length >= 200) break;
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
    const param =
      goPackage && item.type === 'method_declaration'
        ? item.childForFieldName('receiver')?.namedChild(0)
        : undefined;
    const variable = param?.childForFieldName('name')?.text;
    const receiver = param?.childForFieldName('type')?.text.replace(/^\*/, '');
    const calls: SymbolInfo['calls'] = [];
    if (kind === 'function') {
      const bindings = go?.qualifiers.size ? goBindings(item) : undefined;
      for (const call of item.descendantsOfType(callForms)) {
        const target =
          call?.childForFieldName('function') ??
          call?.childForFieldName('name') ??
          call?.childForFieldName('constructor') ??
          call?.childForFieldName('method');
        if (!target || !call) continue;
        const line = call.startPosition.row + 1;
        if (target.type === 'identifier' && target.text.length <= 100)
          calls.push({ name: target.text, line });
        else if (go && target.type === 'selector_expression') {
          const operand = target.childForFieldName('operand');
          const name = target.childForFieldName('field')?.text;
          if (!name || name.length > 100 || operand?.type !== 'identifier')
            continue;
          const folder = go.qualifiers.get(operand.text);
          if (variable === operand.text && receiver)
            calls.push({ name, line, receiver });
          else if (
            folder &&
            !bindings?.has(operand.text) &&
            /^[A-Z]/.test(name)
          )
            calls.push({ name, line, folder });
        }
        if (calls.length >= 100) break;
      }
    }
    result.push({
      name: label.text,
      kind,
      language,
      source: file,
      line: item.startPosition.row + 1,
      calls,
      goPackage,
      receiver,
    });
  }
  return result;
}

function imports(node: Node, language: string) {
  const found: Source['imports'] = [];
  const python = language === 'python';
  if (!python && !['javascript', 'typescript', 'tsx'].includes(language))
    return found;
  const items = node.descendantsOfType(
    python
      ? ['import_from_statement', 'import_statement']
      : ['import_statement', 'export_statement', 'call_expression'],
  );
  for (const item of items) {
    if (!item) continue;
    const line = item.startPosition.row + 1;
    if (python) {
      const module = item.childForFieldName('module_name')?.text;
      if (module && !/^\.+$/.test(module)) {
        found.push({ id: module, line });
        continue;
      }
      // "from . import util" may refer to a sibling module, or an
      // attribute exported by the package initializer.
      for (const entry of item.childrenForFieldName('name')) {
        if (!entry) continue;
        const name = entry.childForFieldName('name')?.text ?? entry.text;
        if (/^[\w.]+$/.test(name))
          found.push({ id: (module ?? '') + name, line, fallback: module });
      }
    } else if (item.type === 'call_expression') {
      const fn = item.childForFieldName('function');
      if (fn?.type !== 'identifier' || fn.text !== 'require') continue;
      const arg = item.childForFieldName('arguments')?.namedChild(0);
      if (arg?.type === 'string')
        found.push({ id: arg.text.slice(1, -1), line });
    } else {
      const id = item.childForFieldName('source')?.text.slice(1, -1);
      if (id) found.push({ id, line });
    }
  }
  return found;
}

const decoder = new TextDecoder();
function unpack(bytes: Uint8Array, coverage: Coverage) {
  let count = 0,
    total = 0;
  const accepted = new Set<string>();
  const files = unzipSync(bytes, {
    filter(entry) {
      const path = entry.name;
      if (
        ++count > 100000 ||
        /(^\/|\\|(^|\/)(\.\.|__proto__)(\/|$))/.test(path)
      )
        throw Error();
      if (!path.endsWith('/')) coverage.archive_files++;
      if (!includePath(path)) return false;
      if (accepted.has(path)) throw Error();
      accepted.add(path);
      const source = !!isCode(path);
      if (source) coverage.eligible_sources++;
      if (
        entry.originalSize > fileLimit ||
        total + entry.originalSize > scanLimit
      ) {
        if (!source) coverage.skipped_manifests++;
        return false;
      }
      total += entry.originalSize;
      return true;
    },
  });
  const keys = Object.keys(files);
  const prefix = keys[0]?.split('/')[0] + '/';
  // A raw ZIP containing just k8s/*.yaml has no repository wrapper.
  const trim = keys.every(
    (key) =>
      key.startsWith(prefix) &&
      (!kubernetes.test(key) || kubernetes.test(key.slice(prefix.length))),
  )
    ? prefix.length
    : 0;
  const entries = new Map<string, Uint8Array>();
  for (const key of keys) entries.set(key.slice(trim), files[key]);
  return entries;
}
function progress(value: number, message: string) {
  self.postMessage({ progress: value, message });
}

async function analyze(repo: string, archive: Blob) {
  if (archive.size > archiveLimit)
    throw Error('Choose a project ZIP up to 150 MB.');
  const coverage: Coverage = {
    archive_files: 0,
    eligible_sources: 0,
    test_files: 0,
    skipped_manifests: 0,
    syntax_warnings: 0,
  };
  let files: Map<string, Uint8Array>;
  try {
    const bytes = new Uint8Array(await archive.arrayBuffer());
    // GitHub stores the revision in the end-of-central-directory comment.
    if (
      bytes.length >= 62 &&
      bytes[bytes.length - 62] === 80 &&
      bytes[bytes.length - 61] === 75 &&
      bytes[bytes.length - 60] === 5 &&
      bytes[bytes.length - 59] === 6 &&
      bytes[bytes.length - 42] === 40
    ) {
      const revision = decoder.decode(bytes.subarray(-40));
      if (/^[0-9a-f]{40}$/.test(revision)) coverage.revision = revision;
    }
    files = unpack(bytes, coverage);
  } catch {
    throw Error(
      'Cannot read this ZIP. Choose an unencrypted archive with fewer than 100,000 entries.',
    );
  }
  const facts: Fact[] = [];
  const { roots, units: declared, links: deps } = deployments(files, coverage);
  const aliases = new Map<string, string>();
  const workspaceLinks = new Map<string, string>();
  const goModules = new Map<string, string>();
  const sources: string[] = [];
  const project = repo.split('/').pop()!;
  // A package can be a library. Only promote an independent entry point,
  // runtime declaration or Compose service to a container candidate.
  for (const [path, data] of files) {
    if (isCode(path)) {
      sources.push(path);
      continue;
    }
    if (isTest(path)) continue;
    const parts = path.split('/'),
      base = parts.pop()!,
      dir = parts.join('/');
    if (/^readme\.md$/i.test(path) || base === 'pyproject.toml') {
      facts.push(...factsFor(path, decoder.decode(data.subarray(0, 32000))));
    }
    if (manifests.has(base)) {
      const technology = manifests.get(base)!;
      if (base === 'Dockerfile') continue;
      if (base === 'go.mod') {
        const path = /^module\s+([^\s"]+)/m.exec(decoder.decode(data))?.[1];
        if (path) goModules.set(dir, path);
      }
      let runtime = /^(pom.xml|build.gradle|go.mod|Cargo.toml)$/.test(base);
      let role: string | undefined;
      if (
        base === 'pyproject.toml' &&
        facts.some((f) => f.source_file === path && f.kind === 'cli')
      ) {
        runtime = true;
        role = 'Command-line application';
      }
      if (base === 'package.json') {
        try {
          const pkg = JSON.parse(decoder.decode(data));
          if (typeof pkg.name === 'string') aliases.set(pkg.name, dir);
          for (const [alias, spec] of Object.entries(pkg.dependencies ?? {})) {
            if (typeof spec !== 'string') continue;
            const workspace = spec.match(/^workspace:((?:@[^/]+\/)?[^@*^~]+)@/);
            if (workspace) workspaceLinks.set(alias, workspace[1]);
          }
          if (
            pkg.main &&
            /(^|\/)(app|web|frontend|client)$/.test(dir) &&
            /\.[jt]sx$/.test(pkg.main)
          )
            role = 'Browser application';
          runtime = !!(
            pkg.scripts?.start ||
            pkg.scripts?.serve ||
            pkg.bin ||
            (pkg.main &&
              /(^|\/)(app|web|frontend|client|server|api)$/.test(dir))
          );
        } catch {
          coverage.skipped_manifests++;
        }
      }
      if (dir && !runtime) continue;
      if (
        !roots.has(dir) ||
        (!declared.has(roots.get(dir)!.name) &&
          roots.get(dir)?.technology === 'Node.js')
      )
        roots.set(dir, {
          name: dir || project,
          technology,
          description: 'Inferred from ' + path + '.',
          container_type: runtime ? 'inferred' : 'source',
          role,
          evidence: { source_file: path, line: 1 },
        });
    }
  }
  for (const [alias, key] of workspaceLinks) {
    const path = aliases.get(key);
    if (path !== undefined && !aliases.has(alias)) aliases.set(alias, path);
  }
  if (sources.length)
    await Parser.init({
      locateFile: () => new URL(wasm, self.location.origin).href,
    });
  const parsers = new Map<string, Parser>();
  const result: Source[] = [];
  let scanned = 0;
  // Bound the detailed index independently of the source/import scan.
  let symbolBudget = 2400;
  let last = 0;
  for (const file of sources) {
    const language = isCode(file);
    if (!parsers.has(language)) {
      const parser = new Parser();
      parser.setLanguage(
        await Language.load(
          new URL(grammar[language], self.location.origin).href,
        ),
      );
      parsers.set(language, parser);
    }
    const text = decoder.decode(files.get(file)!);
    const tree = parsers.get(language)!.parse(text);
    files.delete(file);
    if (tree) {
      try {
        if (tree.rootNode.hasError) coverage.syntax_warnings++;
        if (isTest(file)) coverage.test_files++;
        else {
          facts.push(...factsFor(file, text));
          const generated =
            /(?:\.pb\.go|_pb2(?:_grpc)?\.py)$/i.test(file) ||
            /Code generated .*DO NOT EDIT|generated by the protocol buffer compiler/i.test(
              text.slice(0, 500),
            );
          const symbols =
            !generated && symbolBudget > 0
              ? extract(tree.rootNode, file, language, goModules).slice(
                  0,
                  symbolBudget,
                )
              : [];
          symbolBudget -= symbols.length;
          result.push({
            path: file,
            language,
            imports: imports(tree.rootNode, language),
            symbols,
          });
        }
        scanned++;
      } finally {
        tree.delete();
      }
    }
    if (performance.now() - last > 130) {
      last = performance.now();
      progress(
        0.06 + (0.88 * scanned) / sources.length,
        'Parsing ' +
          scanned.toLocaleString('en-US') +
          ' of ' +
          sources.length.toLocaleString('en-US') +
          ' files',
      );
    }
  }
  for (const parser of parsers.values()) parser.delete();
  progress(0.96, 'Resolving dependencies…');
  return projectMap(
    repo,
    result,
    roots,
    declared,
    deps,
    aliases,
    scanned,
    coverage.eligible_sources - scanned,
    coverage,
    facts,
  );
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
