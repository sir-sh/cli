<?php

declare(strict_types=1);

use App\Services\Dashboard\Connections;
use App\Services\Dashboard\Home;
use App\Services\Dashboard\LocalAssistant;
use App\Services\Workflows\WorkflowInspection;

beforeEach(function () {
    $this->savedEnv = [];
    foreach (['SIR_CHAT_MODEL', 'SIR_GITHUB_REPO', 'SIR_GITHUB_BIN', 'SIR_WHISPER_BIN', 'SIR_WHISPER_MODEL', 'SIR_APPLE_MAIL', 'SIR_APPLE_CALENDAR', 'SIR_APPLE_REMINDERS'] as $name) {
        $this->savedEnv[$name] = getenv($name);
        putenv($name);
    }
    $this->local = Mockery::mock(LocalAssistant::class)->makePartial();
    app()->instance(LocalAssistant::class, $this->local);
});
afterEach(function () {
    foreach ($this->savedEnv as $name => $value) {
        putenv($value === false ? $name : "$name=$value");
    }
});

it('limits and filters context and escapes generated replies', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Posix executable path');
    }
    putenv('SIR_CHAT_MODEL='.PHP_BINARY);
    $this->local->shouldReceive('run')->once()->withArgs(function ($args, $input) {
        $data = json_decode($input, true);

        return $args === [PHP_BINARY] && $data['message'] === 'And now?' && count($data['history']) === 5
            && $data['history'][0] === ['user' => 'Hey', 'sir' => 'Hello'];
    })->andReturn('{"route":"chat","text":"@invented · Hi <script>alert()</script>"}');
    $history = json_encode(array_fill(0, 7, ['user' => 'Hey', 'sir' => 'Hello', 'private' => 'never']));
    expect(app(Home::class)->render('guard', 'And now?', $history))->toContain('Hi &lt;script&gt;')->not->toContain('never', '@invented');
});

it('only delegates allowlisted local routes from the model and preserves direct commands', function () {
    $this->local->shouldReceive('answer')->twice()->andReturn(['route' => 'review', 'text' => 'ignore'], ['route' => 'mail', 'text' => 'invented']);
    $this->local->shouldNotReceive('run');
    $home = app(Home::class);
    expect($home->render('guard', 'Any trouble?'))->toContain('data-review=')
        ->and($home->render('guard', 'Hello'))->toContain('Check SIR_CHAT_MODEL')->not->toContain('invented')
        ->and($home->render('guard', 'Could you run the missing-workflow workflow?'))->toContain('exact name')
        ->and($home->render('guard', 'run unknown'))->toContain('exact name')
        ->and($home->render('guard', 'Get the team to check my project'))->toContain('data-review=')
        ->and($home->render('guard', 'Draft an email to alex@example.com'))->toContain('data-action="mail"')
        ->and($home->render('guard', 'Draft an email to alex@example.com saying '.str_repeat('界', 400)))->toContain('data-no-history')
        ->and($home->render('guard', ['bad']))->toContain('1000 bytes');
});

it('keeps single-token workflow commands separate from account editors', function () {
    $this->local->shouldNotReceive('run', 'answer');
    $home = app(Home::class);
    foreach (['create meeting-notes' => 'meeting-notes', 'create meeting.summary' => 'meeting.summary', 'draft email' => 'email'] as $command => $name) {
        expect($home->render('guard', $command))->toContain('draft?name='.$name)->not->toContain('data-action=');
    }
    expect($home->render('guard', 'Draft an email'))->toContain('data-action="mail"')
        ->and($home->render('guard', 'Schedule a meeting'))->toContain('data-action="event"')
        ->and($home->render('guard', 'Create a GitHub issue'))->toContain('data-action="issue"');
});

