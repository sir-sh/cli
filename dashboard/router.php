<?php

use App\Services\Dashboard\ActionApproval;
use App\Services\Dashboard\Attachments;
use App\Services\Dashboard\CheckBatch;
use App\Services\Dashboard\Connections;
use App\Services\Dashboard\Dashboard;
use App\Services\Dashboard\DashboardWidgets;
use App\Services\Dashboard\Home;
use App\Services\Dashboard\LocalAssistant;
use App\Services\Dashboard\VoiceSession;
use App\Services\Pieces\LocalAgents;
use Illuminate\Contracts\Console\Kernel;

$address = getenv('SIR_DASHBOARD_ADDRESS');
$key = getenv('SIR_DASHBOARD_KEY');
$project = getenv('SIR_DASHBOARD_PROJECT');

header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");

if (! $key || ! $project || ! $address || ($_SERVER['HTTP_HOST'] ?? '') !== $address
    || ($_SERVER['REMOTE_ADDR'] ?? '') !== '127.0.0.1') {
    http_response_code(403);

    return;
}

$method = $_SERVER['REQUEST_METHOD'] ?? '';
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$prefix = '/dashboard-'.hash_hmac('sha256', 'path', $key);
$session = hash_hmac('sha256', 'session', $key);
$csrf = hash_hmac('sha256', 'csrf', $key);
$cookie = 'sir_dashboard_'.substr(hash('sha256', $address), 0, 12);

if ($method === 'GET' && $path === '/' && is_string($_GET['key'] ?? null) && hash_equals($key, $_GET['key'])) {
    setcookie($cookie, $session, ['path' => $prefix.'/', 'httponly' => true, 'samesite' => 'Strict']);
    if (($_GET['launch'] ?? null) !== '1') {
        header('Location: '.$prefix.'/', true, 303);

        return;
    }
    // A same-origin navigation allows the Strict cookie after opening an external launcher.
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><meta http-equiv="refresh" content="0;url='.$prefix.'/"><a href="'.$prefix.'/">Open Sir</a>';

    return;
}

if (! is_string($path) || ! str_starts_with($path, $prefix.'/')
    || ! is_string($_COOKIE[$cookie] ?? null) || ! hash_equals($session, $_COOKIE[$cookie])) {
    http_response_code(403);
    echo 'Open the dashboard URL printed by sir start.';

    return;
}

$audio = $path === $prefix.'/transcribe';
$upload = $path === $prefix.'/ask-files';
if ($method === 'POST' && ! $audio && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > (65536 + ($upload ? 1048576 : 0))) {
    http_response_code(413);

    return;
}
$token = $audio ? ($_SERVER['HTTP_X_SIR_CSRF'] ?? null) : ($_POST['_csrf'] ?? null);
if ($method === 'POST' && (($_SERVER['HTTP_ORIGIN'] ?? '') !== 'http://'.$address
    || ! is_string($token) || ! hash_equals($csrf, $token))) {
    http_response_code(403);

    return;
}

