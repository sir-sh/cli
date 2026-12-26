<?php

use App\Services\Approvals\PendingRuns;
use App\Services\Dashboard\AskSir;
use App\Services\Dashboard\Catalog;
use App\Services\Dashboard\VoiceSession;
use App\Services\Workflows\WorkflowInspection;

it('only offers the existing review step for an exact installed yaml workflow', function () {
    $inspection = Mockery::mock(WorkflowInspection::class);
    $inspection->shouldReceive('listing')->twice()->andReturn(['workflows' => [
        ['name' => 'release-notes', 'type' => 'yml'],
        ['name' => 'script', 'type' => 'sh'],
    ]]);
    $pending = Mockery::mock(PendingRuns::class);
    $pending->shouldNotReceive('create');
    $ask = new AskSir($inspection, $pending);

    expect($ask->render('token', 'Sir please run release-notes'))->toContain('preview?name=release-notes', 'Request run');
    expect($ask->render('token', 'run script'))->not->toContain('preview?name=');
    expect($ask->render('token', 'execute anything'))->not->toContain('preview?name=');
});

it('escapes workflow names and only asks for status in the current project', function () {
    $inspection = Mockery::mock(WorkflowInspection::class);
    $inspection->shouldReceive('listing')->once()->andReturn(['workflows' => [
        ['name' => 'docs&<script>', 'type' => 'yaml'],
    ]]);
    $id = str_repeat('f', 32);
    $pending = Mockery::mock(PendingRuns::class);
    $pending->shouldReceive('status')->once()->with($id, getcwd())->andReturn(['state' => 'running', 'outcome' => null]);
    $ask = new AskSir($inspection, $pending);

    expect($ask->render('token', 'find docs'))->toContain('docs&amp;&lt;script&gt;', 'docs%26%3Cscript%3E')->not->toContain('<script>');
    expect($ask->render('token', 'status nonreceipt'))->toContain('Enter a request ID');
    expect($ask->render('token', 'status '.$id))->toContain('is running');
});

it('routes registry and creation requests through human review', function () {
    $inspection = Mockery::mock(WorkflowInspection::class);
    $inspection->shouldReceive('listing')->once()->andReturn(['workflows' => [['name' => 'hello', 'type' => 'yaml']]]);
    $ask = new AskSir($inspection, Mockery::mock(PendingRuns::class));

    expect($ask->render('token', 'install hello'))->toContain('href="registry"', 'review the YAML')->not->toContain('registry/install');
    expect($ask->render('token', 'create hello'))->toContain('preview?name=hello', 'Draft and review the workflow YAML');
});

it('offers local voice without provider configuration', function () {
    $voice = Mockery::mock(VoiceSession::class);
    $voice->shouldReceive('available')->once()->andReturn(false);
    $ask = new AskSir(Mockery::mock(WorkflowInspection::class), Mockery::mock(PendingRuns::class), $voice);
    expect($ask->form('csrf'))->toContain('local-voice.js')->not->toContain('ask-voice.js', 'OpenAI');
});

it('rejects invalid input and missing receipts without leaking cross-project details', function () {
    $id = str_repeat('a', 32);
    $pending = Mockery::mock(PendingRuns::class);
    $pending->shouldReceive('status')->once()->with($id, getcwd())->andReturn(['error' => 'private project detail']);
    $voice = Mockery::mock(VoiceSession::class);
    $voice->shouldReceive('available')->once()->andReturn(true);
    $ask = new AskSir(Mockery::mock(WorkflowInspection::class), $pending, $voice);

    expect($ask->reply(['status']))->toContain('240 bytes')
        ->and($ask->reply(str_repeat('b', 241)))->toContain('240 bytes')
        ->and($ask->reply('status '.$id))->toContain('unavailable for this project')->not->toContain('private project detail')
        ->and($ask->reply('history'))->toContain('href="runs"')
        ->and($ask->render('csrf'))->toContain('ask-voice.js', 'OpenAI')->not->toContain('local-voice.js');
});

it('uses on-device conversation controls when the local voice service is ready', function () {
    $voice = Mockery::mock(VoiceSession::class);
    $voice->shouldNotReceive('available');
    $ask = new AskSir(Mockery::mock(WorkflowInspection::class), Mockery::mock(PendingRuns::class), $voice);

    expect($ask->form('guard', true, 1000))->toContain('Talk to Sir', 'talk.js', 'maxlength="1000"')
        ->not->toContain('ask-voice.js')
        ->not->toContain('local-voice.js')
        ->not->toContain('OpenAI');
});

it('matches installed names and distinguishes the bundled index from unknown requests', function () {
    $inspection = Mockery::mock(WorkflowInspection::class);
    $inspection->shouldReceive('listing')->andReturn(['workflows' => [['name' => 'Nightly QA', 'type' => 'yaml']]]);
    $catalog = new Catalog($inspection);

    expect($catalog->summary())->toContain('1 installed workflows')
        ->and($catalog->hasMatch('nightly qa'))->toBeTrue()
        ->and($catalog->hasMatch('release-notes'))->toBeTrue()
        ->and($catalog->hasMatch('definitely-missing-workflow'))->toBeFalse();
});

it('resolves a unique spoken workflow name but rejects collisions and executable scripts', function () {
    $inspection = Mockery::mock(WorkflowInspection::class);
    $inspection->shouldReceive('listing')->andReturn(['workflows' => [
        ['name' => 'Nightly-QA', 'type' => 'yml'],
        ['name' => 'export_daily', 'type' => 'yaml'],
        ['name' => 'export-daily', 'type' => 'yaml'],
        ['name' => 'clean', 'type' => 'sh'],
    ]]);
    $catalog = new Catalog($inspection);
    expect($catalog->spokenName('nightly qa'))->toBe('Nightly-QA')
        ->and($catalog->spokenName('export daily'))->toBeNull()
        ->and($catalog->spokenName('clean'))->toBeNull()
        ->and($catalog->spokenName('nightly'))->toBeNull();
});
