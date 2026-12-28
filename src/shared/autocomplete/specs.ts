/** Subcomandos e opções mais usados. `arg`: o que o argumento seguinte costuma ser. */
export interface CommandSpec {
  subs?: Record<string, CommandSpec>;
  options?: string[];
  arg?: 'branch' | 'path';
}

const words = (text: string): string[] => text.split(' ').filter(Boolean);
const cmd = (options = '', arg?: CommandSpec['arg']): CommandSpec => ({ ...(options ? { options: words(options) } : {}), ...(arg ? { arg } : {}) });
const group = (names: string): CommandSpec => ({ subs: Object.fromEntries(words(names).map((n) => [n, {}])) });

const DOTNET_BUILD = '--configuration --framework --runtime --output --no-restore --verbosity';
const EF = '--project --startup-project --context --configuration --no-build --verbose';
const NODE_ADD = '--save-dev --save-exact --global';

const git: CommandSpec = {
  options: words('--version --no-pager -C'),
  subs: {
    add: cmd('--all --patch --update', 'path'),
    bisect: group('start good bad reset run skip'),
    blame: cmd('-L', 'path'),
    branch: cmd('--all --delete --list --merged --no-merged --move --remotes --show-current -D', 'branch'),
    checkout: cmd('-b -B --track --detach --ours --theirs', 'branch'),
    'cherry-pick': cmd('--abort --continue --no-commit --skip', 'branch'),
    clean: cmd('--dry-run --force -d -x'),
    clone: cmd('--branch --depth --recurse-submodules'),
    commit: cmd('--all --amend --message --no-edit --no-verify --fixup --allow-empty'),
    config: cmd('--global --local --list --get --unset'),
    diff: cmd('--cached --staged --name-only --name-status --stat --word-diff', 'path'),
    fetch: cmd('--all --prune --tags'),
    init: cmd('--bare --initial-branch'),
    log: cmd('--all --graph --oneline --author --follow --patch --since --stat --decorate', 'branch'),
    merge: cmd('--abort --continue --ff-only --no-ff --squash', 'branch'),
    mv: cmd('', 'path'),
    pull: cmd('--rebase --ff-only --prune --autostash'),
    push: cmd('--set-upstream --force-with-lease --tags --delete --dry-run'),
    rebase: cmd('--abort --continue --skip --interactive --onto --autostash', 'branch'),
    reflog: {},
    remote: group('add get-url prune remove rename set-url show'),
    reset: cmd('--hard --mixed --soft'),
    restore: cmd('--staged --source --worktree', 'path'),
    revert: cmd('--abort --continue --no-commit'),
    rm: cmd('--cached --force -r', 'path'),
    show: cmd('--name-only --stat', 'branch'),
    stash: group('apply branch clear drop list pop push show'),
    status: cmd('--short --branch --ignored'),
    submodule: group('add init status sync update'),
    switch: cmd('--create --detach --discard-changes', 'branch'),
    tag: cmd('--annotate --delete --list --message'),
    worktree: group('add list lock move prune remove unlock'),
  },
};

