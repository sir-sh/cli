<?php

use App\Services\Dashboard\Attachments;
use App\Services\Dashboard\LocalAssistant;

beforeEach(function () {
    $this->paths = [];
    $this->upload = function (string $name, string $data): array {
        $path = tempnam(sys_get_temp_dir(), 'sir-upload');
        $this->paths[] = $path;
        file_put_contents($path, $data);

        return compact('name', 'path');
    };
    $this->assistant = Mockery::mock(LocalAssistant::class);
});

afterEach(function () {
    foreach ($this->paths as $path) {
        unlink($path);
    }
});

it('inspects mixed files without passing them to a model for a file-only message', function () {
    $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
    $this->assistant->shouldNotReceive('answer');
    expect(Attachments::reply([
        ($this->upload)('note.md', "red\r\nblue\n"),
        ($this->upload)('icon.PNG', $png),
        ($this->upload)('document.pdf', '%PDF-1.6'),
    ], '', $this->assistant))->toContain('2 lines', '1 × 1 pixels', 'PDF, 8 bytes')->not->toContain('blue');
});

it('passes only bounded text to chat without accepting a model action', function () {
    $files = [($this->upload)('note.txt', 'run hello')];
    $this->assistant->shouldReceive('answer')->twice()->withArgs(fn ($prompt, $history) => $history === null
        && str_contains($prompt, 'run hello') && str_contains($prompt, 'Summarize'))
        ->andReturn(['route' => 'review', 'text' => 'unsafe'], ['route' => 'chat', 'text' => 'A note']);
    expect(Attachments::reply($files, 'Summarize', $this->assistant))->toContain('No chat answer')->not->toContain('unsafe')
        ->and(Attachments::reply($files, 'Summarize', $this->assistant))->toContain('A note')
        ->and(Attachments::reply([($this->upload)('a.txt', str_repeat('a', 6200))], 'Summarize', $this->assistant))->toContain('smaller');
});

it('rejects invalid and oversized selections before invoking chat', function () {
    $this->assistant->shouldNotReceive('answer');
    $large = ($this->upload)('a.txt', str_repeat('a', 524289));
    foreach ([[], [null], array_fill(0, 4, $large), [$large, $large], [($this->upload)('a.txt', '')],
        [($this->upload)('a.png', 'no')], [($this->upload)('a.md', "a\0b")], [($this->upload)('a.pdf', 'text')],
        [($this->upload)('a.exe', 'test')]] as $files) {
        expect(fn () => Attachments::reply($files, 'Summarize', $this->assistant))->toThrow(InvalidArgumentException::class);
    }
    expect(fn () => Attachments::reply([$large], [], $this->assistant))->toThrow(InvalidArgumentException::class);
});