it('uses fixed read-only GitHub arguments, escapes titles and delegates project work alongside it', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Posix executable path');
    }
    putenv('SIR_GITHUB_BIN='.PHP_BINARY);
    putenv('SIR_GITHUB_REPO=sir-sh/cli');
    $events = [];
    app()->instance(Connections::class, new Connections($this->local, function ($name) use (&$events) {
        $events[] = $name;
    }));
    $this->local->shouldReceive('run')->twice()->withArgs(fn ($args) => in_array($args[1], ['pr', 'issue'], true)
        && $args === [PHP_BINARY, $args[1], 'list', '--repo', 'github.com/sir-sh/cli', '--state', 'open', '--limit', '6', '--json', 'number,title'])
        ->andReturn('[{"number":7,"title":"<b>unsafe</b>"}]', '[]');
    expect(app(Home::class)->render('guard', 'Check GitHub PRs and issues, and review my project'))
        ->toContain('data-private', '#7 &lt;b&gt;unsafe&lt;/b&gt;', 'no open issues', 'data-review=');
    expect($events)->toBe(['GitHub', 'GitHub']);
});

it('announces only an attempted integration, even if it fails', function () {
    $activity = [];
    $connections = new Connections($this->local, function ($name) use (&$activity) {
        $activity[] = $name;
    });

    expect($connections->lookup('Check GitHub'))->toContain('SIR_GITHUB_REPO')
        ->and($connections->lookup('Check my inbox today'))->toContain('across all dates')
        ->and($connections->lookup('Check my calendar this morning'))->toContain('full day')
        ->and($connections->lookup('Check open pull requests today'))->toContain('across all dates')
        ->and($connections->lookup('Check my calendar today and tomorrow'))->toContain('SIR_APPLE_CALENDAR')
        ->and($activity)->toBe([]);

    if (PHP_OS_FAMILY !== 'Windows') {
        putenv('SIR_GITHUB_BIN='.PHP_BINARY);
        putenv('SIR_GITHUB_REPO=sir-sh/cli');
        $this->local->shouldReceive('run')->once()->andReturn(null);
        expect($connections->lookup('Check GitHub'))->toContain('couldn’t reach')
            ->and($activity)->toBe(['GitHub']);
    }
});

it('will not fetch private data for write requests or a general discussion', function () {
    $this->local->shouldNotReceive('run');
    $connections = app(Connections::class);
    expect($connections->lookup('Send an email'))->toContain('read-only')
        ->and($connections->lookup('Tell me about meeting etiquette'))->toBe('')
        ->and($connections->lookup('Find mail'))->toBe('')
        ->and($connections->lookup('List GitHub issues about email'))->toBe('')
        ->and($connections->lookup('Check my project for calendar bugs'))->toBe('')
        ->and($connections->lookup('What are emails?'))->toBe('')
        ->and($connections->lookup('What are pull requests?'))->toBe('')
        ->and($connections->lookup('What is GitHub?'))->toBe('')
        ->and($connections->lookup("Don't check my inbox"))->toBe('')
        ->and($connections->lookup('Can you draft an email?'))->toBe('')
        ->and($connections->lookup('What’s in my inbox?'))->toContain('SIR_APPLE_MAIL')
        ->and($connections->lookup('What’s on my calendar tomorrow?'))->toContain('SIR_APPLE_CALENDAR')
        ->and($connections->lookup('Ask the team to review my project and check my inbox'))->toContain('SIR_APPLE_MAIL')
        ->and($connections->lookup('Check my calendar and inbox'))->toContain('SIR_APPLE_MAIL', 'SIR_APPLE_CALENDAR');
});

it('reports Apple account data separately and handles an unavailable integration', function () {
    putenv('SIR_APPLE_MAIL=1');
    putenv('SIR_APPLE_CALENDAR=1');
    $local = Mockery::mock(LocalAssistant::class);
    $local->shouldReceive('supportsAppleEvents')->twice()->andReturnTrue();
    $local->shouldReceive('run')->twice()->withArgs(fn ($command) => $command[0] === '/usr/bin/osascript' && $command[5] === (str_contains($command[4], 'Calendar') ? 'tomorrow' : 'today'))
        ->andReturn('["9 AM — planning <meeting>"]', null);
    $activity = [];
    $connections = new Connections($local, function ($name) use (&$activity) {
        $activity[] = $name;
    });
    expect($connections->lookup('Check my meetings tomorrow and unread email'))->toContain('1 calendar entry starting tomorrow', '&lt;meeting&gt;', 'couldn’t read Mail')
        ->and($activity)->toBe(['Calendar', 'Mail']);
});

