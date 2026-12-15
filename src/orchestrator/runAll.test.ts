import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'

const runShellCommand = vi.hoisted(() => vi.fn())
const lintDefault = vi.hoisted(() => vi.fn())

vi.mock('../shared/spawn.ts', () => ({ runShellCommand, isVerbose: () => false }))
vi.mock('../checks/registry.ts', () => ({ CHECKS: [{ name: 'lint', runDefault: lintDefault }] }))

import { runAll } from './runAll.ts'

let dir: string
let log: MockInstance<typeof console.log>

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-runall-'))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { 'verify:docs': 'x', 'verify:chunk-cycles:local': 'y' } }))
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}')
  vi.spyOn(process, 'cwd').mockReturnValue(dir)
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
  runShellCommand.mockResolvedValue(0)
  lintDefault.mockResolvedValue({ ok: true })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  runShellCommand.mockReset()
  lintDefault.mockReset()
  fs.rmSync(dir, { recursive: true, force: true })
})

const ranScripts = (): string[] => runShellCommand.mock.calls.map(([command]) => String(command).split(' ').at(-1) ?? '').sort()
const logged = (): string => log.mock.calls.map((args) => args.join(' ')).join('\n')

describe('runAll with a verify:<name>:local custom check', () => {
  it('runs it locally, even under --check', async () => {
    vi.stubEnv('CI', '')
    vi.stubEnv('VERIFY_MODE', 'check')
    expect(await runAll({ tests: false })).toBe(0)
    expect(ranScripts()).toEqual(['verify:chunk-cycles:local', 'verify:docs'])
  })

  it('skips it on CI and explains why under --verbose', async () => {
    vi.stubEnv('CI', 'true')
    expect(await runAll({ tests: false, verbose: true })).toBe(0)
    expect(ranScripts()).toEqual(['verify:docs'])
    expect(logged()).toMatch(/Skipping verify:chunk-cycles:local.*local only, skipped on CI/)
  })

  it('does not mention it on CI without --verbose', async () => {
    vi.stubEnv('CI', 'true')
    await runAll({ tests: false })
    expect(logged()).not.toContain('chunk-cycles')
  })
})

describe('runAll with a verify:<check>:local override of a built-in', () => {
  beforeEach(() => {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { 'verify:lint:local': 'z' } }))
  })

  it('runs the override instead of the built-in locally', async () => {
    vi.stubEnv('CI', '')
    expect(await runAll({ tests: false })).toBe(0)
    expect(ranScripts()).toEqual(['verify:lint:local'])
    expect(lintDefault).not.toHaveBeenCalled()
  })

  it('runs the built-in on CI and explains the skip under --verbose', async () => {
    vi.stubEnv('CI', 'true')
    expect(await runAll({ tests: false, verbose: true })).toBe(0)
    expect(ranScripts()).toEqual([])
    expect(lintDefault).toHaveBeenCalledOnce()
    expect(logged()).toMatch(/Skipping verify:lint:local.*local only, skipped on CI/)
  })
})
