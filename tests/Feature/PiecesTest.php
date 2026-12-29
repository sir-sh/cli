<?php

declare(strict_types=1);

use App\Services\Dashboard\Home;
use App\Services\Pieces\ImagePreview;
use App\Services\Pieces\LocalAgents;
use App\Services\Pieces\Piece;
use App\Services\Pieces\Publisher;
use App\Services\Pieces\ReviewPatch;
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

it('declines paired assignments before the first commit without issuing partial approval tickets', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Local POSIX CLIs');
    }
    (new Process(['git', 'init', '-q']))->mustRun();
    putenv('SIR_CODEX_BIN='.PHP_BINARY);
    $pieces = [
        'integration/codex' => $this->codex,
        'integration/checker' => [...$this->codex, 'id' => 'checker', 'focus' => 'tests'],
    ];
    $agent = new LocalAgents;
    expect($agent->proposal('Review code for checkout and write tests for checkout', $pieces))
        ->toContain('Git repository with a commit', 'data-no-history')
        ->not->toContain('data-handoff=')
        ->not->toContain('team-plan');
    expect($agent->proposal('@checker', $pieces))->toContain('Try @checker');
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
preview=$(grep -Eo 'sir-preview-[a-f0-9]{16}\.png' "$HOME/input" || true)
if [ -n "$preview" ]; then cp "$HOME/sample.png" "$preview"; fi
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
    $candidates = [
        ...Piece::installed(),
        'integration/writer' => [...$this->codex, 'provider' => $provider, 'id' => 'writer', 'focus' => 'docs'],
        'integration/checker' => [...$this->codex, 'provider' => $provider, 'id' => 'checker', 'focus' => 'tests'],
    ];
    expect($agent->proposal('Write tests for this module', Piece::installed()))->toContain('data-handoff', 'data-specialist="'.$provider.'"')
        ->and($agent->proposal('Create an image of a cobalt glass bow tie', Piece::installed()))->toContain($provider === 'codex' ? 'data-image' : 'image-capable Codex')
        ->and($agent->proposal('Write tests for this module', $candidates))->toContain('data-specialist="checker"')
        ->and($agent->proposal('Update the README', $candidates))->toContain('data-specialist="writer"')
        ->and($agent->proposal('Fix this API endpoint', $candidates))->toContain('data-specialist="'.$provider.'"')
        ->and($agent->proposal('Check my inbox', Piece::installed()))->toBeNull()
        ->and($agent->proposal('Do not write tests', Piece::installed()))->toBeNull();
    foreach (['docs', 'tests', 'api'] as $workflow) {
        expect(app(Home::class)->render('guard', 'create '.$workflow))
            ->toContain('draft?name='.$workflow)->not->toContain('data-handoff=')
            ->and(app(Home::class)->render('guard', 'Create '.$workflow.'?'))->toContain('draft?name='.$workflow.'"')
            ->and(app(Home::class)->render('guard', 'Create '.$workflow.'.'))->toContain('draft?name='.$workflow.'"');
    }
    $brief = 'Write tests for checkout and update the README for checkout';
    $team = $agent->proposal($brief, $candidates);
    preg_match_all('/data-handoff="([^"]+)"/', $team, $jobs);
    expect($team)->toContain('class="team-plan"', 'data-specialist="checker"', 'data-specialist="writer"')
        ->and(array_unique($jobs[1]))->toHaveCount(2)
        ->and($agent->proposal('Ask the team to '.$brief, Piece::installed()))->toContain('two available profiles')
        ->and($agent->proposal($brief, Piece::installed()))->not->toContain('team-plan');
    foreach (['create docs on images', 'create docs covering logos'] as $docs) {
        foreach (['Write tests for checkout and '.$docs, $docs.' and create tests on banners'] as $coding) {
            expect($agent->proposal($coding, $candidates))
                ->toContain('class="team-plan"', 'data-specialist="checker"', 'data-specialist="writer"')
                ->not->toContain('data-image')
                ->not->toContain('PNG preview');
        }
    }
    expect($agent->proposal('Ask the team to write tests for checkout and update integration docs for billing', $candidates))
        ->toContain('class="team-plan"', 'data-specialist="checker"', 'data-specialist="writer"');
    foreach (['Review the code for checkout and write tests for checkout' => 'checker',
        'Update docs for billing and explain the API for billing' => 'writer',
        'Review implementation in app/Payment.php and improve the README for payments' => 'writer'] as $work => $expert) {
        $cards = $agent->proposal('Ask the team to '.$work, $candidates);
        expect($cards)->toContain('class="team-plan"', 'data-specialist="'.$provider.'"', 'data-specialist="'.$expert.'"');
        preg_match_all('/data-handoff="([^"]+)"/', $cards, $tasks);
        foreach (explode(' and ', $work) as $index => $scoped) {
            $preview = json_decode(base64_decode(explode('.', $tasks[1][$index])[0]), true);
            expect($preview['task'])->toBe($scoped);
        }
    }
    $general = Piece::installed() + ['integration/backup' => [...$this->codex, 'id' => 'backup', 'provider' => $provider]];
    expect($agent->proposal($brief, $general))->toContain('class="team-plan"', 'data-specialist="'.$provider.'"', 'data-specialist="backup"');
    foreach (['Write tests and update docs for checkout', 'Write tests for checkout and update docs based on the new tests',
        'Write tests for checkout and update docs for the same feature', 'Write tests for checkout and update the README',
        'Write tests and update the README after deployment', 'Write tests and update docs for them',
        'Write tests for checkout and update docs for this.', 'Write tests for this and update docs for checkout',
        'Write tests for checkout and update docs for checkout when the tests pass',
        'Write tests for checkout and update docs for checkout to match the tests you just wrote',
        'Write tests for checkout and update docs for checkout, no changes to payment code',
        'Write tests for checkout and update tests for billing', 'Write tests for a and update docs for b and review docs for c',
        'Review code for checkout and modify schemas for billing',
        'Review code for checkout and explain the API for billing', 'Explain the API and write tests for billing',
        'Review code for checkout and write tests for checkout if approved',
        'Write tests and update tests', 'Write tests and update the README and run it', 'Write tests and fix this API'] as $single) {
        expect($agent->proposal($single, $candidates))->toContain('<blockquote>'.$single.'</blockquote>')->not->toContain('class="team-plan"');
    }
    foreach (['Write tests for checkout', 'update the README for checkout'] as $index => $task) {
        $preview = json_decode(base64_decode(explode('.', $jobs[1][$index])[0]), true);
        expect($preview['task'])->toBe($task);
    }
    expect(file_exists($this->root.'/input'))->toBeFalse();
    $stages = [];
    $result = $agent->delegate($ticket, 'review', function ($stage) use (&$stages) {
        $stages[] = $stage;
    });
    expect($stages)->toContain('Preparing workspace', 'Reviewing', 'Checking results');
    expect($result['text'])->toBe('Agent answer')->and($result['worktree'])->toBeNull()
        ->and(file_get_contents($this->root.'/arguments'))->not->toContain('Explain')
        ->and(file_get_contents($this->root.'/input'))->toContain('Explain <test> $(false)')
        ->and(fn () => $agent->delegate($ticket, 'edit'))->toThrow(RuntimeException::class);
    $html = $agent->proposal('@'.$provider.' Check this project', Piece::installed());
    preg_match('/data-handoff="([^"]+)"/', $html, $matches);
    expect(fn () => $agent->delegate($matches[1], 'review', static function ($stage) {
        if ($stage === 'Checking results') {
            throw new RuntimeException('Client disconnected');
        }
    }))->toThrow(RuntimeException::class, 'Client disconnected');
    expect(glob($this->root.'/.sir/agent-runs/*/project'))->toBeEmpty();
    $html = $agent->proposal('@'.$provider.' Make a change', Piece::installed());
    preg_match('/data-handoff="([^"]+)"/', $html, $matches);
    $result = $agent->delegate($matches[1], 'edit');
    expect(is_file($result['worktree'].'/demo.txt'))->toBeTrue()->and(file_exists('demo.txt'))->toBeFalse();
    expect($result['image'])->toBeNull();
    $html = $agent->proposal('@'.$provider.' Create an image of a sunrise', Piece::installed());
    expect($html)->toContain('data-image', 'PNG preview');
    preg_match('/data-handoff="([^"]+)"/', $html, $matches);
    expect($agent->delegate($matches[1], 'review')['image'])->toBeNull()
        ->and(file_get_contents($this->root.'/input'))->not->toContain('sir-preview-');
    $sample = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    file_put_contents($this->root.'/sample.png', base64_decode($sample));
    $html = $agent->proposal('@'.$provider.' Draw a poster', Piece::installed());
    preg_match('/data-handoff="([^"]+)"/', $html, $matches);
    $generated = $agent->delegate($matches[1], 'edit');
    expect($generated['image'])->toBe($sample)
        ->and(glob($generated['worktree'].'/sir-preview-*.png'))->toHaveCount(1)
        ->and(glob('sir-preview-*.png'))->toBeEmpty();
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

