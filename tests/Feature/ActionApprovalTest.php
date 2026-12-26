<?php

declare(strict_types=1);

use App\Services\Dashboard\ActionApproval;
use App\Services\Dashboard\Home;
use App\Services\Dashboard\LocalAssistant;

beforeEach(function () {
    if (! in_array('sqlite', PDO::getAvailableDrivers(), true)) {
        $this->markTestSkipped('Approvals require SQLite.');
    }
    $this->ledger = tmpfile();
    $this->saved = [];
    foreach (['SIR_ACTION_LEDGER' => stream_get_meta_data($this->ledger)['uri'],
        'SIR_GITHUB_CREATE_ISSUES' => '1', 'SIR_GITHUB_BIN' => PHP_BINARY, 'SIR_GITHUB_REPO' => 'example/project',
        'SIR_APPLE_MAIL_DRAFTS' => '1', 'SIR_APPLE_CALENDAR_WRITE' => '1', 'SIR_APPLE_CALENDAR_NAME' => 'Team'] as $name => $value) {
        $this->saved[$name] = getenv($name);
        putenv($name.'='.$value);
    }
    $this->host = Mockery::mock(LocalAssistant::class);
    $this->host->shouldReceive('supportsAppleEvents')->andReturnTrue();
    $this->actions = new ActionApproval($this->host);
    $this->mail = ['stage' => 'review', 'kind' => 'mail', 'title' => 'Hello', 'body' => 'Private note', 'to' => 'alex@example.com'];
    $this->event = ['stage' => 'review', 'kind' => 'event', 'title' => 'Handoff', 'zone' => 'Europe/Copenhagen',
        'when' => '2098-01-03T10:30', 'minutes' => '45'];
});

afterEach(function () {
    foreach ($this->saved ?? [] as $key => $value) {
        putenv($value === false ? $key : $key.'='.$value);
    }
    if (isset($this->ledger)) {
        fclose($this->ledger);
    }
});

it('opens an editor from direct speech and text without delegating the private content', function () {
    $this->host->shouldNotReceive('run', 'answer');
    $this->host->shouldReceive('canTalk')->andReturnFalse();
    app()->instance(LocalAssistant::class, $this->host);
    foreach (['Draft an email to alex@example.com' => 'mail', 'Please schedule a meeting' => 'event',
        'Could you ask the team to open a GitHub issue titled <script>' => 'issue'] as $text => $kind) {
        expect(app(Home::class)->render('guard', $text))->toContain('data-action="'.$kind.'"')->not->toContain('<script>');
    }
    foreach (['Draft an email about revenue', 'Send an email', 'Do not create a GitHub issue', 'yes', 'approve', 'Run release'] as $phrase) {
        expect(ActionApproval::editor($phrase))->toBeNull();
    }
});

it('uses exactly the reviewed issue text once over stdin and ignores approval-time replacements', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('GitHub CLI uses a POSIX executable path');
    }
    $data = ['stage' => 'review', 'kind' => 'issue', 'title' => 'Broken link', 'body' => 'Try --help & <debug>'];
    $review = $this->actions->handle($data);
    expect($review['details'])->toBe(['Repository' => 'github.com/example/project', 'Title' => 'Broken link', 'Description' => $data['body']]);
    $this->host->shouldReceive('run')->once()->with([PHP_BINARY, 'api', '--hostname', 'github.com', '--method', 'POST',
        'repos/example/project/issues', '--input', '-', '--jq', '.number'], json_encode(['title' => $data['title'], 'body' => $data['body']]))
        ->andReturn('42');
    $approve = ['stage' => 'approve', 'ticket' => $review['ticket'], 'title' => 'replacement'];
    expect($this->actions->handle($approve)['url'])->toBe('https://github.com/example/project/issues/42')
        ->and(fn () => $this->actions->handle($approve))->toThrow(InvalidArgumentException::class, 'already used');
});

it('refuses to write when the reviewed provider or its permissions change', function () {
    $this->host->shouldNotReceive('run');
    $review = $this->actions->handle($this->event);
    putenv('SIR_APPLE_CALENDAR_NAME=Different');
    expect(fn () => $this->actions->handle(['stage' => 'approve', 'ticket' => $review['ticket']]))->toThrow(InvalidArgumentException::class, 'destination changed');
    putenv('SIR_APPLE_MAIL_DRAFTS');
    putenv('SIR_APPLE_CALENDAR_WRITE');
    putenv('SIR_GITHUB_CREATE_ISSUES');
    foreach ([$this->mail, $this->event, ['kind' => 'issue', 'stage' => 'review', 'title' => 'Test']] as $form) {
        expect(fn () => $this->actions->handle($form))->toThrow(InvalidArgumentException::class, 'SIR_');
    }
});