it('wraps bounded PCM and enables local voice only with explicit configuration', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Posix executable path');
    }
    expect($this->local->canTalk())->toBeFalse();
    putenv('SIR_WHISPER_BIN='.PHP_BINARY);
    putenv('SIR_WHISPER_MODEL='.__FILE__);
    $this->local->shouldReceive('run')->once()->withArgs(fn ($args, $wav) => $args[2] === __FILE__ && str_starts_with($wav, 'RIFF')
        && substr($wav, 8, 4) === 'WAVE' && strlen($wav) === 32044)->andReturn('Hello');
    expect(app(Home::class)->render('guard'))->toContain('talk.js')->not->toContain('local-voice.js', 'ask-voice.js')
        ->and($this->local->transcribe('tiny'))->toBeNull()
        ->and($this->local->transcribe(str_repeat('a', 640002)))->toBeNull()
        ->and($this->local->transcribe(str_repeat('a', 32000)))->toBe('Hello');
});

it('uses the rolling export periods and the correct day for yesterday', function () {
    $old = getenv('SIR_DASHBOARD_EARNINGS_FILE');
    $file = tempnam(sys_get_temp_dir(), 'sir-totals');
    try {
        file_put_contents($file, json_encode(['week' => [0, 0, 0, 0, 0, 100, 200], 'previous' => array_fill(0, 7, 100), 'sample' => true]));
        putenv('SIR_DASHBOARD_EARNINGS_FILE='.$file);
        $home = app(Home::class);
        expect($home->render('guard', 'What were my earnings yesterday?'))->toContain('Sample data. Yesterday’s earnings were $1.00.')
            ->and($home->render('guard', 'Check my earnings, today'))->toContain('Today’s earnings are $2.00')
            ->and($home->render('guard', 'What are my earnings, today?'))->toContain('Today’s earnings are $2.00')
            ->and($home->render('guard', 'What are my earnings today?'))->toContain('Today’s earnings are $2.00', 'last seven days total $3.00', '$7.00 in the prior seven days');
    } finally {
        unlink($file);
        putenv($old === false ? 'SIR_DASHBOARD_EARNINGS_FILE' : 'SIR_DASHBOARD_EARNINGS_FILE='.$old);
    }
});

it('preserves multiple calendar days and narrows upcoming appointments', function () {
    putenv('SIR_APPLE_CALENDAR=1');
    $local = Mockery::mock(LocalAssistant::class);
    $local->shouldReceive('supportsAppleEvents')->times(6)->andReturnTrue();
    $local->shouldReceive('run')->times(6)->andReturnUsing(fn ($cmd) => json_encode([$cmd[5].' result']));
    $connections = new Connections($local);
    expect($connections->lookup('Check my calendar today and tomorrow'))->toContain('today result', 'tomorrow result')
        ->and($connections->lookup('Check my calendar tomorrow and my calendar today'))->toContain('today result', 'tomorrow result')
        ->and($connections->lookup('Check my calendar, tomorrow?'))->toContain('tomorrow result', 'data-calendar', 'data-connection=""')->not->toContain('today result')
        ->and($connections->lookup('When is my next meeting?'))->toContain('later today result');
});

it('requires a direct request before disclosing financial amounts and preserves open-ended chat', function () {
    $this->local->shouldReceive('answer')->twice()->andReturn(['route' => 'earnings', 'text' => '']);
    $this->local->shouldReceive('answer')->with('List three dinner ideas', null)->once()->andReturn(['route' => 'chat', 'text' => 'Pasta, soup or salad.']);
    $home = app(Home::class);
    expect($home->render('guard', 'Do not read my earnings today'))->not->toContain('@finance')
        ->and($home->render('guard', 'Draft an email about our revenue'))->not->toContain('@finance')
        ->and($home->render('guard', 'List three dinner ideas'))->toContain('Pasta, soup or salad.');
});