it('only previews a bounded, single regular PNG under the expected name', function () {
    $name = 'sir-preview-0123456789abcdef.png';
    $sample = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
    file_put_contents('unrelated.png', $sample);
    expect(ImagePreview::read(getcwd(), 'unrelated.png'))->toBeNull()
        ->and(ImagePreview::read(getcwd(), $name))->toBeNull();
    foreach (['Not an image', $sample.str_repeat('a', 5242880), substr_replace($sample, pack('N', 4096), 16, 4)] as $invalid) {
        file_put_contents($name, $invalid);
        expect(ImagePreview::read(getcwd(), $name))->toBeNull();
    }
    if (PHP_OS_FAMILY !== 'Windows') {
        unlink($name);
        symlink('unrelated.png', $name);
        expect(ImagePreview::read(getcwd(), $name))->toBeNull();
        unlink($name);
        link('unrelated.png', $name);
        expect(ImagePreview::read(getcwd(), $name))->toBeNull();
    }
});

it('recognizes drawing requests and excludes container image tasks', function () {
    expect(ImagePreview::requested('Draw a cat'))->toBeTrue()
        ->and(ImagePreview::requested('Create an image based on this previous brief: Draw a cat. Change: make it blue'))->toBeTrue()
        ->and(ImagePreview::requested('Generate a photo of a cloud'))->toBeTrue()
        ->and(ImagePreview::requested('Sketch a dog'))->toBeTrue()
        ->and(ImagePreview::requested('Draw attention to build errors'))->toBeFalse()
        ->and(ImagePreview::requested('Create a logo'))->toBeTrue()
        ->and(ImagePreview::requested('Generate a test image of a puppy'))->toBeTrue()
        ->and(ImagePreview::requested('Create an image like this'))->toBeTrue()
        ->and(ImagePreview::requested('Draw comparisons between releases'))->toBeFalse()
        ->and(ImagePreview::requested('Create a poster saying Hello World'))->toBeTrue()
        ->and(ImagePreview::requested('Generate an image sized 1024x1024'))->toBeTrue()
        ->and(ImagePreview::requested('Generate a picture where a fish is jumping'))->toBeTrue()
        ->and(ImagePreview::requested('Create an image, a blue cat'))->toBeTrue()
        ->and(ImagePreview::requested('Generate an image — a sunset'))->toBeTrue()
        ->and(ImagePreview::requested('Generate an image 1024x1024'))->toBeTrue()
        ->and(ImagePreview::requested('Create an image, 16:9, a blue cat'))->toBeTrue()
        ->and(ImagePreview::requested('Generate a drawing of a bird'))->toBeTrue()
        ->and(ImagePreview::requested('Make the CI check validate each image'))->toBeFalse()
        ->and(ImagePreview::requested('Create a test validating the image'))->toBeFalse()
        ->and(ImagePreview::requested('Create an image: cat'))->toBeTrue()
        ->and(ImagePreview::requested('Create a 16:9 image of a dog'))->toBeTrue()
        ->and(ImagePreview::requested('Create an image from the existing Dockerfile'))->toBeFalse()
        ->and(ImagePreview::requested('Create a Dockerfile and image for my GitHub workflow'))->toBeFalse()
        ->and(ImagePreview::requested('Generate an AMI image for my EC2 instance'))->toBeFalse()
        ->and(ImagePreview::requested('Create a landscape image of a lake'))->toBeTrue()
        ->and(ImagePreview::requested('Make a red logo'))->toBeTrue()
        ->and(ImagePreview::requested('Make a red, white and blue poster'))->toBeTrue()
        ->and(ImagePreview::requested('Create a black-and-white photo of a cloud'))->toBeTrue()
        ->and(ImagePreview::requested('Sketch out a plan for testing our GitHub workflows'))->toBeFalse()
        ->and(ImagePreview::requested('Illustrate how my earnings changed'))->toBeFalse()
        ->and(ImagePreview::requested('Create a poster of a GitHub workflow'))->toBeTrue()
        ->and(ImagePreview::requested('Make sure the image is accessible'))->toBeFalse()
        ->and(ImagePreview::requested('Generate release notes for the new image upload feature'))->toBeFalse()
        ->and(ImagePreview::requested('Create a workflow to compress images'))->toBeFalse()
        ->and(ImagePreview::requested('Create an image uploader'))->toBeFalse()
        ->and(ImagePreview::requested('Create a Docker image for my GitHub workflow'))->toBeFalse()
        ->and(ImagePreview::requested('List the image assets'))->toBeFalse();
});

