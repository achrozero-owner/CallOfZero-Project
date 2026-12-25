
const express = require("express");
const session = require("express-session");
const PgStore = require("connect-pg-simple")(session);
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");
const crypto = require("crypto");
const path = require("path");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { pool, initDatabase } = require("./database");
const createManagerRouter = require("./manager");

const app = express();
const PORT = process.env.PORT || 3000;
const STAFF_USERNAME = process.env.STAFF_USERNAME;
const STAFF_PASSWORD = process.env.STAFF_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_REPO = process.env.GITHUB_REPO ||
    "achrozero-owner/callofzero-server";
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || "main";
const GITHUB_GRAPHICS_PATH =
    process.env.GITHUB_GRAPHICS_PATH || "graphics.json";
const VERSION_URL =
    "https://raw.githubusercontent.com/achrozero-owner/callofzero-server/main/version.js";

if (!STAFF_USERNAME || !STAFF_PASSWORD || !SESSION_SECRET) {
    throw new Error("Missing staff environment variables");
}

const GRAPHICS_URL =
    "https://api.github.com/repos/" +
    GITHUB_REPO +
    "/contents/" +
    GITHUB_GRAPHICS_PATH.split("/")
        .map(encodeURIComponent).join("/");

function githubHeaders() {
    if (!GITHUB_TOKEN) {
        throw new Error("GitHub token is missing");
    }

    return {
        Authorization: "Bearer " + GITHUB_TOKEN,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "CallOfZero-Portal",
        "Content-Type": "application/json"
    };
}

async function readGraphics() {
    const response = await fetch(
        GRAPHICS_URL + "?ref=" +
        encodeURIComponent(GITHUB_BRANCH),
        {
            headers: githubHeaders(),
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(15000)
        }
    );

    if (!response.ok) {
        throw new Error(
            "GitHub read failed: " + response.status
        );
    }

    const file = await response.json();
    const content = Buffer.from(
        file.content,
        "base64"
    ).toString("utf8");

    const graphics = JSON.parse(content);

    if (
        !Array.isArray(graphics.users) ||
        !graphics.users.every(user => typeof user === "string")
    ) {
        throw new Error("Invalid graphics.json structure");
    }

    return {
        sha: file.sha,
        graphics
    };
}

async function syncGraphics(username, action) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const { sha, graphics } = await readGraphics();

        const exists = graphics.users.includes(username);

        if (action === "approve") {
            if (exists) return;

            graphics.users.push(username);

        } else if (action === "remove") {
            if (!exists) return;

            graphics.users = graphics.users.filter(
                user => user !== username
            );

        } else {
            throw new Error("Invalid graphics action");
        }

        const content = Buffer.from(
            JSON.stringify(graphics, null, 2) + "\n",
            "utf8"
        ).toString("base64");

        const response = await fetch(GRAPHICS_URL, {
            method: "PUT",
            headers: githubHeaders(),
            redirect: "error",
            signal: AbortSignal.timeout(15000),
            body: JSON.stringify({
                message: action === "approve"
                    ? "Approve LowTex: " + username
                    : "Remove LowTex: " + username,
                content,
                sha,
                branch: GITHUB_BRANCH
            })
        });

        if (response.ok) {
            console.log(
                "LowTex synchronized:",
                action,
                username
            );

            return;
        }

        if (response.status === 409) {
            await new Promise(resolve =>
                setTimeout(resolve, 500 * (attempt + 1))
            );

            continue;
        }

        throw new Error(
            "GitHub update failed: " + response.status
        );
    }

    throw new Error("GitHub synchronization conflict");
}

app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            "style-src": [
                "'self'",
                "'unsafe-inline'",
                "https://fonts.googleapis.com"
            ],
            "font-src": [
                "'self'",
                "data:",
                "https://fonts.gstatic.com"
            ]
        }
    }
}));

const standardJsonParser = express.json({
    limit: "16kb"
});

app.use((req, res, next) => {
    const requestPath = req.path.toLowerCase();

    if (
        requestPath === "/api/manager" ||
        requestPath.startsWith("/api/manager/")
    ) {
        return next();
    }

    return standardJsonParser(req, res, next);
});

