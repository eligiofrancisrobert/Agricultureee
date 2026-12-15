
import { supabase } from "../connection.js";

// ---------- CONFIGURATION ----------

const THEME_KEY = "theme";

const PROFILE_BUCKET = "change-profile";
const PROFILE_SIGNED_URL_TTL = 3600;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;

// ---------- THEME ----------

function readSavedTheme() {
    try {
        return (
            localStorage.getItem(THEME_KEY) ||
            localStorage.getItem("tanikala-theme")
        );
    } catch {
        return null;
    }
}

function applyTheme(theme) {
    document.documentElement.setAttribute(
        "data-theme",
        theme === "dark" ? "dark" : "light"
    );
}

(function initializeTheme() {
    applyTheme(readSavedTheme());

    const toggle = document.getElementById("themeToggle");

    if (toggle) {
        toggle.addEventListener("click", event => {
            event.stopImmediatePropagation();

            const next =
                document.documentElement.getAttribute("data-theme") === "dark"
                    ? "light"
                    : "dark";

            applyTheme(next);

            try {
                localStorage.setItem(THEME_KEY, next);
            } catch {
                // Ignore blocked storage.
            }
        });
    }

    window.addEventListener("storage", event => {
        if (event.key === THEME_KEY && event.newValue) {
            applyTheme(event.newValue);
        }
    });
})();

// ---------- ELEMENTS ----------

const activityList = document.getElementById("activityList");
const farmerName = document.getElementById("farmerName");
const farmerAvatar = document.getElementById("farmerAvatar");
const logoutButton = document.getElementById("logoutButton");
const logoutLabel = document.getElementById("logoutLabel");
const todayLabel = document.getElementById("todayLabel");

let currentUser = null;
let currentProfile = null;
let activitiesRealtimeChannel = null;
let activitiesReloadTimer = null;

let farmerPermissions = {
    view: false,
    create: false,
    edit: false
};

const permissionCache = new Map();

const EVIDENCE_MAX_SIZE = 10 * 1024 * 1024;
const EVIDENCE_TYPES = ["image/jpeg", "image/png", "application/pdf"];

// ---------- FARMER NAVIGATION PERMISSIONS ----------

const FARMER_NAVIGATION_PERMISSIONS = {
    "farmer-dashboard.html": "dashboard.view",
    "activities.html": "activities.view",
    "plantings.html": "plantings.view",
    "recommendations.html": "recommendations.view",
    "harvest-records.html": "harvest_records.view"
};

// ---------- PERMISSIONS ----------

async function hasPermission(permissionKey) {
    if (permissionCache.has(permissionKey)) {
        return permissionCache.get(permissionKey);
    }

    try {
        const { data, error } = await supabase.rpc(
            "has_tanikala_permission",
            {
                p_permission_key: permissionKey
            }
        );

        if (error) throw error;

        const allowed = data === true;
        permissionCache.set(permissionKey, allowed);

        return allowed;

    } catch (error) {
        console.error(
            `Permission check failed (${permissionKey}):`,
            error
        );

        permissionCache.set(permissionKey, false);

        return false;
    }
}

async function loadFarmerPermissions() {
    const [view, create, edit] = await Promise.all([
        hasPermission("activities.view"),
        hasPermission("activities.create"),
        hasPermission("activities.edit")
    ]);

    farmerPermissions = { view, create, edit };

    return farmerPermissions;
}

async function applyNavigationPermissions() {
    const entries = Object.entries(
        FARMER_NAVIGATION_PERMISSIONS
    );

    const results = await Promise.all(
        entries.map(async ([page, permissionKey]) => ({
            page,
            allowed: await hasPermission(permissionKey)
        }))
    );

    const permissionMap = new Map(
        results.map(result => [
            result.page,
            result.allowed
        ])
    );

    document.querySelectorAll(
        ".navigation a.nav-link[href], " +
        ".quick-access a.access-card[href]"
    ).forEach(link => {
        const href = link.getAttribute("href");

        if (!href) return;

        let page;

        try {
            page = new URL(href, window.location.href)
                .pathname
                .split("/")
                .pop()
                .toLowerCase();
        } catch {
            return;
        }

        if (!Object.hasOwn(FARMER_NAVIGATION_PERMISSIONS, page)) {
            return;
        }

        const allowed = permissionMap.get(page) === true;

        link.hidden = !allowed;
        link.style.display = allowed ? "" : "none";

        if (allowed) {
            link.removeAttribute("aria-hidden");
            link.removeAttribute("tabindex");
        } else {
            link.setAttribute("aria-hidden", "true");
            link.setAttribute("tabindex", "-1");
        }
    });

    return permissionMap;
}

