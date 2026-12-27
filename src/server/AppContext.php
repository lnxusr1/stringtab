<?php

declare(strict_types=1);

namespace StringTab\Server;

use PDO;
use PDOException;

/**
 * Per-request application context: the typed Config plus a lazily
 * opened PDO connection. Handlers receive this instead of reaching for
 * globals; the lazy connection means CLI tools that never touch the DB
 * (e.g. config diagnostics) don't pay for a connect.
 */
final class AppContext
{
    private ?PDO $pdo = null;

    public function __construct(public readonly Config $config)
    {
    }

    public function db(): PDO
    {
        return $this->pdo ??= Db::connect($this->config);
    }

    /**
     * GET /api/health payload (02 §Backend contract surface). Reports
     * DB reachability — a skeleton that can't talk to its database is
     * not "ok". Database-down is a 503 database_unavailable, not a 500:
     * the app itself is fine, the dependency is not.
     *
     * @return Response
     */
    public function healthCheck(): Response
    {
        try {
            $this->db()->query('SELECT 1');
        } catch (PDOException) {
            return new Response(
                503,
                (new ApiException(
                    ApiException::DATABASE_UNAVAILABLE,
                    'database is not reachable',
                ))->toEnvelope(),
            );
        }

        return Response::json([
            'status' => 'ok',
            'database' => 'up',
            'mailTransport' => $this->config->mailTransport,
        ]);
    }
}