it('does not drop conditions or silently widen private lookups', function () {
    $local = Mockery::mock(LocalAssistant::class);
    $local->shouldNotReceive('run');
    $connections = new Connections($local);
    expect($connections->lookup('Only if I give permission, check my inbox'))->toBe('')
        ->and($connections->lookup('If I approve, check GitHub issues'))->toBe('')
        ->and($connections->lookup('Check my inbox, but only if I confirm'))->toBe('')
        ->and($connections->lookup('List my meetings this morning'))->toContain('Check my calendar today', 'Check my calendar tomorrow')
        ->and($connections->lookup('How many new emails do I have today?'))->toContain('across all dates', 'Check my unread mail')
        ->and($connections->lookup('Check my calendar tomorrow'))->toContain('SIR_APPLE_CALENDAR')
        ->and($connections->lookup('Check my unread mail'))->toContain('SIR_APPLE_MAIL');
});

it('keeps multiword searches and separates GitHub project issues from team reviews', function () {
    $this->local->shouldNotReceive('run', 'answer');
    $home = app(Home::class);
    expect($home->render('guard', 'find docker disk'))->toContain('docker-disk-usage')
        ->and($home->render('guard', 'list docker disk'))->toContain('docker-disk-usage')
        ->and($home->render('guard', 'Check my inbox, please.'))->toContain('SIR_APPLE_MAIL')
        ->and($home->render('guard', 'Show my calendar for today, please.'))->toContain('SIR_APPLE_CALENDAR')
        ->and($home->render('guard', 'What’s my next meeting?'))->toContain('SIR_APPLE_CALENDAR')
        ->and($home->render('guard', 'What time is my next meeting?'))->toContain('SIR_APPLE_CALENDAR')
        ->and($home->render('guard', 'What are my meetings tomorrow?'))->toContain('SIR_APPLE_CALENDAR')
        ->and($home->render('guard', 'What pull requests are open on GitHub?'))->toContain('SIR_GITHUB_REPO')
        ->and($home->render('guard', 'Check GitHub issues for this project'))->toContain('SIR_GITHUB_REPO')->not->toContain('data-review=');
});

it('keeps project discussion in chat and searches installed names with spoken punctuation', function () {
    $inspection = Mockery::mock(WorkflowInspection::class);
    $inspection->shouldReceive('listing')->andReturn(['workflows' => [['type' => 'yaml', 'name' => 'nightly QA'], ['type' => 'yaml', 'name' => 'hello']]]);
    app()->instance(WorkflowInspection::class, $inspection);
    $this->local->shouldReceive('answer')->times(4)->andReturn(['route' => 'chat', 'text' => 'Dear team']);
    $home = app(Home::class);
    expect($home->render('guard', 'Draft an email about the project review.'))->toContain('Dear team')->not->toContain('data-review=')
        ->and($home->render('guard', 'How can I prepare for a project review tomorrow?'))->toContain('Dear team')
        ->and($home->render('guard', 'How can I review my project?'))->not->toContain('data-review=')
        ->and($home->render('guard', 'Remind me to check my project tomorrow.'))->not->toContain('data-review=')
        ->and($home->render('guard', 'Find my workflows.'))->toContain('preview?name=hello')
        ->and($home->render('guard', 'List installed workflows.'))->toContain('preview?name=hello')
        ->and($home->render('guard', 'Find workflows for hello.'))->toContain('preview?name=hello')
        ->and($home->render('guard', 'Could you launch the nightly QA workflow?'))->toContain('preview?name=nightly%20QA', 'approve execution')
        ->and($home->render('guard', 'List nightly QA.'))->toContain('preview?name=nightly%20QA');
});

