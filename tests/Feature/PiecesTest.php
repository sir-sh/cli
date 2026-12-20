<?php

declare(strict_types=1);

use App\Services\Dashboard\Home;
use App\Services\Pieces\LocalAgents;
use App\Services\Pieces\Piece;
use App\Services\Pieces\Publisher;
use Illuminate\Filesystem\Filesystem;
use Symfony\Component\Process\Process;

beforeEach(function () {
    $this->old = getcwd();
    $this->root = sys_get_temp_dir().'/sir-piece-'.bin2hex(random_bytes(6));
    mkdir($this->root, 0700);
    mkdir($this->root.'/project');
    chdir($this->root.'/project');
    $this->env = [];
    foreach (['HOME', 'SIR_DASHBOARD_KEY', 'SIR_CODEX_BIN', 'SIR_OPENCODE_BIN', 'SIR_CLAUDE_BIN'] as $name) {
        $this->env[$name] = getenv($name);
    }
    putenv('HOME='.$this->root);
    putenv('SIR_DASHBOARD_KEY='.bin2hex(random_bytes(32)));
    $this->codex = ['schema' => 1, 'kind' => 'integration', 'id' => 'codex', 'version' => 1, 'title' => 'Codex', 'provider' => 'codex', 'focus' => 'general'];
    $this->widget = ['schema' => 1, 'kind' => 'widget', 'id' => 'pulse', 'version' => 1, 'title' => 'Project pulse', 'items' => ['workflows', 'clock']];
});

afterEach(function () {
    chdir($this->old);
    foreach ($this->env as $key => $value) {
        putenv($value === false ? $key : $key.'='.$value);
    }
    (new Filesystem)->deleteDirectory($this->root);
});

it('round trips local pieces and prevents overwrites, symlinks, commands and unknown keys', function () {
    $data = Piece::encode($this->widget);
    Piece::install('widget/pulse', $data);
    expect(Piece::installed())->toBe(['widget/pulse' => $this->widget])
        ->and(fn () => Piece::install('widget/pulse', $data))->toThrow(RuntimeException::class)
        ->and(fn () => Piece::install('../pulse', $data))->toThrow(RuntimeException::class)
        ->and(fn () => Piece::parse('widget/pulse', Piece::encode([...$this->widget, 'items' => ['clock', 'clock']])))->toThrow(RuntimeException::class);
    foreach ([['command' => 'id'], ['token' => 'test'], ['focus' => 'custom'], ['provider' => 'claude'], ['title' => '<i>'], ['version' => 0]] as $bad) {
        expect(fn () => Piece::parse('integration/codex', Piece::encode([...$this->codex, ...$bad])))->toThrow(RuntimeException::class);
    }
    expect(fn () => Piece::parse('integration/codex', '{"version":2,'.substr(Piece::encode($this->codex), 1)))->toThrow(RuntimeException::class);
    $this->artisan('piece list')->expectsOutputToContain('widget/pulse v1')->assertSuccessful();
    $this->artisan('piece remove widget/pulse --yes')->assertSuccessful();
    expect(Piece::installed())->toBe([]);
    if (PHP_OS_FAMILY !== 'Windows') {
        symlink($this->old, Piece::path('widget/pulse'));
        expect(fn () => Piece::install('widget/pulse', $data))->toThrow(RuntimeException::class);
    }
});

it('builds a local profile, installs only after confirmation and never publishes unattended', function () {
    $this->artisan('piece build integration/codex')->expectsOutputToContain('"provider": "codex"')->assertSuccessful();
    file_put_contents('sample.json', Piece::encode($this->codex));
    $this->artisan('piece install integration/codex --file=sample.json')->expectsConfirmation('Install this piece in the current project?', 'no')->assertFailed();
    expect(Piece::installed())->toBe([]);
    $this->artisan('piece install integration/codex --file=sample.json --yes')->assertSuccessful();
    $this->artisan('piece submit integration/codex --no-interaction --yes')->assertFailed();
    expect(app(Home::class)->render('guard'))->toContain('data-agent="codex"');
});

it('creates a contribution from a single validated manifest on a new branch', function () {
    $publisher = new class extends Publisher
    {
        public array $calls = [];

        protected function api(string $method, string $endpoint, ?array $payload = null): array
        {
            $this->calls[] = [$method, $endpoint, $payload];

            return match (count($this->calls)) {
                1 => ['object' => ['sha' => str_repeat('a', 40)]],
                2 => ['tree' => [], 'truncated' => false],
                5 => ['number' => 13],
                default => [],
            };
        }
    };
    $json = Piece::encode($this->widget);
    expect($publisher->submit('widget/pulse', $json, null))->toEndWith('/pull/13')
        ->and($publisher->calls[2][2]['ref'])->toStartWith('refs/heads/piece/')
        ->and($publisher->calls[3][1])->toBe('repos/sir-sh/workflows/contents/pieces/widget/pulse.json')
        ->and(base64_decode($publisher->calls[3][2]['content']))->toBe($json)
        ->and($publisher->calls[4][2]['base'])->toBe('main');
});

it('uses only signed, one-use previews and passes tasks through stdin in separate Git worktrees', function (string $provider, string $prompt) {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Local POSIX CLIs');
    }
    $git = static fn (...$args) => (new Process(['git', ...$args]))->mustRun();
    $git('init', '-q');
    $git('config', 'status.showUntrackedFiles', 'no');
    $git('-c', 'user.name=Tester', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'Initial');
    $bin = $this->root.'/'.$provider;
    file_put_contents($bin, <<<'SH'
#!/bin/sh
set -eu
if env | grep -q '^SIR_DASHBOARD_KEY='; then exit 5; fi
cat > "$HOME/input"
printf '%s\n' "$@" > "$HOME/arguments"
case "$*" in *workspace-write*|*acceptEdits*|*build*) echo edited > demo.txt ;; esac
case "$0" in
  *claude) echo '{"is_error":false,"result":"Agent answer","session_id":"hidden"}';;
  *opencode) echo '{"type":"text","part":{"text":"Agent answer"}}';;
  *) echo "Agent answer";;