it('round trips a dashboard without accepting arbitrary calculations, sizes or secrets', function () {
    $data = [...$this->widget, 'schema' => 2, 'items' => ['mean-3', 'earnings', 'pulls', 'calendar', 'mail', 'issues'],
        'layout' => 'auto', 'wide' => ['earnings'], 'compact' => ['mean-3']];
    Piece::install('widget/pulse', Piece::encode($data));
    expect(Piece::installed()['widget/pulse'])->toBe($data);
    foreach ([['items' => ['mean-0']], ['wide' => ['clock']], ['compact' => ['earnings']], ['layout' => 'evil'],
        ['items' => ['mean-3', 'earnings', 'peak-8']], ['wide' => new stdClass], ['compact' => new stdClass], ['wide' => [[]]], ['token' => 'test'], ['schema' => 1]] as $bad) {
        expect(fn () => Piece::parse('widget/pulse', Piece::encode([...$data, ...$bad])))->toThrow(RuntimeException::class);
    }
});

it('stages two signed worktrees and streams concurrent independent CLI results', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Local POSIX CLIs');
    }
    $git = static fn (...$args) => (new Process(['git', ...$args]))->mustRun();
    $git('init', '-q');
    file_put_contents('code.txt', 'committed');
    $git('add', 'code.txt');
    $git('-c', 'user.name=Tester', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial');
    file_put_contents('code.txt', 'local');
    foreach (['codex', 'claude'] as $name) {
        $bin = $this->root.'/'.$name;
        file_put_contents($bin, '#!'.PHP_BINARY."\n".<<<'PHP'
        <?php
        $me = basename(__FILE__);
        $other = $me === 'codex' ? 'claude' : 'codex';
        if (getenv('SIR_DASHBOARD_KEY') || file_get_contents('code.txt') !== 'committed') exit(2);
        $input = stream_get_contents(STDIN);
        $home = getenv('HOME');
        file_put_contents("$home/$me.input", $input);
        file_put_contents("$home/$me.cwd", getcwd());
        if (str_contains($input, 'Slow status')) {
            file_put_contents('.gitattributes', "code.txt filter=slow\n");
            file_put_contents('code.txt', 'different'); touch('code.txt', 1000000000);
        }
        if (str_contains($input, 'Hold')) {
            $lock = fopen("$home/$me.lock", 'w');
            flock($lock, LOCK_EX);
            sleep(8);
            touch("$home/$me.finished");
            exit(1);
        }
        if (str_contains($input, 'Single')) { echo '{"result":"single"}'; exit; }
        if (in_array('workspace-write',$argv,true) || in_array('acceptEdits',$argv,true)) file_put_contents('code.txt', $me);
        touch("$home/$me.ready");
        for ($i=0; $i<200 && !is_file("$home/$other.ready"); $i++) usleep(10000);
        if (!is_file("$home/$other.ready") || file_get_contents('code.txt') === $other) exit(3);
        if (str_contains($input,'Fail')) exit(4);
        if ($me === 'codex') { usleep(350000); echo 'Codex result'; }
        else echo '{"result":"Claude result","is_error":false}';
        PHP);
        chmod($bin, 0700);
        putenv('SIR_'.strtoupper($name).'_BIN='.$bin);
        Piece::install('integration/'.$name, Piece::encode([...$this->codex, 'id' => $name, 'provider' => $name]));
    }
    $agents = new LocalAgents;
    $pieces = Piece::installed();
    $preview = function ($prompt) use ($agents, $pieces) {
        $html = $agents->proposal($prompt, $pieces);
        expect($html)->toContain('data-parallel');
        preg_match_all('/data-handoff="([^"]+)"/', $html, $matches);

        return $matches[1];
    };
    $tokens = $preview('Write tests for checkout and update docs for checkout');
    $named = $preview('Ask Codex to Fail the task and Claude Code to review checkout');
    expect($agents->proposal('@claude code a parser and @codex review docs', $pieces))->toContain('<blockquote>code a parser</blockquote>')
        ->and($agents->proposal('@codex review docs and @claude code a parser', $pieces))->toContain('<blockquote>code a parser</blockquote>')
        ->and($agents->proposal('Ask Codex to compare Codex and Claude to the competition', $pieces))->toContain('<blockquote>compare Codex and Claude to the competition</blockquote>')
        ->and($agents->proposal('Ask Codex to write a parser and Claude to document it', $pieces))->not->toContain('data-handoff')
        ->and($agents->proposal('Ask Codex to write tests and Claude to check docs and Codex to review code', $pieces))->not->toContain('data-handoff');
    $preview('Write tests for checkout and update the README for checkout');
    $preview('Review the code for checkout and write tests for checkout');
    $preview('Explain the API for billing and update docs for billing');
    $preview('Ask Codex to write tests for checkout and Claude to write docs for checkout');
    $preview('@claude review billing and @codex review checkout');
    $preview('@codex review billing, and @claude review checkout');
    $preview('Ask Codex to write tests for checkout, and ask Claude to write docs for checkout');
    $preview('Ask Codex to write tests and Claude to lint the docs');
    $preview('Have Codex review checkout and have Claude review docs');
    $custom = $pieces + ['integration/codex-docs' => [...$this->codex, 'id' => 'codex-docs', 'focus' => 'docs']];
    expect($agents->proposal('@codex-docs compare Codex and Claude to their competitors', $custom))
        ->toContain('data-specialist="codex-docs"', '<blockquote>compare Codex and Claude to their competitors</blockquote>');
    expect($agents->proposal('@codex compare Codex and Claude Code build times', $pieces))->toContain('<blockquote>compare Codex and Claude Code build times</blockquote>');
    expect($agents->proposal('Ask Codex to compare Codex and Claude Code review settings', $pieces))->toContain('<blockquote>compare Codex and Claude Code review settings</blockquote>');
    $preview('@codex review checkout and @claude review checkout');
    $preview('@codex write tests for billing and @claude write tests for checkout');
    expect($agents->proposal('Have Claude code a parser and have Codex review checkout', $pieces))->toContain('<blockquote>code a parser</blockquote>');
    expect($agents->proposal('Ask Codex to compare Codex and Claude to test performance', $pieces))->toContain('<blockquote>compare Codex and Claude to test performance</blockquote>');
    expect($agents->proposal('Ask Codex to compare Gemini and Claude to measure latency', $pieces))->toContain('<blockquote>compare Gemini and Claude to measure latency</blockquote>');
    foreach (['@codex implement checkout and @claude review Codex’s changes',
        'Ask Codex to compare branches for checkout and Claude to document billing',
        '@codex add tests and @claude run the test suite',
        '@codex create api docs and @claude read docs',
        '@codex create a release plan and @claude review the plan',
        '@codex fix a bug and @claude write tests based on the fix',
        '@codex create NewClass.php and @claude review ./NewClass.php.',
        '@codex create Example.php in src and @claude review src/Example.php',
        '@claude review src/./Example.php and @codex create Example.php in src',
        'Ask Codex to write a parser and Claude to document the parser',
        '@claude write tests for checkout and @codex build checkout',
        '@codex write unit tests for checkout and @claude run tests for checkout',
        '@codex create a test and @claude run the tests',
        '@codex develop a parser and @claude document the parser',
        '@codex add tests and @claude run the new tests',
        '@codex fix login and @claude verify the fix',
        '@codex fix login and @claude verify the fix.',
        '@codex implement sorting and @claude test the implementation.',
        'Ask Codex to regenerate tests and Claude to run the generated tests',
        'Ask Codex to review documentation for Codex and Claude to fix tests',
        'Ask Codex to implement a parser and Claude to review the resulting changes',
        'Ask Codex to write tests for checkout and Claude to update docs for checkout when the tests pass',
        'Ask Codex to write tests and Claude to review each change',
        'Ask Codex to review auth and Claude to review billing, no changes to either'] as $dependent) {
        expect($agents->proposal($dependent, $pieces))->toContain('data-no-history')->not->toContain('data-handoff');
    }
    $discard = static fn ($event) => null;
    $modes = ['edit', 'review'];
    expect($agents->proposal('Ask Codex to review after deployment and Claude to document checkout', $pieces))->not->toContain('data-handoff')
        ->and($agents->proposal('Ask Codex to compare OpenCode and Claude behavior', $pieces))->not->toContain('data-parallel')
        ->and($agents->proposal('@codex review code and @claude check tests', []))->toContain('Install both', 'data-no-history')
        ->and(fn () => $agents->parallel(null, $modes, $discard))->toThrow(RuntimeException::class)
        ->and(fn () => $agents->parallel($tokens, ['edit'], $discard))->toThrow(RuntimeException::class)
        ->and(fn () => $agents->parallel(array_reverse($tokens), $modes, $discard))->toThrow(RuntimeException::class)
        ->and(fn () => $agents->parallel([$tokens[0], $named[1]], $modes, $discard))->toThrow(RuntimeException::class)
        ->and(fn () => $agents->parallel($tokens, ['review', 'unknown'], $discard))->toThrow(RuntimeException::class)
        ->and(file_exists($this->root.'/codex.input'))->toBeFalse();
    $events = [];
    $emit = static function ($event) use (&$events) {
        $events[] = $event;
    };
    $agents->parallel($tokens, $modes, $emit);
    $reports = array_column(array_filter($events, fn ($event) => isset($event['result'])), 'result', 'slot');
    expect(array_keys($reports))->toBe([1, 0])
        ->and($reports[0]['review']['id'])->toBe('claude')
        ->and($reports[0]['review']['patch'])->toContain('+codex')
        ->and($reports[1])->not->toHaveKey('review')
        ->and($reports[0]['text'])->toBe('Codex result')
        ->and($reports[1]['text'])->toBe('Claude result')
        ->and($reports[1]['worktree'])->toBeNull()
        ->and(file_get_contents($reports[0]['worktree'].'/code.txt'))->toBe('codex')
        ->and(file_get_contents('code.txt'))->toBe('local')
        ->and(file_get_contents($this->root.'/codex.input'))->toContain('Write tests for checkout')->not->toContain('update docs')
        ->and(file_get_contents($this->root.'/claude.input'))->toContain('update docs for checkout')->not->toContain('Write tests')
        ->and(file_get_contents($this->root.'/claude.cwd'))->not->toBe(file_get_contents($this->root.'/codex.cwd'))
        ->and(fn () => $agents->parallel($tokens, $modes, $discard))->toThrow(RuntimeException::class);
    $events = [];
    $agents->parallel($named, ['review', 'edit'], $emit);
    $partial = array_column(array_filter($events, fn ($event) => isset($event['result'])), 'result', 'slot');
    expect($partial[0]['text'])->toBeNull()
        ->and($partial[1]['text'])->toBe('Claude result')
        ->and(file_get_contents($partial[1]['worktree'].'/code.txt'))->toBe('claude');

    // Make Claude's Git status wait for the other agent's result event.
    file_put_contents($this->root.'/slow.php', <<<'PHP'
    <?php
    $home = getenv('HOME');
    touch("$home/checking");
    for ($i=0; $i<250 && !is_file("$home/reported"); $i++) usleep(10000);
    if (!is_file("$home/reported")) touch("$home/blocked");
    echo stream_get_contents(STDIN);
    PHP);
    $git('config', 'filter.slow.clean', escapeshellarg(PHP_BINARY).' "$HOME/slow.php"');
    $slow = $preview('@codex review code and @claude Slow status');
    $agents->parallel($slow, ['review', 'review'], function ($event) {
        if (isset($event['result']) && $event['slot'] === 0) {
            touch($this->root.'/reported');
        }
    });
    expect(is_file($this->root.'/checking'))->toBeTrue()
        ->and(is_file($this->root.'/blocked'))->toBeFalse();

    $used = $preview('@codex review Single and @claude review Single');
    $agents->delegate($used[1], 'review');
    unlink($this->root.'/codex.input');
    expect(fn () => $agents->parallel($used, $modes, $discard))->toThrow(RuntimeException::class)
        ->and(file_exists($this->root.'/codex.input'))->toBeFalse();
    $stop = $preview('@codex Hold first and @claude Hold second');
    $updates = 0;
    $disconnect = function ($event) use (&$updates) {
        if (($event['stage'] ?? null) === 'Reviewing' && ++$updates > 2) {
            foreach (['codex', 'claude'] as $name) {
                if (! is_file($this->root.'/'.$name.'.lock')) {
                    return;
                }
            }
            throw new RuntimeException('Client disconnected');
        }
    };
    expect(fn () => $agents->parallel($stop, ['review', 'review'], $disconnect))->toThrow(RuntimeException::class)
        ->and(glob($this->root.'/.sir/agent-runs/*/project'))->toHaveCount(3);
    foreach (['codex', 'claude'] as $name) {
        $lock = fopen($this->root.'/'.$name.'.lock', 'r+');
        expect(flock($lock, LOCK_EX | LOCK_NB))->toBeTrue()
            ->and(is_file($this->root.'/'.$name.'.finished'))->toBeFalse();
        fclose($lock);
    }
});

