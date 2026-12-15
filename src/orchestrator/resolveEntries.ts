import fs from 'node:fs'
import path from 'node:path'

import type { CheckMode } from '../checks/types.ts'
import { detectPackageManager, PACKAGE_MANAGER_COMMANDS } from '../shared/packageManager.ts'
import { runShellCommand } from '../shared/spawn.ts'

export type VerifyEntry = {
  name: string
  command: string
  cwd: string
  /** Extra env for the child, merged over `process.env`. */
  env?: Record<string, string>
}

export function scriptEntry(name: string, dir: string): VerifyEntry {
  const { command, env } = PACKAGE_MANAGER_COMMANDS[detectPackageManager(dir)].runScript(name)
  return env ? { name, command, cwd: dir, env } : { name, command, cwd: dir }
}

export function runEntryCommand(entry: VerifyEntry): Promise<number> {
  return runShellCommand(entry.command, { cwd: entry.cwd, env: entry.env, quiet: true })
}

const VERIFY_PREFIX = 'verify:'
const FIX_SUFFIX = ':fix'
const LOCAL_SUFFIX = ':local'

/**
 * The check a `verify:*` script targets, ignoring a trailing `:fix` or `:local`. `verify:lint`, `verify:lint:fix`
 * and `verify:lint:local` → `lint`.
 */
export function entryCheckName(entryName: string): string {
  const withoutPrefix = entryName.startsWith(VERIFY_PREFIX) ? entryName.slice(VERIFY_PREFIX.length) : entryName
  for (const suffix of [FIX_SUFFIX, LOCAL_SUFFIX]) {
    if (withoutPrefix.endsWith(suffix)) return withoutPrefix.slice(0, -suffix.length)
  }
  return withoutPrefix
}

/** Whether a `verify:<name>:local` script, which runs locally but is skipped when `CI` is set. */
function isLocalOnly(entry: VerifyEntry): boolean {
  return entry.name.endsWith(LOCAL_SUFFIX)
}

/** The `verify:<name>:local` entries a run skips: all of them on CI, none locally. */
export function skippedLocalEntries(entries: readonly VerifyEntry[], ci: boolean = !!process.env.CI): VerifyEntry[] {
  return ci ? entries.filter(isLocalOnly) : []
}

/** Walk up from `startDir` to the nearest package.json. */
function findPackageJson(startDir: string): string | null {
  let dir = path.resolve(startDir)
  for (;;) {
    const candidate = path.join(dir, 'package.json')
    if (fs.existsSync(candidate)) return candidate
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

type PackageJson = { scripts?: Record<string, string> }

/** The nearest package.json's scripts + its directory, or null when none is found / it can't be parsed. */
export function loadPackageScripts(cwd: string = process.cwd()): { scripts: Record<string, string>; dir: string } | null {
  const pkgPath = findPackageJson(cwd)
  if (!pkgPath) return null
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as PackageJson
    return { scripts: pkg.scripts ?? {}, dir: path.dirname(pkgPath) }
  } catch {
    return null
  }
}

/** A check has one base script, so `verify:<name>` and `verify:<name>:local` can't both be defined. */
function assertNoLocalClash(names: readonly string[]): void {
  const defined = new Set(names)
  const clashes = names.filter((name) => name.endsWith(LOCAL_SUFFIX) && defined.has(name.slice(0, -LOCAL_SUFFIX.length)))
  if (clashes.length === 0) return
  const pairs = clashes.map((local) => `${local.slice(0, -LOCAL_SUFFIX.length)} and ${local}`).join('; ')
  throw new Error(`Both a check's base script and its :local variant are defined (${pairs}). Keep one of each pair.`)
}

/** Collect the project's `verify:*` scripts as parallelisable entries, nearest package.json wins. */
export function resolveEntries(cwd: string = process.cwd()): VerifyEntry[] {
  const loaded = loadPackageScripts(cwd)
  if (!loaded) return []
  const names = Object.keys(loaded.scripts).filter((name) => name.startsWith(VERIFY_PREFIX))
  assertNoLocalClash(names)
  return names.map((name) => scriptEntry(name, loaded.dir))
}

/**
 * Collapse `verify:<name>` / `verify:<name>:fix` pairs to one entry per check for the run mode: fix mode
 * prefers the `:fix` variant (falling back to the base), check mode uses the base only. A `verify:<name>:local`
 * script counts as a base, but is dropped when `ci` (keyed on the `CI` env, not the mode, so a local `--check`
 * still runs it). This is what bare `verifyx` runs.
 */
export function selectEntries(entries: readonly VerifyEntry[], mode: CheckMode, ci: boolean = !!process.env.CI): VerifyEntry[] {
  const byCheck = new Map<string, { base?: VerifyEntry; fix?: VerifyEntry }>()
  for (const entry of entries) {
    if (ci && isLocalOnly(entry)) continue
    const key = entryCheckName(entry.name)
    const group = byCheck.get(key) ?? {}
    if (entry.name.endsWith(FIX_SUFFIX)) group.fix = entry
    else group.base = entry
    byCheck.set(key, group)
  }
  const selected: VerifyEntry[] = []
  for (const { base, fix } of byCheck.values()) {
    const chosen = mode === 'fix' ? (fix ?? base) : base
    if (chosen) selected.push(chosen)
  }
  return selected
}

/**
 * The override script for a built-in `<checkName>` under `verifyx all`: the `:fix` variant in fix mode, else the base.
 * A `verify:<checkName>:local` script counts as the base when `ci` is unset; on CI the built-in runs instead.
 */
export function resolveOverride(
  entries: readonly VerifyEntry[],
  checkName: string,
  mode: CheckMode,
  ci: boolean = !!process.env.CI,
): VerifyEntry | undefined {
  const named = (name: string): VerifyEntry | undefined => entries.find((entry) => entry.name === name)
  const fix = named(`${VERIFY_PREFIX}${checkName}${FIX_SUFFIX}`)
  const base = named(`${VERIFY_PREFIX}${checkName}`) ?? (ci ? undefined : named(`${VERIFY_PREFIX}${checkName}${LOCAL_SUFFIX}`))
  return mode === 'fix' ? (fix ?? base) : base
}