app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");

    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        if (
            !req.is("application/json") ||
            req.get("X-Requested-With") !== "CallOfZero"
        ) {
            return res.status(403).json({
                message: "Invalid request"
            });
        }
    }

    next();
});

app.use(session({
    store: new PgStore({
        pool,
        createTableIfMissing: true
    }),
    name: "coz.staff",
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        maxAge: 8 * 60 * 60 * 1000
    }
}));

const publicLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    message: {
        message: "Too many requests. Please try again later."
    }
});

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    skipSuccessfulRequests: true,
    message: {
        message: "Too many login attempts. Please try again later."
    }
});

function requireStaff(req, res, next) {
    if (!req.session || !req.session.staff) {
        return res.status(401).json({
            message: "Unauthorized"
        });
    }

    next();
}

app.use(
    "/api/manager",
    requireStaff,
    express.json({
        limit: "7mb"
    }),
    createManagerRouter()
);

function secureEqual(a, b) {
    const first = crypto.createHash("sha256")
        .update(String(a)).digest();

    const second = crypto.createHash("sha256")
        .update(String(b)).digest();

    return crypto.timingSafeEqual(first, second);
}

function validUsername(username) {
    return typeof username === "string" &&
        username.length >= 1 &&
        username.length <= 64 &&
        !/[\x00-\x1F\x7F]/.test(username);
}

function validStaffMessage(message) {
    return typeof message === "string" &&
        Array.from(message).length <= 300 &&
        !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(message);
}

function getRequestBody(req) {
    return req.body && typeof req.body === "object"
        ? req.body
        : {};
}

function handleDatabaseError(error, res) {
    console.error("DATABASE ERROR:", {
        message: error.message,
        code: error.code,
        detail: error.detail
    });

    if (error.code === "23505") {
        return res.status(409).json({
            message: "This username already has a request."
        });
    }

    if (error.code === "42P01") {
        return res.status(503).json({
            message: "LowTex database table is unavailable."
        });
    }

    if (
        error.code === "08000" ||
        error.code === "08003" ||
        error.code === "08006" ||
        error.code === "57P01" ||
        error.code === "53300"
    ) {
        return res.status(503).json({
            message: "Database connection unavailable. Please try again."
        });
    }

    return res.status(500).json({
        message: "Unable to process your request. Please try again."
    });
}

let versionCache = null;
let versionCacheTime = 0;

app.get("/api/version", publicLimiter, async (req, res) => {
    if (
        versionCache &&
        Date.now() - versionCacheTime < 60000
    ) {
        return res.json(versionCache);
    }

    try {
        const response = await fetch(VERSION_URL, {
            signal: AbortSignal.timeout(10000)
        });

        if (!response.ok) {
            throw new Error(
                "Version fetch failed: " + response.status
            );
        }

        const data = await response.json();

        if (
            typeof data.latestVersion !== "string" ||
            !data.latestVersion.trim()
        ) {
            throw new Error("Invalid version information");
        }

        let downloadUrl = "";

        if (typeof data.downloadUrl === "string") {
            try {
                const parsedUrl = new URL(data.downloadUrl);

                if (parsedUrl.protocol === "https:") {
                    downloadUrl = parsedUrl.href;
                }

            } catch {
                downloadUrl = "";
            }
        }

        versionCache = {
            latestVersion: data.latestVersion,
            minimumVersion:
                typeof data.minimumVersion === "string"
                    ? data.minimumVersion
                    : "",
            downloadUrl,
            releaseNotes:
                typeof data.releaseNotes === "string"
                    ? data.releaseNotes
                    : ""
        };

        versionCacheTime = Date.now();

        return res.json(versionCache);

    } catch (error) {
        console.error(
            "VERSION API ERROR:",
            error
        );

        if (versionCache) {
            return res.json({
                ...versionCache,
                stale: true
            });
        }

        return res.status(503).json({
            message: "Version information unavailable"
        });
    }
});

function isAllowedAPKUrl(value) {
    try {
        const url = new URL(value);

        return (
            url.protocol === "https:" &&
            url.hostname === "github.com" &&
            /^\/achrozero-owner\/callofzero-server\/releases\/download\/[^/]+\/[^/]+\.apk$/i.test(url.pathname)
        );

    } catch {
        return false;
    }
}

