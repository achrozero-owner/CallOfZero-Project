const loginForm = document.getElementById("loginForm");
const dashboard = document.getElementById("dashboard");

async function api(url, data) {
    const options = {
        method: data === undefined ? "GET" : "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "CallOfZero"
        },
        credentials: "same-origin",
        cache: "no-store",
        signal: AbortSignal.timeout(15000)
    };

    if (data !== undefined) {
        options.body = JSON.stringify(data);
    }

    const response = await fetch(url, options);
    const result = await response.json();

    if (response.status === 401 && dashboard) {
        window.location.replace("/staff.html");
        throw new Error("Session expired");
    }

    if (!response.ok) {
        throw new Error(result.message || "Request failed");
    }

    return result;
}

if (loginForm) {
    const username = document.getElementById("staffUsername");
    const password = document.getElementById("staffPassword");
    const toggle = document.getElementById("passwordToggle");
    const loginButton = document.getElementById("loginButton");
    const loginError = document.getElementById("loginError");

    let loggingIn = false;

    toggle.addEventListener("click", () => {
        const visible = password.type === "password";
        password.type = visible ? "text" : "password";

        toggle.setAttribute(
            "aria-label",
            visible ? "Hide password" : "Show password"
        );

        toggle.setAttribute(
            "aria-pressed",
            String(visible)
        );
    });

    loginForm.addEventListener("submit", async event => {
        event.preventDefault();

        if (loggingIn) return;

        loggingIn = true;
        loginButton.disabled = true;
        loginButton.textContent = "LOGGING IN...";
        loginError.hidden = true;

        try {
            await api("/api/staff/login", {
                username: username.value.trim(),
                password: password.value
            });

            window.location.replace("/dashboard.html");

        } catch (error) {
            loginError.textContent = error.message;
            loginError.hidden = false;

        } finally {
            loggingIn = false;
            loginButton.disabled = false;
            loginButton.textContent = "LOGIN";
        }
    });

    api("/api/staff/session")
        .then(() => {
            window.location.replace("/dashboard.html");
        })
        .catch(() => {});
}

