
const versionText = document.getElementById("version");
const releaseNotes = document.getElementById("releaseNotes");
const downloadButton = document.getElementById("downloadButton");
const usernameInput = document.getElementById("username");
const requestButton = document.getElementById("requestButton");

const requestStatusBox = document.getElementById("requestStatusBox");
const requestStatusUsername = document.getElementById("requestStatusUsername");
const requestStatusText = document.getElementById("requestStatusText");

const popup = document.getElementById("popup");
const popupIcon = document.getElementById("popupIcon");
const popupTitle = document.getElementById("popupTitle");
const popupMessage = document.getElementById("popupMessage");
const popupUsername = document.getElementById("popupUsername");
const popupStatus = document.getElementById("popupStatus");
const popupClose = document.getElementById("popupClose");

const downloadPopup = document.getElementById("downloadPopup");
const downloadTitle = document.getElementById("downloadTitle");
const downloadPercent = document.getElementById("downloadPercent");
const downloadProgress = document.getElementById("downloadProgress");
const downloadProgressFill = document.getElementById("downloadProgressFill");
const downloadSize = document.getElementById("downloadSize");
const downloadSpeed = document.getElementById("downloadSpeed");
const downloadError = document.getElementById("downloadError");
const cancelDownload = document.getElementById("cancelDownload");

const REQUEST_STORAGE_KEY = "coz_lowtex_request";

let downloadUrl = "";
let busy = false;
let downloading = false;
let savedRequest = null;
let checkingRequestStatus = false;
let downloadController = null;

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
}

function getUsername() {
    const username = usernameInput.value.trim();

    if (!username || username.length > 64 ||
        /[\x00-\x1F\x7F]/.test(username)) {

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

function displayRequestStatus(username, status) {
    const normalizedStatus = String(status || "").toLowerCase();

    if (!["pending", "approved", "denied"].includes(normalizedStatus)) {
        return;
    }

    requestStatusUsername.textContent = username;

    requestStatusText.className = "status";

    const statusValue = document.createElement("span");
    statusValue.className = "status-value " + normalizedStatus;
    statusValue.textContent = normalizedStatus.toUpperCase();

    requestStatusText.textContent = "Status: ";
    requestStatusText.appendChild(statusValue);

    requestStatusBox.hidden = false;

    savedRequest = {
        username,
        status: normalizedStatus
    };

    try {
        localStorage.setItem(
            REQUEST_STORAGE_KEY,
            JSON.stringify(savedRequest)
        );
    } catch (error) {
    }
}

function restoreRequestStatus() {
    try {
        const stored = localStorage.getItem(REQUEST_STORAGE_KEY);

        if (!stored) return;

        const request = JSON.parse(stored);

        if (
            typeof request.username === "string" &&
            ["pending", "approved", "denied"].includes(request.status)
        ) {
            savedRequest = request;

            displayRequestStatus(
                request.username,
                request.status
            );

            refreshRequestStatus();
        }

    } catch (error) {
        savedRequest = null;
    }
}

async function refreshRequestStatus() {
    if (!savedRequest || checkingRequestStatus) return;

    checkingRequestStatus = true;

    const username = savedRequest.username;

    try {
        const result = await api("/api/lowtex/status", {
            username
        });

        if (
            result.username &&
            result.username.toLowerCase() === username.toLowerCase()
        ) {
            displayRequestStatus(
                result.username,
                result.status
            );
        }

    } catch (error) {
    } finally {
        checkingRequestStatus = false;
    }
}

async function requestLowTex() {
    if (busy) return;

    const username = getUsername();

    if (!username) return;

    setBusy(true);
    requestButton.textContent = "SUBMITTING...";

    try {
        const result = await api("/api/lowtex/request", {
            username
        });

        displayRequestStatus(
            result.username || username,
            result.status
        );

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

document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        refreshRequestStatus();
    }
});

restoreRequestStatus();

loadVersion();

setInterval(() => {
    if (!document.hidden && !downloading) {
        loadVersion();
    }
}, 60000);

setInterval(() => {
    if (!document.hidden) {
        refreshRequestStatus();
    }
}, 60000);
