const express = require("express");
const rateLimit = require("express-rate-limit");
const { TextDecoder } = require("util");

module.exports = function createManagerRouter() {
    const router = express.Router();

    const repository = "achrozero-owner/CallOfZero-Project";
    const branch = "main";
    const maxSize = 1024 * 1024;

    const allowedExtensions = /\.(html|css|js|json|md|txt|svg)$/i;

    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");

        if (!req.session || !req.session.staff) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        next();
    });

    router.use(rateLimit({
        windowMs: 60000,
        limit: 60,
        message: {
            message: "Too many manager requests."
        }
    }));

    function validPath(value) {
        return typeof value === "string" &&
            value.length <= 240 &&
            /^public\/[a-zA-Z0-9_.\/-]+$/.test(value) &&
            value.split("/").every(part =>
                part.length > 0 &&
                !part.startsWith(".")
            ) &&
            allowedExtensions.test(value);
    }

    function headers() {
        const token = process.env.MANAGER_GITHUB_TOKEN;

        if (!token) {
            throw new Error("Manager token is not configured.");
        }

        return {
            Authorization: "Bearer " + token,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "COZ-Manager",
            "Content-Type": "application/json"
        };
    }

    async function github(endpoint, options = {}) {
        const response = await fetch(
            "https://api.github.com/repos/" +
            repository + endpoint,
            {
                ...options,
                headers: headers(),
                redirect: "error",
                signal: AbortSignal.timeout(15000)
            }
        );

        if (!response.ok) {
            const error = new Error("GitHub request failed.");
            error.status = response.status;
            throw error;
        }

        return response.json();
    }

    function fileEndpoint(filePath) {
        return "/contents/" +
            filePath.split("/")
                .map(encodeURIComponent)
                .join("/");
    }

    function fail(error, res) {
        console.error("MANAGER ERROR:", error.message);

        if (error.status === 409 ||
            error.status === 422) {
            return res.status(409).json({
                message: "Repository conflict. Refresh the file."
            });
        }

        if (error.status === 404) {
            return res.status(404).json({
                message: "File not found."
            });
        }

        return res.status(502).json({
            message: "Repository connection unavailable."
        });
    }

    router.get("/status", (req, res) => {
        res.json({
            authenticated: true,
            configured: Boolean(
                process.env.MANAGER_GITHUB_TOKEN
            ),
            repository,
            branch,
            maxFileSize: maxSize
        });
    });

    router.get("/files", async (req, res) => {
        try {
            const data = await github(
                "/git/trees/" +
                encodeURIComponent(branch) +
                "?recursive=1"
            );

            if (data.truncated) {
                return res.status(503).json({
                    message: "Repository listing is incomplete."
                });
            }

            const files = data.tree
                .filter(item =>
                    item.type === "blob" &&
                    validPath(item.path) &&
                    item.size <= maxSize
                )
                .map(item => ({
                    path: item.path,
                    size: item.size,
                    sha: item.sha
                }));

            res.json({
                repository,
                branch,
                files
            });

        } catch (error) {
            fail(error, res);
        }
    });

    router.get("/file", async (req, res) => {
        const filePath = req.query.path;

        if (!validPath(filePath)) {
            return res.status(400).json({
                message: "Invalid file path."
            });
        }

        try {
            const file = await github(
                fileEndpoint(filePath) +
                "?ref=" + encodeURIComponent(branch)
            );

            if (
                file.type !== "file" ||
                file.size > maxSize ||
                file.encoding !== "base64"
            ) {
                return res.status(400).json({
                    message: "Unsupported file."
                });
            }

            const bytes = Buffer.from(
                file.content, "base64"
            );

            const content = new TextDecoder(
                "utf-8", { fatal: true }
            ).decode(bytes);

            if (content.includes("\0")) {
                return res.status(400).json({
                    message: "Binary files are unsupported."
                });
            }

            res.json({
                path: filePath,
                sha: file.sha,
                content
            });

        } catch (error) {
            fail(error, res);
        }
    });

    router.put("/file", async (req, res) => {
        const body = req.body || {};

        const filePath = body.path;
        const content = body.content;
        const sha = body.sha;
        const message = body.message;

        if (
            !validPath(filePath) ||
            typeof content !== "string" ||
            content.includes("\0") ||
            Buffer.byteLength(content, "utf8") > maxSize ||
            typeof sha !== "string" ||
            !/^[a-f0-9]{40}$/.test(sha) ||
            typeof message !== "string" ||
            !message.trim() ||
            message.length > 160 ||
            body.confirmed !== true
        ) {
            return res.status(400).json({
                message: "Invalid commit request."
            });
        }

        try {
            const current = await github(
                fileEndpoint(filePath) +
                "?ref=" + encodeURIComponent(branch)
            );

            if (current.sha !== sha) {
                return res.status(409).json({
                    message: "File changed on GitHub. Refresh before committing."
                });
            }

            const result = await github(
                fileEndpoint(filePath),
                {
                    method: "PUT",
                    body: JSON.stringify({
                        message: message.trim(),
                        content: Buffer.from(
                            content, "utf8"
                        ).toString("base64"),
                        sha,
                        branch
                    })
                }
            );

            res.json({
                success: true,
                path: filePath,
                sha: result.content.sha,
                commit: result.commit.sha
            });

        } catch (error) {
            fail(error, res);
        }
    });

    return router;
};
