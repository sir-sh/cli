<?php

namespace App\Services\Dashboard;

final class Home
{
    public function __construct(private Operations $operations, private Catalog $catalog, private AskSir $ask) {}

    public function render(string $csrf, mixed $message = null): string
    {
        $count = $message === null ? $this->operations->count() : null;
        $reply = $message === null ? '' : $this->route($message, $count);
        $badge = $count === null ? '' : ' · '.$count;

        $project = hash('sha256', getcwd() ?: '');

        return '<section class="intro" data-workspace="'.$project.'"><img src="sir.webp" alt="" width="168" height="168"><div>'
            .'<small>PERSONAL ASSISTANT &nbsp; / &nbsp; LOCAL</small><h1>How can I help?</h1>'
            .'<p>Ask for a briefing, find a workflow or check a run.</p></div></section>'
            .'<div id="thread" role="log" aria-label="Conversation"><article id="answer">'.$reply.'</article></div>'
            .'<section class="composer">'.$this->ask->form($csrf)
            .'<div class="shortcuts"><button data-prompt="Morning briefing">Morning briefing</button>'
            .'<button id="attention-status" data-prompt="What needs attention?">Needs attention'.$badge.'</button>'
            .'<button data-prompt="Review my project">Review my project</button>'
            .'<button data-prompt="List workflows">Find a workflow</button>'
            .'<button data-prompt="Show routines">Routines</button></div>'
            .'<p class="note">Messages stay on this page until you leave. Never enter secrets.</p></section>'
            .'<details><summary>Local specialists</summary><p>These are deterministic handlers. Ask one directly with its @name.</p>'
            .'<ul><li><code>@catalog find release</code> · installed workflows and registry review</li>'
            .'<li><code>@operations attention</code> · recent requests and recurring checks</li></ul></details>'
            .'<script defer src="team.js"></script><script defer src="layout.js"></script><script defer src="widgets.js"></script><script defer src="presence.js"></script><script defer src="workspace.js"></script><script defer src="home.js"></script>';
    }

    private function route(mixed $message, ?int &$count): string
    {
        if (! is_string($message) || strlen($message) > 240) {
            return '<p>Enter a message of up to 240 bytes.</p>';
        }

        $text = trim(preg_replace('/^(?:sir[, ]+)?(?:please +)?/i', '', trim($message)));
        $choice = strtolower(rtrim($text, '.?!'));
        if (str_starts_with($choice, '@catalog ')) {
            $query = trim(substr($text, 9));

            return preg_match('/^(find|list)(?:\s+(.*))?$/i', $query, $matches)
                ? $this->catalog->find($matches[2] ?? '') : '<p>Try @catalog find release or @catalog list.</p>';
        }
        $operations = str_starts_with($choice, '@operations ');
        if ($operations) {
            $choice = substr($choice, 12);
        }
        $intent = match ($choice) {
            'review my project', 'project review', 'review this project' => 'review',
            'morning briefing','briefing','how are my projects doing','give me a briefing','status','summary' => 'briefing',
            'attention','needs attention','what needs attention','what failed','failures' => 'attention',
            'routines','show routines','list routines','schedule' => 'routines',
            'list workflows','show workflows','find a workflow' => 'catalog',
            default => null,
        };

        if ($intent === 'review' && $operations) {
            return '<p>Ask Sir for a project review to involve the other specialists.</p>';
        }
        if ($intent === 'catalog') {
            return $operations ? '<p>Ask @catalog for workflows.</p>' : $this->catalog->find('');
        }
        if ($intent !== null) {
            [$report, $count] = $this->operations->report($intent);
            if ($intent === 'briefing' && ! $operations) {
                $report .= $this->catalog->summary();
            }

            return $report;
        }

        return $operations ? '<p>Try @operations attention or @operations routines.</p>' : $this->ask->reply($text);
    }
}
