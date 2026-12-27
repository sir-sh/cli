<?php

declare(strict_types=1);

namespace App\Services\Dashboard;

use Closure;

final class Connections
{
    public function __construct(private LocalAssistant $local, private ?Closure $activity = null) {}

    public static function projectClause(string $part): bool
    {
        $part = preg_replace('/,?\s+please$/i', '', trim($part));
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
        if (preg_match('/\b(?:send|post|book|cancel|reschedule|merge|close|delete|archive|publish|invite|forward|complete|mark|rerun|retry|schedule (?:a|an|the)|create|move)\b/', $request)
            && preg_match('/\b(?:github|pr|pull request|calendar|meeting|appointment|inbox|e-?mail|mail|reminders?)\b/', $request)) {
            return '<p>These connections are read-only. I can check open pull requests, issues, Actions runs, releases, meetings, unread mail and reminders. I can also help draft a message here.</p>';
        }

        // Match the object of each request, never a keyword inside a search or a discussion.
        $request = preg_replace('/^(?:(?:can|could|would|will) you )?(?:please )?/', '', $request);
        $request = preg_replace('/(?:,\s*|\s+)please(?=\s*(?:,|\band\b|$))/', '', $request);
        $request = preg_replace('/^what(?:\'s| time is| is) (my (?:next |upcoming )?(?:appointment|meeting))\b/', 'when is $1', $request);
        if (preg_match('/(?:\band|,)\s*$/', $request)) {
            return '';
        }
        // A pause between the provider and its object must not imply a separate PR lookup.
        $request = preg_replace('/\b(github|git hub),\s*(?=(?:actions|workflow runs|releases|issues?|prs?|pull requests?)\b)/', '$1 ', $request);
        // Bind a spoken date separated by a pause to the preceding noun.
        $request = preg_replace('/\b(calendar|meetings?|appointments?|agenda),\s*(today|tomorrow)\b/', '$1 $2', $request);
        $verb = '/^(?:check|list|show(?: me)?|read|look (?:at|up)|give me|summari[sz]e|review|what(?:\'s| is| are) (?:on|in)|what are|what|when(?:\'s| is)|do i have|are there|how many) +/';
        $request = preg_replace('/^(?:ask|get) (?:the|your) team to (?=check |list |review |look up |read |summari[sz]e )/', '', $request);
        $targets = [];
        $lookup = false;
        $github = false;
        $calendar = false;
        $clarify = '';
        foreach (preg_split('/\s*(?:,|\band\b)\s*/', $request) as $part) {
            if ($part === '') {
                continue;
            }
            $continuedCalendar = $calendar;
            $calendar = false;
            $continuedGitHub = $github;
            $github = false;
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
            if (in_array($subject, ['today', 'tomorrow'], true) && $continuedCalendar) {
                $calendar = true;
                $targets['calendar'][$subject] = true;

                continue;
            }
            // New accounts and reports accept only complete, explicit subjects.
            // Do this before removing date and scope qualifiers for legacy lookups.
            if (preg_match('/^(?:my |the )?(?:apple )?(?:incomplete |open )?reminders$/', $subject)) {
                $targets['reminders'] = true;

                continue;
            }
            if (preg_match('/^(?:my |our |the )?(?:(?:recent|latest) )?(?:(@?github|git hub) )?(actions(?: runs)?|workflow runs|releases)$/', $subject, $source)) {
                if ($source[1] === '' && ! $continuedGitHub) {
                    return '';
                }
                $github = true;
                $targets[$source[2] === 'releases' ? 'release' : 'run'] = true;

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
            } elseif (preg_match('/^issues?(?: on github)?$/', $subject) && ($continuedGitHub || isset($targets['pr']) || str_contains($part, 'open issues') || str_ends_with($subject, 'on github'))) {
                $targets['issue'] = true;
            } elseif (preg_match('/^(?:@?calendar|meetings?|appointments?|agenda)$/', $subject)) {
                if (str_contains($part, 'this morning')) {
                    $clarify = 'I can check calendar entries for today or tomorrow. For a full day, ask “Check my calendar today” or “Check my calendar tomorrow”.';
                }
                $day = str_contains($part, 'tomorrow') ? 'tomorrow' : 'today';
                if ($day === 'today' && preg_match('/\b(?:next|upcoming)\b/', $part)) {
                    $day = 'later today';
                }
                $calendar = true;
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
            $github = (bool) preg_match('/github|git hub/', $subject)
                || ($continuedGitHub && preg_match('/^(?:pull requests?|prs?|issues?)$/', $subject));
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
            if ($name === 'calendar') {
                foreach (array_keys($option) as $day) {
                    $html .= $this->card('Calendar · '.$day, $this->apple($name, $day));
                }

                continue;
            }
            $label = match ($name) {
                'pr' => 'Pull requests',
                'issue' => 'Issues',
                'run' => 'GitHub Actions',
                'release' => 'GitHub releases',
                'mail' => 'Mail',
                'reminders' => 'Reminders',
            };
            $html .= $this->card($label, match ($name) {
                'mail', 'reminders' => $this->apple($name),
                default => $this->github($name),
            });
        }

        return $html;
    }

    private function card(string $label, string $report): string
    {
        $state = str_contains($report, 'data-connection=') ? 'Checked' : 'Unavailable';

        return '<section class="connection-report"><h3 data-private>'.$label.'<span>'.$state.'</span></h3>'.$report.'</section>';
    }

    private function github(string $kind): string
    {
        $repo = getenv('SIR_GITHUB_REPO');
        $bin = getenv('SIR_GITHUB_BIN');
        if (! $repo || ! preg_match('~\A[\w.-]+/[\w.-]+\z~', $repo) || ! $bin || ! str_starts_with($bin, '/') || ! is_executable($bin)) {
            return '<p>@github · Set SIR_GITHUB_REPO and SIR_GITHUB_BIN to connect an authenticated GitHub CLI.</p>';
        }
        $args = match ($kind) {
            'run' => ['--limit', '6', '--json', 'number,workflowName,status,conclusion'],
            'release' => ['--limit', '6', '--exclude-drafts', '--json', 'tagName,isPrerelease'],
            default => ['--state', 'open', '--limit', '6', '--json', 'number,title'],
        };
        ($this->activity)?->__invoke(match ($kind) {
            'run' => 'GitHub Actions',
            'release' => 'GitHub releases',
            default => 'GitHub',
        });
        $output = $this->local->run([$bin, $kind, 'list', '--repo', 'github.com/'.$repo, ...$args], '', 12);
        $rows = str_starts_with(ltrim($output ?? ''), '[') ? json_decode($output, true) : null;
        $error = '<p>@github · I couldn’t reach that repository. Check GitHub CLI access on this Mac.</p>';
        if (! is_array($rows) || ! array_is_list($rows) || count($rows) > 6) {
            return $error;
        }

        $lines = [];
        $failures = 0;
        foreach ($rows as $row) {
            if ($kind === 'release') {
                if (! is_string($row['tagName'] ?? null) || ! is_bool($row['isPrerelease'] ?? null)) {
                    return $error;
                }
                $lines[] = $row['tagName'].($row['isPrerelease'] ? ' · Pre-release' : '');
            } elseif ($kind === 'run') {
                if (! is_string($row['workflowName'] ?? null) || ! is_int($row['number'] ?? null)
                    || ! is_string($row['status'] ?? null) || ! is_string($row['conclusion'] ?? '')) {
                    return $error;
                }
                if ($row['status'] === '' || ($row['status'] === 'completed' && empty($row['conclusion']))) {
                    return $error;
                }
                $state = ($row['conclusion'] ?? '') ?: $row['status'];
                $failures += (int) in_array($state, ['failure', 'timed_out', 'startup_failure'], true);
                $lines[] = '#'.$row['number'].' '.$row['workflowName'].' · '.str_replace('_', ' ', $state);
            } else {
                if (! is_int($row['number'] ?? null) || ! is_string($row['title'] ?? null)) {
                    return $error;
                }
                $lines[] = '#'.$row['number'].' '.$row['title'];
            }
        }
        if ($kind === 'run') {
            return $this->report('actions', 'recent workflow runs', $lines, $failures);
        }
        if ($kind === 'release') {
            return $this->report('releases', 'published releases', $lines);
        }

        return $this->report('github', 'open '.($kind === 'pr' ? 'pull requests' : 'issues').' in '.$repo, $lines);
    }

    private function apple(string $agent, string $day = 'today'): string
    {
        $app = ucfirst($agent);
        if (getenv('SIR_APPLE_'.strtoupper($agent)) !== '1' || ! $this->local->supportsAppleEvents()) {
            return '<p>'.$app.' · Enable SIR_APPLE_'.strtoupper($agent).'=1 on a Mac with '.$app.' set up.</p>';
        }
        $script = match ($agent) {
            'reminders' => <<<'JS'
            function run() {
                const open = Application('Reminders').reminders.whose({completed:false})();
                return JSON.stringify(open.slice(0,6).map(r => String(r.name()).slice(0,180)));
            }
            JS,
            'mail' => <<<'JS'
            function run() {
                const inbox = Application('Mail').inbox;
                const unread = inbox.messages.whose({readStatus:false})();
                return JSON.stringify(unread.slice(0,6).map(m => String(m.sender()).slice(0,120) + ' — ' + String(m.subject()).slice(0,180)));
            }
            JS,
            'calendar' => <<<'JS'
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
            JS,
        };
        ($this->activity)?->__invoke($app);
        $output = $this->local->run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', $script, $day]);
        $rows = str_starts_with(ltrim($output ?? ''), '[') ? json_decode($output, true) : null;
        if (! is_array($rows) || ! array_is_list($rows) || count($rows) > 6 || array_filter($rows, fn ($row) => ! is_string($row))) {
            return '<p>'.$app.' · I couldn’t read '.$app.'. Check the account and macOS Automation permission, then try again.</p>';
        }

        return $this->report($agent, match ($agent) {
            'mail' => 'unread inbox messages',
            'reminders' => 'incomplete reminders',
            'calendar' => 'calendar entries starting '.$day,
        }, $rows);
    }

    /** Keep subjects, senders and titles out of model context and automatic playback. */
    private function report(string $agent, string $label, array $rows, int $failures = 0): string
    {
        $count = count($rows);
        $text = $count === 0 ? 'I found no ' : ($count > 5 ? 'I found at least 6 ' : 'I found '.$count.' ');
        if ($count === 1) {
            $label = match ($agent) {
                'github' => str_replace(['requests in', 'issues in'], ['request in', 'issue in'], $label),
                'calendar' => str_replace('entries starting', 'entry starting', $label),
                default => rtrim($label, 's'),
            };
        }
        $tile = match ($agent) {
            'github' => str_starts_with($label, 'open issue') ? 'issues' : 'pulls',
            'calendar' => str_ends_with($label, 'starting today') ? 'calendar' : '',
            'mail' => 'mail',
            default => '',
        };
        $check = match ($agent) {
            'actions' => 'builds',
            'releases', 'reminders' => $agent,
            'calendar' => str_ends_with($label, 'starting tomorrow') ? 'tomorrow' : $tile,
            default => $tile,
        };
        $calendar = $agent === 'calendar' ? ' data-calendar' : '';
        $owner = match ($agent) {
            'actions', 'releases' => '@github',
            'reminders' => 'Apple Reminders',
            default => '@'.$agent,
        };
        $result = '<p data-connection="'.$tile.'" data-count="'.$count.'" data-check="'.$check.'"'.$calendar.'><b>'.$owner.'</b> · '.$text.$label.'.</p>';
        if ($agent === 'actions' && $count) {
            $result .= '<p class="run-outcome">'.($failures ? $failures.' failed' : 'No failures').' in the last '.$count.' checked.</p>';
        }
        if (! $count) {
            return $result;
        }
        $limit = $agent === 'actions' ? 6 : 5;
        $result .= '<details data-private><summary>Show '.min($limit, $count).'</summary><ul>';
        foreach (array_slice($rows, 0, $limit) as $row) {
            $result .= '<li>'.htmlspecialchars(mb_substr($row, 0, 320), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8').'</li>';
        }

        return $result.'</ul></details>';
    }
}
