<?php

declare(strict_types=1);

use App\Services\Pieces\AssignmentStore;
use App\Services\Pieces\LocalAgents;
use App\Services\Pieces\Piece;
use Illuminate\Filesystem\Filesystem;
use Symfony\Component\Process\Process;

beforeEach(function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Local POSIX CLIs');
    }
    $this->original = getcwd();
    $this->root = sys_get_temp_dir().'/sir-assignment-'.bin2hex(random_bytes(6));
    mkdir($this->root, 0700);
    mkdir($this->root.'/shop');
    chdir($this->root.'/shop');
    $this->env = [];
    foreach (['HOME', 'SIR_DASHBOARD_KEY', 'SIR_CODEX_BIN', 'SIR_CLAUDE_BIN'] as $name) {
        $this->env[$name] = getenv($name);
    }
    putenv('HOME='.$this->root);
    putenv('SIR_DASHBOARD_KEY='.bin2hex(random_bytes(32)));
    $this->git = static fn (...$args) => (new Process(['git', ...$args]))->mustRun();
    ($this->git)('init', '-q');
    file_put_contents('cart.txt', 'original');
    ($this->git)('add', 'cart.txt');
    ($this->git)('-c', 'user.name=Tester', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial');
    foreach (['codex', 'claude'] as $name) {
        $bin = $this->root.'/'.$name;
        file_put_contents($bin, '#!'.PHP_BINARY."\n".<<<'STUB'
        <?php
        $me = basename(__FILE__);
        $task = stream_get_contents(STDIN);
        $edit = in_array('workspace-write', $argv) || in_array('acceptEdits',$argv);
        file_put_contents(getenv('HOME').'/events', $me.($edit?' edit':' review')."\n",FILE_APPEND);
        if (is_file(getenv('HOME').'/fail-'.$me)) exit(2);
        if ($edit) {
            $fix = str_contains($task,'Reviewer findings');
            if ($fix && (!str_contains($task,'fix checkout') || file_get_contents('cart.txt') !== 'private change')) exit(3);
            file_put_contents('cart.txt',$fix?'corrected':'private change');
            $result='private output';
        } else {
            if (str_contains($task,'fix checkout')) exit(4);
            $result=str_contains($task,'+corrected')?'APPROVE':"REQUEST_CHANGES\ncart.txt:1 Guard negative quantities";
        }
        echo $me === 'claude' ? json_encode(['result'=>$result]) : $result;
        STUB);
        chmod($bin, 0700);
        putenv('SIR_'.strtoupper($name).'_BIN='.$bin);
        Piece::install('integration/'.$name, Piece::encode(['schema' => 1, 'kind' => 'integration', 'id' => $name, 'version' => 1, 'title' => ucfirst($name), 'provider' => $name, 'focus' => 'general']));
    }
    $this->agents = new LocalAgents;
    $this->settings = ['calls' => '6', 'seconds' => '60', 'days' => '7'];
    $this->token = function ($question = '@codex fix checkout then @claude review it') {
        $html = $this->agents->proposal($question, Piece::installed());
        preg_match('/data-handoff="([^"]+)"/', $html, $match);

        return $match[1];
    };
    $this->start = fn () => $this->agents->delegate(($this->token)(), 'edit', checkpoint: $this->settings);
    $this->action = fn ($row, $action = 'preview') => $this->agents->assignment(['action' => $action, 'id' => $row['id'], 'version' => (string) $row['version']]);
});

afterEach(function () {
    if (! isset($this->root)) {
        return;
    }
    chdir($this->original);
    foreach ($this->env as $key => $value) {
        putenv($value === false ? $key : $key.'='.$value);
    }
    (new Filesystem)->deleteDirectory($this->root);
});

it('recovers the exact next step after restart with fresh approvals and no duplicate runs', function () {
    $edited = ($this->start)();
    $first = $edited['assignment'];
    $path = $this->root.'/.sir/assignments/'.$first['id'].'.json';
    expect($first)->toMatchArray(['state' => 'waiting', 'next' => 'review'])
        ->and(file_get_contents($path))->not->toContain('private output', 'private change', 'ticket', $edited['review']['ticket'])
        ->and(fileperms($path) & 0777)->toBe(0600);
    putenv('SIR_DASHBOARD_KEY='.bin2hex(random_bytes(32)));
    $this->agents = new LocalAgents;
    expect(fn () => $this->agents->delegate($edited['review']['ticket'], 'review'))->toThrow(RuntimeException::class);
    $one = ($this->action)($first)['offer'];
    $two = ($this->action)($first)['offer'];
    expect($one['patch'])->toBe($edited['review']['patch'])->and($one['ticket'])->not->toBe($two['ticket'])
        ->and(file_get_contents($this->root.'/events'))->toBe("codex edit\n");
    $review = $this->agents->delegate($one['ticket'], 'review', null, '1');
    expect(fn () => $this->agents->delegate($two['ticket'], 'review'))->toThrow(RuntimeException::class)
        ->and($review['assignment']['next'])->toBe('fix');
    $paused = ($this->action)($review['assignment'], 'pause')['assignment'];
    expect(fn () => $this->agents->delegate($review['correction']['ticket'], 'edit'))->toThrow(RuntimeException::class);
    putenv('SIR_DASHBOARD_KEY='.bin2hex(random_bytes(32)));
    $fix = ($this->action)($paused)['offer'];
    $revised = $this->agents->delegate($fix['ticket'], 'edit');
    $last = ($this->action)($revised['assignment'])['offer'];
    expect($last['assignment'])->toMatchArray(['round' => 1, 'limit' => 1]);
    $done = $this->agents->delegate($last['ticket'], 'review');
    expect($done['assignment']['state'])->toBe('completed')
        ->and(array_unique(array_column($done['assignment']['steps'], 'step')))->toHaveCount(4)
        ->and(file_get_contents($this->root.'/events'))->toBe("codex edit\nclaude review\ncodex edit\nclaude review\n")
        ->and(file_get_contents('cart.txt'))->toBe('original');
    ($this->action)($done['assignment'], 'forget');
    expect($this->agents->assignment([])['items'])->toBe([])->and(is_file($path))->toBeFalse();
});

