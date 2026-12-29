<?php

namespace App\Services\Relay;

use GuzzleHttp\Client;
use RuntimeException;

class RelayClient
{
    public bool $supportsStepActivity = false;

    public function validateUrl(string $url): string
    {
        $url = rtrim($url, '/');
        $parts = parse_url($url);
        if ($parts === false || ! isset($parts['host'], $parts['scheme'])
            || array_diff(array_keys($parts), ['scheme', 'host', 'port']) !== []
            || ! preg_match('/\A(?:[a-zA-Z0-9.-]+|\[::1\])\z/', $parts['host'])
            || ($parts['scheme'] !== 'https'
                && ! ($parts['scheme'] === 'http' && in_array($parts['host'], ['127.0.0.1', '[::1]'], true)))) {
            throw new RuntimeException('Enter the HTTPS origin of the Sir relay. HTTP is available only on loopback.');
        }

        return $url;
    }

    protected function http(): Client
    {
        return new Client;
    }

    public function post(string $url, string $endpoint, array $body, ?string $token = null): array
    {
        $url = $this->validateUrl($url);
        $headers = ['Accept' => 'application/json'];
        if ($token !== null) {
            $headers['Authorization'] = 'Bearer '.$token;
        }

        try {
            $response = $this->http()->post($url.'/api/v1/device/'.$endpoint, [
                'json' => $body,
                'headers' => $headers,
                'allow_redirects' => false,
                'http_errors' => false,
                'timeout' => 10,
                'read_timeout' => 10,
                'stream' => true,
                'proxy' => '',
            ]);
            // A stale poll has no collectible answer. Offer conflicts and transport failures
            // remain errors and cannot grant permission or trigger another request.
            if ($endpoint === 'assignments' && ($body['operation'] ?? null) === 'poll'
                && isset($body['id']) && $response->getStatusCode() === 409) {
                return ['id' => $body['id'], 'result' => 'cancelled'];
            }
            if ($endpoint === 'sync' && $token !== null && $response->getStatusCode() === 403) {
                throw new RelayAccessUnavailable;
            }
            if ($endpoint === 'sync' && $response->getStatusCode() === 422 && $this->supportsStepActivity
                && array_filter($body['outcomes'] ?? [], fn (array $outcome): bool => isset($outcome['steps'])) !== []) {
                $this->supportsStepActivity = false;
                foreach ($body['outcomes'] ?? [] as $index => $outcome) {
                    unset($body['outcomes'][$index]['steps']);
                }

                return $this->post($url, $endpoint, $body, $token);
            }
            if ($response->getStatusCode() < 200 || $response->getStatusCode() >= 300) {
                throw new RuntimeException;
            }

            $stream = $response->getBody();
            $body = '';
            while (! $stream->eof() && strlen($body) < 8192) {
                $chunk = $stream->read(8192 - strlen($body));
                if ($chunk === '') {
                    break;
                }
                $body .= $chunk;
            }
            $data = json_decode($body, true, 16, JSON_THROW_ON_ERROR);
            if (strlen($body) >= 8192 || ! is_array($data)) {
                throw new RuntimeException;
            }

            if ($endpoint === 'sync' && array_keys($data) === ['request']) {
                $this->supportsStepActivity = $response->getHeaderLine('Sir-Step-Activity') === '1';
            }

            return $data;
        } catch (RelayAccessUnavailable $exception) {
            throw $exception;
        } catch (\Exception) {
            throw new RuntimeException('The Sir relay did not accept the request or returned an invalid response.');
        }
    }
}
