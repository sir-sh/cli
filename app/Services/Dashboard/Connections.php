<?php

declare(strict_types=1);

namespace App\Services\Dashboard;

use Closure;

final class Connections
{
    public function __construct(private LocalAssistant $local, private ?Closure $activity = null) {}

    public static function projectClause(string $part): bool
    {
        $part = preg_replace('/^(?:(?:can|could|would|will) you )?(?:please )?/i', '', trim($part));
        if (preg_match('/^(?:give me |show me |do |perform |ask (?:your|the) team for )?(?:a )?project (?:health check|review)$/', strtolower(trim($part)))) {
            return true;
        }

        return (bool) preg_match('/^(?:(?:can|could|would|will) you )?(?:please )?(?:(?:ask|get) (?:the|your) team to )?(?:review|check|inspect|assess|audit|look over) (?:my |this |our |the )?project$/i', trim($part));
    }

    /** Only explicit user lookups can reach an external account. Model output never enters this method. */
    public function lookup(string $request, ?bool &$recognized = null): string
    {
        $recognized = false;
        $request = strtolower(str_replace('’', "'", rtrim(trim($request), '.?!')));
        if (preg_match('/\b(?:draft|write|explain|how to|don.t|do not|not|without|avoid|never|example|sample|hypothetical)\b/', $request)) {
            return '';
        }
        if (preg_match('/\b(?:send|post|book|cancel|reschedule|merge|close|delete|archive|publish|invite|forward|schedule (?:a|an|the)|create|move)\b/', $request)
            && preg_match('/\b(?:github|pr|pull request|calendar|meeting|appointment|inbox|e-?mail|mail)\b/', $request)) {
            return '<p>These connections are read-only. I can check open pull requests, issues, meetings and unread mail. I can also help draft a message here.</p>';
        }

        // Match the object of each request, never a keyword inside a search or a discussion.
        $request = preg_replace('/^(?:(?:can|could|would|will) you )?(?:please )?/', '', $request);
        $request = preg_replace('/,\s*please$/', '', $request);
        $request = preg_replace('/^what(?:\'s| time is| is) (my (?:next |upcoming )?(?:appointment|meeting))\b/', 'when is $1', $request);
        // Bind a spoken date separated by a pause to the preceding noun.
        $request = preg_replace('/\b(calendar|meetings?|appointments?|agenda),\s*(today|tomorrow)\b/', '$1 $2', $request);
        $verb = '/^(?:check|list|show(?: me)?|read|look (?:at|up)|give me|summari[sz]e|review|what(?:\'s| is| are) (?:on|in)|what are|what|when(?:\'s| is)|do i have|are there|how many) +/';
        $targets = [];
        $lookup = false;
        $clarify = '';
        foreach (preg_split('/\s*(?:,|\band\b)\s*/', $request) as $part) {
            if ($part === '') {
                continue;
            }
            if (self::projectClause($part)) {
                $lookup = false;

                continue;
            }
            if (preg_match('/^what(?: are)? /', $part)
                && ! preg_match('/\b(?:my|our|today|tomorrow|open|unread|new|upcoming|next|i have|are there|this morning)\b/', $part)) {
                return '';
            }
            $subject = preg_replace($verb, '', $part, 1, $matched);
            $lookup = $lookup || $matched || str_starts_with($subject, '@');
            if (! $lookup) {
                return '';
            }
            if (in_array($subject, ['today', 'tomorrow'], true) && isset($targets['calendar'])) {
                $targets['calendar'][$subject] = true;

                continue;
            }
            $dated = preg_match('/\b(?:today|tomorrow|this morning|new|upcoming|next)\b/', $part);
            $subject = preg_replace('/^(?:any |my |our |the )?(?:open |new |upcoming |next )?/', '', $subject);
            $subject = preg_replace('/(?: do i have| are there)?(?: for)?(?: today| tomorrow| this morning)?(?: please)?$/', '', $subject);
            if (preg_match('/^(?:github|git hub|pull requests?|prs?|issues?)\b/', $subject)) {
                $subject = preg_replace('/ for (?:this|the|my) project$/', '', $subject);
                $subject = preg_replace('/ (?:are|is) open( on github)?$/', '$1', $subject);
            }
            if (preg_match('/^@?(?:github|git hub)(?: (?:open )?issues?)?$/', $subject)) {
                $targets[str_contains($subject, 'issue') ? 'issue' : 'pr'] = true;
            } elseif (preg_match('/^(?:@?(?:github|git hub) )?(?:open )?(?:pull requests?|prs?)(?: on github)?$/', $subject)) {
                $targets['pr'] = true;
            } elseif (preg_match('/^issues?(?: on github)?$/', $subject) && (isset($targets['pr']) || str_contains($part, 'open issues') || str_ends_with($subject, 'on github'))) {
                $targets['issue'] = true;
            } elseif (preg_match('/^(?:@?calendar|meetings?|appointments?|agenda)$/', $subject)) {
                if (str_contains($part, 'this morning')) {
                    $clarify = 'I can check calendar entries for today or tomorrow. For a full day, ask “Check my calendar today” or “Check my calendar tomorrow”.';
                }
                $day = str_contains($part, 'tomorrow') ? 'tomorrow' : 'today';
                if ($day === 'today' && preg_match('/\b(?:next|upcoming)\b/', $part)) {
                    $day = 'later today';
                }
                $targets['calendar'][$day] = true;
            } elseif (preg_match('/^(?:unread )?(?:inbox|e-?mails?|@?mail)$/', $subject)) {
                if ($dated) {
                    $clarify = 'I can list unread inbox messages across all dates. Ask “Check my unread mail” to see them.';
                }
                $targets['mail'] = true;
            } else {
                // Require the whole request to match, including any trailing conditions.
                return '';
            }
            if ($dated && preg_match('/github|git hub|pull requests?|prs?|issues?/', $subject)) {
                $clarify = 'I can list open GitHub items across all dates. Ask “Check GitHub” to see them.';
            }
        }
        if ($clarify !== '') {
            return '<p>'.$clarify.'</p>';
        }
        $recognized = $targets !== [];
        $html = '';
        foreach ($targets as $name => $option) {
            $html .= match ($name) {
                'pr', 'issue' => $this->github($name),
                'calendar' => implode('', array_map(fn ($day) => $this->apple($name, $day), array_keys($option))),
                'mail' => $this->apple($name),
            };
        }

        return $html;
    }

