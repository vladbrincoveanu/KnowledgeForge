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
export const manifests = new Map(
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
export const compose = /^(docker-)?compose\.ya?ml$/i;
export const kubernetes =
  /(?:^|\/)(?:kubernetes-manifests|kubernetes|k8s)\/[^/]+\.ya?ml$/i;
export const isCode = (path: string) =>
  types[path.split('.').pop()!.toLowerCase()];

export const MB = 1024 * 1024;
export const archiveLimit = 150 * MB;
export const fileLimit = 4 * MB;
export const scanLimit = 256 * MB;
export const isTest = (path: string) =>
  /(^|\/)(tests?|test-d|__tests__|fixtures|__fixtures__|__mocks__|testutils|specs?)(\/|$)|(^|\/)test_|[._](test|spec)\./i.test(
    path,
  );
export function includePath(path: string) {
  const base = path.split('/').pop()!;
  return (
    !!base &&
    !/(^|\/)(\.git|\.venv|\.cache|node_modules|__pycache__|vendor|build|dist|target|coverage|\.next|venv)\//i.test(
      path,
    ) &&
    !/(^\.env|\.min\.)/i.test(base) &&
    (/^readme\.md$/i.test(base) ||
      manifests.has(base) ||
      compose.test(base) ||
      kubernetes.test(path) ||
      Object.hasOwn(types, base.split('.').pop()!.toLowerCase()))
  );
}