it('rejects drift between a recovered preview and approval and scopes data by project', function () {
    $edited = ($this->start)();
    $row = $edited['assignment'];
    $one = ($this->action)($row)['offer'];
    chdir($this->root);
    expect($this->agents->assignment([])['items'][0])->not->toHaveKeys(['brief', 'steps'])
        ->and(fn () => ($this->action)($row))->toThrow(RuntimeException::class);
    chdir($this->root.'/shop');
    file_put_contents($edited['worktree'].'/cart.txt', 'later edit');
    expect(fn () => $this->agents->delegate($one['ticket'], 'review'))->toThrow(RuntimeException::class)
        ->and(fn () => ($this->action)($row))->toThrow(RuntimeException::class)
        ->and(file_get_contents($this->root.'/events'))->toBe("codex edit\n");
});

it('keeps abandoned work uncertain and never issues a replacement approval', function () {
    $row = ($this->start)()['assignment'];
    $store = new AssignmentStore;
    $store->locked($row['id'], $row['version'], function ($item) use ($store) {
        $item['state'] = 'running';
        $store->save($item);
        expect($store->inbox()[0]['state'])->toBe('running');
    });
    $unknown = $store->inbox()[0];
    expect($unknown['state'])->toBe('unknown')->and(fn () => ($this->action)($unknown))->toThrow(RuntimeException::class);
    $store->locked($row['id'], null, function ($item) use ($store) {
        $item['expires'] = time() - 1;
        $store->save($item);
    });
    expect($store->inbox())->toBe([]);
});

it('enforces call caps and rejects sensitive checkpoints before a provider starts', function () {
    $this->settings['calls'] = '0';
    expect(fn () => ($this->start)())->toThrow(RuntimeException::class);
    $this->settings['calls'] = '1';
    expect(fn () => $this->agents->delegate(($this->token)('@codex fix password=example'), 'edit', checkpoint: $this->settings))
        ->toThrow(RuntimeException::class)->and(is_file($this->root.'/events'))->toBeFalse();
    $done = ($this->start)();
    expect($done['review'])->not->toHaveKey('ticket')->and($done['assignment']['next'])->toBeNull();
});

it('retains the successful parallel branch and retries the failed assignment alone', function () {
    $plan = $this->agents->proposal('Ask Codex to write tests for checkout and Claude to write docs for checkout', Piece::installed());
    preg_match_all('/data-handoff="([^"]+)"/', $plan, $matches);
    touch($this->root.'/fail-claude');
    $events = [];
    $this->agents->parallel($matches[1], ['edit', 'edit'], function ($event) use (&$events) {
        if (isset($event['result'])) {
            $events[$event['slot']] = $event['result'];
        }
    }, $this->settings);
    expect($events[0]['assignment']['state'])->toBe('waiting')->and($events[1]['assignment']['state'])->toBe('failed');
    unlink($this->root.'/fail-claude');
    $retry = ($this->action)($events[1]['assignment'])['offer'];
    $this->agents->delegate($retry['ticket'], 'edit');
    expect(substr_count(file_get_contents($this->root.'/events'), 'codex edit'))->toBe(1)
        ->and(substr_count(file_get_contents($this->root.'/events'), 'claude edit'))->toBe(2);
});