function finishPermissionLoading() {
    document.body.classList.remove("permissions-loading");
}

function showAccessDenied() {
    cleanupActivitiesRealtime();

    document.body.innerHTML = `
        <main class="main-content" style="padding:40px">
            <section class="information-section">
                <div>
                    <h2>Access Restricted</h2>
                    <p>
                        You do not have permission to access My Activities.
                        Please contact your Administrator.
                    </p>
                    <button type="button" id="deniedLogoutButton">
                        Log out
                    </button>
                </div>
            </section>
        </main>
    `;

    document.getElementById("deniedLogoutButton")
        ?.addEventListener("click", async () => {
            await supabase.auth.signOut();
            window.location.replace("../../login.html");
        });
}

// ---------- HELPERS ----------

function createElement(tag, className = "", text = "") {
    const element = document.createElement(tag);

    if (className) element.className = className;
    if (text) element.textContent = text;

    return element;
}

function getFarmerDisplayName(user, profile) {
    return (
        user.user_metadata?.full_name ||
        user.user_metadata?.fullName ||
        profile?.full_name ||
        profile?.fullName ||
        user.email?.split("@")[0] ||
        "Farmer"
    );
}

function getFarmerInitials(name) {
    return (name || "Farmer")
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map(part => part[0].toUpperCase())
        .join("");
}

// ---------- FARMER PROFILE PICTURE ----------

function getProfileCacheKey(userId, path) {
    return `farmer_avatar_${userId}_${path}`;
}

function getCachedProfileImage(userId, path) {
    if (!userId || !path) return null;

    try {
        const cached = sessionStorage.getItem(
            getProfileCacheKey(userId, path)
        );

        if (!cached) return null;

        const parsed = JSON.parse(cached);

        if (
            !parsed?.url ||
            !parsed?.expiresAt ||
            Date.now() >= parsed.expiresAt
        ) {
            sessionStorage.removeItem(
                getProfileCacheKey(userId, path)
            );

            return null;
        }

        return parsed.url;

    } catch (error) {
        console.warn("Farmer avatar cache read failed:", error);
        return null;
    }
}

function cacheProfileImage(userId, path, signedUrl) {
    if (!userId || !path || !signedUrl) return;

    try {
        sessionStorage.setItem(
            getProfileCacheKey(userId, path),
            JSON.stringify({
                url: signedUrl,
                expiresAt: Date.now() + PROFILE_CACHE_TTL
            })
        );
    } catch (error) {
        console.warn("Farmer avatar cache failed:", error);
    }
}

function clearProfileImageCache(userId, path) {
    if (!userId || !path) return;

    try {
        sessionStorage.removeItem(
            getProfileCacheKey(userId, path)
        );
    } catch (error) {
        console.warn("Farmer avatar cache cleanup failed:", error);
    }
}

async function getFarmerProfileSignedUrl(path, userId) {
    if (!path || !userId) return null;

    const cachedUrl = getCachedProfileImage(userId, path);

    if (cachedUrl) return cachedUrl;

    const { data, error } = await supabase.storage
        .from(PROFILE_BUCKET)
        .createSignedUrl(path, PROFILE_SIGNED_URL_TTL);

    if (error) {
        console.error("Farmer avatar signed URL failed:", error);
        return null;
    }

    const signedUrl = data?.signedUrl || null;

    if (signedUrl) {
        cacheProfileImage(userId, path, signedUrl);
    }

    return signedUrl;
}