it('offers a separate read-only review of the completed snapshot in a clean checkout', function (string $editor, string $reviewer, string $prompt) {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Local POSIX CLIs');
    }
    $git = static fn (...$args) => (new Process(['git', ...$args]))->mustRun();
    $git('init', '-q');
    file_put_contents('price.txt', "old\n");
    file_put_contents('.gitignore', "ignored.txt\n");
    $git('add', '.');
    $git('-c', 'user.name=Tester', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial');
    file_put_contents('price.txt', "local draft\n");
    foreach (['codex', 'claude'] as $name) {
        $bin = $this->root.'/'.$name;
        file_put_contents($bin, '#!'.PHP_BINARY."\n".<<<'STUB'
        <?php
        $me = basename(__FILE__);
        $input = stream_get_contents(STDIN);
        file_put_contents(getenv('HOME')."/$me.request", $input);
        if (is_file('notes.txt')) {
            if (!in_array('workspace-write', $argv, true) && !in_array('acceptEdits', $argv, true)) exit(8);
            $previous = file_get_contents('price.txt');
            if (file_get_contents('notes.txt') !== "new file\n" || !in_array($previous, ["new\n","corrected\n"]) || is_file('ignored.txt')) exit(9);
            if (!is_file(getenv('HOME').'/unchanged')) file_put_contents('price.txt', $previous === "new\n" ? "corrected\n" : "second\n");
            echo $me === 'claude' ? '{"result":"Corrected"}' : 'Corrected';
            exit;
        }
        if (file_get_contents('price.txt') !== "old\n") exit(2);
        if (in_array('workspace-write', $argv, true) || in_array('acceptEdits', $argv, true)) {
            if (str_contains($input, 'Noop')) { echo '{"result":"No edits"}'; exit; }
            file_put_contents('price.txt', "new\n");
            file_put_contents('notes.txt', "new file\n");
            if ($me === 'codex') {
                exec('git add -- notes.txt', $output, $status);
                if ($status !== 0) exit(10);
            }
            file_put_contents('ignored.txt', "ignore this\n");
            if (str_contains($input, 'Fail')) exit(3);
            $result = 'private editor report';
        } else {
            if (!in_array('read-only', $argv, true) && !in_array('dontAsk', $argv, true)) exit(4);
            $result = str_contains($input, '+corrected') && !is_file(getenv('HOME').'/repeat') ? 'APPROVE' : "REQUEST_CHANGES\nprice.txt:1 Fix rounding";
            if (is_file(getenv('HOME').'/empty-report')) $result = 'REQUEST_CHANGES';
            if (is_file(getenv('HOME').'/long-report')) $result .= str_repeat(' ', 16000).'second finding';
        }
        echo $me === 'claude' ? json_encode(['result'=>$result]) : $result;
        STUB);
        chmod($bin, 0700);
        putenv('SIR_'.strtoupper($name).'_BIN='.$bin);
        Piece::install('integration/'.$name, Piece::encode([...$this->codex, 'id' => $name, 'provider' => $name]));
    }
    $agents = new LocalAgents;
    $pieces = Piece::installed();
    $ticket = function ($question) use ($agents, $pieces) {
        $preview = $agents->proposal($question, $pieces);
        expect($preview)->toContain('review-next')->not->toContain('data-parallel', 'data-mode="review"');
        preg_match('/data-handoff="([^"]+)"/', $preview, $matches);

        return $matches[1];
    };
    $ticket("@$editor: fix checkout then @$reviewer review it");
    foreach (['review checkout', 'explain checkout', 'fix checkout without editing files', 'code review checkout',
        'fix checkout in dry run mode', 'fix checkout as a dry-run'] as $readOnly) {
        expect($agents->proposal("@$editor $readOnly then @$reviewer review the changes", $pieces))
            ->toContain('data-no-history')->not->toContain('data-handoff');
    }
    expect($agents->proposal("@$editor fix checkout then @$reviewer deploy checkout", $pieces))
        ->toContain('data-no-history')->not->toContain('data-handoff');
    expect($agents->proposal("Ask agent $editor to fix checkout then @$reviewer check the fix", $pieces))
        ->toContain('data-no-history')->not->toContain('data-handoff');
    foreach (['ask agent test-writer to', 'ask agent test writer to', "let $reviewer", 'tell @my-reviewer to',
        "get @$reviewer to", "ask: @$reviewer", "delegate   to $reviewer to"] as $other) {
        expect($agents->proposal("@$editor fix checkout then $other review the changes", $pieces))
            ->toContain('data-no-history')->not->toContain('data-handoff');
    }
    foreach (['use Claude to independently review the changes', 'use Claude Code to do a code review',
        'do a review of the diff with Claude Code', 'run a code review using Claude Code',
        'get the changes reviewed by Claude', 'send the diff to Claude', 'hand off the changes to Claude Code', 'send the diff to Claude Code for code review',
        'use Claude Code for a code review', 'ask the Claude Code agent to review it', 'ask the agent test-writer to review it',
        'ask agent test writer: review the changes', 'ask agent test-writer, review it',
        "@$reviewer, please review it", "@$reviewer do a code review", "@$reviewer can you review this?",
        "also @$reviewer review it", "run tests then @$reviewer check the changes",
        "delegate review to $reviewer", "ask $reviewer — review the changes", "review by $reviewer"] as $other) {
        expect($agents->proposal("@$editor fix checkout then $other", $pieces))
            ->toContain('data-no-history')->not->toContain('data-handoff');
    }
    foreach (['fix checkout and tell OpenCode to test it', 'fix checkout, delegate to Claude', 'fix checkout and use Codex'] as $compound) {
        expect($agents->proposal("@$editor $compound then @$reviewer review the changes", $pieces))
            ->toContain('data-no-history')->not->toContain('data-handoff');
    }
    $custom = $pieces + ['integration/test-writer' => [...$this->codex, 'id' => 'test-writer', 'provider' => $reviewer]];
    foreach (['@test-writer, check my diff', 'use @test-writer for review', 'pass the diff to @test-writer for review', 'send to @test-writer'] as $other) {
        expect($agents->proposal("@$editor fix checkout then $other", $custom))->toContain('data-no-history')->not->toContain('data-handoff');
    }
    foreach (['inspect checkout then request access to the agent logs', 'inspect checkout then explain how to use Claude Code to review it',
        'check @codex/api then @claude/sdk', 'check API docs then Claude Code docs', 'review the CSS then @media rules',
        'inspect checkout then update the request timeout in Claude Code settings', 'inspect checkout then add request logging to the agent',
        'inspect checkout then review the changes to Claude Code settings', 'inspect checkout then review the changes to Claude Code docs',
        'read the config then explain Claude Code review settings', 'inspect checkout then update Claude Code review docs',
        'inspect checkout then tell me what the agent logs say', 'read the code then tell me where to put @deprecated',
        'inspect checkout then get the agent logs', 'inspect checkout then get the Claude Code documentation',
        'inspect checkout then compare the results with Claude Code docs',
        'inspect checkout then use @deprecated on the old method', 'inspect the service then migrate from @Inject to @Autowired',
        'inspect Checkout.php then add @deprecated to the old method', 'inspect code then add the @return annotation',
        'inspect checkout then use the agent logs to identify errors', 'update dependencies then install @types/node', 'inspect checkout then update the Claude Code docs',
        'inspect server logs then agent logs', 'read the code then update Claude.md', 'inspect checkout then update the agent configuration'] as $single) {
        expect($agents->proposal("@$editor $single", $pieces))->toContain('<blockquote>'.$single.'</blockquote>');
    }
    expect($agents->proposal("@$editor update @param, @return and @throws annotations", $pieces))
        ->toContain('<blockquote>update @param, @return and @throws annotations</blockquote>');
    expect($agents->proposal("@$editor fix checkout, $reviewer review the changes", $pieces))
        ->toContain('data-no-history')->not->toContain('data-handoff');
    expect($agents->proposal('Ask Codex to fix checkout then Claude Code should review the changes', $pieces))
        ->toContain('data-no-history')->not->toContain('data-handoff');
    foreach ([" -> @$reviewer review the diff", " & @$reviewer review the changes", " followed by @$reviewer reviewing the changes",
        " then $reviewer reviews the changes", " then $reviewer, can you review the changes?",
        " and $reviewer review the changes", " and get @$reviewer to review the changes", " then $reviewer, please review it",
        ' then @claude please review the patch', ' and tell Claude to review the changes', '; please ask Claude to review the changes', ' then run @claude review it'] as $suffix) {
        expect($agents->proposal("@$editor fix checkout".$suffix, $pieces))
            ->toContain('data-no-history')->not->toContain('data-handoff');
    }
    foreach ([';', '.', "\n", ' then run tests,'] as $boundary) {
        expect($agents->proposal("@$editor fix checkout$boundary @$reviewer review the changes", $pieces))
            ->toContain('data-no-history')->not->toContain('data-handoff');
    }
    $first = $ticket($prompt);
    expect(fn () => $agents->delegate($first, 'review'))->toThrow(RuntimeException::class);
    $answer = $agents->delegate($first, 'edit');
    $offer = $answer['review'];
    expect($offer)->toHaveKey('patch')
        ->and($offer['patch'])->toContain('-old', '+new', '+new file')
        ->not->toContain('ignore this', 'local draft')
        ->and($offer['id'])->toBe($reviewer)
        ->and(is_file($this->root.'/'.$reviewer.'.request'))->toBeFalse();
    $token = $offer['ticket'];
    expect(fn () => $agents->delegate($token, 'edit'))->toThrow(RuntimeException::class)
        ->and(fn () => $agents->delegate($token.'x', 'review'))->toThrow(RuntimeException::class);
    file_put_contents($answer['worktree'].'/price.txt', 'later edits');
    $review = $agents->delegate($token, 'review');
    expect($review['text'])->toContain('price.txt:1 Fix rounding')
        ->and($review['worktree'])->toBeNull()
        ->and($review)->not->toHaveKey('review')
        ->and(file_get_contents($this->root.'/'.$reviewer.'.request'))->toContain($offer['patch'])
        ->not->toContain('later edits', 'private editor report', 'local draft', 'ignore this')
        ->and(file_get_contents('price.txt'))->toBe("local draft\n")
        ->and(file_get_contents($answer['worktree'].'/price.txt'))->toBe('later edits')
        ->and(fn () => $agents->delegate($token, 'review'))->toThrow(RuntimeException::class);
    $fix = $review['correction'];
    expect($fix['id'])->toBe($editor)
        ->and($fix['patch'])->toBe($offer['patch'])
        ->and($fix['feedback'])->toBe('price.txt:1 Fix rounding')
        ->and(file_get_contents($this->root.'/'.$editor.'.request'))->not->toContain('Fix rounding')
        ->and(fn () => $agents->delegate($fix['ticket'], 'review'))->toThrow(RuntimeException::class)
        ->and(fn () => $agents->delegate($fix['ticket'].'x', 'edit'))->toThrow(RuntimeException::class);
    $corrected = $agents->delegate($fix['ticket'], 'edit');
    expect($corrected['text'])->toBe('Corrected')
        ->and(file_get_contents($this->root.'/'.$editor.'.request'))->toContain('price.txt:1 Fix rounding')->not->toContain('private editor report')
        ->and($corrected['worktree'])->not->toBe($answer['worktree'])
        ->and(file_get_contents($answer['worktree'].'/price.txt'))->toBe('later edits')
        ->and(file_get_contents('price.txt'))->toBe("local draft\n")
        ->and($corrected['review']['patch'])->toContain('+corrected', '+new file')
        ->and($corrected['review']['id'])->toBe($reviewer)
        ->and(fn () => $agents->delegate($fix['ticket'], 'edit'))->toThrow(RuntimeException::class);
    $final = $agents->delegate($corrected['review']['ticket'], 'review');
    expect($final['text'])->toBe('APPROVE')->and($final)->not->toHaveKey('correction');
    foreach (['Fail', 'Noop'] as $task) {
        $result = $agents->delegate($ticket("@$editor fix $task then @$reviewer review the changes"), 'edit');
        expect($result['review'])->toHaveKey('reason')->not->toHaveKey('ticket');
    }
    $other = $agents->delegate($ticket($prompt), 'edit');
    $retry = $agents->delegate($other['review']['ticket'], 'review')['correction']['ticket'];
    $profilePath = Piece::path('integration/'.$editor);
    $original = file_get_contents($profilePath);
    $changed = [...$pieces['integration/'.$editor], 'focus' => 'tests'];
    file_put_contents($profilePath, Piece::encode($changed));
    unlink($this->root.'/'.$editor.'.request');
    expect(fn () => $agents->delegate($retry, 'edit'))->toThrow(RuntimeException::class, 'agent or preview changed')
        ->and(is_file($this->root.'/'.$editor.'.request'))->toBeFalse();
    file_put_contents($profilePath, $original);
    touch($this->root.'/unchanged');
    $same = $agents->delegate($retry, 'edit');
    expect($same['review']['reason'])->toContain('unchanged')
        ->and($same['review'])->not->toHaveKey('ticket');
    unlink($this->root.'/unchanged');
    $brief = 'fix checkout preserving the Silver API';
    $start = $ticket("@$editor $brief then @$reviewer review the changes");
    expect(fn () => $agents->delegate($start, 'edit', null, '1'))->toThrow(RuntimeException::class);
    $once = $agents->delegate($start, 'edit')['review'];
    expect($once['assignment'])->toMatchArray(['brief' => $brief, 'editor' => $editor, 'round' => 0, 'limit' => 2]);
    foreach (['-1', '6', '1.2', '00', ['1']] as $invalid) {
        expect(fn () => $agents->delegate($once['ticket'], 'review', null, $invalid))->toThrow(RuntimeException::class);
    }
    $off = $agents->delegate($once['ticket'], 'review', null, '0');
    expect($off['correction']['limited'])->toBeTrue()->and($off['correction'])->not->toHaveKey('ticket');
    touch($this->root.'/repeat');
    $round = $agents->delegate($ticket("@$editor $brief then @$reviewer review the changes"), 'edit')['review'];
    for ($i = 1; $i <= 2; $i++) {
        $proposal = $agents->delegate($round['ticket'], 'review', null, $i === 1 ? '2' : null)['correction'];
        expect($proposal['brief'])->toBe($brief)
            ->and(file_get_contents($this->root.'/'.$reviewer.'.request'))->not->toContain($brief);
        $round = $agents->delegate($proposal['ticket'], 'edit')['review'];
        expect($round['assignment'])->toMatchArray(['round' => $i, 'limit' => 2, 'brief' => $brief])
            ->and(substr_count(file_get_contents($this->root.'/'.$editor.'.request'), $brief))->toBe(1)
            ->and(fn () => $agents->delegate($round['ticket'], 'review', null, '5'))->toThrow(RuntimeException::class);
    }
    $last = $agents->delegate($round['ticket'], 'review');
    expect($last['text'])->toContain('Fix rounding')
        ->and($last['correction']['limited'])->toBeTrue()->and($last['correction'])->not->toHaveKey('ticket');
    unlink($this->root.'/repeat');
    touch($this->root.'/empty-report');
    $empty = $agents->delegate($ticket($prompt), 'edit');
    $missing = $agents->delegate($empty['review']['ticket'], 'review');
    expect($missing['correction'])->toHaveKey('reason')->not->toHaveKey('ticket');
    unlink($this->root.'/empty-report');
    touch($this->root.'/long-report');
    $long = $agents->delegate($ticket($prompt), 'edit');
    $clipped = $agents->delegate($long['review']['ticket'], 'review');
    expect($clipped['correction'])->toHaveKey('reason')->not->toHaveKey('ticket')
        ->and(mb_strlen($clipped['text']))->toBeLessThanOrEqual(16000);
    $pending = $agents->delegate($ticket($prompt), 'edit');
    unlink(Piece::path('integration/'.$reviewer));
    expect(fn () => $agents->delegate($pending['review']['ticket'], 'review'))->toThrow(RuntimeException::class);
})->with([
    ['codex', 'claude', 'Ask Codex to fix checkout, then have Claude review the changes.'],
    ['claude', 'codex', '@claude fix checkout then @codex review the diff'],
]);

