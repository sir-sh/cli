<?php

declare(strict_types=1);

use App\Services\Pieces\AssignmentDelivery;
use App\Services\Pieces\AssignmentPhone;
use App\Services\Pieces\AssignmentStore;
use App\Services\Pieces\CheckRoutine;
use App\Services\Pieces\LocalAgents;
use App\Services\Pieces\Piece;
use App\Services\Relay\RelayClient;
use App\Services\Relay\RelayState;
use GuzzleHttp\Client;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Psr7\Response;
use Symfony\Component\Process\Process;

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

it('does not recreate a forgotten checkpoint from an old first-run tab', function () {
    $ticket = ($this->token)();
    $edit = $this->agents->delegate($ticket, 'edit', checkpoint: $this->settings);
    ($this->action)($edit['assignment'], 'forget');
    expect(fn () => $this->agents->delegate($ticket, 'edit', checkpoint: $this->settings))
        ->toThrow(RuntimeException::class, 'already used')
        ->and($this->agents->assignment([])['items'])->toBe([])
        ->and(file_get_contents($this->root.'/events'))->toBe("codex edit\n");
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
    foreach (['--auth', '--pass', '--key'] as $flag) {
        expect(fn () => $this->agents->delegate(($this->token)('@codex fix checkout '.$flag.'=synthetic-fixture'), 'edit', checkpoint: $this->settings))
            ->toThrow(RuntimeException::class)->and(is_file($this->root.'/events'))->toBeFalse();
    }
    foreach (['sk_live_', 'sk_test_', 'rk_live_', 'whsec_', 'npm_', 'glpat-', 'AIza', 'eyJabc.'] as $prefix) {
        $text = '@codex fix checkout '.$prefix.str_repeat('a', 36);
        expect(fn () => $this->agents->delegate(($this->token)($text), 'edit', checkpoint: $this->settings))
            ->toThrow(RuntimeException::class, 'without sensitive data')->and(is_file($this->root.'/events'))->toBeFalse();
    }
    foreach (['DB_PASS', 'APP_KEY', 'CUSTOM_VALUE', 'dbPass', 'signingKey'] as $name) {
        expect(fn () => $this->agents->delegate(($this->token)('@codex fix checkout '.$name.'=synthetic-fixture'), 'edit', checkpoint: $this->settings))
            ->toThrow(RuntimeException::class, 'without sensitive data')->and(is_file($this->root.'/events'))->toBeFalse();
    }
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
        protected function delivery(): AssignmentDelivery
        {
            return new class([]) extends AssignmentDelivery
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

it('records failing syntax checks without storing private paths or diagnostics', function () {
    touch($this->root.'/lint');
    $row = ($this->start)()['assignment'];
    $preview = ($this->action)($row, 'inspect');
    $result = $this->agents->assignment(['action' => 'check', 'id' => $row['id'], 'version' => (string) $row['version'], 'approval' => $preview['approval']]);
    expect($result['assignment']['check']['failed'])->toBe(['JavaScript syntax #1', 'PHP syntax #2'])
        ->and(file_get_contents($this->root.'/.sir/assignments/'.$row['id'].'.json'))->not->toContain('synthetic-private-value');
});

it('carries findings across revisions, isolates deterministic checks, invalidates drift and requires exact approval for a draft', function () {
    ($this->git)('remote', 'add', 'origin', 'https://github.com/demo/shop.git');
    $edit = ($this->start)();
    $review = $this->agents->delegate($edit['review']['ticket'], 'review');
    $first = $review['assignment'];
    expect($first['steps'][1]['usage'])->toBe(['usd' => 0.01, 'input_tokens' => 25, 'output_tokens' => 7]);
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
    ($this->git)('remote', 'remove', 'origin');
    $local = $send($ready, 'draft');
    expect($local['draft']['repo'])->toBeNull()->and(fn () => $send($ready, 'publish', ['approval' => $local['approval']]))->toThrow(RuntimeException::class, 'Local preview only');
    ($this->git)('remote', 'add', 'origin', 'https://github.com/demo/shop.git');
    $draft = $send($ready, 'draft');
    expect($draft['draft'])->toMatchArray(['repo' => 'demo/shop', 'draft' => true, 'base' => 'main'])
        ->and($draft['patch'])->toContain('+corrected')->and(file_get_contents('cart.txt'))->toBe('original')
        ->and(file_get_contents($this->root.'/events'))->toBe($calls);
    expect(fn () => $send($ready, 'publish', ['approval' => $draft['approval'], 'title' => 'Changed']))->toThrow(RuntimeException::class);
    $delivery = new class([]) extends AssignmentDelivery
    {
        protected function publish(array $draft, array $row, string $cwd, string $tree, callable $claim): string
        {
            expect(file_get_contents($cwd.'/cart.txt'))->toBe('corrected')->and($tree)->toBe($row['check']['tree']);

            $claim();

            return 'https://github.com/demo/shop/pull/42';
        }
    };
    $store = new AssignmentStore;
    foreach (['AIza'.str_repeat('a', 36), 'DB_PASS=synthetic-fixture', 'APP_KEY=synthetic-fixture'] as $fixture) {
        $unsafe = $draft['patch']."\n+".$fixture;
        expect(fn () => $store->locked($ready['id'], $ready['version'], fn ($row) => $delivery->handle($store, $row, $unsafe, ['action' => 'draft'])))
            ->toThrow(RuntimeException::class, 'sensitive data');
    }
    $push = fn () => $store->locked($ready['id'], $ready['version'], fn ($row) => $delivery->handle($store, $row, $draft['patch'], ['action' => 'publish', 'approval' => $draft['approval']]));
    expect($push()['assignment']['delivery']['url'])->toBe('https://github.com/demo/shop/pull/42');
    expect(fn () => $push())->toThrow(RuntimeException::class);
});

it('previews a project-free registry export and checks the live tree before creating a contribution', function () {
    $workflow = new class extends CheckRoutine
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
    expect(fn () => $workflow->handle(new AssignmentStore, $row, ['action' => 'submit', 'approval' => $preview['approval']]))->toThrow(RuntimeException::class, 'No upstream write access');
    $workflow->duplicate = true;
    expect(fn () => $workflow->handle(new AssignmentStore, $row, ['action' => 'submit', 'approval' => $preview['approval']]))->toThrow(RuntimeException::class, 'Already registered');
});

it('retains a completed review with no further correction budget and no actionable ticket', function () {
    $edit = ($this->start)();
    $done = $this->agents->delegate($edit['review']['ticket'], 'review', null, '0');
    expect($done['assignment'])->toMatchArray(['state' => 'completed', 'limit' => 0, 'next' => null])
        ->and($done['assignment']['findings'])->toHaveCount(1)
        ->and($done['correction'])->not->toHaveKey('ticket');
});

it('refuses secret assignments and changed binaries even if their path is identical', function () {
    foreach (['if (account.key === expectedKey)', 'export const ERROR_CODE = 12;', '+let CART_TOTAL=0;', 'if (MAX_ITEMS == 3)', 'map(key => key)'] as $ordinary) {
        expect(AssignmentStore::safe($ordinary))->toBeTrue();
    }
    foreach (['Set the password to synthetic-fixture', 'Use synthetic-fixture as the password', '--password sample-fixture', 'password is sample-fixture', 'Cookie: session=sample-fixture', 'DB_PASSWORD=sample', 'API_TOKEN=sample', 'client_secret=sample', '{"password":"sample"}'] as $sensitive) {
        expect(AssignmentStore::safe($sensitive))->toBeFalse();
    }
    $edit = ($this->start)();
    file_put_contents($this->root.'/claude', "\n// changed", FILE_APPEND);
    expect(fn () => ($this->action)($edit['assignment']))->toThrow(RuntimeException::class, 'executable changed');
});

it('offers only a summary, invalidates local previews, and consumes each phone decision once', function () {
    $client = new class extends RelayClient
    {
        public array $sent = [];

        public string $result = 'pending';

        public ?Closure $duringPoll = null;

        public function post(string $url, string $endpoint, array $body, ?string $token = null): array
        {
            $this->sent[] = $body;
            if ($body['operation'] === 'poll' && $this->duringPoll) {
                ($this->duringPoll)();
            }
            if ($this->result === 'offline') {
                throw new RuntimeException('offline');
            }

            return ['id' => $body['id'], 'result' => $this->result];
        }
    };
    $state = new class extends RelayState
    {
        public ?string $pair = 'dummy';

        public bool $busy = false;

        public function __construct() {}

        public function locked(callable $operation): mixed
        {
            if ($this->busy) {
                throw new RuntimeException('Another Sir relay operation is running.');
            }

            return $operation();
        }

        public function load(): ?array
        {
            return $this->pair === null ? null : ['project' => getcwd(), 'url' => 'https://example.test', 'token' => $this->pair];
        }
    };
    app()->instance(AssignmentPhone::class, new AssignmentPhone($client, $state));
    $edit = ($this->start)();
    $share = function ($row) {
        $preview = ($this->action)($row, 'inspect');

        return $this->agents->assignment(['action' => 'phone-offer', 'id' => $row['id'], 'version' => (string) $row['version'], 'approval' => $preview['approval']])['assignment'];
    };
    $row = $share($edit['assignment']);
    expect(fn () => ($this->action)($row))->toThrow(RuntimeException::class, 'Cancel the pending phone decision');
    expect(json_encode($client->sent))->not->toContain('cart.txt', 'private', 'checkout', 'ticket', getcwd())
        ->and($client->sent[0]['summary']['kind'])->toBe('review')
        ->and(fn () => $this->agents->delegate($edit['review']['ticket'], 'review'))->toThrow(RuntimeException::class);
    expect(($this->action)($row, 'phone-poll'))->toBe(['pending' => true]);
    $client->result = 'approve';
    $review = ($this->action)($row, 'phone-poll')['assignment'];
    expect($review['next'])->toBe('fix')->and(fn () => ($this->action)($row, 'phone-poll'))->toThrow(RuntimeException::class);
    $client->result = 'pending';
    $correction = ($this->action)($review, 'inspect')['correction'];
    expect($correction['feedback'])->toBe('cart.txt:1 Guard negative quantities')->and($correction['brief'])->toBe($review['brief']);
    $fix = $share($review);
    expect(json_encode($client->sent))->not->toContain('Guard negative', 'cart.txt', 'checkout');
    $client->result = 'decline';
    $paused = ($this->action)($fix, 'phone-poll')['assignment'];
    expect($paused['state'])->toBe('paused');
    $client->result = 'pending';
    $fix = $share($paused);
    $client->result = 'offline';
    $row = ($this->action)($fix, 'phone-cancel')['assignment'];
    expect($row)->not->toHaveKey('phone');
    foreach (['busy', 'replacement', null] as $replacement) {
        $client->result = 'pending';
        $row = $share($row);
        $client->duringPoll = static function () use ($state, $replacement) {
            $state->busy = $replacement === 'busy';
            if (! $state->busy) {
                $state->pair = $replacement;
            }
        };
        $client->result = 'approve';
        $updated = ($this->action)($row, 'phone-poll')['assignment'];
        expect($updated['reason'])->toContain('No call started')
            ->and($updated['version'])->toBeGreaterThan($row['version'])
            ->and(fn () => ($this->action)($row, 'phone-poll'))->toThrow(RuntimeException::class);
        $row = $updated;
        expect($row['state'])->toBe('paused')->and($row)->not->toHaveKey('phone');
    }
    expect(file_get_contents($this->root.'/events'))->toBe("codex edit\nclaude review\n");
    touch($this->root.'/fail-codex');
    $offer = ($this->action)($row)['offer'];
    $failed = $this->agents->delegate($offer['ticket'], 'edit')['assignment'];
    expect($failed['state'])->toBe('failed')->and($failed['reason'] ?? '')->not->toContain('No call started');
});

it('runs the parameterized workflow repeatedly with zero provider calls and refuses broken syntax', function () {
    mkdir('.sir/workflows', 0700, true);
    $routine = new CheckRoutine;
    $row = ['id' => str_repeat('a', 24), 'passes' => 2];
    $metadata = $routine->handle(new AssignmentStore, $row, ['action' => 'routine', 'quota' => 'yes']);
    expect($metadata['content'])->toContain('task: vault.github-quota')->not->toContain(getcwd());
    $content = $routine->handle(new AssignmentStore, $row, ['action' => 'routine'])['content'];
    file_put_contents('.sir/workflows/verify-staged-revision.yml', $content);
    file_put_contents('index.PHP', "<?php echo 1;\n");
    ($this->git)('add', 'index.PHP');
    $run = fn () => new Process([PHP_BINARY, dirname(__DIR__, 2).'/application', 'run', 'verify-staged-revision', '--input=base=HEAD', '--non-interactive'], getcwd(), ['HOME' => $this->root]);
    foreach (range(1, 2) as $i) {
        $run()->mustRun();
    }
    mkdir('nested');
    $run()->setWorkingDirectory(getcwd().'/nested')->mustRun();
    $broken = str_replace('--name-only', '--invalid-enumeration-flag', $content);
    file_put_contents('.sir/workflows/verify-staged-revision.yml', $broken);
    expect($run()->run())->not->toBe(0);
    file_put_contents('.sir/workflows/verify-staged-revision.yml', $content);
    file_put_contents('index.PHP', "<?php echo ;\n");
    ($this->git)('add', 'index.PHP');
    expect($run()->run())->not->toBe(0)->and(is_file($this->root.'/events'))->toBeFalse();
});

it('omits sensitive multi-line reports from persisted findings at every correction limit', function (string $limit, string $fixture) {
    touch($this->root.'/'.$fixture);
    $edit = ($this->start)();
    $result = $this->agents->delegate($edit['review']['ticket'], 'review', null, $limit);
    $row = $result['assignment'];
    expect($row['next'])->toBeNull()->and(json_encode($row))->not->toContain('synthetic-private-value', 'DB_PASSWORD')
        ->and(file_get_contents($this->root.'/.sir/assignments/'.$row['id'].'.json'))->not->toContain('synthetic-private-value', 'DB_PASSWORD');
})->with([['0', 'sensitive'], ['2', 'sensitive'], ['0', 'oversized'], ['2', 'flag'], ['2', 'provider-key'], ['2', 'dotenv']]);

it('round trips the inbox tile with no assignment data', function () {
    $manifest = ['schema' => 2, 'kind' => 'widget', 'id' => 'decisions', 'version' => 1, 'title' => 'Decisions',
        'items' => ['assignments'], 'layout' => 'auto', 'wide' => [], 'compact' => []];
    expect(Piece::parse('widget/decisions', Piece::encode($manifest))['items'])->toBe(['assignments']);
});

it('requires a new proposal after the project commit or retained checkout changes', function () {
    $edit = ($this->start)();
    $row = $edit['assignment'];
    ($this->git)('worktree', 'remove', '--force', $edit['worktree']);
    expect(fn () => ($this->action)($row))->toThrow(RuntimeException::class, 'Retained workspace');
    ($this->git)('-c', 'user.name=Tester', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'Advance');
    expect(fn () => ($this->action)($row))->toThrow(RuntimeException::class, 'Project commit changed');
    expect(file_get_contents($this->root.'/events'))->toBe("codex edit\n");
});

it('stops before dispatch and only retries the requested editor on a separate decision', function () {
    $stop = static function (): void {
        throw new RuntimeException('Handoff stopped.');
    };
    expect(fn () => $this->agents->delegate(($this->token)(), 'edit', $stop, checkpoint: $this->settings))->toThrow(RuntimeException::class, 'Handoff stopped.');
    $row = $this->agents->assignment([])['items'][0];
    expect($row)->toMatchArray(['state' => 'stopped', 'next' => 'edit']);
    expect(fn () => ($this->action)($row, 'inspect'))->toThrow(RuntimeException::class, 'No reviewable candidate');
    expect(fn () => ($this->action)($row, 'routine'))->toThrow(RuntimeException::class, 'two successful checks');
    expect(fn () => ($this->action)($row, 'unknown'))->toThrow(RuntimeException::class, 'Unknown assignment action');
    $offer = ($this->action)($row)['offer'];
    expect(is_file($this->root.'/events'))->toBeFalse();
    $edit = $this->agents->delegate($offer['ticket'], 'edit');
    expect($edit['review']['id'])->toBe('claude');
    $skipped = ($this->action)($edit['assignment'], 'skip')['assignment'];
    expect($skipped['next'])->toBeNull()->and(file_get_contents($this->root.'/events'))->toBe("codex edit\n");
});

it('refuses incomplete or sensitive issue plans and missing assignment identifiers', function () {
    $plan = ['action' => 'plan', 'editor' => 'codex', 'reviewer' => 'claude', 'brief' => 'fix checkout', 'scope' => 'cart'];
    expect(fn () => $this->agents->assignment($plan))->toThrow(RuntimeException::class, 'acceptance criteria');
    expect(fn () => $this->agents->assignment($plan + ['criteria' => '--password example']))->toThrow(RuntimeException::class, 'without credentials');
    expect(fn () => $this->agents->assignment(['action' => 'preview']))->toThrow(RuntimeException::class, 'Select a current assignment');
    expect(is_file($this->root.'/events'))->toBeFalse();
});

it('retains the checked candidate and open finding when an editor makes no change', function () {
    $edit = ($this->start)();
    $review = $this->agents->delegate($edit['review']['ticket'], 'review')['assignment'];
    $inspect = ($this->action)($review, 'inspect');
    $checked = $this->agents->assignment(['action' => 'check', 'id' => $review['id'], 'version' => (string) $review['version'], 'approval' => $inspect['approval']])['assignment'];
    touch($this->root.'/unchanged');
    $result = $this->agents->delegate(($this->action)($checked)['offer']['ticket'], 'edit');
    $row = $result['assignment'];
    expect($result['review']['unchanged'])->toBeTrue()
        ->and($row['check'])->toBe($checked['check'])
        ->and($row['findings'])->toBe($review['findings'])
        ->and(($this->action)($row, 'inspect')['patch'])->toBe($inspect['patch']);
});

it('does not propose a retry after the last call is stopped', function () {
    $this->settings['calls'] = '1';
    $stop = static fn () => throw new RuntimeException('Handoff stopped.');
    expect(fn () => $this->agents->delegate(($this->token)(), 'edit', $stop, checkpoint: $this->settings))->toThrow(RuntimeException::class, 'Handoff stopped.');
    $row = $this->agents->assignment([])['items'][0];
    expect($row)->toMatchArray(['state' => 'stopped', 'next' => null, 'reason' => 'Provider call limit reached.']);
    expect(fn () => ($this->action)($row))->toThrow(RuntimeException::class, 'No safe next step');
});

it('releases a stale phone poll without treating a network failure or duplicate offer as cancellation', function () {
    $client = new class extends RelayClient
    {
        public int $status = 409;

        protected function http(): Client
        {
            return new Client(['handler' => HandlerStack::create(new MockHandler([new Response($this->status)]))]);
        }
    };
    $poll = ['operation' => 'poll', 'id' => str_repeat('a', 64)];
    $url = 'https://example.test';
    expect($client->post($url, 'assignments', $poll))->toBe(['id' => $poll['id'], 'result' => 'cancelled']);
    expect(fn () => $client->post($url, 'assignments', ['operation' => 'offer'] + $poll))->toThrow(RuntimeException::class);
    $client->status = 503;
    expect(fn () => $client->post($url, 'assignments', $poll))->toThrow(RuntimeException::class);
});