const dotnet: CommandSpec = {
  options: words('--info --version --list-sdks --list-runtimes'),
  subs: {
    add: { subs: { package: cmd('--version --prerelease --source'), reference: cmd('', 'path') }, arg: 'path' },
    build: cmd(DOTNET_BUILD, 'path'),
    clean: cmd('--configuration --framework', 'path'),
    'dev-certs': group('https'),
    ef: {
      subs: {
        database: { subs: { drop: cmd(`--force --dry-run ${EF}`), update: cmd(`--connection ${EF}`) } },
        dbcontext: { subs: { info: cmd(EF), list: cmd(EF), optimize: cmd(EF), scaffold: cmd(`--output-dir --force --tables --schemas ${EF}`), script: cmd(EF) } },
        migrations: {
          subs: { add: cmd(`--output-dir ${EF}`), bundle: cmd(`--self-contained --output ${EF}`), list: cmd(EF), remove: cmd(`--force ${EF}`), script: cmd(`--idempotent --output ${EF}`), 'has-pending-model-changes': cmd(EF) },
        },
      },
      options: ['--version'],
    },
    format: cmd('--verify-no-changes --include --exclude'),
    list: { subs: { package: cmd('--outdated --vulnerable --deprecated --include-transitive'), reference: {} } },
    new: { subs: { ...group('blazor classlib console globaljson gitignore grpc install list mstest nunit search sln uninstall update web webapi webapp worker xunit').subs }, options: words('--name --output --framework --force') },
    nuget: group('add delete list locals push remove'),
    pack: cmd(`--include-symbols ${DOTNET_BUILD}`),
    publish: cmd(`--self-contained --no-build ${DOTNET_BUILD}`),
    remove: group('package reference'),
    restore: cmd('--force --no-cache --source'),
    run: cmd('--project --launch-profile --no-build --no-launch-profile --configuration --framework'),
    sln: group('add list remove migrate'),
    test: cmd('--filter --logger --no-build --collect --settings --blame --list-tests --configuration', 'path'),
    tool: group('install list restore run search uninstall update'),
    'user-secrets': group('clear init list remove set'),
    watch: { subs: { run: cmd('--project --launch-profile'), test: cmd('--project --filter') }, options: words('--project --no-hot-reload') },
    workload: group('install list repair restore search uninstall update'),
  },
};

const npm: CommandSpec = {
  options: ['--version'],
  subs: {
    audit: { ...group('fix signatures'), options: words('--omit --json') },
    cache: group('clean ls verify'),
    ci: cmd('--ignore-scripts --omit'),
    config: group('delete edit get list set'),
    dedupe: {},
    exec: {},
    explain: {},
    init: cmd('--yes'),
    install: cmd(`${NODE_ADD} --ignore-scripts --omit`),
    link: {},
    login: {},
    logout: {},
    ls: cmd('--all --depth --global'),
    outdated: cmd('--global'),
    pack: cmd('--dry-run'),
    pkg: group('delete fix get set'),
    prune: {},
    publish: cmd('--access --dry-run --tag'),
    rebuild: {},
    run: {},
    start: {},
    test: {},
    uninstall: cmd('--global --save-dev'),
    update: cmd('--global --save'),
    version: { ...group('major minor patch premajor preminor prepatch prerelease'), options: ['--no-git-tag-version'] },
    view: {},
    why: {},
  },
};

const pnpm: CommandSpec = {
  options: words('--version --filter --recursive --workspace-root'),
  subs: {
    add: cmd('--save-dev --save-exact --global --workspace'),
    'approve-builds': {},
    audit: cmd('--fix --prod'),
    create: {},
    dedupe: cmd('--check'),
    deploy: {},
    dlx: {},
    exec: {},
    fetch: {},
    import: {},
    init: {},
    install: cmd('--frozen-lockfile --ignore-scripts --prod'),
    link: {},
    list: cmd('--depth --global --recursive'),
    outdated: cmd('--recursive'),
    pack: {},
    patch: {},
    publish: cmd('--access --dry-run --tag'),
    rebuild: {},
    remove: cmd('--global --save-dev'),
    run: cmd('--parallel --if-present'),
    store: group('add path prune status'),
    test: {},
    update: cmd('--interactive --latest --recursive'),
    why: {},
  },
};

const yarn: CommandSpec = {
  options: ['--version'],
  subs: {
    add: cmd('--dev --exact --peer'),
    audit: {},
    cache: group('clean dir list'),
    config: group('get set list'),
    create: {},
    dlx: {},
    global: group('add list remove upgrade'),
    info: {},
    init: cmd('--yes'),
    install: cmd('--frozen-lockfile --immutable --ignore-scripts'),
    link: {},
    outdated: {},
    pack: {},
    publish: {},
    remove: {},
    run: {},
    set: group('version'),
    test: {},
    unlink: {},
    up: cmd('--interactive'),
    upgrade: cmd('--latest'),
    'upgrade-interactive': cmd('--latest'),
    why: {},
    workspace: {},
    workspaces: group('foreach info list run'),
  },
};