function renderFarmerAvatar(avatar, name, imageUrl) {
    if (!avatar) return;

    avatar.replaceChildren();

    if (!imageUrl) {
        avatar.textContent = getFarmerInitials(name);
        return;
    }

    const image = document.createElement("img");

    image.src = imageUrl;
    image.alt = "Farmer profile picture";
    image.loading = "eager";
    image.decoding = "async";

    Object.assign(image.style, {
        width: "100%",
        height: "100%",
        objectFit: "cover",
        objectPosition: "center 20%",
        borderRadius: "inherit",
        display: "block"
    });

    image.addEventListener("error", () => {
        avatar.replaceChildren(
            document.createTextNode(getFarmerInitials(name))
        );
    }, { once: true });

    avatar.append(image);
}

async function refreshFarmerAvatar(path = null) {
    if (!currentUser || !farmerAvatar) return;

    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error) throw error;

        if (!user || user.id !== currentUser.id) return;

        currentUser = user;

        const avatarPath =
            path ||
            user.user_metadata?.avatar_path ||
            "";

        const name = getFarmerDisplayName(
            user,
            currentProfile
        );

        if (!avatarPath) {
            renderFarmerAvatar(farmerAvatar, name, null);
            return;
        }

        const signedUrl = await getFarmerProfileSignedUrl(
            avatarPath,
            user.id
        );

        renderFarmerAvatar(
            farmerAvatar,
            name,
            signedUrl
        );

    } catch (error) {
        console.error("Farmer avatar refresh failed:", error);
    }
}

// Allows Farmer Settings to refresh the top-right avatar after upload.
window.refreshFarmerAvatar = refreshFarmerAvatar;

// ---------- CUSTOM ALERT MODAL ----------

function initializeActivityAlertStyles() {
    if (document.getElementById("activity-alert-styles")) return;

    const style = document.createElement("style");
    style.id = "activity-alert-styles";

    style.textContent = `
        .activity-alert-overlay {
            position: fixed;
            inset: 0;
            z-index: 99999;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
            background: rgba(0, 0, 0, 0.55);
            backdrop-filter: blur(4px);
            -webkit-backdrop-filter: blur(4px);
        }

        .activity-alert-modal {
            width: 100%;
            max-width: 420px;
            padding: 28px;
            border-radius: 18px;
            background: var(--surface, #F8F4EC);
            color: var(--text-primary, #181614);
            border: 1px solid var(--border, rgba(0, 0, 0, 0.1));
            box-shadow: 0 20px 60px rgba(0, 0, 0, 0.25);
            animation: activityAlertAppear 0.2s ease-out;
        }

        .activity-alert-modal h2 {
            margin: 0 0 12px;
            font-size: 1.25rem;
            font-weight: 700;
            color: var(--text-primary, #181614);
        }

        .activity-alert-modal p {
            margin: 0;
            line-height: 1.6;
            font-size: 0.95rem;
            color: var(--text-secondary, inherit);
            overflow-wrap: anywhere;
        }

        .activity-alert-actions {
            display: flex;
            justify-content: flex-end;
            gap: 10px;
            margin-top: 26px;
        }

        .activity-alert-actions button {
            min-width: 90px;
            padding: 10px 20px;
            border: none;
            border-radius: 9px;
            font: inherit;
            font-weight: 600;
            cursor: pointer;
            transition: opacity 0.2s ease, transform 0.2s ease;
        }

        .activity-alert-actions button:hover {
            opacity: 0.9;
            transform: translateY(-1px);
        }

        .activity-alert-primary {
            background: #C65D3A;
            color: #fff;
        }

        .activity-alert-secondary {
            background: var(--surface-secondary, #e8e2d8);
            color: var(--text-primary, #181614);
        }

        html[data-theme="dark"] .activity-alert-modal {
            --surface: #24221f;
            --surface-secondary: #38342f;
            --text-primary: #F8F4EC;
            --text-secondary: #d0c9bf;
            --border: rgba(255, 255, 255, 0.1);
        }

        html[data-theme="light"] .activity-alert-modal {
            --surface: #F8F4EC;
            --surface-secondary: #e8e2d8;
            --text-primary: #181614;
            --text-secondary: #625d55;
            --border: rgba(0, 0, 0, 0.1);
        }

        @keyframes activityAlertAppear {
            from {
                opacity: 0;
                transform: translateY(10px) scale(0.98);
            }

            to {
                opacity: 1;
                transform: translateY(0) scale(1);
            }
        }

        @media (max-width: 480px) {
            .activity-alert-modal {
                padding: 22px;
            }

            .activity-alert-actions {
                flex-direction: column-reverse;
            }

            .activity-alert-actions button {
                width: 100%;
            }
        }
    `;

    document.head.append(style);
}

