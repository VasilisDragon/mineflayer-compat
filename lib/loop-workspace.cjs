'use strict'

const { execFileSync } = require('node:child_process')
const { hash } = require('node:crypto')
const { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, symlink, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { isAbsolute, join, relative, resolve, sep } = require('node:path')

const privateName = /^(?:\.git|\.env(?:\..*)?|\.npmrc|\.netrc|\.yarnrc(?:\.yml)?|\.ssh|launcher_accounts\.json|.*\.(?:pem|key|p12|pfx))$/i

function inside (root, file) {
  const rel = relative(root, file)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

// Enumerate without following directory links. npm's Unix bin links are
// portable only when their relative targets stay inside the same package tree.
async function walk (root, dest) {
  if (!(await lstat(root)).isDirectory()) throw Error('Expected a directory: ' + root)
  const files = []
  async function visit (dir) {
    if (dest) await mkdir(join(dest, dir))
    for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
      const name = dir ? dir + '/' + entry.name : entry.name
      if (privateName.test(entry.name)) {
        if (dest) continue
        throw Error('Private workspace path: ' + name)
      }
      if (entry.isDirectory()) await visit(name)
      else if (entry.isFile()) files.push({ name })
      else if (entry.isSymbolicLink() && /(?:^|\/)node_modules\/\.bin\/[^/]+$/.test(name)) {
        const file = join(root, name)
        const link = await readlink(file)
        if (isAbsolute(link) || !inside(root, resolve(file, '..', link)) || !inside(root, await realpath(file))) throw Error('Unsafe bin link: ' + name)
        files.push({ name, link })
      } else throw Error('Unsupported workspace entry: ' + name)
    }
  }
  await visit('')
  const entries = new Map()
  for (let i = 0; i < files.length; i += 16) {
    await Promise.all(files.slice(i, i + 16).map(async ({ name, link }) => {
      const file = join(root, name)
      if (dest) {
        if (link) await symlink(link, join(dest, name))
        else await copyFile(file, join(dest, name))
      } else {
        entries.set(name, link ? 'link:' + link : hash('sha256', await readFile(file)))
      }
    }))
  }
  return entries
}

async function snapshot ({ bot, loader }, dest) {
  const roots = { bot, ...(loader && { loader }) }
  await mkdir(dest)
  try {
    for (const [name, src] of Object.entries(roots)) {
      if (inside(await realpath(src), await realpath(dest))) throw Error('Workspace cannot be inside its source')
      roots[name] = resolve(dest, name)
      await walk(src, roots[name])
    }
    return roots
  } catch (err) {
    await rm(dest, { recursive: true, force: true })
    throw err
  }
}

async function fingerprint (root) {
  return hash('sha256', JSON.stringify([...(await walk(root))].sort()))
}

// Keep all Git metadata in a disposable repository. Stage just the changed
// files, leaving large installed dependencies out of the object database.
async function withIndex (run) {
  const dir = await mkdtemp(join(tmpdir(), 'compat-index-'))
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
    env.GIT_CONFIG_GLOBAL = join(dir, 'empty')
    env.GIT_CONFIG_SYSTEM = env.GIT_CONFIG_GLOBAL
    function git (cwd, args, input) {
      return execFileSync('git', args, { cwd, env, input, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, stdio: 'pipe' })
    }
    git(dir, ['init', '--quiet', '--template='])
    env.GIT_DIR = join(dir, '.git')
    // Diff the actual bytes even if a checkout requests newline conversion.
    await mkdir(join(env.GIT_DIR, 'info'), { recursive: true })
    await writeFile(join(env.GIT_DIR, 'info/attributes'), '* -text -filter -ident -working-tree-encoding\n')
    const at = root => (args, input) => {
      env.GIT_WORK_TREE = resolve(root)
      return git(root, args, input)
    }
    return await run(at)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function stage (git, files, entries) {
  const check = []
  for (const file of files) {
    const parts = file.split('/')
    if (!['bot', 'loader'].includes(parts[0]) || parts.length < 2 ||
        parts.some(part => !part || part === '.' || part === '..' || privateName.test(part) ||
          /^(node_modules|\.gitignore|\.gitattributes|coverage|dist|\.cache|\.nyc_output|.*\.log)$/i.test(part) ||
          /[\\:]|[. ]$/.test(part) || [...part].some(c => c < ' '))) throw Error('Forbidden workspace change: ' + file)
    if (file !== 'loader/data.js') check.push(file)
  }
  if (check.length) {
    try {
      const ignored = git(['check-ignore', '--no-index', '-z', '--stdin'], check.join('\0') + '\0')
      if (ignored) throw Error('Ignored workspace file: ' + ignored.split('\0')[0])
    } catch (err) {
      if (err.status !== 1) throw err
    }
  }
  git(['read-tree', '--empty'])
  const present = files.filter(name => entries.has(name))
  if (present.length) git(['--literal-pathspecs', 'add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], present.join('\0') + '\0')
}

function diff (git, tree) {
  return git(['diff', '--cached', '--binary', '--full-index', '--no-renames', '--no-ext-diff', '--no-textconv', tree, '--'])
}

async function changes (baseRoot, editedRoot) {
  const [base, edited] = await Promise.all([walk(baseRoot), walk(editedRoot)])
  const files = [...new Set([...base.keys(), ...edited.keys()])].filter(file => base.get(file) !== edited.get(file)).sort()
  if (!files.length) return { patch: '', files }
  return withIndex(at => {
    const before = at(baseRoot)
    const after = at(editedRoot)
    stage(before, files, base)
    const tree = before(['write-tree']).trim()
    stage(after, files, edited)
    const patch = diff(after, tree)
    if (!patch) throw Error('Workspace changes cannot be represented as a patch')
    return { patch, files }
  })
}

async function apply (root, patch) {
  if (patch === '') return
  const entries = await walk(root)
  return withIndex(at => {
    const git = at(root)
    const stats = git(['apply', '--numstat', '-z', '-'], patch)
    const files = stats.split('\0').filter(Boolean).map(row => row.split('\t').slice(2).join('\t'))
    if (!files.length || /^(?:new file mode|new mode) (?!100(?:644|755)$)/m.test(patch)) throw Error('Invalid workspace patch')
    stage(git, files, entries)
    const tree = git(['write-tree']).trim()
    git(['apply', '--cached', '--whitespace=nowarn', '-'], patch)
    // Require the same preimages and canonical paths before any disk write.
    if (diff(git, tree) !== patch) throw Error('Patch does not match workspace')
    git(['apply', '--whitespace=nowarn', '-'], patch)
  })
}

module.exports = { snapshot, fingerprint, changes, apply }
