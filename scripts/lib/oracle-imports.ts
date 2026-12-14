/**
 * Transitive oracle-independence check (TASKS M0-T04, AGENTS.md §3, O26).
 *
 * ESLint only sees each file's own imports. This walks the runtime import graph
 * from every file in the oracle directories, through any helper or "bridge"
 * module, and reports a violation if the oracle can reach:
 * - production code under `apps/` (by any route, including node_modules symlinks);
 * - a value (not type-only) import of `packages/shared`;
 * - a module it cannot resolve as a local or workspace file;
 * - a dynamic loader (non-literal `import()`/`require()`, `module`, `vm`,
 *   `worker_threads`, `child_process`, `process.getBuiltinModule`).
 *
 * Type-only imports and exports are erased at runtime and are not followed.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

const LOADER_MODULES = new Set([
  'module',
  'node:module',
  'vm',
  'node:vm',
  'worker_threads',
  'node:worker_threads',
  'child_process',
  'node:child_process',
]);

/** Members that load modules when reached through another object. */
const LOADER_MEMBERS = new Set([
  'require',
  'getBuiltinModule',
  'createRequire',
  'importActual',
  'importMock',
]);

export interface OracleViolation {
  /** Oracle file the chain starts from, relative to the root. */
  oracle: string;
  /** Files from the oracle file to the offending reference, relative to the root. */
  chain: string[];
  reason: string;
}

export interface OracleCheckResult {
  /** Oracle files found, relative to the root. */
  oracleFiles: string[];
  violations: OracleViolation[];
}

interface Reference {
  specifier: string | null;
  /** Why a reference without a resolvable specifier is a violation. */
  problem?: string;
}

function isSourceFile(file: string): boolean {
  return SOURCE_EXTENSIONS.some((ext) => file.endsWith(ext)) && !/\.d\.[cm]?ts$/.test(file);
}

function listSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listSourceFiles(full));
    else if (isSourceFile(entry.name)) files.push(full);
  }
  return files.sort();
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/** An import declaration binds no runtime value. */
function isTypeOnlyImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (clause === undefined) return false; // side-effect import
  if (clause.isTypeOnly) return true;
  if (clause.name !== undefined) return false;
  const bindings = clause.namedBindings;
  return (
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
}

function isTypeOnlyExport(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) return true;
  const clause = node.exportClause;
  return (
    clause !== undefined &&
    ts.isNamedExports(clause) &&
    clause.elements.length > 0 &&
    clause.elements.every((element) => element.isTypeOnly)
  );
}

/** A loader reached without an import or a bare `require` call, or `null`. */
function loaderAccess(node: ts.Node): string | null {
  if (ts.isPropertyAccessExpression(node)) {
    const member = node.name.text;
    if (ts.isMetaProperty(node.expression) && member.startsWith('glob')) {
      return 'import.meta.glob loader';
    }
    return LOADER_MEMBERS.has(member) ? `loader member ${member}` : null;
  }
  if (ts.isElementAccessExpression(node)) {
    const key = node.argumentExpression;
    if (!ts.isStringLiteralLike(key)) return null;
    return LOADER_MEMBERS.has(key.text) ? `loader member ${key.text}` : null;
  }
  if (ts.isBindingElement(node)) {
    const key = node.propertyName ?? node.name;
    return ts.isIdentifier(key) && LOADER_MEMBERS.has(key.text)
      ? `loader member ${key.text}`
      : null;
  }
  const isGlobalObject =
    ts.isIdentifier(node) &&
    (node.text === 'globalThis' || node.text === 'global') &&
    !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node);
  return isGlobalObject ? 'global object access' : null;
}

/** Runtime module references made by one file. */
export function collectReferences(file: string, text: string): Reference[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const references: Reference[] = [];
  const literal = (node: ts.Node | undefined): string | null =>
    node !== undefined && ts.isStringLiteralLike(node) ? node.text : null;

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      if (!isTypeOnlyImport(node)) references.push({ specifier: literal(node.moduleSpecifier) });
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined && !isTypeOnlyExport(node)) {
        references.push({ specifier: literal(node.moduleSpecifier) });
      }
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (!node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
        references.push({ specifier: literal(node.moduleReference.expression) });
      }
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      if (isDynamicImport || isRequire) {
        const specifier = literal(node.arguments[0]);
        references.push(
          specifier === null
            ? { specifier: null, problem: 'non-literal dynamic import or require' }
            : { specifier },
        );
      }
    }
    const problem = loaderAccess(node);
    if (problem !== null) references.push({ specifier: null, problem });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return references;
}

function within(file: string, dir: string): boolean {
  const relative = path.relative(dir, file);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** Load compiler options for module resolution from the root tsconfig. */
export function loadCompilerOptions(tsconfigPath: string): ts.CompilerOptions {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    tsconfigPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  if (parsed === undefined) throw new Error(`Cannot read ${tsconfigPath}`);
  return { ...parsed.options, allowJs: true };
}

export function checkOracleImports(options: {
  rootDir: string;
  oracleDirs: string[];
  compilerOptions: ts.CompilerOptions;
}): OracleCheckResult {
  const root = realpathSync(options.rootDir);
  const appsDir = path.join(root, 'apps');
  const sharedDir = path.join(root, 'packages', 'shared');
  const nodeModulesDir = path.join(root, 'node_modules');
  const rel = (file: string) => path.relative(root, file).split(path.sep).join('/');

  const oracleFiles = options.oracleDirs.flatMap((dir) =>
    listSourceFiles(path.join(root, dir)).map((file) => realpathSync(file)),
  );
  const violations: OracleViolation[] = [];

  for (const oracle of oracleFiles) {
    const seen = new Set<string>([oracle]);
    const queue: Array<{ file: string; chain: string[] }> = [{ file: oracle, chain: [oracle] }];
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined) break;
      const report = (reason: string) => {
        violations.push({ oracle: rel(oracle), chain: next.chain.map(rel), reason });
      };
      for (const reference of collectReferences(next.file, readFileSync(next.file, 'utf8'))) {
        const { specifier } = reference;
        if (specifier === null) {
          report(reference.problem ?? 'unresolvable module reference');
          continue;
        }
        if (LOADER_MODULES.has(specifier)) {
          report(`loader module ${specifier}`);
          continue;
        }
        const resolved = ts.resolveModuleName(
          specifier,
          next.file,
          options.compilerOptions,
          ts.sys,
        ).resolvedModule;
        const isLocal = specifier.startsWith('.') || specifier.startsWith('/');
        if (resolved === undefined) {
          if (isLocal || specifier.startsWith('@solovis/')) {
            report(`unresolvable local or workspace import ${specifier}`);
          }
          continue; // an external package that does not resolve is not a route into the repository
        }
        const target = realpathSync(resolved.resolvedFileName);
        if (within(target, appsDir)) {
          report(`reaches production code ${rel(target)} via ${specifier}`);
        } else if (within(target, sharedDir)) {
          report(`value import of shared code ${rel(target)} via ${specifier}`);
        } else if (within(target, root) && !within(target, nodeModulesDir) && !seen.has(target)) {
          seen.add(target);
          queue.push({ file: target, chain: [...next.chain, target] });
        }
      }
    }
  }
  return { oracleFiles: oracleFiles.map(rel), violations };
}