function showActivityAlert(message, options = {}) {
    initializeActivityAlertStyles();

    return new Promise(resolve => {
        const {
            title = "Notice",
            confirm = false,
            confirmText = "Confirm",
            cancelText = "Cancel"
        } = options;

        const overlay = createElement("div", "activity-alert-overlay");
        const modal = createElement("section", "activity-alert-modal");

        modal.setAttribute("role", "alertdialog");
        modal.setAttribute("aria-modal", "true");
        modal.setAttribute("aria-labelledby", "activity-alert-title");
        modal.setAttribute("aria-describedby", "activity-alert-message");

        const heading = createElement("h2", "", title);
        heading.id = "activity-alert-title";

        const description = createElement("p", "", message);
        description.id = "activity-alert-message";

        const actions = createElement("div", "activity-alert-actions");

        let cancelButton = null;

        if (confirm) {
            cancelButton = createElement(
                "button",
                "activity-alert-secondary",
                cancelText
            );

            cancelButton.type = "button";
            actions.append(cancelButton);
        }

        const confirmButton = createElement(
            "button",
            "activity-alert-primary",
            confirm ? confirmText : "Okay"
        );

        confirmButton.type = "button";
        actions.append(confirmButton);

        modal.append(heading, description, actions);
        overlay.append(modal);
        document.body.append(overlay);

        function close(result) {
            overlay.remove();
            document.removeEventListener("keydown", handleEscape);
            resolve(result);
        }

        confirmButton.addEventListener("click", () => close(true));
        cancelButton?.addEventListener("click", () => close(false));

        overlay.addEventListener("click", event => {
            if (event.target === overlay) close(false);
        });

        function handleEscape(event) {
            if (event.key === "Escape") close(false);
        }

        document.addEventListener("keydown", handleEscape);

        confirmButton.focus();
    });
}

function toStatusClass(status) {
    return String(status || "pending")
        .toLowerCase()
        .trim()
        .replaceAll("_", "-")
        .replaceAll(" ", "-");
}

function formatDate(dateValue) {
    if (!dateValue) return "Not specified";

    const date = new Date(dateValue);

    if (Number.isNaN(date.getTime())) {
        return "Not specified";
    }

    return date.toLocaleDateString("en-PH", {
        year: "numeric",
        month: "short",
        day: "numeric"
    });
}

function displayMessage(message, className = "empty-state") {
    if (!activityList) return;

    activityList.replaceChildren(
        createElement("div", className, message)
    );
}

function createDetail(label, value) {
    const wrapper = createElement("div", "detail");

    wrapper.append(
        createElement("span", "detail-label", label),
        createElement("span", "detail-value", value || "Not specified")
    );

    return wrapper;
}

// ---------- FARMER PROFILE ----------

async function loadFarmerProfile(user) {
    const { data: profile, error } = await supabase
        .from("profiles")
        .select("id, role, status, full_name")
        .eq("id", user.id)
        .maybeSingle();

    if (error) {
        console.error("Profile loading error:", error);
        throw new Error("Unable to verify your Farmer account.");
    }

    if (!profile || profile.role !== "farmer") {
        window.location.replace("../../login.html");
        return null;
    }

    const accountStatus = String(profile.status || "").toLowerCase();

    if (!["active", "approved"].includes(accountStatus)) {
        window.location.replace("../../login.html");
        return null;
    }

    currentProfile = profile;

    const name = getFarmerDisplayName(user, profile);

    if (farmerName) {
        farmerName.textContent = name;
    }

    await refreshFarmerAvatar();

    return profile;
}

