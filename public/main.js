
const versionText = document.getElementById("version");
const releaseNotes = document.getElementById("releaseNotes");
const downloadButton = document.getElementById("downloadButton");
const downloadCount = document.getElementById("downloadCount");
const messageToggle = document.getElementById("messageToggle");
const staffMessage = document.getElementById("staffMessage");

function setMessageExpanded(expanded) {
    staffMessage.hidden = !expanded;
    messageToggle.textContent = expanded ? "−" : "+";
    messageToggle.setAttribute("aria-expanded", String(expanded));
    messageToggle.setAttribute(
        "aria-label",
        expanded ? "Remove message to staff" : "Add message to staff"
    );

    if (!expanded) staffMessage.value = "";
}

messageToggle.addEventListener("click", () => {
    setMessageExpanded(staffMessage.hidden);

    if (!staffMessage.hidden) staffMessage.focus();
});

const usernameInput = document.getElementById("username");
const requestButton = document.getElementById("requestButton");
const requestStatusList = document.getElementById("requestStatusList");

const popup = document.getElementById("popup");
const popupIcon = document.getElementById("popupIcon");
const popupTitle = document.getElementById("popupTitle");
const popupMessage = document.getElementById("popupMessage");
const popupUsername = document.getElementById("popupUsername");
const popupStatus = document.getElementById("popupStatus");
const popupClose = document.getElementById("popupClose");

const requestRemovePopup = document.getElementById("requestRemovePopup");
const requestRemoveMessage = document.getElementById("requestRemoveMessage");
const cancelRequestRemove = document.getElementById("cancelRequestRemove");
const confirmRequestRemove = document.getElementById("confirmRequestRemove");

const downloadPopup = document.getElementById("downloadPopup");
const downloadTitle = document.getElementById("downloadTitle");
const downloadPercent = document.getElementById("downloadPercent");
const downloadProgress = document.getElementById("downloadProgress");
const downloadProgressFill = document.getElementById("downloadProgressFill");
const downloadSize = document.getElementById("downloadSize");
const downloadSpeed = document.getElementById("downloadSpeed");
const downloadError = document.getElementById("downloadError");
const cancelDownload = document.getElementById("cancelDownload");

const REQUEST_STORAGE_KEY = "coz_lowtex_requests";
const LEGACY_STORAGE_KEY = "coz_lowtex_request";
const MAX_REQUESTS = 2;

let downloadUrl = "";
let busy = false;
let downloading = false;
let savedRequests = [];
let checkingRequests = false;
let downloadController = null;
let selectedRequestUsername = null;

async function api(url, data) {
    const options = {
        method: data === undefined ? "GET" : "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "CallOfZero"
        },
        cache: "no-store",
        signal: AbortSignal.timeout(15000)
    };

    if (data !== undefined) {
        options.body = JSON.stringify(data);
    }

    const response = await fetch(url, options);
    const result = await response.json();

    if (!response.ok) {
        throw new Error(result.message || "Request failed");
    }

    return result;
}

async function loadDownloadCount() {
    try {
        const result = await api("/api/downloads");

        if (downloadCount) {
            downloadCount.textContent =
                Number(result.downloads || 0).toLocaleString();
        }
    } catch (error) {
        if (downloadCount) {
            downloadCount.textContent = "--";
        }
    }
}

async function loadVersion() {
    try {
        const result = await api("/api/version");

        versionText.textContent =
            "VERSION " + result.latestVersion;

        releaseNotes.textContent =
            result.releaseNotes || "No release notes available.";

        downloadUrl = "";

        if (result.downloadUrl) {
            try {
                const url = new URL(result.downloadUrl);

                if (
                    url.protocol === "https:" &&
                    url.hostname === "github.com" &&
                    /^\/achrozero-owner\/callofzero-server\/releases\/download\/[^/]+\/[^/]+\.apk$/i.test(url.pathname)
                ) {
                    downloadUrl = "/api/download";
                }
            } catch (error) {
            }
        }

        downloadButton.disabled = !downloadUrl || downloading;

        downloadButton.textContent = downloadUrl
            ? "DOWNLOAD APK"
            : "DOWNLOAD UNAVAILABLE";

    } catch (error) {
        versionText.textContent = "VERSION --";
        releaseNotes.textContent =
            "Version information unavailable.";

        downloadUrl = "";
        downloadButton.disabled = true;
        downloadButton.textContent = "DOWNLOAD UNAVAILABLE";
    }
}

