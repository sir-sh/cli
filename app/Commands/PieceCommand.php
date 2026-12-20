<?php

declare(strict_types=1);

namespace App\Commands;

use App\Services\DashboardRegistry;
use App\Services\Pieces\Piece;
use App\Services\Pieces\Publisher;
use LaravelZero\Framework\Commands\Command;
use RuntimeException;

class PieceCommand extends Command
{
    protected $signature = 'piece {action : build, browse, list, install, remove or submit}
        {key? : integration/name or widget/name}
        {--file= : Local JSON for install or submit}
        {--revision= : Download from a specific reviewed sir-sh/workflows commit}
        {--title= : Public title, up to 22 characters}
        {--version-number=1 : Positive integer}
        {--provider= : codex, claude or opencode}
        {--focus=general : general, docs or tests}
        {--items= : Comma-separated widget IDs}
        {--fork= : Existing GitHub fork owner for submission}
        {--yes : Confirm installation or removal non-interactively}';

    protected $description = 'Build, install and submit portable Sir registry pieces';

    public function handle(DashboardRegistry $registry, Publisher $publisher): int
    {
        try {
            $action = $this->argument('action');
            if ($action === 'list' || $action === 'browse') {
                $pieces = $action === 'list' ? Piece::installed() : $registry->catalog()['pieces'];
                foreach ($pieces as $key => $value) {
                    $data = is_string($value) ? Piece::parse($key, $value) : $value;
                    $this->line($key.' v'.$data['version'].' · '.$data['title']);
                }
                if (! $pieces) {
                    $this->line('No pieces available.');
                }

                return self::SUCCESS;
            }

            $key = Piece::key((string) $this->argument('key'));
            [$kind,$id] = explode('/', $key);
            if ($action === 'build') {
                $data = ['schema' => 1, 'kind' => $kind, 'id' => $id, 'version' => filter_var($this->option('version-number'), FILTER_VALIDATE_INT),
                    'title' => $this->option('title') ?? ucwords(str_replace('-', ' ', $id))];
                $data += $kind === 'integration' ? ['provider' => $this->option('provider') ?? $id, 'focus' => $this->option('focus')]
                    : ['items' => explode(',', (string) $this->option('items'))];
                $json = Piece::encode($data);
                Piece::parse($key, $json);
                $this->output->write($json);

                return self::SUCCESS;
            }

            if ($action === 'remove') {
                $path = Piece::path($key);
                Piece::parse($key, Piece::read($path));
                if (! $this->option('yes') && ! $this->confirm('Remove '.$key.' from this project?')) {
                    return self::FAILURE;
                }
                if (! @unlink($path)) {
                    throw new RuntimeException('Removal failed.');
                }
                $this->line('Removed '.$key);

                return self::SUCCESS;
            }
            if (! in_array($action, ['install', 'submit'], true)) {
                throw new RuntimeException('Expected build, list, browse, install, remove or submit.');
            }

            $file = $this->option('file');
            $revision = $this->option('revision');
            if (($action === 'submit' || $revision !== null)
                && (! $this->input->isInteractive() || ! stream_isatty(STDIN) || ! stream_isatty(STDOUT))) {
                throw new RuntimeException('Publication and pinned downloads require an interactive terminal.');
            }
            if ($revision !== null) {
                if ($action !== 'install' || $file !== null || $this->option('yes')) {
                    throw new RuntimeException('A pinned install requires interactive review without --file or --yes.');
                }
                $json = $registry->downloadPiece($key, $revision);
                $this->line('Pinned revision '.$revision);
            } elseif ($action === 'install' && $file === null) {
                $catalog = $registry->catalog();
                $json = $catalog['pieces'][$key] ?? throw new RuntimeException('Piece not published in the current catalog.');
                $this->line('Revision '.$catalog['revision']);
            } else {
                $json = Piece::read($file ?? Piece::path($key));
            }
            $data = Piece::parse($key, $json);
            $this->line(Piece::encode($data));
            if ($action === 'submit') {
                if (! $this->confirm('Publish this exact manifest publicly to GitHub for review? Check the ID and title for private information.')) {
                    return self::FAILURE;
                }
                $this->line($publisher->submit($key, $json, $this->option('fork')));

                return self::SUCCESS;
            }
            if (! $this->option('yes') && ! $this->confirm('Install this piece in the current project?')) {
                return self::FAILURE;
            }
            if (isset($catalog)) {
                $registry->install(['piece' => $key, 'revision' => $catalog['revision'], 'digest' => hash('sha256', $json)]);
            } else {
                Piece::install($key, $json);
            }
            $this->line('Installed '.$key.'. Reload Sir Home to use it.');

            return self::SUCCESS;
        } catch (RuntimeException $error) {
            $this->error($error->getMessage());

            return self::FAILURE;
        }
    }
}