    private function github(string $kind): string
    {
        $repo = getenv('SIR_GITHUB_REPO');
        $bin = getenv('SIR_GITHUB_BIN');
        if (! $repo || ! preg_match('~\A[\w.-]+/[\w.-]+\z~', $repo) || ! $bin || ! str_starts_with($bin, '/') || ! is_executable($bin)) {
            return '<p>@github · Set SIR_GITHUB_REPO and SIR_GITHUB_BIN to connect an authenticated GitHub CLI.</p>';
        }
        ($this->activity)?->__invoke('GitHub');
        $output = $this->local->run([$bin, $kind, 'list', '--repo', 'github.com/'.$repo, '--state', 'open', '--limit', '6', '--json', 'number,title'], '', 12);
        $rows = json_decode($output ?? '', true);
        if (! is_array($rows) || ! array_is_list($rows)) {
            return '<p>@github · I couldn’t reach that repository. Check GitHub CLI access on this Mac.</p>';
        }

        return $this->report('github', 'open '.($kind === 'pr' ? 'pull requests' : 'issues').' in '.$repo,
            array_map(static fn ($row) => '#'.(int) $row['number'].' '.$row['title'], $rows));
    }

    private function apple(string $agent, string $day = 'today'): string
    {
        $app = $agent === 'mail' ? 'Mail' : 'Calendar';
        if (getenv('SIR_APPLE_'.strtoupper($agent)) !== '1' || ! is_executable('/usr/bin/osascript')) {
            return '<p>@'.$agent.' · Enable SIR_APPLE_'.strtoupper($agent).'=1 on a Mac with '.$app.' set up.</p>';
        }
        $script = $agent === 'mail' ? <<<'JS'
            function run() {
                const inbox = Application('Mail').inbox;
                const unread = inbox.messages.whose({readStatus:false})();
                return JSON.stringify(unread.slice(0,6).map(m => String(m.sender()).slice(0,120) + ' — ' + String(m.subject()).slice(0,180)));
            }
            JS : <<<'JS'
            function run(args) {
                const start = new Date();
                start.setHours(0,0,0,0);
                if (args[0] === 'tomorrow') start.setDate(start.getDate()+1);
                const end = new Date(start);
                end.setDate(end.getDate()+1);
                if (args[0] === 'later today') start.setTime(Date.now());
                const entries = [];
                for (const cal of Application('Calendar').calendars()) {
                    for (const event of cal.events.whose({_and:[{startDate:{_greaterThan:new Date(start.getTime()-1000)}}, {startDate:{_lessThan:end}}]})()) {
                        const time = event.startDate();
                        const label = event.alldayEvent() ? 'All day' : time.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
                        entries.push({time, title:label + ' — ' + String(event.summary()).slice(0,180)});
                    }
                }
                return JSON.stringify(entries.sort((a,b) => a.time-b.time).slice(0,6).map(e => e.title));
            }
            JS;
        ($this->activity)?->__invoke($app);
        $output = $this->local->run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', $script, $day]);
        $rows = json_decode($output ?? '', true);
        if (! is_array($rows) || ! array_is_list($rows)) {
            return '<p>@'.$agent.' · I couldn’t read '.$app.'. Check the account and macOS Automation permission, then try again.</p>';
        }

        return $this->report($agent, $agent === 'mail' ? 'unread inbox messages' : 'calendar entries starting '.$day, $rows);
    }

    /** Keep subjects, senders and titles out of model context and automatic playback. */
    private function report(string $agent, string $label, array $rows): string
    {
        $count = count($rows);
        $text = $count === 0 ? 'I found no ' : ($count > 5 ? 'I found at least 6 ' : 'I found '.$count.' ');
        if ($count === 1) {
            $label = str_replace(['requests in', 'issues in', 'entries starting', 'messages'], ['request in', 'issue in', 'entry starting', 'message'], $label);
        }
        $tile = match ($agent) {
            'github' => str_starts_with($label, 'open issue') ? 'issues' : 'pulls',
            'calendar' => str_ends_with($label, 'starting today') ? 'calendar' : '',
            default => 'mail',
        };
        $calendar = $agent === 'calendar' ? ' data-calendar' : '';
        $result = '<p data-connection="'.$tile.'" data-count="'.$count.'"'.$calendar.'><b>@'.$agent.'</b> · '.$text.$label.'.</p>';
        if (! $count) {
            return $result;
        }
        $result .= '<details data-private><summary>Show '.min(5, $count).'</summary><ul>';
        foreach (array_slice($rows, 0, 5) as $row) {
            $result .= '<li>'.htmlspecialchars(mb_substr($row, 0, 320), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8').'</li>';
        }

        return $result.'</ul></details>';
    }
}