function showPopup(title, message, username, status, type) {
    popupTitle.textContent = title;
    popupMessage.textContent = message || "";
    popupUsername.textContent = username || "";

    popupStatus.textContent = status
        ? status.toUpperCase() : "";

    popupMessage.hidden = !message;
    popupUsername.hidden = !username;
    popupStatus.hidden = !status;
    popupStatus.className = "status";

    if (["pending", "approved", "denied"].includes(status)) {
        popupStatus.classList.add(status);
    }

    popupIcon.className = "popup-icon";

    if (type === "success") {
        popupIcon.classList.add("success");
        popupIcon.textContent = "✓";
    } else if (type === "warning") {
        popupIcon.classList.add("warning");
        popupIcon.textContent = "!";
    } else {
        popupIcon.textContent = "i";
    }

    if (!popup.open) {
        popup.showModal();
    }
}

function setBusy(value) {
    busy = value;
    requestButton.disabled = value;
    usernameInput.disabled = value;
    messageToggle.disabled = value;
    staffMessage.disabled = value;
}

function getUsername() {
    const username = usernameInput.value.trim();

    if (
        !username ||
        username.length > 64 ||
        /[\x00-\x1F\x7F]/.test(username)
    ) {
        showPopup(
            "USERNAME REQUIRED",
            "Please enter a valid username.",
            "",
            "",
            "warning"
        );

        return null;
    }

    return username;
}

function saveRequests() {
    try {
        localStorage.setItem(
            REQUEST_STORAGE_KEY,
            JSON.stringify(savedRequests)
        );
    } catch (error) {
    }
}

function createTrashIcon() {
    const svg = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "svg"
    );

    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const paths = [
        "M3 6h18",
        "M8 6V4h8v2",
        "M19 6l-1 14H6L5 6",
        "M10 11v5",
        "M14 11v5"
    ];

    paths.forEach(pathData => {
        const path = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "path"
        );

        path.setAttribute("d", pathData);
        svg.appendChild(path);
    });

    return svg;
}

function renderRequestStatuses() {
    requestStatusList.replaceChildren();

    savedRequests.forEach(request => {
        const box = document.createElement("div");
        box.className = "request-status-box";

        const removeButton = document.createElement("button");
        removeButton.type = "button";
        removeButton.className = "request-trash";
        removeButton.setAttribute(
            "aria-label",
            "Remove " + request.username + " request box"
        );
        removeButton.title = "Remove request box";
        removeButton.appendChild(createTrashIcon());

        removeButton.addEventListener("click", () => {
            selectedRequestUsername = request.username;

            requestRemoveMessage.textContent =
                (request.status === "pending"
                    ? "Cancel the pending request for "
                    : "Remove the request box for ") +
                request.username + "?";

            requestRemovePopup.showModal();
        });

        const username = document.createElement("h3");
        username.className = "request-status-username";
        username.textContent = request.username;

        const statusLine = document.createElement("p");
        statusLine.className = "status";

        const statusValue = document.createElement("span");
        statusValue.className =
            "status-value " + request.status;
        statusValue.textContent = request.status.toUpperCase();

        statusLine.textContent = "Status: ";
        statusLine.appendChild(statusValue);

        box.append(removeButton, username, statusLine);
        requestStatusList.appendChild(box);
    });
}

function addRequestStatus(username, status, cancelToken) {
    const normalizedStatus = String(status || "").toLowerCase();

    if (!["pending", "approved", "denied"].includes(normalizedStatus)) {
        return;
    }

    const existingIndex = savedRequests.findIndex(
        request =>
            request.username.toLowerCase() === username.toLowerCase()
    );

    if (existingIndex >= 0) {
        savedRequests[existingIndex] = {
            username,
            status: normalizedStatus,
            cancelToken
        };
    } else {
        if (savedRequests.length >= MAX_REQUESTS) {
            return;
        }

        savedRequests.push({
            username,
            status: normalizedStatus,
            cancelToken
        });
    }

    saveRequests();
    renderRequestStatuses();
}

function removeRequestBox(username) {
    savedRequests = savedRequests.filter(
        request =>
            request.username.toLowerCase() !== username.toLowerCase()
    );

    saveRequests();
    renderRequestStatuses();
}

function restoreRequestStatuses() {
    let restored = [];

    try {
        const stored = localStorage.getItem(REQUEST_STORAGE_KEY);

        if (stored) {
            const parsed = JSON.parse(stored);

            if (Array.isArray(parsed)) {
                restored = parsed;
            }
        } else {
            const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);

            if (legacy) {
                const parsed = JSON.parse(legacy);

                if (
                    parsed &&
                    typeof parsed.username === "string" &&
                    ["pending", "approved", "denied"].includes(parsed.status)
                ) {
                    restored = [parsed];
                }

                localStorage.removeItem(LEGACY_STORAGE_KEY);
            }
        }
    } catch (error) {
        restored = [];
    }

    const unique = [];

    restored.forEach(request => {
        if (
            !request ||
            typeof request.username !== "string" ||
            !["pending", "approved", "denied"].includes(request.status)
        ) {
            return;
        }

        const exists = unique.some(
            item =>
                item.username.toLowerCase() ===
                request.username.toLowerCase()
        );

        if (!exists && unique.length < MAX_REQUESTS) {
            unique.push({
                username: request.username,
                status: request.status,
                cancelToken: request.cancelToken
            });
        }
    });

    savedRequests = unique;
    saveRequests();
    renderRequestStatuses();

    refreshRequestStatuses();
}

