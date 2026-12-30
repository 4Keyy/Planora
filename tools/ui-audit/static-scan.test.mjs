import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

function fixture(t, jsx, css = '') {
  const root = mkdtempSync(path.join(tmpdir(), 'planora-static-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  mkdirSync(path.join(root, 'src'))
  mkdirSync(path.join(root, '.next', 'static'), { recursive: true })
  writeFileSync(path.join(root, 'src', 'case.tsx'), jsx)
  writeFileSync(path.join(root, '.next', 'static', 'case.css'), css)
  return (name, status = 0) => {
    const script = fileURLToPath(new URL(name + '.mjs', import.meta.url))
    const json = path.join(root, 'report.json')
    const args = name === 'static-scan' ? ['--json', json] : []
    const result = spawnSync(process.execPath, [script, root, ...args], {
      encoding: 'utf8', windowsHide: true, env: { ...process.env, NEXT_DIST_DIR: '.next' },
    })
    assert.equal(result.status, status, result.stderr + result.stdout)
    return args.length ? JSON.parse(readFileSync(json, 'utf8')) : result.stdout
  }
}

test('selectors must match a whole class, including variants and escaped values', t => {
  const run = fixture(t,
    '<div className="bg-red-50 hover:bg-red-500 rounded-[6px] text-ink" />',
    String.raw`.bg-red-500{} .hover\:bg-red-500:hover{} .rounded-\[6px\],.text-ink:focus{} /* .bg-red-50{} */`)
  const result = run('class-audit', 1)
  assert.match(result, /missing:\s+1\b/)
  assert.match(result, /bg-red-50\s+case.tsx/)
})

test('inventory records closing brackets and the complete easing token', t => {
  const run = fixture(t, '<div className="rounded-[6px] duration-[75ms] px-[2px] ease-in-out shadow-[none] z-[2]" />')
  const { scales } = run('static-scan')
  for (const [name, value] of Object.entries({
    radius: '[6px]', duration: '[75ms]', spacing: '[2px]', easing: 'in-out', shadow: '[none]', zIndex: '[2]',
  })) assert.deepEqual(scales[name].values.map(entry => entry.value), [value], name)
})

test('a managed tab stop is reported as a review item', t => {
  const run = fixture(t, '<button tabIndex={-1} ref={buttonRef}>Next</button>')
  const result = run('a11y-static')
  assert.match(result, /1 advisory/)
  assert.doesNotMatch(result, /No issues/)
})

test('a combobox with keyboard ownership and a dismissible backdrop need manual checks', t => {
  const run = fixture(t, `
    <input role="combobox" aria-controls={listId} aria-activedescendant={current} onKeyDown={keys} />
    <div role="listbox" id={listId}>
      <div id={itemId} role="option" aria-selected={selected} onClick={pick}>Task</div>
    </div>
    <div aria-hidden="true" className="backdrop-surface absolute inset-0" onClick={close} />`)
  const result = run('a11y-static')
  assert.match(result, /2 advisories/)
  assert.match(result, /managed options: 1/)
})

test('an isolated option and an ordinary clickable panel remain blocking', t => {
  const run = fixture(t, `
    <div id="a" role="option" aria-selected={true} onClick={pick}>Task</div>
    <div className="absolute inset-0" onClick={open}>More</div>`)
  assert.match(run('a11y-static', 1), /2 blocking/)
})

test('an unnamed icon is still a blocking finding', t => {
  const run = fixture(t, '<button><Trash /></button>')
  assert.match(run('a11y-static', 1), /1 (?:issue|blocking)/)
})

test('icon attributes and JSX comments cannot supply a button name', t => {
  const run = fixture(t, `
    <button><Trash title="Remove > item" /></button>
    <button><Trash onLoad={() => ready()} /></button>
    <button>{/* label to follow */}<Trash /></button>
    <button><Trash /><span>Delete</span></button>
    <button><Trash title=">" />{label}</button>`)
  assert.match(run('a11y-static', 1), /icon-only controls with no accessible name: 3\b/)
})
