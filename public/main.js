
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

function resetDownloadPopup() {
    downloadTitle.textContent = "OPENING DOWNLOAD";
    downloadPercent.textContent = "--";

    downloadProgressFill.style.width = "0%";
    downloadProgress.classList.remove("indeterminate");
    downloadProgress.removeAttribute("aria-valuenow");

    downloadSize.textContent = "Browser download";
    downloadSpeed.textContent = "";

    downloadError.textContent = "";
    downloadError.hidden = true;

    cancelDownload.textContent = "CLOSE";
    cancelDownload.disabled = false;
}

function startDownload() {
    if (downloading || !downloadUrl) return;

    const currentUrl = downloadUrl;

    try {
        const url = new URL(currentUrl);

        if (url.protocol !== "https:") {
            throw new Error("Invalid download URL.");
        }

        downloading = true;
        downloadButton.disabled = true;

        resetDownloadPopup();

        if (!downloadPopup.open) {
            downloadPopup.showModal();
        }

        const link = document.createElement("a");

        link.href = url.href;
        link.rel = "noopener";
        link.style.display = "none";

        document.body.appendChild(link);
        link.click();
        link.remove();

        downloadTitle.textContent = "DOWNLOAD REQUESTED";

        downloadError.textContent =
            "Your browser is handling the APK download. Check your notifications or downloads.";

        downloadError.hidden = false;

    } catch (error) {
        downloadTitle.textContent = "DOWNLOAD FAILED";

        downloadError.textContent =
            error.message || "Unable to open the download link.";

        downloadError.hidden = false;

    } finally {
        downloading = false;
        downloadButton.disabled = !downloadUrl;
    }
}

function stopDownload() {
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