async function refreshRequestStatuses() {
    if (!savedRequests.length || checkingRequests) return;

    checkingRequests = true;

    const usernames = savedRequests.map(
        request => request.username
    );

    try {
        const results = await Promise.all(
            usernames.map(async username => {
                try {
                    const result = await api("/api/lowtex/status", {
                        username
                    });

                    return result;
                } catch (error) {
                    return null;
                }
            })
        );

        results.forEach(result => {
            if (!result || !result.username) return;

            const existing = savedRequests.find(
                request =>
                    request.username.toLowerCase() ===
                    result.username.toLowerCase()
            );

            if (existing) {
                existing.status = result.status;
            }
        });

        saveRequests();
        renderRequestStatuses();

    } finally {
        checkingRequests = false;
    }
}

async function requestLowTex() {
    if (busy) return;

    const username = getUsername();

    if (!username) return;

    const duplicate = savedRequests.some(
        request =>
            request.username.toLowerCase() === username.toLowerCase()
    );

    if (duplicate) {
        showPopup(
            "REQUEST ALREADY ADDED",
            "This username is already in your request list.",
            username,
            "",
            "warning"
        );

        return;
    }

    if (savedRequests.length >= MAX_REQUESTS) {
        showPopup(
            "REQUEST LIMIT REACHED",
            "You can keep up to 2 request boxes at a time. Remove a box to add another username.",
            "",
            "",
            "warning"
        );

        return;
    }

    setBusy(true);
    requestButton.textContent = "SUBMITTING...";

    try {
        const result = await api("/api/lowtex/request", {
            username,
            message: staffMessage.hidden
                ? ""
                : staffMessage.value.trim()
        });

        addRequestStatus(
            result.username || username,
            result.status,
            result.cancelToken
        );

        usernameInput.value = "";
        setMessageExpanded(false);

        showPopup(
            "REQUEST SUBMITTED",
            "Your LowTex request has been submitted successfully.",
            result.username || username,
            result.status,
            "success"
        );

    } catch (error) {
        showPopup(
            "REQUEST FAILED",
            error.message,
            username,
            "",
            "warning"
        );

    } finally {
        setBusy(false);
        requestButton.textContent = "REQUEST LOWTEX";
    }
}

function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "--";

    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

function resetDownloadPopup() {
    downloadTitle.textContent = "CONNECTING TO SERVER";
    downloadPercent.textContent = "0%";

    downloadProgressFill.style.width = "0%";
    downloadProgress.classList.add("indeterminate");
    downloadProgress.removeAttribute("aria-valuenow");

    downloadSize.textContent = "0.00 MB / --";
    downloadSpeed.textContent = "0.00 MB/s";

    downloadError.textContent = "";
    downloadError.hidden = true;

    cancelDownload.textContent = "CANCEL";
    cancelDownload.disabled = false;
}

function updateDownloadProgress(received, total, speed) {
    downloadSize.textContent =
        formatBytes(received) + " / " +
        (total > 0 ? formatBytes(total) : "--");

    downloadSpeed.textContent =
        speed.toFixed(2) + " MB/s";

    if (total > 0) {
        const percent = Math.min(
            100,
            Math.round((received / total) * 100)
        );

        downloadPercent.textContent = percent + "%";
        downloadProgressFill.style.width = percent + "%";
        downloadProgress.classList.remove("indeterminate");
        downloadProgress.setAttribute("aria-valuenow", percent);
    } else {
        downloadPercent.textContent = "…";
        downloadProgress.classList.add("indeterminate");
    }
}

function saveAPK(blob) {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = objectUrl;
    link.download = "CallOfZero.apk";
    link.style.display = "none";

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
    }, 60000);
}

