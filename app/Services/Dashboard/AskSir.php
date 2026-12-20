<?php

namespace App\Services\Dashboard;

use App\Services\Approvals\PendingRuns;
use App\Services\Workflows\WorkflowInspection;

class AskSir
{
    private Catalog $catalog;

    public function __construct(private WorkflowInspection $inspection, private PendingRuns $pending, private VoiceSession $voice = new VoiceSession)
    {
        $this->catalog = new Catalog($inspection);
    }

    public function render(string $csrf, mixed $message = null): string
    {
        $response = $message === null ? '' : '<section aria-label="Sir’s reply">'.$this->reply($message).'</section>';

        return '<h1>Ask Sir</h1><p>Find and review workflows or check a run. Try <code>find release</code>, '
            .'<code>run hello</code>, or <code>status REQUEST_ID</code>.</p>'
            .$response.$this->form($csrf);
    }

    public function form(string $csrf, bool $talk = false, int $limit = 240): string
    {
        return '<form action="ask" method="post" autocomplete="off">'
            .'<input type="hidden" name="_csrf" value="'.self::escape($csrf).'">'
            .'<label for="sir-message">Message</label>'
            .'<span class="ask-field"><input id="sir-message" name="message" maxlength="'.$limit.'" required></span>'
            .'<button type="submit">Ask Sir</button></form>'
            .$this->voiceControls($talk);
    }

    private function voiceControls(bool $talk): string
    {
        $notice = '';
        if ($talk) {
            $label = 'Talk to Sir';
            $status = 'Tap to talk · Sends after a pause · On device';
            $script = 'talk.js';
        } elseif ($this->voice->available()) {
            $notice = '<p>Voice uses your OpenAI API key and sends microphone audio to OpenAI for transcription.</p>';
            $label = 'Start voice input';
            $status = '';
            $script = 'ask-voice.js';
        } else {
            $label = 'Dictate on device';
            $status = 'English · on-device speech only';
            $script = 'local-voice.js';
        }

        return $notice.'<button id="sir-voice" type="button" aria-describedby="sir-voice-status">'.$label.'</button>'
            .'<p id="sir-voice-status" aria-live="polite">'.$status.'</p>'
            .'<script defer src="'.$script.'"></script>';
    }

    public function reply(mixed $message): string
    {
        if (! is_string($message) || strlen($message) > 240) {
            return '<p>Enter a message of up to 240 bytes.</p>';
        }

        $message = trim($message);
        $message = preg_replace('/^(?:sir\s+)?(?:please\s+)?/i', '', $message);
        [$action, $argument] = array_pad(preg_split('/\s+/', $message, 2), 2, '');

        return match (strtolower($action)) {
            'find', 'list' => $this->catalog->find($argument),
            'run' => $this->prepare($argument),
            'status' => $this->status($argument),
            'history' => '<p><a href="runs">View this project’s run history</a>.</p>',
            'download', 'install' => '<p><a href="registry">Browse the registry</a> and review the YAML before approving an installation.</p>',
            'create', 'draft' => $this->catalog->find($argument, true).'<p><a href="draft?name='.rawurlencode($argument).'">Draft and review the workflow YAML</a> before saving it to this project.</p>',
            default => '<p>Try <code>find WORKFLOW</code>, <code>run WORKFLOW</code>, <code>status REQUEST_ID</code>, or <code>history</code>.</p>',
        };
    }

    private function prepare(string $name): string
    {
        foreach ($this->inspection->listing()['workflows'] as $workflow) {
            if ($workflow['name'] === $name && in_array($workflow['type'], ['yaml', 'yml'], true)) {
                return '<p>Review '.$this->catalog->workflowLink($workflow).' and select Request run. '
                    .'You’ll approve execution in the terminal.</p>';
            }
        }

        return '<p>Enter the exact name of an installed YAML workflow. Use <code>find</code> to see the list.</p>';
    }

    private function status(string $id): string
    {
        if (! preg_match('/\A[a-f0-9]{32}\z/', $id)) {
            return '<p>Enter a request ID from <a href="runs">run history</a>.</p>';
        }

        $receipt = $this->pending->status($id, getcwd() ?: '');
        if (isset($receipt['error'])) {
            return '<p>That request is unavailable for this project.</p>';
        }

        $outcome = $receipt['outcome'] === null ? '' : ' ('.self::escape($receipt['outcome']).')';

        return '<p>Request <code>'.$id.'</code> is '.self::escape($receipt['state']).$outcome
            .'. <a href="runs">View run history</a>.</p>';
    }

    private static function escape(string $text): string
    {
        return htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