if (dashboard) {
    const pendingCount = document.getElementById("pendingCount");
    const approvedCount = document.getElementById("approvedCount");
    const deniedCount = document.getElementById("deniedCount");
    const playerCount = document.getElementById("playerCount");

    const pendingList = document.getElementById("pendingList");
    const approvedList = document.getElementById("approvedList");
    const dashboardError = document.getElementById("dashboardError");
    const logoutButton = document.getElementById("logoutButton");
    const removePopup = document.getElementById("removePopup");
    const removeMessage = document.getElementById("removeMessage");
    const cancelRemove = document.getElementById("cancelRemove");
    const confirmRemove = document.getElementById("confirmRemove");

    let selectedPlayer = null;
    let busy = false;
    let loading = false;

    function showError(message) {
        dashboardError.textContent = message;
        dashboardError.hidden = !message;
    }

    function createElement(tag, className, text) {
        const element = document.createElement(tag);

        if (className) {
            element.className = className;
        }

        if (text !== undefined) {
            element.textContent = text;
        }

        return element;
    }

    function createButton(text, style, handler) {
        const button = createElement(
            "button",
            "button " + style,
            text
        );

        button.type = "button";
        button.addEventListener("click", handler);

        return button;
    }

    function renderPending(players) {
        pendingList.replaceChildren();

        if (!players.length) {
            pendingList.appendChild(
                createElement(
                    "div",
                    "empty-state",
                    "No pending requests"
                )
            );

            return;
        }

        players.forEach(player => {
            const row = createElement("div", "player-row");

            const name = createElement(
                "div",
                "player-name pending-player-name",
                player.username
            );

            const actions = createElement(
                "div",
                "player-actions"
            );

            const approve = createButton(
                "APPROVE",
                "success",
                () => updatePlayer(player.id, "approve")
            );

            const deny = createButton(
                "DENY",
                "danger",
                () => updatePlayer(player.id, "deny")
            );

            actions.append(approve, deny);

            row.append(name);

            if (
                typeof player.message === "string" &&
                player.message.trim()
            ) {
                const message = createElement(
                    "div",
                    "pending-player-message",
                    "Message: " + player.message.trim()
                );

                row.appendChild(message);
            }

            row.append(actions);
            pendingList.appendChild(row);
        });
    }

    function renderApproved(players) {
        approvedList.replaceChildren();

        approvedList.style.display = "grid";
        approvedList.style.gridTemplateColumns =
            "repeat(2, minmax(0, 1fr))";
        approvedList.style.gap = "10px";

        if (!players.length) {
            approvedList.style.display = "block";

            approvedList.appendChild(
                createElement(
                    "div",
                    "empty-state",
                    "No approved players"
                )
            );

            return;
        }

        players.forEach(player => {
            const card = createElement(
                "div",
                "approved-player-card"
            );

            card.style.cssText = `
                display: flex;
                align-items: center;
                justify-content: space-between;
                min-width: 0;
                gap: 5px;
                padding: 12px 9px;
                background: var(--border);
                border: 0;
            `;

            const name = createElement(
                "div",
                "player-name",
                player.username
            );

            name.style.cssText = `
                min-width: 0;
                flex: 1;
                font-size: 14px;
                color: var(--white);
                overflow-wrap: anywhere;
            `;

            const remove = createElement(
                "button",
                "remove-icon-button"
            );

            remove.type = "button";

            remove.setAttribute(
                "aria-label",
                "Remove " + player.username
            );

            remove.title = "Remove player";

            remove.style.cssText = `
                display: grid;
                place-items: center;
                flex: 0 0 25px;
                width: 25px;
                height: 30px;
                padding: 0;
                border: 0;
                background: transparent;
                color: var(--red);
                cursor: pointer;
            `;

            remove.innerHTML = `
                <svg
                    viewBox="0 0 24 24"
                    width="19"
                    height="19"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                >
                    <path d="M3 6h18"/>
                    <path d="M8 6V4h8v2"/>
                    <path d="m19 6-1 14H6L5 6"/>
                    <path d="M10 11v5"/>
                    <path d="M14 11v5"/>
                </svg>
            `;

            remove.addEventListener("click", () => {
                openRemovePopup(player);
            });

            card.append(name, remove);
            approvedList.appendChild(card);
        });
    }

    async function loadDashboard() {
        if (loading) return;

        loading = true;

        try {
            const result = await api("/api/staff/requests");

            pendingCount.textContent = result.counts.pending;
            approvedCount.textContent = result.counts.approved;
            deniedCount.textContent = result.counts.denied;
            playerCount.textContent = result.counts.approved;

            renderPending(result.pending);
            renderApproved(result.approved);

            showError("");

        } catch (error) {
            showError(error.message);

        } finally {
            loading = false;
        }
    }

    async function updatePlayer(id, action) {
        if (busy || loading) return;

        busy = true;

        const buttons = dashboard.querySelectorAll("button");

        buttons.forEach(button => {
            button.disabled = true;
        });

        try {
            await api(
                "/api/staff/requests/" + encodeURIComponent(id),
                { action }
            );

            await loadDashboard();

        } catch (error) {
            showError(error.message);

        } finally {
            busy = false;

            dashboard.querySelectorAll("button")
                .forEach(button => {
                    button.disabled = false;
                });
        }
    }

    function openRemovePopup(player) {
        if (busy || loading) return;

        selectedPlayer = player;

        removeMessage.textContent =
            "Remove LowTex access from " +
            player.username + "?";

        removePopup.showModal();
    }

    cancelRemove.addEventListener("click", () => {
        removePopup.close();
    });

    removePopup.addEventListener("close", () => {
        selectedPlayer = null;
    });

    confirmRemove.addEventListener("click", async () => {
        if (!selectedPlayer || busy || loading) return;

        const id = selectedPlayer.id;

        removePopup.close();

        await updatePlayer(id, "remove");
    });

    logoutButton.addEventListener("click", async () => {
        if (busy) return;

        logoutButton.disabled = true;

        try {
            await api("/api/staff/logout", {});

            window.location.replace("/staff.html");

        } catch (error) {
            showError(error.message);
            logoutButton.disabled = false;
        }
    });

    loadDashboard();

    setInterval(() => {
        if (!document.hidden && !busy && !removePopup.open) {
            loadDashboard();
        }
    }, 10000);
}