async function startDownload() {
    if (downloading || !downloadUrl) return;

    downloading = true;
    downloadController = new AbortController();

    downloadButton.disabled = true;

    resetDownloadPopup();

    if (!downloadPopup.open) {
        downloadPopup.showModal();
    }

    const startTime = Date.now();
    let received = 0;
    let total = 0;

    try {
        downloadTitle.textContent = "CONNECTING TO SERVER";

        const response = await fetch("/api/download", {
            method: "GET",
            cache: "no-store",
            headers: {
                "Accept": "application/vnd.android.package-archive"
            },
            signal: downloadController.signal
        });

        if (!response.ok) {
            let message = "Unable to download the APK.";

            try {
                const result = await response.json();
                message = result.message || message;
            } catch (error) {
            }

            throw new Error(message);
        }

        const contentType = response.headers.get("content-type") || "";

        if (
            contentType.includes("application/json") ||
            contentType.includes("text/html")
        ) {
            throw new Error("The server returned an invalid APK response.");
        }

        total = Number(response.headers.get("content-length")) || 0;

        downloadTitle.textContent = "DOWNLOADING APK";
        downloadProgress.classList.remove("indeterminate");

        if (!response.body) {
            const blob = await response.blob();

            if (!blob.size) {
                throw new Error("The downloaded file is empty.");
            }

            received = blob.size;
            updateDownloadProgress(received, total || received, 0);
            saveAPK(blob);

        } else {
            const reader = response.body.getReader();
            const chunks = [];

            while (true) {
                const { done, value } = await reader.read();

                if (done) break;

                chunks.push(value);
                received += value.length;

                const elapsed = Math.max(
                    (Date.now() - startTime) / 1000,
                    0.001
                );

                const speed = received / (1024 * 1024) / elapsed;

                updateDownloadProgress(
                    received,
                    total,
                    speed
                );
            }

            if (!received) {
                throw new Error("The downloaded file is empty.");
            }

            const blob = new Blob(chunks, {
                type: "application/vnd.android.package-archive"
            });

            saveAPK(blob);
        }

        downloadPercent.textContent = "100%";
        downloadProgressFill.style.width = "100%";
        downloadProgress.classList.remove("indeterminate");
        downloadProgress.setAttribute("aria-valuenow", 100);

        downloadTitle.textContent = "DOWNLOAD COMPLETE";
        downloadSize.textContent =
            formatBytes(received) + " / " + formatBytes(received);

        downloadSpeed.textContent = "COMPLETE";
        cancelDownload.textContent = "CLOSE";

        await loadDownloadCount();

    } catch (error) {
        if (error.name === "AbortError") {
            downloadTitle.textContent = "DOWNLOAD CANCELLED";
            downloadError.textContent = "The download was cancelled.";
        } else {
            downloadTitle.textContent = "DOWNLOAD FAILED";
            downloadError.textContent =
                error.message || "Unable to download the APK.";
        }

        downloadError.hidden = false;
        cancelDownload.textContent = "CLOSE";

    } finally {
        downloading = false;
        downloadController = null;
        downloadButton.disabled = !downloadUrl;
    }
}

function stopDownload() {
    if (downloading && downloadController) {
        downloadController.abort();
    }

    if (downloadPopup.open) {
        downloadPopup.close();
    }
}

downloadButton.addEventListener("click", startDownload);

cancelDownload.addEventListener("click", stopDownload);

downloadPopup.addEventListener("cancel", event => {
    event.preventDefault();
    stopDownload();
});

requestButton.addEventListener("click", requestLowTex);

popupClose.addEventListener("click", () => {
    popup.close();
});

cancelRequestRemove.addEventListener("click", () => {
    requestRemovePopup.close();
});

confirmRequestRemove.addEventListener("click", async () => {
    if (!selectedRequestUsername || confirmRequestRemove.disabled) return;

    const username = selectedRequestUsername;
    const request = savedRequests.find(
        item => item.username === username
    );

    if (!request) return;

    confirmRequestRemove.disabled = true;
    cancelRequestRemove.disabled = true;

    try {
        if (request.status === "pending") {
            await api("/api/lowtex/cancel", {
                username,
                cancelToken: request.cancelToken
            });
        }

        requestRemovePopup.close();
        removeRequestBox(username);

    } catch (error) {
        requestRemoveMessage.textContent = error.message;
        await refreshRequestStatuses();

    } finally {
        confirmRequestRemove.disabled = false;
        cancelRequestRemove.disabled = false;
    }
});

requestRemovePopup.addEventListener("cancel", event => {
    if (confirmRequestRemove.disabled) event.preventDefault();
});

requestRemovePopup.addEventListener("close", () => {
    selectedRequestUsername = null;
});

document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        refreshRequestStatuses();
        loadDownloadCount();
    }
});

restoreRequestStatuses();

loadVersion();
loadDownloadCount();

setInterval(() => {
    if (!document.hidden && !downloading) {
        loadVersion();
        loadDownloadCount();
    }
}, 60000);

setInterval(() => {
    if (!document.hidden) {
        refreshRequestStatuses();
    }
}, 60000);