// ---------- FARM LOOKUP ----------

async function loadFarms(farmIds) {
    if (!farmIds.length) return new Map();

    const uniqueFarmIds = [...new Set(farmIds)];

    const { data: farms, error } = await supabase
        .from("farmer_farms")
        .select("id, farm_name, farm_location")
        .in("id", uniqueFarmIds);

    if (error) {
        console.error("Farm loading error:", error);
        return new Map();
    }

    return new Map((farms || []).map(farm => [farm.id, farm]));
}

// ---------- LINKED PLANTINGS ----------

async function loadPlantings(plantingIds) {
    if (!plantingIds.length) return new Map();

    const uniquePlantingIds = [...new Set(plantingIds)];

    const { data: plantings, error } = await supabase
        .from("farm_plantings")
        .select(`
            id,
            field_id,
            product_id,
            sowing_date,
            expected_harvest_date,
            status,
            notes,
            crop_name,
            activity_status,
            crop_status
        `)
        .in("id", uniquePlantingIds);

    if (error) {
        console.error("Plantings loading error:", error);
        return new Map();
    }

    return new Map((plantings || []).map(p => [p.id, p]));
}

// ---------- ACCEPT / DECLINE ----------

async function updateActivityStatus(activity, newStatus, card, buttons) {
    if (!farmerPermissions.edit) {
        showActivityAlert(
            "You do not have permission to edit activities.",
            { title: "Permission Denied" }
        );
        return;
    }

    buttons.forEach(button => button.disabled = true);

    const response = newStatus === "accepted" ? "accepted" : "declined";

    const { error } = await supabase.rpc("respond_to_farm_action", {
        p_action_id: activity.action_id,
        p_response: response,
        p_response_notes: null
    });

    if (error) {
        console.error("Activity response error:", error);
        buttons.forEach(button => button.disabled = false);

        const message = card.querySelector(".activity-card__message");

        if (message) {
            message.textContent =
                error.message || "Unable to respond to this activity.";
            message.hidden = false;
        }

        return;
    }

    await loadActivities();
}

async function startActivity(activity, button) {
    if (!farmerPermissions.edit) {
        showActivityAlert(
            "You do not have permission to edit activities.",
            { title: "Permission Denied" }
        );
        return;
    }

    button.disabled = true;

    const { error } = await supabase.rpc("start_farm_action", {
        p_action_id: activity.action_id
    });

    if (error) {
        console.error("Start activity error:", error);
        button.disabled = false;

        showActivityAlert(
            error.message || "Unable to start this activity.",
            { title: "Unable to Start Activity" }
        );

        return;
    }

    await loadActivities();
}

// ---------- COMPLETION MODAL ----------

