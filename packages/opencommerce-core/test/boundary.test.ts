/**
 * Dependency-boundary enforcement.
 *
 * Core must stay framework-, provider- and runtime-agnostic. These tests
 * fail the build if anything creeps back in, so the isolation is verified
 * mechanically rather than by review discipline.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const PACKAGE_ROOT = join(import.meta.dirname, '..');
const SRC_ROOT = join(PACKAGE_ROOT, 'src');

/** Permitted runtime dependencies. Target is zero. */
const MAX_RUNTIME_DEPENDENCIES = 0;

const FORBIDDEN_IMPORTS = [
  // frameworks / UI
  'next',
  'next/server',
  'react',
  'react-dom',
  // datastores and clients
  'convex',
  '@upstash/redis',
  'redis',
  'pg',
  'mysql',
  'mongodb',
  'prisma',
  '@prisma/client',
  'drizzle-orm',
  // inference / ingestion providers
  'openai',
  '@anthropic-ai/sdk',
  '@openrouter/ai-sdk-provider',
  'firecrawl',
  '@mendable/firecrawl-js',
  'exa-js',
  // hosting
  '@vercel/kv',
  '@vercel/blob',
  // legacy expression evaluator
  'expr-eval',
  // validators (core validates by hand on purpose)
  'zod',
  'yup',
  'joi',
  'ajv',
];

function sourceFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) {
      found.push(...sourceFiles(full));
    } else if (entry.endsWith('.ts')) {
      found.push(full);
    }
  }
  return found;
}

function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /\bimport\s+[^'"]*from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bexport\s+[^'"]*from\s*['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match = pattern.exec(source);
    while (match !== null) {
      if (match[1]) specifiers.push(match[1]);
      match = pattern.exec(source);
    }
  }
  return specifiers;
}

const files = sourceFiles(SRC_ROOT);

describe('core source boundary', () => {
  it('contains source files to inspect', () => {
    assert.ok(files.length >= 10, `expected core source files, found ${files.length}`);
  });

  it('imports nothing outside the package', () => {
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const specifier of importSpecifiers(source)) {
        assert.ok(
          specifier.startsWith('./') || specifier.startsWith('../'),
          `${file} imports non-relative specifier "${specifier}"`,
        );
      }
    }
  });

  it('imports no forbidden framework, provider or datastore package', () => {
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const specifiers = importSpecifiers(source);
      for (const forbidden of FORBIDDEN_IMPORTS) {
        assert.equal(
          specifiers.some((s) => s === forbidden || s.startsWith(`${forbidden}/`)),
          false,
          `${file} imports forbidden package "${forbidden}"`,
        );
      }
    }
  });

  it('imports no node: builtin', () => {
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const specifier of importSpecifiers(source)) {
        assert.equal(
          specifier.startsWith('node:'),
          false,
          `${file} imports Node builtin "${specifier}" — core must stay runtime-neutral`,
        );
      }
    }
  });

  it('never reads the clock', () => {
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
      assert.equal(/\bDate\.now\s*\(/.test(code), false, `${file} calls Date.now()`);
      assert.equal(/\bnew\s+Date\s*\(\s*\)/.test(code), false, `${file} constructs a current Date`);
    }
  });

  it('never uses randomness', () => {
    for (const file of files) {
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');
      assert.equal(/\bMath\.random\s*\(/.test(code), false, `${file} calls Math.random()`);
      assert.equal(/\brandomUUID\s*\(/.test(code), false, `${file} calls randomUUID()`);
    }
  });

  it('contains no executable-expression escape hatches', () => {
    for (const file of files) {
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');
      assert.equal(/\beval\s*\(/.test(code), false, `${file} uses eval()`);
      assert.equal(/new\s+Function\s*\(/.test(code), false, `${file} uses the Function constructor`);
      assert.equal(
        /\bnew\s+RegExp\s*\(/.test(code),
        false,
        `${file} builds a RegExp at runtime — contracts must never supply patterns`,
      );
    }
  });

  it('performs no network or filesystem I/O', () => {
    for (const file of files) {
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');
      for (const forbidden of ['fetch(', 'XMLHttpRequest', 'readFileSync', 'writeFileSync', 'localStorage', 'process.env']) {
        assert.equal(code.includes(forbidden), false, `${file} references "${forbidden}"`);
      }
    }
  });
});

describe('package manifest', () => {
  const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  it(`declares at most ${MAX_RUNTIME_DEPENDENCIES} runtime dependencies`, () => {
    const runtime = Object.keys(manifest.dependencies ?? {});
    assert.ok(
      runtime.length <= MAX_RUNTIME_DEPENDENCIES,
      `runtime dependencies: ${runtime.join(', ') || '(none)'}`,
    );
  });

  it('declares no peer dependencies', () => {
    assert.equal(Object.keys(manifest.peerDependencies ?? {}).length, 0);
  });

  it('declares no dev dependencies (Node built-ins only)', () => {
    assert.equal(Object.keys(manifest.devDependencies ?? {}).length, 0);
  });
});