esac
SH);
    chmod($bin, 0700);
    putenv('SIR_'.strtoupper($provider).'_BIN='.$bin);
    $key = 'integration/'.$provider;
    Piece::install($key, Piece::encode([...$this->codex, 'id' => $provider, 'provider' => $provider]));
    $agent = new LocalAgents;
    $profiles = [
        'integration/test-writer' => [...$this->codex, 'id' => 'test-writer', 'provider' => $provider],
        'integration/test' => [...$this->codex, 'id' => 'test', 'provider' => $provider],
    ];
    foreach (['test writer', 'test-writer'] as $name) {
        expect($agent->proposal("Ask agent $name to check coverage", $profiles))
            ->toContain('@test-writer ·', '<blockquote>check coverage</blockquote>');
    }
    expect($agent->proposal('Ask agent test reader to check coverage', $profiles))->toContain('exact @name');
    expect($agent->proposal('Ask agent test-writer, check coverage', $profiles))->toContain('@test-writer ·', '<blockquote>check coverage</blockquote>');
    expect($agent->proposal('Ask agent test-writer check coverage', $profiles))->toContain('exact @name');
    $profiles['integration/end-to-end'] = [...$this->codex, 'id' => 'end-to-end', 'provider' => $provider];
    expect($agent->proposal('Ask agent end to end to check coverage', $profiles))
        ->toContain('@end-to-end ·', '<blockquote>check coverage</blockquote>');
    $profiles['integration/end'] = [...$this->codex, 'id' => 'end', 'provider' => $provider === 'codex' ? 'claude' : 'codex'];
    expect($agent->proposal('Ask agent end to end to check coverage', $profiles))
        ->toContain('exact @name')->not->toContain('data-handoff');
    $html = app(Home::class)->render('guard', $prompt.' Explain <test> $(false)');
    expect($html)->toContain('Explain &lt;test&gt;', 'Allow edits in worktree')->not->toContain('<test>');
    preg_match('/data-handoff="([^"]+)"/', $html, $matches);
    $ticket = $matches[1];
    expect(file_exists($this->root.'/input'))->toBeFalse()
        ->and(fn () => $agent->delegate($ticket.'x', 'edit'))->toThrow(RuntimeException::class)
        ->and(fn () => $agent->delegate($ticket, 'other'))->toThrow(RuntimeException::class);
    $result = $agent->delegate($ticket, 'review');
    expect($result['text'])->toBe('Agent answer')->and($result['worktree'])->toBeNull()
        ->and(file_get_contents($this->root.'/arguments'))->not->toContain('Explain')
        ->and(file_get_contents($this->root.'/input'))->toContain('Explain <test> $(false)')
        ->and(fn () => $agent->delegate($ticket, 'edit'))->toThrow(RuntimeException::class);
    $html = $agent->proposal('@'.$provider.' Make a change', Piece::installed());
    preg_match('/data-handoff="([^"]+)"/', $html, $matches);
    $result = $agent->delegate($matches[1], 'edit');
    expect(is_file($result['worktree'].'/demo.txt'))->toBeTrue()->and(file_exists('demo.txt'))->toBeFalse();
    $html = $agent->proposal('@'.$provider.' Another task', Piece::installed());
    preg_match('/data-handoff="([^"]+)"/', $html, $matches);
    unlink(Piece::path($key));
    expect(fn () => $agent->delegate($matches[1], 'review'))->toThrow(RuntimeException::class);
})->with([['codex', '@codex'], ['claude', 'Could you ask Claude Code to'], ['opencode', 'Ask Open Code to']]);

it('requires a terminal before loading a submission or pinned download', function () {
    foreach ([['submit', 'integration/codex', '--file=missing.json'], ['install', 'integration/codex', '--revision=invalid']] as $args) {
        $command = new Process([PHP_BINARY, $this->old.'/application', 'piece', ...$args], getcwd(), null, "yes\n");
        expect($command->run())->toBe(1)
            ->and($command->getOutput())->toContain('require an interactive terminal');
    }
});

it('keeps literal handles distinct from spoken aliases and everyday requests', function () {
    $agents = new LocalAgents;
    $pieces = [];
    foreach (['me', 'the', 'open'] as $id) {
        $pieces['integration/'.$id] = [...$this->codex, 'id' => $id, 'provider' => 'claude'];
    }
    putenv('SIR_CLAUDE_BIN=/missing/sir-test');
    expect($agents->proposal('Tell me my earnings', $pieces))->toBeNull()
        ->and($agents->proposal('At the end of the day, what did we earn?', $pieces))->toBeNull()
        ->and($agents->proposal('At Open Code review this folder', $pieces))->toContain('integration/opencode')
        ->and($agents->proposal('Ask the team to review my project', $pieces))->toBeNull()
        ->and($agents->proposal('@open code a sample', $pieces))->toContain('SIR_CLAUDE_BIN')
        ->and($agents->proposal('Ask agent open to code a sample', $pieces))->toContain('SIR_CLAUDE_BIN')
        ->and($agents->proposal('Ask Open Code to review', $pieces))->toContain('integration/opencode');
});
