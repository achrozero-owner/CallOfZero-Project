
const express = require("express");
const rateLimit = require("express-rate-limit");
const { TextDecoder } = require("util");
const crypto = require("crypto");

module.exports = function createManagerRouter() {
    const router = express.Router();

    const repository = "achrozero-owner/CallOfZero-Project";
    const branch = "main";
    const maxSize = 1024 * 1024;

    const releaseRepository =
        process.env.GITHUB_REPO ||
        "achrozero-owner/callofzero-server";

    const releaseBranch =
        process.env.GITHUB_BRANCH || "main";

    const versionPath = "version.js";

    const allowedExtensions =
        /\.(html|css|js|json|md|txt|svg)$/i;

    const MAX_APK_SIZE = 50 * 1024 * 1024;
    const CHUNK_SIZE = 2 * 1024 * 1024;
    const MAX_UPLOAD_AGE = 30 * 60 * 1000;

    const releaseUploads = new Map();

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
            throw new Error(
                "Manager token is not configured."
            );
        }

        return {
            Authorization: "Bearer " + token,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "COZ-Manager",
            "Content-Type": "application/json"
        };
    }

    function releaseHeaders() {
        const token = process.env.GITHUB_TOKEN;

        if (!token) {
            throw new Error(
                "Release GitHub token is not configured."
            );
        }

        return {
            Authorization: "Bearer " + token,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "COZ-Manager-Release",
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
            const error = new Error(
                "GitHub request failed."
            );

            error.status = response.status;
            throw error;
        }

        return response.json();
    }

    async function releaseGithub(
        endpoint,
        options = {}
    ) {
        const response = await fetch(
            "https://api.github.com/repos/" +
            releaseRepository + endpoint,
            {
                ...options,
                headers: {
                    ...releaseHeaders(),
                    ...(options.headers || {})
                },
                redirect: "error",
                signal: AbortSignal.timeout(30000)
            }
        );

        if (response.status === 204) {
            return {};
        }

        let data = {};

        try {
            data = await response.json();
        } catch {
            data = {};
        }

        if (!response.ok) {
            const error = new Error(
                data.message || "Release GitHub request failed."
            );

            error.status = response.status;
            throw error;
        }

        return data;
    }

    function fileEndpoint(filePath) {
        return "/contents/" +
            filePath.split("/")
                .map(encodeURIComponent)
                .join("/");
    }

    function fail(error, res) {
        console.error(
            "MANAGER ERROR:",
            error.message
        );

        if (
            error.status === 409 ||
            error.status === 422
        ) {
            return res.status(409).json({
                message:
                    "Repository conflict. Refresh the file."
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

    function cleanUploads() {
        const now = Date.now();

        for (const [id, upload] of releaseUploads) {
            if (now - upload.createdAt > MAX_UPLOAD_AGE) {
                releaseUploads.delete(id);
            }
        }
    }

    function validVersion(value) {
        return typeof value === "string" &&
            /^[vV]?[0-9]{1,6}(\.[0-9]{1,6}){0,3}$/.test(value);
    }

    function compareVersions(first, second) {
        const a = first.replace(/^[vV]/, "").split(".");
        const b = second.replace(/^[vV]/, "").split(".");

        const length = Math.max(a.length, b.length);

        for (let i = 0; i < length; i++) {
            const x = Number(a[i] || 0);
            const y = Number(b[i] || 0);

            if (x !== y) {
                return x - y;
            }
        }

        return 0;
    }

    function getUpload(req) {
        cleanUploads();

        const id = req.params.id;

        if (
            typeof id !== "string" ||
            !/^[a-f0-9]{64}$/.test(id)
        ) {
            return null;
        }

        const upload = releaseUploads.get(id);

        if (
            !upload ||
            upload.sessionId !== req.sessionID
        ) {
            return null;
        }

        return upload;
    }

    async function readVersionFile() {
        const file = await releaseGithub(
            "/contents/" +
            encodeURIComponent(versionPath) +
            "?ref=" +
            encodeURIComponent(releaseBranch)
        );

        if (
            file.type !== "file" ||
            file.encoding !== "base64"
        ) {
            throw new Error(
                "Invalid version.js repository file."
            );
        }

        const content = Buffer.from(
            file.content,
            "base64"
        ).toString("utf8");

        const data = JSON.parse(content);

        if (
            typeof data.latestVersion !== "string" ||
            !Number.isInteger(data.versionCode)
        ) {
            throw new Error(
                "Invalid existing release configuration."
            );
        }

        return {
            sha: file.sha,
            data
        };
    }

    async function updateVersionFile(
        upload,
        downloadUrl
    ) {
        const current = await readVersionFile();

        const next = {
            ...current.data,
            latestVersion: upload.version,
            versionCode: current.data.versionCode + 1,
            minimumVersion: upload.minimumVersion,
            downloadUrl,
            releaseNotes: upload.releaseNotes
        };

        const content = Buffer.from(
            JSON.stringify(next, null, 2) + "\n",
            "utf8"
        ).toString("base64");

        await releaseGithub(
            "/contents/" +
            encodeURIComponent(versionPath),
            {
                method: "PUT",
                body: JSON.stringify({
                    message:
                        "Publish Call Of Zero " +
                        upload.version +
                        " release configuration",
                    content,
                    sha: current.sha,
                    branch: releaseBranch
                })
            }
        );

        return next;
    }

    router.get("/status", (req, res) => {
        res.json({
            authenticated: true,
            configured: Boolean(
                process.env.MANAGER_GITHUB_TOKEN
            ),
            repository,
            branch,
            maxFileSize: maxSize,
            releaseRepository,
            releaseConfigured: Boolean(
                process.env.GITHUB_TOKEN
            ),
            maxApkSize: MAX_APK_SIZE,
            chunkSize: CHUNK_SIZE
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
                    message:
                        "Repository listing is incomplete."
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
                file.content,
                "base64"
            );

            const content = new TextDecoder(
                "utf-8",
                { fatal: true }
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
                    message:
                        "File changed on GitHub. Refresh before committing."
                });
            }

            const result = await github(
                fileEndpoint(filePath),
                {
                    method: "PUT",
                    body: JSON.stringify({
                        message: message.trim(),
                        content: Buffer.from(
                            content,
                            "utf8"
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

    router.post("/release/start", async (req, res) => {
        cleanUploads();

        const body = req.body || {};

        const version = body.version;
        const minimumVersion = body.minimumVersion;
        const releaseNotes = body.releaseNotes;
        const fileSize = body.fileSize;

        if (
            !validVersion(version) ||
            !validVersion(minimumVersion) ||
            compareVersions(minimumVersion, version) > 0 ||
            typeof releaseNotes !== "string" ||
            releaseNotes.length > 2000 ||
            !Number.isSafeInteger(fileSize) ||
            fileSize < 1 ||
            fileSize > MAX_APK_SIZE
        ) {
            return res.status(400).json({
                message: "Invalid release information."
            });
        }

        if (
            [...releaseUploads.values()].some(
                item => item.sessionId === req.sessionID
            )
        ) {
            return res.status(409).json({
                message:
                    "You already have an active APK upload."
            });
        }

        if (releaseUploads.size >= 2) {
            return res.status(429).json({
                message:
                    "Release upload capacity is currently full."
            });
        }

        try {
            const existing = await readVersionFile();

            if (
                compareVersions(
                    version,
                    existing.data.latestVersion
                ) <= 0
            ) {
                return res.status(409).json({
                    message:
                        "New release version must be greater than the current version."
                });
            }

            const tag = version.replace(/^[vV]/, "v");

            const release = await releaseGithub(
                "/releases",
                {
                    method: "POST",
                    body: JSON.stringify({
                        tag_name: tag,
                        target_commitish: releaseBranch,
                        name: "Call Of Zero " + version,
                        body: releaseNotes,
                        draft: true,
                        prerelease: false
                    })
                }
            );

            const id = crypto.randomBytes(32).toString("hex");

            const upload = {
                id,
                sessionId: req.sessionID,
                releaseId: release.id,
                uploadUrl: release.upload_url,
                version,
                minimumVersion,
                releaseNotes,
                fileSize,
                chunkCount: Math.ceil(
                    fileSize / CHUNK_SIZE
                ),
                chunks: [],
                receivedBytes: 0,
                createdAt: Date.now(),
                assetUploaded: false,
                releasePublished: false,
                downloadUrl: ""
            };

            releaseUploads.set(id, upload);

            res.status(201).json({
                success: true,
                uploadId: id,
                chunkSize: CHUNK_SIZE,
                chunkCount: upload.chunkCount,
                maxApkSize: MAX_APK_SIZE
            });

        } catch (error) {
            console.error(
                "RELEASE START ERROR:",
                error.message
            );

            res.status(
                error.status === 422 ? 409 : 502
            ).json({
                message:
                    error.status === 422
                        ? "This release tag already exists."
                        : "Unable to create GitHub draft release."
            });
        }
    });

    router.post("/release/:id/chunk", (req, res) => {
        const upload = getUpload(req);

        if (!upload) {
            return res.status(404).json({
                message: "Upload session not found."
            });
        }

        if (
            upload.assetUploaded ||
            upload.releasePublished
        ) {
            return res.status(409).json({
                message: "APK upload is already complete."
            });
        }

        const body = req.body || {};

        const index = body.index;
        const encoded = body.data;

        if (
            !Number.isInteger(index) ||
            index !== upload.chunks.length ||
            index < 0 ||
            index >= upload.chunkCount ||
            typeof encoded !== "string" ||
            encoded.length > Math.ceil(
                CHUNK_SIZE * 4 / 3
            ) + 8 ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)
        ) {
            return res.status(400).json({
                message: "Invalid APK chunk."
            });
        }

        const chunk = Buffer.from(encoded, "base64");

        if (chunk.toString("base64") !== encoded) {
            return res.status(400).json({
                message: "Invalid base64 encoding."
            });
        }

        const expectedSize = Math.min(
            CHUNK_SIZE,
            upload.fileSize - upload.receivedBytes
        );

        if (
            chunk.length !== expectedSize ||
            upload.receivedBytes + chunk.length >
                upload.fileSize
        ) {
            return res.status(400).json({
                message: "Invalid APK chunk size."
            });
        }

        upload.chunks.push(chunk);
        upload.receivedBytes += chunk.length;

        res.json({
            success: true,
            receivedChunks: upload.chunks.length,
            totalChunks: upload.chunkCount,
            receivedBytes: upload.receivedBytes,
            totalBytes: upload.fileSize
        });
    });

    router.post("/release/:id/publish", async (req, res) => {
        const upload = getUpload(req);

        if (!upload) {
            return res.status(404).json({
                message: "Upload session not found."
            });
        }

        if (
            upload.receivedBytes !== upload.fileSize ||
            upload.chunks.length !== upload.chunkCount
        ) {
            return res.status(400).json({
                message: "APK upload is incomplete."
            });
        }

        try {
            if (!upload.assetUploaded) {
                const apk = Buffer.concat(
                    upload.chunks,
                    upload.fileSize
                );

                if (
                    apk.length < 4 ||
                    apk.readUInt32LE(0) !== 0x04034b50
                ) {
                    return res.status(400).json({
                        message:
                            "The selected file is not a valid APK archive."
                    });
                }

                const major = upload.version
                    .replace(/^[vV]/, "")
                    .split(".")[0];

                const filename =
                    "CallOfZero-V" + major + ".apk";

                const uploadUrl = new URL(
                    upload.uploadUrl.replace(
                        /\{\?name,label\}$/,
                        ""
                    )
                );

                if (
                    uploadUrl.protocol !== "https:" ||
                    uploadUrl.hostname !== "uploads.github.com"
                ) {
                    throw new Error(
                        "Invalid GitHub upload endpoint."
                    );
                }

                uploadUrl.searchParams.set(
                    "name",
                    filename
                );

                const assetResponse = await fetch(
                    uploadUrl,
                    {
                        method: "POST",
                        headers: {
                            Authorization:
                                "Bearer " +
                                process.env.GITHUB_TOKEN,
                            Accept:
                                "application/vnd.github+json",
                            "X-GitHub-Api-Version":
                                "2022-11-28",
                            "User-Agent":
                                "COZ-Manager-Release",
                            "Content-Type":
                                "application/vnd.android.package-archive",
                            "Content-Length":
                                String(apk.length)
                        },
                        body: apk,
                        redirect: "error",
                        signal: AbortSignal.timeout(120000)
                    }
                );

                if (!assetResponse.ok) {
                    throw new Error(
                        "GitHub APK upload failed: " +
                        assetResponse.status
                    );
                }

                const asset = await assetResponse.json();

                const parsed = new URL(
                    asset.browser_download_url
                );

                if (
                    parsed.protocol !== "https:" ||
                    parsed.hostname !== "github.com" ||
                    !parsed.pathname.startsWith(
                        "/" + releaseRepository +
                        "/releases/download/"
                    ) ||
                    !parsed.pathname.toLowerCase().endsWith(".apk")
                ) {
                    throw new Error(
                        "GitHub returned an invalid APK URL."
                    );
                }

                upload.downloadUrl =
                    asset.browser_download_url;

                upload.assetUploaded = true;

                upload.chunks = [];
            }

            if (!upload.releasePublished) {
                await releaseGithub(
                    "/releases/" + upload.releaseId,
                    {
                        method: "PATCH",
                        body: JSON.stringify({
                            draft: false,
                            prerelease: false
                        })
                    }
                );

                upload.releasePublished = true;
            }

            const updated = await updateVersionFile(
                upload,
                upload.downloadUrl
            );

            releaseUploads.delete(upload.id);

            res.json({
                success: true,
                published: true,
                version: updated.latestVersion,
                versionCode: updated.versionCode,
                minimumVersion: updated.minimumVersion,
                downloadUrl: updated.downloadUrl,
                releaseNotes: updated.releaseNotes
            });

        } catch (error) {
            console.error(
                "RELEASE PUBLISH ERROR:",
                error.message
            );

            res.status(502).json({
                message:
                    upload.releasePublished
                        ? "Release was published, but version.js synchronization failed. Retry publishing to finish synchronization."
                        : upload.assetUploaded
                            ? "APK uploaded. Publishing can be retried."
                            : "Unable to upload or publish APK."
            });
        }
    });

    router.delete("/release/:id", async (req, res) => {
        const upload = getUpload(req);

        if (!upload) {
            return res.status(404).json({
                message: "Upload session not found."
            });
        }

        if (upload.releasePublished) {
            return res.status(409).json({
                message:
                    "A published release cannot be cancelled here."
            });
        }

        try {
            await releaseGithub(
                "/releases/" + upload.releaseId,
                {
                    method: "DELETE"
                }
            );

            releaseUploads.delete(upload.id);

            res.json({
                success: true
            });

        } catch (error) {
            console.error(
                "RELEASE CANCEL ERROR:",
                error.message
            );

            res.status(502).json({
                message:
                    "Unable to remove the draft release."
            });
        }
    });

    return router;
};
