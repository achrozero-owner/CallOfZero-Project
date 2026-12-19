
const express = require("express");
const session = require("express-session");
const PgStore = require("connect-pg-simple")(session);
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");
const crypto = require("crypto");
const path = require("path");
const { pool, initDatabase } = require("./database");

const app = express();
const PORT = process.env.PORT || 3000;
const STAFF_USERNAME = process.env.STAFF_USERNAME;
const STAFF_PASSWORD = process.env.STAFF_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;

const SESSION_DURATION = 30 * 24 * 60 * 60 * 1000;

const VERSION_URL =
    "https://raw.githubusercontent.com/achrozero-owner/callofzero-server/main/version.js";

if (!STAFF_USERNAME || !STAFF_PASSWORD || !SESSION_SECRET) {
    throw new Error("Missing staff environment variables");
}

app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "16kb" }));

app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");

    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        if (!req.is("application/json") ||
            req.get("X-Requested-With") !== "CallOfZero") {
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
        createTableIfMissing: true,
        ttl: SESSION_DURATION / 1000
    }),
    name: "coz.staff",
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        maxAge: SESSION_DURATION,
        path: "/"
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
    if (!req.session.staff) {
        return res.status(401).json({
            message: "Unauthorized"
        });
    }

    next();
}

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

let versionCache = null;
let versionCacheTime = 0;

app.get("/api/version", publicLimiter, async (req, res) => {
    if (versionCache && Date.now() - versionCacheTime < 60000) {
        return res.json(versionCache);
    }

    try {
        const response = await fetch(VERSION_URL, {
            signal: AbortSignal.timeout(8000),
            redirect: "error"
        });

        if (!response.ok) {
            throw new Error("Version unavailable");
        }

        const source = await response.json();

        function readField(name) {
            return typeof source[name] === "string"
                ? source[name] : "";
        }

        const latestVersion = readField("latestVersion");

        if (!latestVersion) {
            throw new Error("Invalid version format");
        }

        let downloadUrl = readField("downloadUrl");

        try {
            if (new URL(downloadUrl).protocol !== "https:") {
                downloadUrl = "";
            }
        } catch {
            downloadUrl = "";
        }

        versionCache = {
            latestVersion,
            minimumVersion: readField("minimumVersion"),
            downloadUrl,
            releaseNotes: readField("releaseNotes")
        };

        versionCacheTime = Date.now();

        res.json(versionCache);

    } catch (error) {
        console.error("Version API:", error.message);

        if (versionCache) {
            return res.json({
                ...versionCache,
                stale: true
            });
        }

        res.status(503).json({
            message: "Version information unavailable"
        });
    }
});

app.post("/api/lowtex/request", publicLimiter, async (req, res) => {
    const username = typeof req.body.username === "string"
        ? req.body.username.trim() : "";

    if (!validUsername(username)) {
        return res.status(400).json({
            message: "Invalid username"
        });
    }

    const result = await pool.query(`
        INSERT INTO lowtex_requests (username)
        VALUES ($1)
        ON CONFLICT (username) DO NOTHING
        RETURNING username, status
    `, [username]);

    if (!result.rowCount) {
        return res.status(409).json({
            message: "Request already exists"
        });
    }

    res.status(201).json(result.rows[0]);
});

app.post("/api/lowtex/status", publicLimiter, async (req, res) => {
    const username = typeof req.body.username === "string"
        ? req.body.username.trim() : "";

    if (!validUsername(username)) {
        return res.status(400).json({
            message: "Invalid username"
        });
    }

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

    res.json(result.rows[0]);
});

app.post("/api/staff/login", loginLimiter, (req, res, next) => {
    const username = req.body.username;
    const password = req.body.password;

    if (typeof username !== "string" ||
        typeof password !== "string") {
        return res.status(400).json({
            message: "Invalid credentials"
        });
    }

    const usernameMatch = secureEqual(username, STAFF_USERNAME);
    const passwordMatch = secureEqual(password, STAFF_PASSWORD);

    if (!usernameMatch || !passwordMatch) {
        return res.status(401).json({
            message: "Incorrect username or password"
        });
    }

    req.session.regenerate(error => {
        if (error) return next(error);

        req.session.staff = true;
        req.session.cookie.maxAge = SESSION_DURATION;

        req.session.save(error => {
            if (error) return next(error);

            res.json({ success: true });
        });
    });
});

app.get("/api/staff/session", requireStaff, (req, res) => {
    res.json({ authenticated: true });
});

app.post("/api/staff/logout", requireStaff, (req, res, next) => {
    req.session.destroy(error => {
        if (error) return next(error);

        res.clearCookie("coz.staff", {
            httpOnly: true,
            secure: true,
            sameSite: "strict",
            path: "/"
        });

        res.json({ success: true });
    });
});

app.get("/api/staff/requests", requireStaff, async (req, res) => {
    const result = await pool.query(`
        SELECT id, username, status
        FROM lowtex_requests
        ORDER BY created_at DESC
    `);

    const pending = result.rows.filter(
        row => row.status === "pending"
    );

    const approved = result.rows.filter(
        row => row.status === "approved"
    );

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
});

app.post("/api/staff/requests/:id", requireStaff, async (req, res) => {
    const id = req.params.id;
    const action = req.body.action;

    if (!/^\d{1,18}$/.test(id)) {
        return res.status(400).json({
            message: "Invalid request ID"
        });
    }

    let result;

    if (action === "approve" || action === "deny") {
        const status = action === "approve"
            ? "approved" : "denied";

        result = await pool.query(`
            UPDATE lowtex_requests
            SET status = $1, updated_at = NOW()
            WHERE id = $2 AND status = 'pending'
        `, [status, id]);

    } else if (action === "remove") {
        result = await pool.query(`
            DELETE FROM lowtex_requests
            WHERE id = $1 AND status = 'approved'
        `, [id]);

    } else {
        return res.status(400).json({
            message: "Invalid action"
        });
    }

    if (!result.rowCount) {
        return res.status(409).json({
            message: "Request no longer available"
        });
    }

    res.json({ success: true });
});

app.get("/staff.html", (req, res) => {
    res.set("Cache-Control", "no-store");

    if (req.session.staff) {
        return res.redirect("/dashboard.html");
    }

    res.sendFile(path.join(__dirname, "public", "staff.html"));
});

app.get("/dashboard.html", (req, res) => {
    if (!req.session.staff) {
        return res.redirect("/staff.html");
    }

    res.set("Cache-Control", "no-store");

    res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

app.use(express.static(path.join(__dirname, "public"), {
    redirect: false
}));

app.use((error, req, res, next) => {
    console.error(error.message);

    res.status(500).json({
        message: "Internal server error"
    });
});

initDatabase()
    .then(() => {
        app.listen(PORT, "0.0.0.0", () => {
            console.log("Call Of Zero website running");
        });
    })
    .catch(error => {
        console.error(error.message);
        process.exit(1);
    });
