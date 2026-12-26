<?php

declare(strict_types=1);

namespace App\Services\Dashboard;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;
use PDO;

final class ActionApproval
{
    public function __construct(private LocalAssistant $local) {}

    /** A direct request can open an editor. It cannot grant approval. */
    public static function editor(string $text): ?string
    {
        $text = preg_replace('/^(?:(?:can|could|would|will) you )?(?:please )?(?:ask (?:the|your) team to )?/i', '', $text);
        if (preg_match('/^(?:create|open|file) (?:a |an )?git ?hub issue\b(.*)$/is', $text, $match)) {
            $kind = 'issue';
            $label = 'GitHub issue';
        } elseif (preg_match('/^(?:schedule|book|create|add) (?:a |an )?(?:meeting|calendar event)\b(.*)$/is', $text, $match)) {
            $kind = 'event';
            $label = 'Calendar event';
        } elseif (preg_match('/^(?:draft|compose|write) (?:a |an )?e-?mail((?: to .*)?|[.!?])$/is', $text, $match)) {
            $kind = 'mail';
            $label = 'Email draft';
        } else {
            return null;
        }
        $seed = htmlspecialchars(trim($match[1]), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');

        return '<section class="action-card" data-action="'.$kind.'" data-seed="'.$seed.'"><h3>'.$label.'</h3>'
            .'<p>Review the details before approving. Nothing has been sent.</p></section>';
    }

    /** The temporary database holds only digests, never message or event contents. */
    public function handle(array $form): array
    {
        $stage = $form['stage'] ?? null;
        if ($stage === 'review') {
            $data = $this->validate($form);
            $target = $this->target($data['kind']);
            $ticket = base64_encode(json_encode([bin2hex(random_bytes(16)), $data, $target], JSON_THROW_ON_ERROR));
            $db = $this->ledger();
            $db->exec('DELETE FROM approvals WHERE expires <= '.time());
            $db->prepare('INSERT INTO approvals VALUES (?, ?)')->execute([hash('sha256', $ticket), time() + 300]);

            return ['ticket' => $ticket, 'details' => $this->details($data, $target['name'])];
        }
        $ticket = $form['ticket'] ?? null;
        if (! in_array($stage, ['cancel', 'approve'], true) || ! is_string($ticket) || strlen($ticket) > 40000) {
            throw new InvalidArgumentException('Invalid action. Review the details again.');
        }
        // Consume before contacting a provider. Never automatically retry uncertain writes.
        $claim = $this->ledger()->prepare('DELETE FROM approvals WHERE digest = ? AND expires > ?');
        $claim->execute([hash('sha256', $ticket), time()]);
        if ($claim->rowCount() !== 1) {
            throw new InvalidArgumentException('This approval expired or was already used. Check the destination before starting again.');
        }
        if ($stage === 'cancel') {
            return ['message' => 'Cancelled. Nothing was sent.'];
        }
        [, $data, $target] = json_decode(base64_decode($ticket, true), true, flags: JSON_THROW_ON_ERROR);
        if ($target !== $this->target($data['kind']) || ($data['start'] ?? PHP_INT_MAX) <= time()) {
            throw new InvalidArgumentException('The destination changed or the event time passed. Review again.');
        }

        return $this->perform($data, $target);
    }

    private function ledger(): PDO
    {
        $file = getenv('SIR_ACTION_LEDGER');
        if (! $file || ! is_file($file) || is_link($file) || ! in_array('sqlite', PDO::getAvailableDrivers(), true)) {
            throw new InvalidArgumentException('Start a fresh dashboard with PDO SQLite to approve actions.');
        }
        $db = new PDO('sqlite:'.$file);
        $db->exec('CREATE TABLE IF NOT EXISTS approvals (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)');

        return $db;
    }

    private function target(string $kind): array
    {
        if ($kind === 'issue') {
            $repo = getenv('SIR_GITHUB_REPO');
            $bin = getenv('SIR_GITHUB_BIN');
            if (getenv('SIR_GITHUB_CREATE_ISSUES') !== '1' || ! $repo || ! preg_match('~\A[a-zA-Z0-9][\w-]*/(?!\.{1,2}\z)[\w.-]+\z~', $repo)
                || ! $bin || ! str_starts_with($bin, '/') || ! is_file($bin) || ! is_executable($bin)) {
                throw new InvalidArgumentException('Set SIR_GITHUB_CREATE_ISSUES=1, SIR_GITHUB_REPO and SIR_GITHUB_BIN before starting Sir.');
            }

            return ['name' => $repo, 'bin' => $bin];
        }
        if ($kind === 'mail') {
            if (getenv('SIR_APPLE_MAIL_DRAFTS') !== '1' || ! $this->local->supportsAppleEvents()) {
                throw new InvalidArgumentException('Set SIR_APPLE_MAIL_DRAFTS=1 before starting Sir on a Mac with Mail.');
            }

            return ['name' => 'Apple Mail · unsent draft'];
        }
        $name = getenv('SIR_APPLE_CALENDAR_NAME');
        if (getenv('SIR_APPLE_CALENDAR_WRITE') !== '1' || ! $name || ! $this->local->supportsAppleEvents()) {
            throw new InvalidArgumentException('Set SIR_APPLE_CALENDAR_WRITE=1 and SIR_APPLE_CALENDAR_NAME on a Mac with Calendar.');
        }

        return ['name' => $name];
    }

    private function field(array $form, string $key, int $max, bool $optional = false): string
    {
        $raw = $form[$key] ?? '';
        if (! is_string($raw) || strlen($raw) > $max || ! mb_check_encoding($raw, 'UTF-8')
            || preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\x{202a}-\x{202e}\x{2066}-\x{2069}]/u', $raw)
            || ($key !== 'body' && preg_match('/[\r\n\t]/', $raw)) || (! $optional && trim($raw) === '')) {
            throw new InvalidArgumentException('Check the '.$key.' field (up to '.$max.' bytes).');
        }

        return trim(str_replace(["\r\n", "\r"], "\n", $raw));
    }