it('imports an issue without dispatch and binds the plan to distinct installed agents', function () {
    ($this->git)('remote', 'add', 'origin', 'git@github.com:demo/shop.git');
    $agents = new class extends LocalAgents
    {
        protected function delivery(): \App\Services\Pieces\AssignmentDelivery
        {
            return new class([]) extends \App\Services\Pieces\AssignmentDelivery
            {
                protected function api(string $method, string $endpoint, ?array $payload = null): array
                {
                    expect($endpoint)->toBe('repos/demo/shop/issues/42')->and($method)->toBe('GET');

                    return ['number' => 42, 'title' => 'Check PHP syntax', 'body' => 'Do not dispatch yet'];
                }
            };
        }
    };
    $issue = $agents->assignment(['action' => 'issue', 'number' => '42']);
    expect($issue['workflows'])->toContain('php-check-syntax')->and($issue['source'])->toBe('demo/shop#42');
    $plan = ['action' => 'plan', 'editor' => 'claude', 'reviewer' => 'codex', 'brief' => $issue['title'], 'scope' => 'src', 'criteria' => 'passes'];
    expect($agents->assignment($plan)['html'])->toContain('Acceptance criteria: passes', 'Scope: src', 'data-specialist="claude"', 'Next · Codex')
        ->and(file_exists($this->root.'/events'))->toBeFalse();
    expect(fn () => $agents->assignment(['editor' => 'codex'] + $plan))->toThrow(RuntimeException::class);
});

it('carries findings across revisions, isolates deterministic checks, invalidates drift and requires exact approval for a draft', function () {
    ($this->git)('remote', 'add', 'origin', 'https://github.com/demo/shop.git');
    $edit = ($this->start)();
    $review = $this->agents->delegate($edit['review']['ticket'], 'review');
    $first = $review['assignment'];
    $finding = reset($first['findings']);
    expect($finding)->toMatchArray(['file' => 'cart.txt', 'line' => '1', 'status' => 'open', 'revision' => $first['digest']]);
    $send = fn ($row, $action, $extra = []) => $this->agents->assignment(['id' => $row['id'], 'version' => (string) $row['version'], 'action' => $action] + $extra);
    $verify = function ($row) use ($send) {
        $preview = $send($row, 'inspect');
        $checked = $send($row, 'check', ['approval' => $preview['approval']])['assignment'];
        expect($checked['check'])->toMatchArray(['failed' => [], 'modelCalls' => 0, 'digest' => $row['digest']]);

        return $checked;
    };
    $checked = $verify($first);
    expect(fn () => $send($checked, 'draft'))->toThrow(RuntimeException::class);
    $correct = $this->agents->delegate($send($checked, 'preview')['offer']['ticket'], 'edit');
    expect($correct['assignment'])->not->toHaveKey('check');
    $done = $this->agents->delegate($correct['review']['ticket'], 'review')['assignment'];
    expect($done['findings'])->toBe($first['findings'])->and($done['digest'])->not->toBe($first['digest']);
    $done = $send($done, 'resolve', ['finding' => array_key_first($done['findings'])])['assignment'];
    $calls = file_get_contents($this->root.'/events');
    $ready = $verify($done);
    $draft = $send($ready, 'draft');
    expect($draft['draft'])->toMatchArray(['repo' => 'demo/shop', 'draft' => true, 'base' => 'main'])
        ->and($draft['patch'])->toContain('+corrected')->and(file_get_contents('cart.txt'))->toBe('original')
        ->and(file_get_contents($this->root.'/events'))->toBe($calls);
    expect(fn () => $send($ready, 'publish', ['approval' => $draft['approval'], 'title' => 'Changed']))->toThrow(RuntimeException::class);
    $delivery = new class([]) extends \App\Services\Pieces\AssignmentDelivery
    {
        protected function publish(array $draft, array $row, string $cwd, string $tree): string
        {
            expect(file_get_contents($cwd.'/cart.txt'))->toBe('corrected')->and($tree)->toBe($row['check']['tree']);

            return 'https://github.com/demo/shop/pull/42';
        }
    };
    $store = new AssignmentStore;
    $push = fn () => $store->locked($ready['id'], $ready['version'], fn ($row) => $delivery->handle($store, $row, $draft['patch'], ['action' => 'publish', 'approval' => $draft['approval']]));
    expect($push()['assignment']['delivery']['url'])->toBe('https://github.com/demo/shop/pull/42');
    expect(fn () => $push())->toThrow(RuntimeException::class);
});

it('previews a project-free registry export and checks the live tree before creating a contribution', function () {
    $workflow = new class extends \App\Services\Pieces\CheckRoutine
    {
        public bool $duplicate = false;

        protected function api(string $method, string $endpoint, ?array $payload = null): array
        {
            expect($method)->toBe('GET');
            if (str_contains($endpoint, 'refs') || str_contains($endpoint, 'ref/heads')) {
                return ['object' => ['sha' => str_repeat('a', 40)]];
            }
            if (str_contains($endpoint, 'trees')) {
                return ['truncated' => false, 'tree' => $this->duplicate ? [['path' => 'workflows/verify-staged-revision/verify-staged-revision.yml']] : []];
            }

            return [];
        }
    };
    $row = ['id' => str_repeat('a', 24), 'version' => 2, 'brief' => 'private', 'passes' => 2];
    $preview = $workflow->handle(new AssignmentStore, $row, ['action' => 'export']);
    expect($preview['content'])->toContain('shellQuote(base)')->not->toContain('private', getcwd());
    $workflow->duplicate = true;
    expect(fn () => $workflow->handle(new AssignmentStore, $row, ['action' => 'submit', 'approval' => $preview['approval']]))->toThrow(RuntimeException::class, 'Already registered');
});