app.get("/api/downloads", publicLimiter, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT total
            FROM apk_download_stats
            WHERE id = 1
        `);

        return res.json({
            downloads: result.rowCount
                ? Number(result.rows[0].total)
                : 0
        });

    } catch (error) {
        console.error("DOWNLOAD COUNT ERROR:", error);

        return res.status(503).json({
            message: "Download count unavailable."
        });
    }
});

app.get("/api/download", publicLimiter, async (req, res) => {
    const configuredUrl = versionCache?.downloadUrl;

    if (!configuredUrl || !isAllowedAPKUrl(configuredUrl)) {
        return res.status(503).json({
            message: "APK download is unavailable."
        });
    }

    const controller = new AbortController();

    req.on("aborted", () => {
        controller.abort();
    });

    res.on("close", () => {
        if (!res.writableEnded) {
            controller.abort();
        }
    });

    try {
        const upstream = await fetch(configuredUrl, {
            method: "GET",
            redirect: "follow",
            cache: "no-store",
            headers: {
                "User-Agent": "CallOfZero-Portal"
            },
            signal: controller.signal
        });

        if (!upstream.ok || !upstream.body) {
            throw new Error(
                "GitHub download failed: " + upstream.status
            );
        }

        const finalHost = new URL(upstream.url).hostname;

        const allowedHosts = [
            "github.com",
            "release-assets.githubusercontent.com",
            "objects.githubusercontent.com",
            "github-releases.githubusercontent.com"
        ];

        if (!allowedHosts.includes(finalHost)) {
            throw new Error("Unexpected download host.");
        }

        const contentLength =
            upstream.headers.get("content-length");

        res.status(200);

        res.set({
            "Content-Type": "application/vnd.android.package-archive",
            "Content-Disposition": 'attachment; filename="CallOfZero-V4.apk"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
        });

        if (
            contentLength &&
            /^\d+$/.test(contentLength)
        ) {
            res.set("Content-Length", contentLength);
        }

        await pipeline(
            Readable.fromWeb(upstream.body),
            res
        );

        try {
            await pool.query(`
                UPDATE apk_download_stats
                SET total = total + 1
                WHERE id = 1
            `);
        } catch (error) {
            console.error("DOWNLOAD COUNT UPDATE ERROR:", error);
        }

    } catch (error) {
        if (controller.signal.aborted) {
            return;
        }

        console.error(
            "APK DOWNLOAD PROXY ERROR:",
            error
        );

        if (!res.headersSent) {
            res.status(502).json({
                message: "Unable to retrieve APK from GitHub."
            });
        } else {
            res.destroy(error);
        }
    }
});

app.post("/api/lowtex/request", publicLimiter, async (req, res) => {
    const body = getRequestBody(req);

    const username = typeof body.username === "string"
        ? body.username.trim()
        : "";

    if (!validUsername(username)) {
        return res.status(400).json({
            message: "Please enter a valid username."
        });
    }

    let message = "";

    if (body.message !== undefined && body.message !== null) {
        if (typeof body.message !== "string") {
            return res.status(400).json({
                message: "Invalid message."
            });
        }

        message = body.message.trim();

        if (!validStaffMessage(message)) {
            return res.status(400).json({
                message: "Message must contain no more than 300 characters and no invalid characters."
            });
        }
    }

    try {
        const result = await pool.query(`
            INSERT INTO lowtex_requests (username, message)
            VALUES ($1, $2)
            ON CONFLICT (username) DO NOTHING
            RETURNING id, username, status
        `, [username, message || null]);

        if (!result.rowCount) {
            return res.status(409).json({
                message: "This username already has a request."
            });
        }

        const row = result.rows[0];

        const cancelToken = crypto
            .createHmac("sha256", SESSION_SECRET)
            .update("lowtex-cancel:" + row.id + ":" + row.username)
            .digest("hex");

        return res.status(201).json({
            username: row.username,
            status: row.status,
            cancelToken
        });

    } catch (error) {
        console.error("LOWTEX REQUEST ERROR:", error);

        return handleDatabaseError(error, res);
    }
});

app.post("/api/lowtex/cancel", publicLimiter, async (req, res) => {
    const body = getRequestBody(req);

    const username = typeof body.username === "string"
        ? body.username.trim()
        : "";

    const token = body.cancelToken;

    if (
        !validUsername(username) ||
        typeof token !== "string" ||
        !/^[a-f0-9]{64}$/.test(token)
    ) {
        return res.status(403).json({
            message: "Cancellation authorization unavailable."
        });
    }

    try {
        const result = await pool.query(`
            SELECT id, username, status
            FROM lowtex_requests
            WHERE username = $1
        `, [username]);

        if (!result.rowCount) {
            return res.json({
                success: true
            });
        }

        const row = result.rows[0];

        const expected = crypto
            .createHmac("sha256", SESSION_SECRET)
            .update("lowtex-cancel:" + row.id + ":" + row.username)
            .digest("hex");

        if (
            !crypto.timingSafeEqual(
                Buffer.from(token, "hex"),
                Buffer.from(expected, "hex")
            )
        ) {
            return res.status(403).json({
                message: "Cancellation authorization unavailable."
            });
        }

        const removed = await pool.query(`
            DELETE FROM lowtex_requests
            WHERE id = $1 AND status = 'pending'
            RETURNING id
        `, [row.id]);

        if (!removed.rowCount) {
            return res.status(409).json({
                message: "Request is no longer pending. Refresh its status."
            });
        }

        return res.json({
            success: true
        });

    } catch (error) {
        return handleDatabaseError(error, res);
    }
});

app.post("/api/lowtex/status", publicLimiter, async (req, res) => {
    const body = getRequestBody(req);

    const username = typeof body.username === "string"
        ? body.username.trim()
        : "";

    if (!validUsername(username)) {
        return res.status(400).json({
            message: "Please enter a valid username."
        });
    }

    try {
        const result = await pool.query(`
            SELECT username, status
            FROM lowtex_requests
            WHERE username = $1
        `, [username]);

        if (!result.rowCount) {
            return res.status(404).json({
                message: "No request found"
            });
        }

        return res.json(result.rows[0]);

    } catch (error) {
        console.error("LOWTEX STATUS ERROR:", error);

        return handleDatabaseError(error, res);
    }
});

app.post("/api/staff/login", loginLimiter, (req, res, next) => {
    const body = getRequestBody(req);
    const username = body.username;
    const password = body.password;

    if (
        typeof username !== "string" ||
        typeof password !== "string"
    ) {
        return res.status(400).json({
            message: "Invalid credentials"
        });
    }

    const usernameMatch =
        secureEqual(username, STAFF_USERNAME);

    const passwordMatch =
        secureEqual(password, STAFF_PASSWORD);

    if (!usernameMatch || !passwordMatch) {
        return res.status(401).json({
            message: "Incorrect username or password"
        });
    }

    req.session.regenerate(error => {
        if (error) return next(error);

        req.session.staff = true;

        req.session.save(error => {
            if (error) return next(error);

            res.json({
                success: true
            });
        });
    });
});

app.get("/api/staff/session", requireStaff, (req, res) => {
    res.json({
        authenticated: true
    });
});

app.post("/api/staff/logout", requireStaff, (req, res, next) => {
    req.session.destroy(error => {
        if (error) return next(error);

        res.clearCookie("coz.staff", {
            httpOnly: true,
            secure: true,
            sameSite: "strict"
        });

        res.json({
            success: true
        });
    });
});

app.get("/api/staff/requests", requireStaff, async (req, res, next) => {
    try {
        const result = await pool.query(`
            SELECT id, username, status, message
            FROM lowtex_requests
            ORDER BY created_at DESC
        `);

        const pending = result.rows.filter(
            row => row.status === "pending"
        );

        const approved = result.rows.filter(
            row => row.status === "approved"
        ).map(row => ({
            id: row.id,
            username: row.username,
            status: row.status
        }));

        const denied = result.rows.filter(
            row => row.status === "denied"
        );

        res.json({
            counts: {
                pending: pending.length,
                approved: approved.length,
                denied: denied.length
            },
            pending,
            approved
        });

    } catch (error) {
        next(error);
    }
});

app.post("/api/staff/requests/:id", requireStaff, async (req, res, next) => {
    const id = req.params.id;
    const body = getRequestBody(req);
    const action = body.action;

    if (!/^\d{1,18}$/.test(id)) {
        return res.status(400).json({
            message: "Invalid request ID"
        });
    }

    if (!["approve", "deny", "remove"].includes(action)) {
        return res.status(400).json({
            message: "Invalid action"
        });
    }

    let client;
    let transaction = false;
    let githubUpdated = false;

    try {
        client = await pool.connect();

        await client.query("BEGIN");
        transaction = true;

        const result = await client.query(`
            SELECT id, username, status
            FROM lowtex_requests
            WHERE id = $1
            FOR UPDATE
        `, [id]);

        if (!result.rowCount) {
            await client.query("ROLLBACK");
            transaction = false;

            return res.status(404).json({
                message: "Request not found"
            });
        }

        const player = result.rows[0];

        const expectedStatus = action === "remove"
            ? "approved"
            : "pending";

        if (player.status !== expectedStatus) {
            await client.query("ROLLBACK");
            transaction = false;

            return res.status(409).json({
                message: "Request no longer available"
            });
        }

        if (action === "approve" || action === "remove") {
            try {
                await syncGraphics(
                    player.username,
                    action
                );

                githubUpdated = true;

            } catch (error) {
                console.error(
                    "LOWTEX GITHUB SYNC ERROR:",
                    error
                );

                await client.query("ROLLBACK");
                transaction = false;

                return res.status(502).json({
                    message: "LowTex synchronization failed. Please try again."
                });
            }
        }

        if (action === "approve" || action === "deny") {
            const status = action === "approve"
                ? "approved"
                : "denied";

            await client.query(`
                UPDATE lowtex_requests
                SET status = $1, updated_at = NOW()
                WHERE id = $2
            `, [status, id]);

        } else {
            await client.query(`
                DELETE FROM lowtex_requests
                WHERE id = $1
            `, [id]);
        }

        await client.query("COMMIT");
        transaction = false;

        res.json({
            success: true,
            username: player.username,
            action
        });

    } catch (error) {
        if (client && transaction) {
            try {
                await client.query("ROLLBACK");

            } catch (rollbackError) {
                console.error(
                    "ROLLBACK ERROR:",
                    rollbackError
                );
            }
        }

        if (githubUpdated) {
            console.error(
                "GitHub updated but database transaction failed:",
                id,
                action,
                error
            );

            return res.status(503).json({
                message: "Database synchronization failed. Please retry the action."
            });
        }

        next(error);

    } finally {
        if (client) {
            client.release();
        }
    }
});

app.get("/dashboard.html", (req, res) => {
    if (!req.session.staff) {
        return res.redirect("/staff.html");
    }

    res.set("Cache-Control", "no-store");

    res.sendFile(
        path.join(__dirname, "public", "dashboard.html")
    );
});

app.use(express.static(
    path.join(__dirname, "public"),
    {
        redirect: false
    }
));

app.use((error, req, res, next) => {
    console.error("SERVER ERROR:", {
        method: req.method,
        path: req.originalUrl,
        message: error.message,
        code: error.code,
        detail: error.detail,
        stack: error.stack
    });

    if (res.headersSent) {
        return next(error);
    }

    if (error.type === "entity.parse.failed") {
        return res.status(400).json({
            message: "Invalid request data."
        });
    }

    if (error.type === "entity.too.large") {
        return res.status(413).json({
            message: "Request data is too large."
        });
    }

    if (error.code && (
        error.code.startsWith("08") ||
        error.code === "53300" ||
        error.code === "57P01"
    )) {
        return res.status(503).json({
            message: "Database connection unavailable. Please try again."
        });
    }

    return res.status(500).json({
        message: "Internal server error"
    });
});

initDatabase()
    .then(() => {
        app.listen(PORT, "0.0.0.0", () => {
            console.log("Call Of Zero website running");

            console.log(
                "GitHub LowTex integration:",
                GITHUB_TOKEN ? "Configured" : "Not configured"
            );

            console.log(
                "COZ Manager integration:",
                process.env.MANAGER_GITHUB_TOKEN
                    ? "Configured"
                    : "Not configured"
            );
        });
    })
    .catch(error => {
        console.error("DATABASE INITIALIZATION ERROR:", error);
        process.exit(1);
    });