function getLocalDateValue() {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;

    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function openCompletionModal(activity) {
    if (!farmerPermissions.create) {
        showActivityAlert(
            "You do not have permission to submit activity completions.",
            { title: "Permission Denied" }
        );
        return;
    }

    const overlay = createElement("div", "activity-modal-overlay");
    const modal = createElement("form", "activity-completion-modal");

    const heading = createElement("h2", "", "Submit Activity Completion");

    const description = createElement(
        "p",
        "",
        `Submit your completed work for: ${activity.action_title || "Activity"}`
    );

    const notesLabel = createElement("label", "", "Completion Notes");
    const notes = createElement("textarea");

    notes.required = true;
    notes.rows = 4;
    notes.placeholder = "Describe the work you completed...";
    notesLabel.append(notes);

    const dateLabel = createElement("label", "", "Actual Completion Date");
    const date = createElement("input");

    date.type = "date";
    date.required = true;
    date.value = getLocalDateValue();
    date.max = getLocalDateValue();
    dateLabel.append(date);

    const evidenceLabel = createElement(
        "label",
        "",
        "Evidence (JPG, PNG, or PDF; maximum 10MB each)"
    );

    const evidence = createElement("input");

    evidence.type = "file";
    evidence.accept = ".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf";
    evidence.multiple = true;
    evidenceLabel.append(evidence);

    const message = createElement("p", "activity-card__message");
    message.hidden = true;

    const buttons = createElement("div", "activity-actions");

    const cancelButton = createElement("button", "btn-reject", "Cancel");
    cancelButton.type = "button";
    cancelButton.addEventListener("click", () => overlay.remove());

    const submitButton = createElement("button", "btn-approve", "Submit Completion");
    submitButton.type = "submit";

    buttons.append(cancelButton, submitButton);

    modal.append(
        heading,
        description,
        notesLabel,
        dateLabel,
        evidenceLabel,
        message,
        buttons
    );

    let completionId = null;
    const uploadedFileKeys = new Set();

    modal.addEventListener("submit", async event => {
        event.preventDefault();

        if (!farmerPermissions.create) {
            message.textContent = "You no longer have permission to submit.";
            message.hidden = false;
            return;
        }

        const files = [...evidence.files];

        const invalidFile = files.find(file =>
            !EVIDENCE_TYPES.includes(file.type) ||
            file.size > EVIDENCE_MAX_SIZE
        );

        if (invalidFile) {
            message.textContent =
                `${invalidFile.name}: only JPG, PNG, and PDF files up to 10MB are allowed.`;

            message.hidden = false;
            return;
        }

        submitButton.disabled = true;
        cancelButton.disabled = true;
        message.hidden = true;

        try {
            if (!completionId) {
                const { data, error } = await supabase.rpc(
                    "submit_farm_action_completion",
                    {
                        p_action_id: activity.action_id,
                        p_completion_notes: notes.value.trim() || null,
                        p_actual_completion_date: date.value
                    }
                );

                if (error) throw error;

                completionId = data;
            }

            for (const file of files) {
                const fileKey =
                    `${file.name}:${file.size}:${file.lastModified}`;

                if (uploadedFileKeys.has(fileKey)) continue;

                const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");

                const filePath =
                    `${currentUser.id}/${completionId}/${crypto.randomUUID()}-${safeName}`;

                const { error: uploadError } = await supabase.storage
                    .from("farm-action-evidence")
                    .upload(filePath, file, {
                        contentType: file.type,
                        upsert: false
                    });

                if (uploadError) throw uploadError;

                const { error: insertError } = await supabase
                    .from("farm_action_evidence")
                    .insert({
                        completion_id: completionId,
                        uploaded_by: currentUser.id,
                        file_name: file.name,
                        file_path: filePath,
                        file_type: file.type,
                        description: null
                    });

                if (insertError) {
                    await supabase.storage
                        .from("farm-action-evidence")
                        .remove([filePath]);

                    throw insertError;
                }

                uploadedFileKeys.add(fileKey);
            }

            overlay.remove();
            await loadActivities();

        } catch (error) {
            console.error("Completion submission error:", error);

            message.textContent = completionId
                ? "Completion was created, but evidence upload was incomplete. Select the remaining files and retry."
                : error.message || "Unable to submit your completion.";

            message.hidden = false;
            submitButton.disabled = false;
            cancelButton.disabled = false;
        }
    });

    overlay.append(modal);
    document.body.append(overlay);
}

// ---------- ACTIVITY DISPLAY ----------

function createActivityCard(activity, planting, farm) {
    const card = createElement("article", "activity-card");

    card._planting = planting;
    card._farm = farm;

    const header = createElement("div", "activity-card-header");
    const titleSection = createElement("div");

    titleSection.append(
        createElement("h3", "", activity.action_title || "Untitled Activity"),
        createElement(
            "p",
            "activity-category",
            activity.action_category || "General Activity"
        )
    );

    const statusText = activity.status || "Pending";

    header.append(
        titleSection,
        createElement(
            "span",
            `activity-status activity-status--${toStatusClass(statusText)}`,
            statusText.replaceAll("_", " ")
        )
    );

    card.append(header);

    if (activity.description) {
        card.append(
            createElement("p", "activity-description", activity.description)
        );
    }

    const details = createElement("div", "activity-details");

    details.append(
        createDetail("Farm", farm?.farm_name || "Unavailable"),
        createDetail("Location", farm?.farm_location),
        createDetail("Requested", formatDate(activity.requested_date)),
        createDetail("Due date", formatDate(activity.due_date))
    );

    card.append(details);

    if (planting) {
        const toggle = createElement("details", "planting-information");

        toggle.append(
            createElement(
                "summary",
                "",
                `Related planting: ${planting.crop_name || "Not specified"}`
            )
        );

        const grid = createElement("div", "planting-grid");

        grid.append(
            createDetail("Planting status", planting.status),
            createDetail("Crop status", planting.crop_status),
            createDetail("Sowing date", formatDate(planting.sowing_date)),
            createDetail(
                "Expected harvest",
                formatDate(planting.expected_harvest_date)
            )
        );

        toggle.append(grid);

        if (planting.notes) {
            toggle.append(
                createElement("p", "activity-description", planting.notes)
            );
        }

        card.append(toggle);
    }

    const message = createElement("p", "activity-card__message");
    message.hidden = true;
    card.append(message);

    const status = String(activity.status || "pending").toLowerCase();
    const actions = createElement("div", "activity-actions");

    if (status === "pending" && farmerPermissions.edit) {
        const declineButton = createElement("button", "btn-reject", "Decline");
        declineButton.type = "button";

        const acceptButton = createElement("button", "btn-approve", "Accept");
        acceptButton.type = "button";

        declineButton.addEventListener("click", async () => {
            const confirmed = await showActivityAlert(
                "Decline this activity?",
                {
                    title: "Confirm Decline",
                    confirm: true,
                    confirmText: "Decline",
                    cancelText: "Cancel"
                }
            );

            if (!confirmed) return;

            updateActivityStatus(activity, "declined", card, [
                declineButton,
                acceptButton
            ]);
        });

        acceptButton.addEventListener("click", () => {
            updateActivityStatus(activity, "accepted", card, [
                declineButton,
                acceptButton
            ]);
        });

        actions.append(declineButton, acceptButton);
    }

    if (status === "accepted" && farmerPermissions.edit) {
        const startButton = createElement(
            "button",
            "btn-approve",
            "Start Activity"
        );

        startButton.type = "button";

        startButton.addEventListener("click", () => {
            startActivity(activity, startButton);
        });

        actions.append(startButton);
    }

    if (
        (status === "in_progress" || status === "revision_requested") &&
        farmerPermissions.create
    ) {
        const submitButton = createElement(
            "button",
            "btn-approve",
            status === "revision_requested"
                ? "Resubmit Completion"
                : "Submit Completion"
        );

        submitButton.type = "button";

        submitButton.addEventListener("click", () => {
            openCompletionModal(activity);
        });

        actions.append(submitButton);
    }

    if (status === "submitted") {
        card.append(
            createElement(
                "p",
                "activity-description",
                "Your completion has been submitted. Waiting for Farm Manager review."
            )
        );
    }

    if (status === "verified") {
        card.append(
            createElement(
                "p",
                "activity-description",
                "Your submitted activity has been verified."
            )
        );
    }

    if (status === "declined" || status === "cancelled") {
        card.append(
            createElement(
                "p",
                "activity-description",
                `This activity was ${status}.`
            )
        );
    }

    if (actions.children.length) {
        card.append(actions);
    }

    return card;
}

// ---------- LOAD ASSIGNED ACTIVITIES ----------

async function loadActivities() {
    if (!farmerPermissions.view || !currentUser) return;

    displayMessage("Loading your assigned activities...", "loading-state");

    const { data: activities, error } = await supabase
        .from("farm_actions")
        .select(`
            action_id,
            manager_id,
            farmer_id,
            farm_id,
            planting_id,
            action_title,
            action_category,
            description,
            requested_date,
            due_date,
            status,
            created_at,
            updated_at
        `)
        .eq("farmer_id", currentUser.id)
        .order("requested_date", { ascending: false });

    if (error) {
        console.error("Activities loading error:", error);

        displayMessage(
            "Unable to load your assigned activities. Please refresh the page or try again later.",
            "error-state"
        );

        return;
    }

    if (!activities || activities.length === 0) {
        displayMessage("You currently have no activities assigned to you.");
        return;
    }

    const farmIds = activities.map(a => a.farm_id).filter(Boolean);
    const plantingIds = activities.map(a => a.planting_id).filter(Boolean);

    const [farmsMap, plantingsMap] = await Promise.all([
        loadFarms(farmIds),
        loadPlantings(plantingIds)
    ]);

    activityList.replaceChildren();

    activities.forEach(activity => {
        const planting = activity.planting_id
            ? plantingsMap.get(activity.planting_id)
            : null;

        const farm = activity.farm_id
            ? farmsMap.get(activity.farm_id)
            : null;

        activityList.append(
            createActivityCard(activity, planting, farm)
        );
    });
}

// ---------- SUPABASE REALTIME ----------

function scheduleActivitiesReload() {
    clearTimeout(activitiesReloadTimer);

    activitiesReloadTimer = setTimeout(async () => {
        await loadActivities();
    }, 300);
}

function subscribeToActivityChanges() {
    if (!farmerPermissions.view || !currentUser) return;

    if (activitiesRealtimeChannel) {
        supabase.removeChannel(activitiesRealtimeChannel);
    }

    activitiesRealtimeChannel = supabase
        .channel(`farmer-activities-${currentUser.id}`)

        .on(
            "postgres_changes",
            {
                event: "*",
                schema: "public",
                table: "farm_actions",
                filter: `farmer_id=eq.${currentUser.id}`
            },
            scheduleActivitiesReload
        )

        .on(
            "postgres_changes",
            {
                event: "*",
                schema: "public",
                table: "farm_plantings"
            },
            scheduleActivitiesReload
        )

        .subscribe(status => {
            if (status === "SUBSCRIBED") {
                console.log("My Activities Realtime connected.");
            } else if (status === "CHANNEL_ERROR") {
                console.error("My Activities Realtime connection failed.");
            }
        });
}

function cleanupActivitiesRealtime() {
    clearTimeout(activitiesReloadTimer);

    if (activitiesRealtimeChannel) {
        supabase.removeChannel(activitiesRealtimeChannel);
        activitiesRealtimeChannel = null;
    }
}

// ---------- LOGOUT ----------

function initializeLogout() {
    if (!logoutButton) return;

    logoutButton.addEventListener("click", async () => {
        if (logoutLabel) logoutLabel.textContent = "Logging out...";

        logoutButton.disabled = true;

        const { error } = await supabase.auth.signOut();

        if (error) {
            console.error("Logout error:", error);

            if (logoutLabel) logoutLabel.textContent = "Log out";

            logoutButton.disabled = false;
            return;
        }

        window.location.replace("../../login.html");
    });
}

// ---------- INITIALIZATION ----------

async function initializeFarmerActivities() {
    document.body.classList.add("permissions-loading");

    try {
        initializeLogout();

        if (todayLabel) {
            todayLabel.textContent = new Date().toLocaleDateString("en-PH", {
                weekday: "long",
                year: "numeric",
                month: "long",
                day: "numeric"
            });
        }

        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error || !user) {
            window.location.replace("../../login.html");
            return;
        }

        currentUser = user;

        const profile = await loadFarmerProfile(user);

        if (!profile) return;

        await applyNavigationPermissions();

        const permissions = await loadFarmerPermissions();

        if (!permissions.view) {
            showAccessDenied();
            return;
        }

        await loadActivities();

        subscribeToActivityChanges();

    } catch (error) {
        console.error("Farmer Activities Initialization Error:", error);

        displayMessage(
            error.message || "Something went wrong while loading the page.",
            "error-state"
        );

    } finally {
        finishPermissionLoading();
    }
}

initializeFarmerActivities();

window.addEventListener("beforeunload", cleanupActivitiesRealtime);