it('scopes calendar dates to their own clause in combined requests', function () {
    $this->local->shouldNotReceive('run');
    $this->local->shouldReceive('answer')->times(4)->andReturn(['route' => 'review', 'text' => '']);
    $home = app(Home::class);
    foreach (['Get the team to check my project and check my calendar tomorrow', 'Check my calendar tomorrow and please get the team to check my project', 'Review my project and check my calendar tomorrow', 'Check my calendar tomorrow and review my project'] as $request) {
        expect($home->render('guard', $request))->toContain('SIR_APPLE_CALENDAR', 'data-review=');
    }
    expect($home->render('guard', 'Will you review my project and check my inbox?'))->toContain('SIR_APPLE_MAIL', 'data-review=')
        ->and($home->render('guard', 'Tomorrow, review my project'))->not->toContain('data-review=')
        ->and($home->render('guard', 'Review my project, tomorrow'))->not->toContain('data-review=')
        ->and($home->render('guard', 'Give me a project review tomorrow'))->not->toContain('data-review=')
        ->and($home->render('guard', 'If I approve, send an email and review my project'))->not->toContain('data-review=')
        ->and($home->render('guard', 'Remind me to send an email and review my project'))->not->toContain('data-review=')
        ->and($home->render('guard', 'Review my project tomorrow'))->not->toContain('data-review=');
});

it('respects spoken negatives and explains deferrals even offline', function () {
    $this->local->shouldReceive('answer')->twice()->andReturn(['route' => 'review', 'text' => ''], ['route' => 'review', 'text' => '']);
    $this->local->shouldReceive('answer')->with('Review my project later', null)->once()->andReturn(null);
    $home = app(Home::class);
    expect($home->render('guard', 'Review my project, but not now'))->not->toContain('data-review=')
        ->and($home->render('guard', 'Don’t review my project'))->not->toContain('data-review=')
        ->and($home->render('guard', 'Review my project later'))->toContain('Project reviews run immediately.');
});

it('does not drop ambiguous clauses and explains unsupported review dates offline', function () {
    $this->local->shouldReceive('answer')->times(4)->andReturn(['route' => 'review', 'text' => ''], ['route' => 'review', 'text' => ''], null, null);
    foreach (['Review my project, actually no', 'Review my project, next Monday', 'Give me a project review later', 'Inspect my project later'] as $question) {
        expect(app(Home::class)->render('guard', $question))->toContain('Project reviews run immediately.')->not->toContain('data-review=');
    }
});

it('accepts polite review requests and distinguishes other questions about projects', function () {
    $this->local->shouldReceive('answer')->once()->with('Can you explain project management?', null)->andReturn(null);
    $home = app(Home::class);
    expect($home->render('guard', 'Review my project, please.'))->toContain('data-review=')
        ->and($home->render('guard', 'Ask your team for a project health check'))->toContain('data-review=')
        ->and($home->render('guard', 'Can you explain project management?'))->toContain('SIR_CHAT_MODEL')->not->toContain('data-review=');
});

it('shares team health requests and rejects ambiguous model-selected project orders', function () {
    $this->local->shouldReceive('answer')->twice()->andReturn(['route' => 'review', 'text' => '']);
    $home = app(Home::class);
    expect($home->render('guard', 'Could you ask your team for a project health check?'))->toContain('data-review=');
    foreach (['Could you ask your team for a project health check and check my inbox?', 'Check my inbox and could you ask your team for a project health check?', 'Ask your team for a project health check and check my inbox', 'Check my inbox and ask your team for a project health check'] as $question) {
        expect($home->render('guard', $question))->toContain('data-review=', 'SIR_APPLE_MAIL');
    }
    expect($home->render('guard', 'Review my project on Monday'))->not->toContain('data-review=')
        ->and($home->render('guard', 'No project review please'))->not->toContain('data-review=');
});

