
const { Pool } = require("pg");

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
});

async function repairLowTexSchema() {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        await client.query(
            "SELECT pg_advisory_xact_lock(20261221)"
        );

        await client.query(`
            CREATE TABLE IF NOT EXISTS lowtex_requests (
                id BIGSERIAL PRIMARY KEY,
                username VARCHAR(64) NOT NULL UNIQUE,
                message VARCHAR(300),
                status VARCHAR(10) NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'denied')),
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);

        await client.query(`
            ALTER TABLE lowtex_requests
            ADD COLUMN IF NOT EXISTS id BIGSERIAL
        `);

        await client.query(`
            ALTER TABLE lowtex_requests
            ADD COLUMN IF NOT EXISTS username VARCHAR(64)
        `);

        await client.query(`
            ALTER TABLE lowtex_requests
            ADD COLUMN IF NOT EXISTS message VARCHAR(300)
        `);

        await client.query(`
            ALTER TABLE lowtex_requests
            ADD COLUMN IF NOT EXISTS status VARCHAR(10)
                NOT NULL DEFAULT 'pending'
        `);

        await client.query(`
            ALTER TABLE lowtex_requests
            ADD COLUMN IF NOT EXISTS created_at
                TIMESTAMPTZ NOT NULL DEFAULT NOW()
        `);

        await client.query(`
            ALTER TABLE lowtex_requests
            ADD COLUMN IF NOT EXISTS updated_at
                TIMESTAMPTZ NOT NULL DEFAULT NOW()
        `);

        await client.query(`
            WITH ranked AS (
                SELECT
                    ctid,
                    ROW_NUMBER() OVER (
                        PARTITION BY username
                        ORDER BY
                            updated_at DESC NULLS LAST,
                            CASE status
                                WHEN 'approved' THEN 0
                                WHEN 'pending' THEN 1
                                WHEN 'denied' THEN 2
                                ELSE 3
                            END,
                            id ASC NULLS LAST
                    ) AS duplicate_rank
                FROM lowtex_requests
                WHERE username IS NOT NULL
            )
            DELETE FROM lowtex_requests AS requests
            USING ranked
            WHERE requests.ctid = ranked.ctid
              AND ranked.duplicate_rank > 1
        `);

        await client.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS
            lowtex_requests_username_uidx
            ON lowtex_requests (username)
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS migrations (
                name VARCHAR(100) PRIMARY KEY,
                completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);

        await client.query(`
            ALTER TABLE migrations
            ADD COLUMN IF NOT EXISTS name VARCHAR(100)
        `);

        await client.query(`
            ALTER TABLE migrations
            ADD COLUMN IF NOT EXISTS completed_at
                TIMESTAMPTZ NOT NULL DEFAULT NOW()
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS apk_download_stats (
                id SMALLINT PRIMARY KEY CHECK (id = 1),
                total BIGINT NOT NULL DEFAULT 0
                    CHECK (total >= 0)
            )
        `);

        await client.query(`
            INSERT INTO apk_download_stats (id, total)
            VALUES (1, 0)
            ON CONFLICT (id) DO NOTHING
        `);

        await client.query("COMMIT");

        console.log("LowTex database schema repaired.");
        console.log("APK download counter ready.");

    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (rollbackError) {
            console.error(
                "Schema rollback error:",
                rollbackError.message
            );
        }

        console.error("LowTex schema repair failed:", {
            message: error.message,
            code: error.code,
            detail: error.detail
        });

        throw error;

    } finally {
        client.release();
    }
}

async function importLowTex() {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        await client.query(
            "SELECT pg_advisory_xact_lock(20261220)"
        );

        const imported = await client.query(
            "SELECT name FROM migrations WHERE name = $1",
            ["lowtex_initial_import"]
        );

        if (imported.rowCount > 0) {
            await client.query("COMMIT");
            return;
        }

        const token = process.env.GITHUB_TOKEN;
        const repo = process.env.GITHUB_REPO;
        const branch = process.env.GITHUB_BRANCH || "main";
        const file = process.env.GITHUB_GRAPHICS_PATH || "graphics.json";

        if (!token || !repo) {
            throw new Error("Missing GitHub configuration");
        }

        const filePath = file.split("/")
            .map(encodeURIComponent)
            .join("/");

        const url =
            `https://api.github.com/repos/${repo}/contents/${filePath}`;

        const headers = {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "CallOfZero-Portal",
            "Content-Type": "application/json"
        };

        const approved = await client.query(
            "SELECT username FROM lowtex_requests WHERE status = 'approved'"
        );

        let mergedUsers;
        let synced = false;

        for (let attempt = 0; attempt < 3; attempt++) {
            const response = await fetch(
                `${url}?ref=${encodeURIComponent(branch)}`,
                {
                    headers,
                    cache: "no-store",
                    redirect: "error",
                    signal: AbortSignal.timeout(15000)
                }
            );

            if (!response.ok) {
                throw new Error(
                    `GitHub read failed: ${response.status}`
                );
            }

            const data = await response.json();

            const graphics = JSON.parse(
                Buffer.from(data.content, "base64").toString("utf8")
            );

            if (
                !Array.isArray(graphics.users) ||
                !graphics.users.every(
                    u =>
                        typeof u === "string" &&
                        u.length > 0 &&
                        Array.from(u).length <= 64 &&
                        !/[\x00-\x1F\x7F]/.test(u)
                )
            ) {
                throw new Error("Invalid graphics.json");
            }

            mergedUsers = [...new Set([
                ...graphics.users,
                ...approved.rows.map(row => row.username)
            ])];

            if (mergedUsers.length === graphics.users.length) {
                synced = true;
                break;
            }

            graphics.users = mergedUsers;

            const update = await fetch(url, {
                method: "PUT",
                headers,
                redirect: "error",
                signal: AbortSignal.timeout(15000),
                body: JSON.stringify({
                    message: "Synchronize existing LowTex players",
                    content: Buffer.from(
                        JSON.stringify(graphics, null, 2) + "\n"
                    ).toString("base64"),
                    sha: data.sha,
                    branch
                })
            });

            if (update.status === 409) {
                continue;
            }

            if (!update.ok) {
                throw new Error(
                    `GitHub update failed: ${update.status}`
                );
            }

            synced = true;
            break;
        }

        if (!synced) {
            throw new Error("LowTex synchronization failed");
        }

        for (const username of mergedUsers) {
            await client.query(`
                INSERT INTO lowtex_requests (username, status)
                VALUES ($1, 'approved')
                ON CONFLICT (username)
                DO UPDATE SET
                    status = 'approved',
                    updated_at = NOW()
                WHERE lowtex_requests.status <> 'approved'
            `, [username]);
        }

        await client.query(
            "INSERT INTO migrations (name) VALUES ($1)",
            ["lowtex_initial_import"]
        );

        await client.query("COMMIT");

        console.log(
            `LowTex import completed: ${mergedUsers.length} players`
        );

    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (rollbackError) {
            console.error(
                "LowTex import rollback error:",
                rollbackError.message
            );
        }

        console.error("LowTex import failed:", {
            message: error.message,
            code: error.code,
            detail: error.detail
        });

        throw error;

    } finally {
        client.release();
    }
}

async function initDatabase() {
    await repairLowTexSchema();
    await importLowTex();

    console.log("Database ready");
}

module.exports = { pool, initDatabase };