if (! in_array($method, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');
    http_response_code(405);

    return;
}

if (! @chdir($project) || ($identity = @stat('.')) === false
    || getenv('SIR_DASHBOARD_PROJECT_ID') !== $identity['dev'].':'.$identity['ino']) {
    http_response_code(503);

    return;
}

$base = dirname(__DIR__);
require is_file($base.'/vendor/autoload.php') ? $base.'/vendor/autoload.php' : $base.'/../../autoload.php';
$app = require $base.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$route = substr($path, strlen($prefix));
if ($method === 'GET' && $route === '/specialist.js') {
    header("Content-Security-Policy: default-src 'none'; connect-src 'none'; worker-src 'none'; script-src 'none'");
    header('Content-Type: application/javascript; charset=utf-8');
    readfile(__DIR__.'/specialist.js');

    return;
}

if ($method === 'GET' && $route === '/widgets') {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(app(DashboardWidgets::class)->snapshot(), JSON_THROW_ON_ERROR);

    return;
}

if ($method === 'POST' && $upload) {
    header('Content-Type: application/json; charset=utf-8');
    try {
        $parts = $_FILES['attachments'] ?? [];
        $names = $parts['name'] ?? null;
        if (! is_array($names) || ! array_is_list($names) || count($names) !== (int) ($_POST['file_count'] ?? 0)) {
            throw new InvalidArgumentException('Some files did not arrive. Please try again.');
        }
        $files = [];
        foreach ($names as $i => $name) {
            $tmp = $parts['tmp_name'][$i] ?? null;
            if (($parts['error'][$i] ?? null) !== UPLOAD_ERR_OK || ! is_string($tmp) || ! is_uploaded_file($tmp)) {
                throw new InvalidArgumentException('Upload failed. Please choose the file again.');
            }
            $files[] = ['name' => $name, 'path' => $tmp];
        }
        $reply = Attachments::reply($files, $_POST['message'] ?? '', app(LocalAssistant::class));
        echo json_encode(['reply' => $reply], JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
    } catch (InvalidArgumentException $exception) {
        http_response_code(422);
        echo json_encode(['error' => $exception->getMessage()]);
    }

    return;
}

if ($method === 'POST' && $route === '/checks') {
    $ids = $_POST['checks'] ?? null;
    if (! CheckBatch::valid($ids)) {
        http_response_code(400);

        return;
    }
    ignore_user_abort(true);
    header('Content-Type: application/x-ndjson; charset=utf-8');
    app(CheckBatch::class)->stream($ids, static function (array $event): bool {
        echo json_encode($event, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR)."\n";
        if (ob_get_level()) {
            ob_flush();
        }
        flush();

        return ! connection_aborted();
    });

    return;
}

if ($method === 'POST' && $route === '/action') {
    header('Content-Type: application/json; charset=utf-8');
    try {
        $result = app(ActionApproval::class)->handle($_POST);
    } catch (InvalidArgumentException $error) {
        $result = ['error' => $error->getMessage()];
    } catch (Throwable) {
        $result = ['error' => 'Could not confirm the action. Check the destination before trying again.'];
    }
    echo json_encode($result, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);

    return;
}

if ($method === 'POST' && $route === '/delegate-pair') {
    set_time_limit(420);
    ignore_user_abort(true);
    header('Content-Type: application/x-ndjson; charset=utf-8');
    $emit = static function (array $event): void {
        echo json_encode($event, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR)."\n";
        if (ob_get_level()) {
            ob_flush();
        }
        flush();
        if (connection_aborted()) {
            throw new RuntimeException('Pair stopped.');
        }
    };
    try {
        app(LocalAgents::class)->parallel($_POST['tickets'] ?? null, $_POST['modes'] ?? null, $emit, $_POST['checkpoint'] ?? null);
    } catch (Throwable) {
        echo json_encode(['error' => 'Could not finish this pair. Check the worktrees and request fresh previews.'])."\n";
    }

    return;
}

if ($method === 'POST' && $route === '/assignments') {
    set_time_limit(150);
    header('Content-Type: application/json; charset=utf-8');
    try {
        $response = app(LocalAgents::class)->assignment($_POST);
    } catch (Throwable $error) {
        http_response_code(409);
        $response = ['error' => get_class($error) === RuntimeException::class ? $error->getMessage() : 'Cannot open assignment. Inspect local state.'];
    }
    echo json_encode($response, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);

    return;
}

if ($method === 'POST' && $route === '/delegate') {
    // The development server's 30-second ceiling can interrupt a valid CLI turn.
    // The child has its own 120-second deadline plus bounded worktree setup and cleanup.
    set_time_limit(300);
    header('Content-Type: application/json; charset=utf-8');
    $progress = null;
    if (($_SERVER['HTTP_ACCEPT'] ?? '') === 'application/x-ndjson') {
        header('Content-Type: application/x-ndjson');
        ignore_user_abort(true);
        $started = time();
        $progress = static function (string $stage) use ($started): void {
            echo json_encode(['stage' => $stage, 'elapsed' => time() - $started])."\n";
            if (ob_get_level()) {
                ob_flush();
            }
            flush();
            if (connection_aborted()) {
                throw new RuntimeException('Handoff stopped.');
            }
        };
    }
    try {
        $agent = app(LocalAgents::class);
        $response = $agent->delegate($_POST['ticket'] ?? null, $_POST['mode'] ?? null, $progress, $_POST['correctionLimit'] ?? null, $_POST['checkpoint'] ?? null);
    } catch (RuntimeException $error) {
        if (! headers_sent()) {
            http_response_code(400);
        }
        $response = ['error' => $error->getMessage()];
    }
    echo json_encode($response, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);

    return;
}

if ($method === 'POST' && $audio) {
    header('Content-Type: application/json; charset=utf-8');
    if (($_SERVER['CONTENT_TYPE'] ?? '') !== 'application/octet-stream' || (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 640000) {
        http_response_code(400);

        return;
    }
    $text = app(LocalAssistant::class)->transcribe((string) file_get_contents('php://input', false, null, 0, 640001));
    echo json_encode(['text' => $text], JSON_THROW_ON_ERROR);

    return;
}

$assets = ['/assignments.js' => 'application/javascript; charset=utf-8', '/timeline.js' => 'application/javascript; charset=utf-8', '/parallel.js' => 'application/javascript; charset=utf-8', '/plans.js' => 'application/javascript; charset=utf-8', '/actions.js' => 'application/javascript; charset=utf-8', '/session.js' => 'application/javascript', '/image-preview.js' => 'application/javascript; charset=utf-8', '/agents.webp' => 'image/webp', '/attachments.js' => 'application/javascript; charset=utf-8', '/talk.js' => 'application/javascript', '/pcm.js' => 'application/javascript', '/butler.js' => 'application/javascript', '/widgets.js' => 'application/javascript', '/presence.js' => 'application/javascript', '/workspace.js' => 'application/javascript', '/layout.js' => 'application/javascript', '/workspace.css' => 'text/css', '/portrait.webp' => 'image/webp', '/team.js' => 'application/javascript; charset=utf-8', '/local-voice.js' => 'application/javascript; charset=utf-8', '/home.js' => 'application/javascript; charset=utf-8', '/home.css' => 'text/css; charset=utf-8', '/sir.webp' => 'image/webp'];
if ($method === 'GET' && isset($assets[$route])) {
    header('Content-Type: '.$assets[$route]);
    readfile(__DIR__.$route);

    return;
}

if ($method === 'GET' && $route === '/ask-voice.js' && app(VoiceSession::class)->available()) {
    header('Content-Type: application/javascript; charset=utf-8');
    readfile(__DIR__.'/ask-voice.js');

    return;
}

if ($method === 'POST' && $route === '/ask-voice') {
    header('Content-Type: application/sdp');
    echo app(VoiceSession::class)->answer($_POST['sdp'] ?? null);

    return;
}

// A single authenticated request carries progress and the final reply. Ordinary
// form submissions still get a complete HTML page.
if ($method === 'POST' && $route === '/ask' && ($_SERVER['HTTP_ACCEPT'] ?? '') === 'application/x-ndjson') {
    header('Content-Type: application/x-ndjson; charset=utf-8');
    $progress = static function (string $name): void {
        echo json_encode(['integration' => $name], JSON_THROW_ON_ERROR)."\n";
        if (ob_get_level() > 0) {
            ob_flush();
        }
        flush();
    };
    $app->instance(Connections::class, new Connections(app(LocalAssistant::class), $progress));
    $html = app(Home::class)->render($csrf, $_POST['message'] ?? '', $_POST['history'] ?? null);
    echo json_encode(['html' => $html], JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR)."\n";

    return;
}

header('Content-Type: text/html; charset=utf-8');
echo app(Dashboard::class)->render($method, $route, $_GET, $_POST, $csrf, $prefix);