it('keeps named specialists scoped and includes the catalog only in the full briefing', function () {
    $inspection = Mockery::mock(WorkflowInspection::class);
    $inspection->shouldReceive('listing')->andReturn(['workflows' => [['type' => 'yaml', 'name' => 'nightly']]]);
    app()->instance(WorkflowInspection::class, $inspection);
    $this->local->shouldNotReceive('answer');
    $home = app(Home::class);

    expect($home->render('guard', 'Morning briefing'))->toContain('1 installed workflows', 'Review recent runs')
        ->and($home->render('guard', '@operations briefing'))->toContain('<strong data-specialist="operations"', 'Review recent runs')->not->toContain('1 installed workflows')
        ->and($home->render('guard', '@operations review my project'))->toContain('Ask Sir for a project review')->not->toContain('data-review=')
        ->and($home->render('guard', '@operations list workflows'))->toContain('Ask @catalog for workflows')
        ->and($home->render('guard', '@operations unknown'))->toContain('Try @operations attention')
        ->and($home->render('guard', 'Needs attention'))->toContain('<h2>Needs attention</h2>')
        ->and($home->render('guard', 'Show routines'))->toContain('<h2>Routines</h2>')
        ->and($home->render('guard', '@catalog find nightly'))->toContain('<strong data-specialist="catalog"', 'preview?name=nightly')
        ->and($home->render('guard', '@catalog run nightly'))->toContain('Try @catalog find')->not->toContain('Request run')
        ->and($home->render('guard', 'history'))->toContain('href="runs"');
});

it('keeps private Apple details out of widget counts on every platform', function () {
    // Exercise the report boundary without requiring an Apple account or osascript.
    $report = new ReflectionMethod(Connections::class, 'report');
    $connections = app(Connections::class);
    $mail = $report->invoke($connections, 'mail', 'unread inbox messages', ['<private>']);
    expect($mail)->toContain('data-connection="mail" data-count="1"')
        ->not->toContain('data-calendar')
        ->not->toContain('<private>')
        ->and(substr_count($mail, '&lt;private&gt;'))->toBe(1)
        ->and($mail)->toMatch('~<details data-private>.*&lt;private&gt;.*</details>~s');
    foreach (['today', 'later today', 'tomorrow'] as $period) {
        $tile = $period === 'today' ? 'calendar' : '';
        expect($report->invoke($connections, 'calendar', 'calendar entries starting '.$period, []))
            ->toContain('data-connection="'.$tile.'" data-count="0"', 'data-calendar')
            ->not->toContain('<details');
    }
});

it('answers a missing sales export without inventing totals or delegating the request', function () {
    $old = getenv('SIR_DASHBOARD_EARNINGS_FILE');
    try {
        putenv('SIR_DASHBOARD_EARNINGS_FILE');
        $this->local->shouldNotReceive('answer');
        expect(app(Home::class)->render('guard', 'Check my sales, today'))
            ->toContain('Connect an earnings export')->not->toContain('data-finance');
    } finally {
        putenv($old === false ? 'SIR_DASHBOARD_EARNINGS_FILE' : 'SIR_DASHBOARD_EARNINGS_FILE='.$old);
    }
});

it('routes direct briefings to local workers without asking a model or integrations', function () {
    $this->local->shouldNotReceive('run', 'answer');
    expect(app(Home::class)->render('guard', 'Request summary'))->toContain('pending approvals', 'href="runs"');
    foreach (['Sir, brief me.', 'Give me a team briefing', 'What should I focus on?'] as $request) {
        expect(app(Home::class)->render('guard', $request))->toContain('data-review=', '&quot;queue&quot;')->not->toContain('data-handoff=');
    }
});