    private function validate(array $form): array
    {
        $kind = $form['kind'] ?? null;
        if (! in_array($kind, ['issue', 'mail', 'event'], true)) {
            throw new InvalidArgumentException('Unknown action.');
        }
        $data = ['kind' => $kind, 'title' => $this->field($form, 'title', 240),
            'body' => $this->field($form, 'body', 4000, $kind !== 'mail')];
        if ($kind === 'mail') {
            $data['to'] = $this->field($form, 'to', 254);
            if (! filter_var($data['to'], FILTER_VALIDATE_EMAIL)) {
                throw new InvalidArgumentException('Enter one valid email address.');
            }
        }
        if ($kind === 'event') {
            $zone = $this->field($form, 'zone', 80);
            $when = $this->field($form, 'when', 16);
            $minutes = $this->field($form, 'minutes', 4);
            if (! in_array($zone, DateTimeZone::listIdentifiers(DateTimeZone::ALL_WITH_BC), true)
                || ! ctype_digit($minutes) || (int) $minutes < 1 || (int) $minutes > 1440) {
                throw new InvalidArgumentException('Choose a time zone and a duration from 1 to 1440 minutes.');
            }
            $tz = new DateTimeZone($zone);
            $start = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i', $when, $tz);
            if (! $start || $start->format('Y-m-d\TH:i') !== $when || $start->getTimestamp() <= time()) {
                throw new InvalidArgumentException('Choose a valid future start time.');
            }
            $data += ['zone' => $zone, 'start' => $start->getTimestamp(), 'minutes' => (int) $minutes];
        }

        return $data;
    }

    private function details(array $data, string $name): array
    {
        if ($data['kind'] === 'mail') {
            return ['Destination' => $name, 'To' => $data['to'], 'Subject' => $data['title'], 'Message' => $data['body']];
        }
        if ($data['kind'] === 'issue') {
            return ['Repository' => 'github.com/'.$name, 'Title' => $data['title'], 'Description' => $data['body']];
        }
        $tz = new DateTimeZone($data['zone']);
        $format = static fn (int $at) => (new DateTimeImmutable('@'.$at))->setTimezone($tz)->format('Y-m-d H:i P');

        return ['Calendar' => $name, 'Title' => $data['title'], 'Time zone' => $data['zone'],
            'Starts' => $format($data['start']), 'Ends' => $format($data['start'] + 60 * $data['minutes']), 'Notes' => $data['body']];
    }

    private function perform(array $data, array $target): array
    {
        if ($data['kind'] === 'issue') {
            $output = $this->local->run([$target['bin'], 'api', '--hostname', 'github.com', '--method', 'POST',
                'repos/'.$target['name'].'/issues', '--input', '-', '--jq', '.number'],
                json_encode(['title' => $data['title'], 'body' => $data['body']], JSON_THROW_ON_ERROR));
            if (preg_match('/^[1-9][0-9]*$/D', $output ?? '')) {
                return ['message' => 'Created issue #'.$output.' in '.$target['name'].'.', 'url' => 'https://github.com/'.$target['name'].'/issues/'.$output];
            }
        } else {
            $script = <<<'JS'
                ObjC.import('Foundation');
                function run() {
                    const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
                    const item = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding)));
                    if (item.kind === 'mail') {
                        const mail = Application('Mail');
                        const draft = mail.OutgoingMessage({subject:item.title, content:item.body, visible:true});
                        mail.outgoingMessages.push(draft);
                        draft.toRecipients.push(mail.ToRecipient({address:item.to}));
                        return 'draft';
                    }
                    const app = Application('Calendar');
                    const calendars = app.calendars.whose({name:item.calendar})();
                    if (calendars.length !== 1 || calendars[0].name() !== item.calendar || !calendars[0].writable()) return 'unavailable';
                    const event = app.Event({summary:item.title, description:item.body, startDate:new Date(item.start*1000),
                        endDate:new Date((item.start + item.minutes*60)*1000)});
                    calendars[0].events.push(event);
                    return 'event';
                }
                JS;
            $result = $this->local->run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', $script],
                json_encode($data + ['calendar' => $target['name']], JSON_THROW_ON_ERROR));
            if ($data['kind'] === 'mail' && $result === 'draft') {
                return ['message' => 'Unsent draft opened in Apple Mail.'];
            }
            if ($data['kind'] === 'event' && $result === 'event') {
                return ['message' => 'Event added to '.$target['name'].'. No invitations sent.'];
            }
            if ($result === 'unavailable') {
                return ['message' => 'No event added. Choose one uniquely named writable calendar.'];
            }
        }

        return ['message' => 'Could not confirm the result. Check the destination before trying again.'];
    }
}