const DOCKER_RUN = '--detach --env --env-file --interactive --name --network --publish --rm --tty --volume --workdir';
const docker: CommandSpec = {
  options: ['--version'],
  subs: {
    attach: {},
    build: cmd('--build-arg --file --no-cache --platform --pull --tag --target', 'path'),
    buildx: group('build create inspect ls prune rm use'),
    compose: {
      options: words('--env-file --file --profile --project-name'),
      subs: {
        build: cmd('--no-cache --pull'),
        config: {},
        create: {},
        down: cmd('--remove-orphans --rmi --volumes'),
        exec: cmd('--env --user --workdir'),
        images: {},
        kill: {},
        logs: cmd('--follow --tail --timestamps'),
        ls: {},
        pause: {},
        ps: cmd('--all'),
        pull: {},
        push: {},
        restart: {},
        rm: cmd('--force --stop'),
        run: cmd('--rm --service-ports'),
        start: {},
        stop: {},
        top: {},
        unpause: {},
        up: cmd('--build --detach --force-recreate --remove-orphans --wait'),
        watch: {},
      },
    },
    container: group('inspect ls prune rm stats'),
    context: group('create inspect ls rm use'),
    cp: {},
    exec: cmd('--detach --env --interactive --tty --user --workdir'),
    history: {},
    image: group('build history inspect ls prune pull push rm tag'),
    images: cmd('--all --filter --quiet'),
    info: {},
    inspect: cmd('--format'),
    kill: {},
    load: cmd('--input'),
    login: {},
    logout: {},
    logs: cmd('--follow --since --tail --timestamps'),
    network: group('connect create disconnect inspect ls prune rm'),
    port: {},
    ps: cmd('--all --filter --format --quiet'),
    pull: cmd('--platform'),
    push: {},
    rename: {},
    restart: {},
    rm: cmd('--force --volumes'),
    rmi: cmd('--force'),
    run: cmd(DOCKER_RUN),
    save: cmd('--output'),
    start: {},
    stats: cmd('--no-stream'),
    stop: {},
    system: group('df events info prune'),
    tag: {},
    top: {},
    version: {},
    volume: group('create inspect ls prune rm'),
  },
};

export const SPECS: Record<string, CommandSpec> = { git, dotnet, npm, pnpm, yarn, docker };

/** Comandos cujo argumento costuma ser um arquivo ou pasta. */
const PATH_COMMANDS = new Set(words('cat cd chdir code copy cp del dir explorer gci gc get-childitem get-content head less ls mkdir move mv notepad open pushd rd remove-item rm rmdir set-location sl source start tail touch type vi vim nano xcopy'));

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined => (record && Object.hasOwn(record, key) ? record[key] : undefined);

export interface SpecPosition {
  /** Subcomandos possíveis na palavra atual. */
  subs: string[];
  options: string[];
  arg: 'branch' | 'path' | null;
}

/** Onde a palavra atual está na árvore, dadas as palavras já completas do comando. */
export function locateSpec(previous: readonly string[]): SpecPosition | null {
  const tool = previous[0]?.toLowerCase().replace(/\.(exe|cmd)$/, '');
  if (!tool) return null;
  const root = own(SPECS, tool);
  if (!root) return PATH_COMMANDS.has(tool) ? { subs: [], options: [], arg: 'path' } : null;
  let node: CommandSpec = root;
  let subsOpen = true;
  for (const word of previous.slice(1)) {
    if (word.startsWith('-')) continue;
    const next: CommandSpec | undefined = subsOpen ? own(node.subs, word) : undefined;
    if (next) node = next;
    else subsOpen = false;
  }
  return { subs: subsOpen ? Object.keys(node.subs ?? {}) : [], options: node.options ?? [], arg: node.arg ?? null };
}