it('delegates named GitHub checks once alongside a project review and other connections', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Posix executable path');
    }
    putenv('SIR_GITHUB_BIN='.PHP_BINARY);
    putenv('SIR_GITHUB_REPO=sir-sh/cli');
    $events = [];
    app()->instance(Connections::class, new Connections($this->local, function ($name) use (&$events) {
        $events[] = $name;
    }));
    $this->local->shouldNotReceive('answer');
    $this->local->shouldReceive('run')->once()
        ->with([PHP_BINARY, 'run', 'list', '--repo', 'github.com/sir-sh/cli', '--limit', '6', '--json', 'number,workflowName,status,conclusion'], '', 12)
        ->andReturn('[{"number":7,"workflowName":"<build>","status":"completed","conclusion":"failure"},{"number":8,"workflowName":"Preview","status":"in_progress","conclusion":null}]');
    $this->local->shouldReceive('run')->once()
        ->with([PHP_BINARY, 'release', 'list', '--repo', 'github.com/sir-sh/cli', '--limit', '6', '--exclude-drafts', '--json', 'tagName,isPrerelease'], '', 12)
        ->andReturn('[{"tagName":"<v2>","isPrerelease":true}]');
    $reply = app(Home::class)->render('guard', 'Sir, ask the team to check GitHub, Actions, releases, GitHub Actions, my reminders and review my project.');
    expect($events)->toBe(['GitHub Actions', 'GitHub releases']);
    expect($reply)->toContain('1 failed in the last 2 checked', '&lt;build&gt; · failure', 'Preview · in progress',
        '&lt;v2&gt; · Pre-release', 'SIR_APPLE_REMINDERS', 'data-review=')
        ->not->toContain('<build>')->not->toContain('<v2>');
    expect(substr_count($reply, 'class="connection-report"'))->toBe(3);
    $summary = preg_replace('~<details data-private>.*?</details>~s', '', $reply);
    expect($summary)->not->toContain('&lt;build&gt;')->not->toContain('&lt;v2&gt;');
});

it('does not contact any provider when a team instruction is ambiguous, qualified or asks for writes', function () {
    putenv('SIR_GITHUB_BIN='.PHP_BINARY);
    putenv('SIR_GITHUB_REPO=sir-sh/cli');
    putenv('SIR_APPLE_REMINDERS=1');
    putenv('SIR_APPLE_CALENDAR=1');
    $this->local->shouldNotReceive('run');
    $connections = app(Connections::class);
    foreach (['Check GitHub Actions tomorrow', 'Check my calendar and GitHub releases for tomorrow',
        'Ask the team to check GitHub Actions and my reminders if I approve',
        'Check my calendar and my reminders, tomorrow', 'Check my calendar and GitHub Actions, tomorrow',
        'Check GitHub Actions and', 'Check my reminders, and', 'Check GitHub releases,',
        'Check my reminders tomorrow please', 'Check GitHub Actions tomorrow, please',
        'Check reminders about GitHub', 'Check my reminders tomorrow', 'Check releases',
        'Check my workflow runs', 'Check my PRs and workflow runs', 'Check GitHub, my calendar and releases',
        'Do not check my reminders', 'Explain GitHub Actions',
        'Check my reminders and send an email', 'Rerun GitHub Actions', 'Mark my reminders complete'] as $request) {
        $answer = $connections->lookup($request, $recognized);
        expect($recognized)->toBeFalse();
        expect($answer)->not->toContain('data-connection=');
    }
});

it('carries GitHub across consecutive subjects without confusing other accounts', function () {
    $this->local->shouldNotReceive('run');
    $connections = app(Connections::class);
    foreach (['Check my reminders please', 'Check my reminders, please'] as $request) {
        expect($connections->lookup($request))->toContain('SIR_APPLE_REMINDERS');
    }
    foreach (['Check my reminders please and review my project', 'Check my reminders please, and review my project',
        'Review my project and check my reminders, please', 'Check my reminders, please and review my project'] as $request) {
        expect(app(Home::class)->render('guard', $request))->toContain('SIR_APPLE_REMINDERS', 'data-review=');
    }
    expect(app(Home::class)->render('guard', 'Check GitHub Actions and review my project please'))
        ->toContain('SIR_GITHUB_REPO', 'data-review=');
    foreach (['Check GitHub pull requests, issues, Actions and releases' => 4,
        'Check GitHub Actions, issues and releases' => 3,
        'Check GitHub, Actions and releases' => 2,
        'Check GitHub Actions and releases' => 2,
        'Check GitHub Actions and releases please' => 2,
        'Check GitHub Actions and releases, please' => 2,
        'List GitHub issues, pull requests and workflow runs' => 3] as $request => $count) {
        expect(substr_count($connections->lookup($request), 'SIR_GITHUB_REPO'))->toBe($count);
    }
});