it('rejects unsupported review snapshots instead of sending partial text', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Local POSIX CLIs');
    }
    $git = static fn (...$args) => (new Process(['git', ...$args]))->mustRun();
    $git('init', '-q');
    file_put_contents('price.txt', "old\n");
    $git('add', '.');
    $git('-c', 'user.name=Tester', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial');
    $head = trim($git('rev-parse', 'HEAD')->getOutput());
    $patch = new ReviewPatch(getcwd(), ['LC_ALL' => 'C'], false);
    expect(fn () => $patch->capture($head))->toThrow(RuntimeException::class);
    file_put_contents('price.txt', "new\n");
    $git('add', 'price.txt');
    file_put_contents('other.txt', 'other');
    $snapshot = $patch->capture($head);
    expect($snapshot)->toContain('+new', '+other')
        ->and(fn () => $patch->restore($head, $snapshot))->toThrow(RuntimeException::class, 'Could not reproduce')
        ->and(file_get_contents('price.txt'))->toBe("new\n");
    foreach (["\0binary", "\xff", str_repeat('x', 17000)] as $invalid) {
        file_put_contents('other.txt', $invalid);
        expect(fn () => $patch->capture($head))->toThrow(RuntimeException::class);
    }
    unlink('other.txt');
    file_put_contents('-', 'not stdin');
    expect(fn () => $patch->capture($head))->toThrow(RuntimeException::class);
    unlink('-');
    symlink('price.txt', 'other.txt');
    expect(fn () => $patch->capture($head))->toThrow(RuntimeException::class);
    unlink('other.txt');
    if (PHP_OS_FAMILY !== 'Windows') {
        mkdir('unreadable');
        file_put_contents('unreadable/file', 'hidden');
        chmod('unreadable', 0000);
        try {
            if (! is_readable('unreadable')) {
                expect(fn () => $patch->capture($head))->toThrow(RuntimeException::class);
            }
        } finally {
            chmod('unreadable', 0700);
        }
        unlink('unreadable/file');
        rmdir('unreadable');
    }
    for ($i = 0; $i < 13; $i++) {
        touch("note-$i");
    }
    $git('add', 'note-0', 'note-1');
    expect(fn () => $patch->capture($head))->toThrow(RuntimeException::class);
});

