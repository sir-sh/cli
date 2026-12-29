<?php

namespace App\Services\Dashboard;

use App\Services\Pieces\LocalAgents;
use App\Services\Pieces\Piece;

final class Home
{
    public function __construct(private Operations $operations, private Catalog $catalog, private AskSir $ask, private LocalAssistant $local, private Connections $connections, private LocalAgents $agents) {}

    public function render(string $csrf, mixed $message = null, mixed $history = null): string
    {
        $pieces = Piece::installed();
        $presets = [];
        $buttons = '';
        foreach ($pieces as $piece) {
            if ($piece['kind'] === 'widget') {
                $presets[] = $piece;
            } else {
                $buttons .= '<button data-agent="'.$piece['id'].'" title="Ask '.$piece['provider'].' · '.$piece['focus'].'">@'.$piece['id'].'</button>';
            }
        }
        $count = $message === null ? $this->operations->count() : null;
        $reply = $message === null ? '' : $this->route($message, $count, $history, $pieces);
        $badge = $count === null ? '' : ' · '.$count;

        $project = hash('sha256', getcwd() ?: '');

        return '<section class="intro" data-workspace="'.$project.'" data-presets="'.htmlspecialchars(json_encode($presets), ENT_QUOTES, 'UTF-8').'" ><img src="sir.webp" alt="" width="168" height="168"><div>'
            .'<small>PERSONAL ASSISTANT &nbsp; / &nbsp; LOCAL</small><h1>How can I help?</h1>'
            .'<p>Ask for a briefing, find a workflow or check a run.</p></div></section>'
            .'<div id="thread" role="log" aria-label="Conversation"><article id="answer">'.$reply.'</article></div>'
            .'<section class="composer">'.$this->ask->form($csrf, $this->local->canTalk(), 1000)
            .'<div class="shortcuts"><button data-prompt="Morning briefing">Morning briefing</button>'
            .'<button data-prompt="Prepare my product launch for tomorrow">Launch plan</button>'
            .'<button data-prompt="My checklists">My checklists</button>'
            .'<button id="attention-status" data-prompt="What needs attention?">Needs attention'.$badge.'</button>'
            .'<button data-prompt="Review my project">Review my project</button>'
            .'<button data-prompt="List workflows">Find a workflow</button>'
            .'<button data-prompt="Show routines">Routines</button>'
            .'<button data-prompt="Check GitHub pull requests">Pull requests</button>'
            .'<button data-prompt="Check GitHub Actions and releases">Builds and releases</button>'
            .'<button data-prompt="Check my calendar today">Calendar</button>'
            .'<button data-prompt="What needs me?">Assignments</button>'
            .'<button data-prompt="Check my inbox">Unread mail</button>'
            .'<button data-prompt="Check my reminders">Reminders</button>'
            .'<button data-prompt="Draft an email" data-compose>Draft email</button>'
            .'<button data-prompt="Schedule a meeting" data-compose>Add event</button>'
            .'<button data-prompt="Create a GitHub issue" data-compose>New issue</button>'.$buttons.'</div>'
            .'<p class="note">Agent handoffs require confirmation and can use cloud models. Never enter secrets.</p></section>'
            .'<details><summary>Local specialists</summary><p>These are deterministic handlers. Ask one directly with its @name.</p>'
            .'<ul><li data-specialist="catalog"><code>@catalog find release</code> · installed workflows and registry review</li>'
            .'<li data-specialist="operations"><code>@operations attention</code> · recent requests and recurring checks</li>'
            .'<li>Read-only connections · @github issues, @calendar tomorrow, @mail</li></ul></details>'
            .'<script defer src="team.js"></script><script defer src="layout.js"></script><script defer src="widgets.js"></script><script defer src="presence.js"></script><script defer src="assignments.js"></script><script defer src="workspace.js"></script><script defer src="attachments.js"></script><script defer src="image-preview.js"></script><script defer src="plans.js"></script><script defer src="session.js"></script><script defer src="actions.js"></script><script defer src="timeline.js"></script><script defer src="parallel.js"></script><script defer src="home.js"></script>';
    }