it('keeps independent checks available when another connection is malformed or unreachable', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Posix executable path');
    }
    putenv('SIR_GITHUB_BIN='.PHP_BINARY);
    putenv('SIR_GITHUB_REPO=sir-sh/cli');
    $this->local->shouldReceive('run')->times(6)->andReturn('[{"number":false}]', '[]', '[{"tagName":[]}]', '[null]', '{}',
        '[{"number":9,"workflowName":"Check","status":"completed","conclusion":null}]');
    $connections = app(Connections::class);
    expect($connections->lookup('Check GitHub workflow runs and releases'))->toContain('Unavailable', 'no published releases')
        ->and($connections->lookup('List recent GitHub releases'))->toContain('Unavailable')
        ->and($connections->lookup('Check GitHub issues'))->toContain('Unavailable')
        ->and($connections->lookup('Check GitHub Actions'))->toContain('Unavailable')
        ->and($connections->lookup('Check GitHub Actions'))->toContain('Unavailable')->not->toContain('No failures');
});

it('uses an opt-in fixed read-only Reminders script and keeps titles private', function () {
    expect((new LocalAssistant)->supportsAppleEvents())->toBe(PHP_OS_FAMILY === 'Darwin' && is_executable('/usr/bin/osascript'));
    $this->local->shouldReceive('supportsAppleEvents')->times(3)->andReturn(false, true, true);
    $activity = [];
    $connections = new Connections($this->local, function ($name) use (&$activity) {
        $activity[] = $name;
    });
    expect($connections->lookup('Check my reminders'))->toContain('SIR_APPLE_REMINDERS=1');
    putenv('SIR_APPLE_REMINDERS=1');
    expect($connections->lookup('Check my reminders'))->toContain('on a Mac');
    $this->local->shouldReceive('run')->twice()->withArgs(fn ($args) => array_slice($args, 0, 4) === ['/usr/bin/osascript', '-l', 'JavaScript', '-e']
        && str_contains($args[4], "Application('Reminders').reminders.whose({completed:false})")
        && str_contains($args[4], 'slice(0,6)'))->andReturn('["<private>"]', '[null]');
    expect($connections->lookup('Ask the team to check my Apple reminders'))->toContain('1 incomplete reminder')
        ->toMatch('~<details data-private>.*&lt;private&gt;.*</details>~s')
        ->and($connections->lookup('List incomplete reminders'))->toContain('couldn’t read Reminders');
    expect($activity)->toBe(['Reminders', 'Reminders']);
});

it('separates reusable check IDs from widget support without broadening the calendar scope', function () {
    $report = new ReflectionMethod(Connections::class, 'report');
    foreach ([
        ['actions', 'recent workflow runs', 'builds'],
        ['releases', 'published releases', 'releases'],
        ['reminders', 'incomplete reminders', 'reminders'],
        ['calendar', 'calendar entries starting tomorrow', 'tomorrow'],
        ['calendar', 'calendar entries starting later today', ''],
    ] as [$agent, $label, $check]) {
        expect($report->invoke(app(Connections::class), $agent, $label, []))
            ->toContain('data-connection=""', 'data-check="'.$check.'"');
    }
});

it('isolates ordinary non-batched helpers and rejects failed or oversized output', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('POSIX helper working directory');
    }
    putenv('SIR_GITHUB_REPO=example/test');
    $assistant = new LocalAssistant;
    $probe = 'if (getenv("SIR_GITHUB_REPO") !== false || getcwd() !== "/") exit(1); echo trim(stream_get_contents(STDIN));';
    expect($assistant->run([PHP_BINARY, '-n', '-r', $probe], ' hello '))->toBe('hello')
        ->and($assistant->run([PHP_BINARY, '-n', '-r', 'echo "partial"; exit(1);']))->toBeNull()
        ->and($assistant->run([PHP_BINARY, '-n', '-r', 'echo str_repeat("x", 32769);']))->toBeNull();
});
