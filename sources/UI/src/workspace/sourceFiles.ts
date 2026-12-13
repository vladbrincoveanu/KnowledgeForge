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
export const isCode = (path: string) =>
  types[path.split('.').pop()!.toLowerCase()];

export const MB = 1024 * 1024;
export const fileLimit = 512 * 1024;
export const scanLimit = 16 * MB;

export function includePath(path: string) {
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
    !Object.hasOwn(types, base.split('.').pop()!.toLowerCase())
  )
    return false;
  return true;
}
