const versionText = document.getElementById("version");
const releaseNotes = document.getElementById("releaseNotes");
const downloadButton = document.getElementById("downloadButton");
const usernameInput = document.getElementById("username");
const requestButton = document.getElementById("requestButton");
const statusButton = document.getElementById("statusButton");

const popup = document.getElementById("popup");
const popupIcon = document.getElementById("popupIcon");
const popupTitle = document.getElementById("popupTitle");
const popupMessage = document.getElementById("popupMessage");
const popupUsername = document.getElementById("popupUsername");
const popupStatus = document.getElementById("popupStatus");
const popupClose = document.getElementById("popupClose");

let downloadUrl = "";
let busy = false;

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

        downloadButton.disabled = !downloadUrl;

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
    statusButton.disabled = value;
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

        showPopup(
            "REQUEST SUBMITTED",
            "Your LowTex request has been submitted successfully.",
            result.username,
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

async function checkStatus() {
    if (busy) return;

    const username = getUsername();

    if (!username) return;

    setBusy(true);
    statusButton.textContent = "CHECKING...";

    try {
        const result = await api("/api/lowtex/status", {
            username
        });

        const messages = {
            pending: "Your request is waiting for staff approval.",
            approved: "Your LowTex request has been approved.",
            denied: "Your LowTex request has been denied."
        };

        showPopup(
            "REQUEST STATUS",
            messages[result.status] || "",
            result.username,
            result.status,
            result.status === "approved"
                ? "success"
                : result.status === "pending"
                    ? "warning"
                    : "info"
        );

    } catch (error) {
        showPopup(
            "STATUS UNAVAILABLE",
            error.message,
            username,
            "",
            "warning"
        );

    } finally {
        setBusy(false);
        statusButton.textContent = "CHECK REQUEST STATUS";
    }
}

downloadButton.addEventListener("click", () => {
    if (downloadUrl) {
        window.location.assign(downloadUrl);
    }
});

requestButton.addEventListener("click", requestLowTex);
statusButton.addEventListener("click", checkStatus);

popupClose.addEventListener("click", () => {
    popup.close();
});

loadVersion();

setInterval(() => {
    if (!document.hidden) {
        loadVersion();
    }
}, 60000);
