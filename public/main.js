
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
let downloadController = null;
let savedRequest = null;
let checkingRequestStatus = false;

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
            const url = new URL(result.downloadUrl);

            if (url.protocol === "https:") {
                downloadUrl = url.href;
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

function formatMB(bytes) {
    const mb = bytes / 1000000;

    return Number(mb.toFixed(1)) + " MB";
}

function resetDownloadPopup() {
    downloadTitle.textContent = "DOWNLOADING APK";
    downloadPercent.textContent = "0%";
    downloadProgressFill.style.width = "0%";

    downloadProgress.classList.remove("indeterminate");
    downloadProgress.setAttribute("aria-valuenow", "0");

    downloadSize.textContent = "0 MB / -- MB";
    downloadSpeed.textContent = "0 MB/s";

    downloadError.textContent = "";
    downloadError.hidden = true;

    cancelDownload.textContent = "CANCEL DOWNLOAD";
    cancelDownload.disabled = false;
}

function updateDownloadProgress(received, total, speed) {
    if (total > 0) {
        const percent = Math.min(
            99,
            Math.floor(received / total * 100)
        );

        downloadProgress.classList.remove("indeterminate");

        downloadPercent.textContent = percent + "%";
        downloadProgressFill.style.width = percent + "%";

        downloadProgress.setAttribute(
            "aria-valuenow",
            String(percent)
        );

        downloadSize.textContent =
            formatMB(received) + " / " + formatMB(total);

    } else {
        downloadPercent.textContent = "--%";

        downloadProgress.classList.add("indeterminate");
        downloadProgress.removeAttribute("aria-valuenow");

        downloadSize.textContent =
            formatMB(received) + " / -- MB";
    }

    downloadSpeed.textContent =
        Number((speed / 1000000).toFixed(1)) + " MB/s";
}

function saveAPK(chunks) {
    const blob = new Blob(chunks, {
        type: "application/vnd.android.package-archive"
    });

    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = blobUrl;
    link.download = "CallOfZero.apk";

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => {
        URL.revokeObjectURL(blobUrl);
    }, 60000);
}

async function startDownload() {
    if (downloading || !downloadUrl) return;

    const currentUrl = downloadUrl;

    downloading = true;
    downloadButton.disabled = true;

    const controller = new AbortController();
    downloadController = controller;

    resetDownloadPopup();

    if (!downloadPopup.open) {
        downloadPopup.showModal();
    }

    const chunks = [];
    let received = 0;
    let total = 0;
    let speed = 0;
    let lastBytes = 0;
    let lastTime = performance.now();
    let speedTimer = null;
    let reader = null;

    try {
        const response = await fetch(currentUrl, {
            method: "GET",
            mode: "cors",
            credentials: "omit",
            cache: "no-store",
            signal: controller.signal
        });

        if (!response.ok) {
            throw new Error(
                "Download server returned an error."
            );
        }

        const contentType =
            response.headers.get("Content-Type") || "";

        if (/text\/html|application\/json|text\/plain/i.test(contentType)) {
            throw new Error(
                "The download link did not return an APK file."
            );
        }

        if (!response.body) {
            throw new Error(
                "Streaming downloads are not supported by this browser."
            );
        }

        const contentLength = Number(
            response.headers.get("Content-Length")
        );

        const encoding =
            response.headers.get("Content-Encoding");

        total = Number.isFinite(contentLength) &&
            contentLength > 0 &&
            (!encoding || encoding === "identity")
                ? contentLength
                : 0;

        reader = response.body.getReader();

        lastTime = performance.now();

        updateDownloadProgress(0, total, 0);

        speedTimer = setInterval(() => {
            const now = performance.now();
            const elapsed = (now - lastTime) / 1000;

            if (elapsed > 0) {
                const currentSpeed =
                    (received - lastBytes) / elapsed;

                speed = currentSpeed;

                lastBytes = received;
                lastTime = now;

                updateDownloadProgress(
                    received,
                    total,
                    speed
                );
            }
        }, 500);

        let lastUpdate = 0;

        while (true) {
            const result = await reader.read();

            if (result.done) break;

            if (controller.signal.aborted) {
                throw new DOMException(
                    "Download cancelled",
                    "AbortError"
                );
            }

            chunks.push(result.value);
            received += result.value.byteLength;

            if (total > 0 && received > total) {
                total = 0;
            }

            const now = performance.now();

            if (now - lastUpdate >= 100) {
                updateDownloadProgress(
                    received,
                    total,
                    speed
                );

                lastUpdate = now;
            }
        }

        if (controller.signal.aborted) {
            throw new DOMException(
                "Download cancelled",
                "AbortError"
            );
        }

        if (received === 0) {
            throw new Error("The downloaded file is empty.");
        }

        if (total > 0 && received !== total) {
            throw new Error("The APK download is incomplete.");
        }

        clearInterval(speedTimer);
        speedTimer = null;

        saveAPK(chunks);

        downloadTitle.textContent = "DOWNLOAD COMPLETE";
        downloadPercent.textContent = "100%";

        downloadProgress.classList.remove("indeterminate");
        downloadProgressFill.style.width = "100%";

        downloadProgress.setAttribute(
            "aria-valuenow",
            "100"
        );

        downloadSize.textContent =
            formatMB(received) + " / " + formatMB(received);

        downloadSpeed.textContent = "0 MB/s";
        cancelDownload.textContent = "CLOSE";

    } catch (error) {
        if (controller.signal.aborted) {
            if (downloadPopup.open) {
                downloadPopup.close();
            }

        } else {
            downloadTitle.textContent = "DOWNLOAD FAILED";

            downloadProgress.classList.remove("indeterminate");

            downloadSpeed.textContent = "0 MB/s";

            downloadError.textContent =
                error instanceof TypeError
                    ? "Unable to download. Check your internet connection or APK hosting configuration."
                    : error.message || "Download failed. Please try again.";

            downloadError.hidden = false;
            cancelDownload.textContent = "CLOSE";
        }

    } finally {
        if (speedTimer !== null) {
            clearInterval(speedTimer);
        }

        if (reader) {
            try {
                await reader.cancel();
            } catch (error) {
            }

            reader.releaseLock();
        }

        chunks.length = 0;

        downloading = false;
        downloadController = null;

        downloadButton.disabled = !downloadUrl;
        cancelDownload.disabled = false;
    }
}

function stopDownload() {
    if (downloading && downloadController) {
        cancelDownload.disabled = true;
        cancelDownload.textContent = "CANCELLING...";

        downloadController.abort();

    } else if (downloadPopup.open) {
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
