
const { Pool } = require("pg");

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
});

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

        const filePath = file.split("/").map(encodeURIComponent).join("/");
        const url = `https://api.github.com/repos/${repo}/contents/${filePath}`;

        const headers = {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "CallOfZero-Portal",
            "Content-Type": "application/json"
        };

        const approved = await client.query(
            "SELECT DISTINCT username FROM lowtex_requests WHERE status = 'approved'"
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
                throw new Error(`GitHub read failed: ${response.status}`);
            }

            const data = await response.json();

            const graphics = JSON.parse(
                Buffer.from(data.content, "base64").toString("utf8")
            );

            if (
                !Array.isArray(graphics.users) ||
                !graphics.users.every(
                    u => typeof u === "string" &&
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
                throw new Error(`GitHub update failed: ${update.status}`);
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
                SELECT $1, 'approved'
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM lowtex_requests
                    WHERE LOWER(username) = LOWER($1)
                    AND status = 'approved'
                )
            `, [username]);
        }

        await client.query(
            "INSERT INTO migrations (name) VALUES ($1)",
            ["lowtex_initial_import"]
        );

        await client.query("COMMIT");

        console.log(`LowTex import completed: ${mergedUsers.length} players`);

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function initDatabase() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS lowtex_requests (
            id BIGSERIAL PRIMARY KEY,
            username VARCHAR(64) NOT NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'approved', 'denied')),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS migrations (
            name VARCHAR(100) PRIMARY KEY,
            completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);

    await pool.query(`
        ALTER TABLE lowtex_requests
        ADD COLUMN IF NOT EXISTS owner_id VARCHAR(36)
    `);

    await pool.query(`
        ALTER TABLE lowtex_requests
        DROP CONSTRAINT IF EXISTS lowtex_requests_username_key
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS lowtex_requests_owner_status_idx
        ON lowtex_requests (owner_id, status)
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS lowtex_requests_created_idx
        ON lowtex_requests (created_at DESC)
    `);

    await importLowTex();

    console.log("Database ready");
}

module.exports = { pool, initDatabase };
