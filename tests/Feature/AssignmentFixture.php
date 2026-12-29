<?php

declare(strict_types=1);

use App\Services\Pieces\LocalAgents;
use App\Services\Pieces\Piece;
use Symfony\Component\Process\Process;

return function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('Local POSIX CLIs');
    }
    mkdir($this->root.'/shop');
    chdir($this->root.'/shop');
    $this->git = static fn (...$args) => (new Process(['git', ...$args]))->mustRun();
    ($this->git)('init', '-q');
    file_put_contents('cart.txt', 'original');
    ($this->git)('add', 'cart.txt');
    ($this->git)('-c', 'user.name=Tester', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial');
    foreach (['codex', 'claude'] as $name) {
        $bin = $this->root.'/'.$name;
        file_put_contents($bin, '#!'.PHP_BINARY."\n".<<<'STUB'
        <?php
        $me = basename(__FILE__);
        $task = stream_get_contents(STDIN);
        $edit = in_array('workspace-write', $argv) || in_array('acceptEdits',$argv);
        file_put_contents(getenv('HOME').'/events', $me.($edit?' edit':' review')."\n",FILE_APPEND);
        if (is_file(getenv('HOME').'/fail-'.$me)) exit(2);
        if ($edit) {
            $fix = str_contains($task,'Reviewer findings');
            if ($fix && (!str_contains($task,'fix checkout') || file_get_contents('cart.txt') !== 'private change')) exit(3);
            file_put_contents('cart.txt',$fix && !is_file(getenv('HOME').'/unchanged')?'corrected':'private change');
            if (is_file(getenv('HOME').'/lint')) {
                file_put_contents('whsec_synthetic-private-value.php', '<?php echo ;');
                file_put_contents('whsec_synthetic-private-value.js', 'const x = ;');
            }
            $result='private output';
        } else {
            if (str_contains($task,'fix checkout')) exit(4);
            $result=str_contains($task,'+corrected')?'APPROVE':"REQUEST_CHANGES\ncart.txt:1 Guard negative quantities";
        }
        if (!$edit && is_file(getenv('HOME').'/sensitive')) $result="REQUEST_CHANGES\nDB_PASSWORD:\nsynthetic-private-value";
        if (!$edit && is_file(getenv('HOME').'/provider-key')) $result="REQUEST_CHANGES\ncart.txt:1 See whsec_synthetic-private-value";
        if (!$edit && is_file(getenv('HOME').'/dotenv')) $result="REQUEST_CHANGES\ncart.txt:1 Follow up\nAPP_KEY=synthetic-private-value";
        if (!$edit && is_file(getenv('HOME').'/flag')) $result="REQUEST_CHANGES\nUse --auth=synthetic-private-value";
        if (!$edit && is_file(getenv('HOME').'/oversized')) $result="REQUEST_CHANGES\nsynthetic-private-value\n".str_repeat('x',16001).' password';
        echo $me === 'claude' ? json_encode(['result'=>$result,'total_cost_usd'=>0.01,'usage'=>['input_tokens'=>25,'output_tokens'=>7]]) : $result;
        STUB);
        chmod($bin, 0700);
        putenv('SIR_'.strtoupper($name).'_BIN='.$bin);
        Piece::install('integration/'.$name, Piece::encode(['schema' => 1, 'kind' => 'integration', 'id' => $name, 'version' => 1, 'title' => ucfirst($name), 'provider' => $name, 'focus' => 'general']));
    }
    $this->agents = new LocalAgents;
    $this->settings = ['calls' => '6', 'seconds' => '60', 'days' => '7'];
    $this->token = function ($question = '@codex fix checkout then @claude review it') {
        $html = $this->agents->proposal($question, Piece::installed());
        preg_match('/data-handoff="([^"]+)"/', $html, $match);

        return $match[1];
    };
    $this->start = fn () => $this->agents->delegate(($this->token)(), 'edit', checkpoint: $this->settings);
    $this->action = fn ($row, $action = 'preview') => $this->agents->assignment(['action' => $action, 'id' => $row['id'], 'version' => (string) $row['version']]);
};
