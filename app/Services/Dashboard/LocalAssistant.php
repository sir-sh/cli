<?php

declare(strict_types=1);

namespace App\Services\Dashboard;

use Symfony\Component\Process\Process;

class LocalAssistant
{
    public function supportsAppleEvents(): bool
    {
        return PHP_OS_FAMILY === 'Darwin' && is_executable('/usr/bin/osascript');
    }

    /** No inherited API keys, dashboard session, shell, or project working directory. */
    public function run(array $command, string $input = '', int $timeout = 20): ?string
    {
        $env = array_fill_keys(array_keys(getenv() + $_ENV), false);
        foreach (['HOME', 'USER', 'TMPDIR', 'LANG', 'LOGNAME'] as $name) {
            $env[$name] = getenv($name);
        }
        $env['PATH'] = '/usr/bin:/bin:/usr/sbin:/sbin';
        $env['GH_PROMPT_DISABLED'] = '1';
        $env['GH_NO_UPDATE_NOTIFIER'] = '1';

        try {
            $process = new Process($command, '/', $env, $input, $timeout);
            if ($this->execute($process) && strlen($process->getOutput()) <= 32768) {
                return trim($process->getOutput());
            }
        } catch (\Throwable) {
            // Diagnostics may include private data.
        }

        return null;
    }

    protected function execute(Process $process): bool
    {
        return $process->run() === 0;
    }

    private function binary(string $name): ?string
    {
        $path = getenv($name);

        return $path && str_starts_with($path, '/') && is_file($path) && is_executable($path) ? $path : null;
    }

    public function canTalk(): bool
    {
        $model = getenv('SIR_WHISPER_MODEL');

        return $this->binary('SIR_WHISPER_BIN') && $model && str_starts_with($model, '/') && is_file($model) && is_readable($model);
    }

    public function transcribe(string $pcm): ?string
    {
        $size = strlen($pcm);
        if ($size < 6400 || $size > 640000 || $size % 2 || ! $this->canTalk()) {
            return null;
        }
        // Only accept mono 16 kHz signed PCM. Construct a canonical WAV header here.
        $wav = 'RIFF'.pack('V', 36 + $size).'WAVEfmt '.pack('VvvVVvv', 16, 1, 1, 16000, 32000, 2, 16).'data'.pack('V', $size).$pcm;
        $text = $this->run([$this->binary('SIR_WHISPER_BIN'), '-m', getenv('SIR_WHISPER_MODEL'), '-l', 'en', '-nt', '-np', '-otxt', '-f', '-'], $wav, 35);

        return $text && strlen($text) <= 1000 && preg_match('/\p{L}/u', $text)
            && ! preg_match('/^[\[(].*[\])]$/s', $text) ? $text : null;
    }

    public function answer(string $message, mixed $raw): ?array
    {
        $bin = $this->binary('SIR_CHAT_MODEL');
        if (! $bin) {
            return null;
        }
        $history = [];
        $turns = is_string($raw) && strlen($raw) <= 12000 ? json_decode($raw, true, 4) : null;
        foreach (is_array($turns) ? array_slice($turns, -5) : [] as $turn) {
            if (is_string($turn['user'] ?? null) && is_string($turn['sir'] ?? null)) {
                $history[] = ['user' => mb_strcut($turn['user'], 0, 500, 'UTF-8'), 'sir' => mb_strcut($turn['sir'], 0, 600, 'UTF-8')];
            }
        }
        $input = json_encode(compact('history', 'message'), JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_UNICODE);
        $reply = json_decode($this->run([$bin], $input) ?? '', true, 4);

        return is_string($reply['route'] ?? null) && is_string($reply['text'] ?? null) ? $reply : null;
    }
}