    private function route(mixed $message, ?int &$count, mixed $history, array $pieces): string
    {
        if (! is_string($message) || strlen($message) > 1000) {
            return '<p data-no-history>Enter a message of up to 1000 bytes.</p>';
        }

        $text = trim(preg_replace('/^(?:sir[, ]+)?(?:please +)?/i', '', trim($message)));
        $choice = preg_replace('/,\s*please$/', '', strtolower(rtrim($text, '.?!')));
        if (str_starts_with($choice, '@catalog ')) {
            $query = trim(substr($text, 9));

            $report = preg_match('/^(find|list)(?:\s+(.*))?$/i', $query, $matches)
                ? $this->catalog->find($matches[2] ?? '') : '<p>Try @catalog find release or @catalog list.</p>';

            return '<strong data-specialist="catalog" data-private>@catalog</strong>'.$report;
        }
        // Match a whole spoken name, never a partial task or a condition.
        if (preg_match('/^(?:(?:can|could|would) you (?:please )?)?(?:run|start|launch) (?:my |the )?([\w.-]+(?: [\w.-]+)*?)(?: workflow)?$/i', $choice, $spoken)) {
            $name = $this->catalog->spokenName($spoken[1]);
            if ($name !== null) {
                return $this->ask->reply('run '.$name);
            }
        }
        if (in_array($choice, ['brief me', 'team briefing', 'give me a team briefing', 'what should i focus on', 'brief me on this project'], true)) {
            [$report, $count] = $this->operations->report('team');

            return $report;
        }
        $shortcut = rtrim($text, '.?!');
        if (preg_match('/^(create|draft)\s+[\w.-]+$/i', $shortcut)) {
            return $this->ask->reply($shortcut);
        }
        if (($editor = ActionApproval::editor($text)) !== null) {
            return $editor;
        }
        if (! str_starts_with($choice, '@operations ') && ($proposal = $this->agents->proposal($text, $pieces)) !== null) {
            return $proposal;
        }
        $operations = str_starts_with($choice, '@operations ');
        if ($operations) {
            $choice = substr($choice, 12);
        }
        $intent = match ($choice) {
            'review my project', 'project review', 'review this project' => 'review',
            'morning briefing','briefing','how are my projects doing','give me a briefing','status','summary' => 'briefing',
            'attention','needs attention','what needs attention','what failed','failures' => 'attention',
            'request summary' => 'requests',
            'routines','show routines','list routines','schedule' => 'routines',
            'list workflows','show workflows','find a workflow' => 'catalog',
            default => null,
        };

        $author = $operations ? '<strong data-specialist="operations" data-private>@operations</strong>' : '';
        if ($intent === 'review' && $operations) {
            return $author.'<p>Ask Sir for a project review to involve the other specialists.</p>';
        }
        if ($intent === 'catalog') {
            return $operations ? $author.'<p>Ask @catalog for workflows.</p>' : $this->catalog->find('');
        }
        if ($intent !== null) {
            [$report, $count] = $this->operations->report($intent);
            if ($intent === 'briefing' && ! $operations) {
                $report .= $this->catalog->summary();
            }

            return $author.$report;
        }

        if ($operations) {
            return $author.'<p>Try @operations attention or @operations routines.</p>';
        }
        if (preg_match('/^(?:(?:can|could|would) you (?:please )?)?(?:ask (?:the|your) team to )?run (?:the )?([\w.-]+?)(?: workflow)?[.!?]*$/i', $text, $match)) {
            return $this->ask->reply('run '.$match[1]);
        }
        if (preg_match('/^find\b(?! (?:my |installed )?workflows?\b)/i', $text)) {
            return $this->ask->reply(rtrim($text, '.?!'));
        }
        if (preg_match('/^(run|status|history|install|download)\b/i', $text)) {
            return $this->ask->reply($text);
        }

        $external = $this->connections->lookup($text, $recognized);
        $review = false;
        $parts = preg_split('/\s*(?:,|\band\b)\s*/', $choice);
        foreach ($parts as $part) {
            $review = $review || Connections::projectClause($part);
        }
        // Only a completed connection lookup validates the other clauses.
        // Never discard a possible correction or condition on a review.
        $combined = count($parts) > 1;
        if ($combined && ! $recognized) {
            $review = false;
        }
        if ($external !== '' || $review) {
            return $external.($review ? $this->operations->report('review')[0] : '');
        }
        if (preg_match('/^(?:find|list) (?:my |installed )?workflows?(?: (?:for |matching )?(.+))?$/i', $choice, $match)) {
            return $this->catalog->find(rtrim($match[1] ?? '', '.?!'));
        }
        if (preg_match('/^list(?:\s+[\w.-]+)?$/i', $choice)
            || (str_starts_with($choice, 'list ') && $this->catalog->hasMatch(substr($choice, 5)))) {
            return $this->ask->reply(rtrim($text, '.?!'));
        }
        // Financial amounts can be spoken aloud. Only a direct request may disclose them.
        $finance = str_replace('’', "'", $choice);
        $finance = preg_replace('/^(?:(?:can|could|would) you )?(?:please )?/', '', $finance);
        $finance = preg_replace('/,? (?:today|yesterday|this week|in the last seven days|for the last seven days)$/', '', $finance);
        if (preg_match('/^(?:check|show(?: me)?|read|compare|give me|tell me|what (?:is|was|are|were)|what\'s) (?:my |our |the )?(?:(?:today|yesterday|this week)\'s |daily |weekly )?(?:stripe )?(?:earnings|revenue|sales)$/', $finance)
            || preg_match('/^how much (?:did (?:i|we) (?:earn|make)|(?:have i|have we) (?:earned|made))$/', $finance)) {
            return $this->earnings($choice);
        }

        // Generated text cannot invoke commands, integrations or arbitrary workflows.
        $reply = $this->local->answer($text, $history);
        $projectMention = preg_match('/\bproject\b/i', $text) && preg_match('/\b(?:review|inspect|check|assess|audit|look over)\b/i', $text);
        $holdReview = $combined || $projectMention || preg_match('/\b(?:don.t|not|without|avoid|never|draft|write|explain|remind|later|if|unless|schedule|wait|stop|cancel|before|after|until|instead|next|tomorrow)\b/i', str_replace('’', "'", $text));
        if (($holdReview && ($reply['route'] ?? null) === 'review') || ($reply === null && $projectMention)) {
            return '<p>Project reviews run immediately. Ask “Review my project” when you’re ready.</p>';
        }
        if ($reply === null) {
            return $this->offline();
        }
        if (preg_match('/^(?:(?:can|could|would) you )?(?:draft|write|explain|remind|how can i|how do i)\b/i', $text) && ($reply['route'] ?? null) !== 'chat') {
            return '<p>Could you rephrase that with the details you want me to include?</p>';
        }

        // The small model may echo a specialist label from the transcript.
        // Only a dispatched handler should appear to be reporting a result.
        $answer = preg_replace('/^@[\w-]+\s*·\s*/u', '', trim($reply['text'] ?? ''));

        return match ($reply['route'] ?? null) {
            'review', 'routines' => $this->operations->report($reply['route'])[0],
            'catalog' => $this->catalog->find(''),
            'earnings' => '<p>To check the local export, ask “What are my earnings today?”</p>',
            'chat' => $answer !== '' ? '<p>'.nl2br(htmlspecialchars($answer, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')).'</p>' : $this->offline(),
            default => $this->offline(),
        };
    }

    private function offline(): string
    {
        return '<p>I couldn’t get a reply from the local model. Check SIR_CHAT_MODEL or try “Review my project”.</p>';
    }

    private function earnings(string $choice): string
    {
        $data = DashboardWidgets::earnings(getenv('SIR_DASHBOARD_EARNINGS_FILE'));
        if (! $data) {
            return '<p>@finance · Connect an earnings export to see recent results.</p>';
        }
        $usd = static fn ($value) => '$'.number_format($value / 100, 2);

        $intro = '<p data-finance>@finance · '.($data['sample'] ? 'Sample data. ' : '');
        if (str_contains($choice, 'yesterday')) {
            return $intro.'Yesterday’s earnings were '.$usd($data['week'][5]).'.</p>';
        }

        return $intro.'Today’s earnings are '.$usd($data['week'][6])
            .'. The last seven days total '.$usd(array_sum($data['week'])).', compared with '.$usd(array_sum($data['previous'])).' in the prior seven days.</p>';
    }
}