it('declines a dirty nested repository even when the gitlink commit did not move', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Local POSIX CLIs');
    }
    $git = static fn (...$args) => (new Process(['git', '-c', 'user.name=Tester', '-c', 'user.email=test@example.com',
        '-c', 'commit.gpgsign=false', ...$args]))->mustRun();
    $git('init', '-q');
    $git('init', '-q', 'nested');
    file_put_contents('nested/example', 'base');
    $git('-C', 'nested', 'add', 'example');
    $git('-C', 'nested', 'commit', '-qm', 'Nested');
    $sha = trim($git('-C', 'nested', 'rev-parse', 'HEAD')->getOutput());
    $git('update-index', '--add', '--cacheinfo', '160000,'.$sha.',nested');
    $git('commit', '-qm', 'Base');
    $head = trim($git('rev-parse', 'HEAD')->getOutput());
    file_put_contents('nested/example', 'dirty');
    file_put_contents('valid.txt', 'visible');
    $patch = new ReviewPatch(getcwd(), ['LC_ALL' => 'C'], false);
    expect(fn () => $patch->capture($head))->toThrow(RuntimeException::class);
});

describe('local assignments', function () {
    beforeEach(require __DIR__.'/AssignmentFixture.php');
    require __DIR__.'/AssignmentCases.php';
});