it('consumes cancelled tickets and rejects invalid, expired or unknown confirmations', function () {
    $this->host->shouldNotReceive('run');
    $ticket = $this->actions->handle($this->mail)['ticket'];
    $approve = ['stage' => 'approve', 'ticket' => $ticket];
    expect($this->actions->handle(['stage' => 'cancel', 'ticket' => $ticket])['message'])->toContain('Cancelled');
    $later = $this->actions->handle($this->mail)['ticket'];
    $db = new PDO('sqlite:'.getenv('SIR_ACTION_LEDGER'));
    $db->exec('UPDATE approvals SET expires = 1');
    foreach ([$approve, ['stage' => 'approve', 'ticket' => $later], ['stage' => 'approve', 'ticket' => $ticket.'x'],
        ['stage' => 'approve'], ['stage' => 'send', 'ticket' => $later], ['stage' => 'approve', 'ticket' => []]] as $bad) {
        expect(fn () => $this->actions->handle($bad))->toThrow(InvalidArgumentException::class);
    }
    expect(file_get_contents(getenv('SIR_ACTION_LEDGER')))->not->toContain('Private note');
    putenv('SIR_ACTION_LEDGER');
    expect(fn () => $this->actions->handle($this->mail))->toThrow(InvalidArgumentException::class, 'SQLite');
});

it('never sends mail and does not retry an uncertain provider response', function () {
    $draft = $this->actions->handle($this->mail);
    expect($draft['details']['To'])->toBe('alex@example.com');
    $this->host->shouldReceive('run')->twice()->withArgs(function ($command, $stdin) {
        $data = json_decode($stdin, true);

        return array_slice($command, 0, 4) === ['/usr/bin/osascript', '-l', 'JavaScript', '-e']
            && ! str_contains($command[4], 'Private note') && ! str_contains($command[4], '.send(')
            && str_contains($command[4], 'OutgoingMessage') && $data['kind'] === 'mail'
            && $data['to'] === 'alex@example.com' && $data['body'] === 'Private note';
    })->andReturn('draft', null);
    expect($this->actions->handle(['stage' => 'approve', 'ticket' => $draft['ticket']])['message'])->toContain('Unsent');
    $approve = ['stage' => 'approve', 'ticket' => $this->actions->handle($this->mail)['ticket']];
    expect($this->actions->handle($approve)['message'])->toContain('Could not confirm')
        ->and(fn () => $this->actions->handle($approve))->toThrow(InvalidArgumentException::class);
});

it('previews absolute event times and accepts only one writable calendar', function () {
    $this->host->shouldReceive('run')->twice()->withArgs(function ($command, $input) {
        $data = json_decode($input, true);

        return $data['calendar'] === 'Team' && $data['start'] === strtotime('2098-01-03 09:30 UTC')
            && $data['minutes'] === 45 && str_contains($command[4], 'writable()');
    })->andReturn('event', 'unavailable');
    $review = $this->actions->handle($this->event);
    expect($review['details']['Starts'])->toBe('2098-01-03 10:30 +01:00')
        ->and($review['details']['Ends'])->toBe('2098-01-03 11:15 +01:00')
        ->and($this->actions->handle(['stage' => 'approve', 'ticket' => $review['ticket']])['message'])->toContain('Event added')
        ->and($this->actions->handle(['stage' => 'approve', 'ticket' => $this->actions->handle($this->event)['ticket']])['message'])->toContain('No event added');
});

it('rejects invalid addresses, dates, instructions and lengths before review', function () {
    $this->host->shouldNotReceive('run');
    foreach ([['kind' => 'send'], ['title' => ' '], ['body' => str_repeat('a', 4001)], ['title' => "hello\nworld"],
        ['to' => 'someone'], ['to' => 'a@a.org,b@b.org'], ['body' => []]] as $bad) {
        expect(fn () => $this->actions->handle($bad + $this->mail))->toThrow(InvalidArgumentException::class);
    }
    foreach ([['zone' => 'bad'], ['minutes' => '0'], ['minutes' => '1500'], ['when' => '2020-01-01T10:59'], ['when' => '2098-02-31T12:00']] as $bad) {
        expect(fn () => $this->actions->handle($bad + $this->event))->toThrow(InvalidArgumentException::class);
    }
});
