import { supabase } from "../connection.js";

// ============================================================
// CONFIGURATION
// ============================================================

const THEME_KEY = "theme";

const PROFILE_BUCKET = "change-profile";
const PROFILE_SIGNED_URL_TTL = 3600;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;

const FARMER_ROLE = "farmer";
const ACTIVE_STATUSES = ["active", "approved"];

// ============================================================
// THEME
// ============================================================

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

    toggle?.addEventListener("click", event => {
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

    window.addEventListener("storage", event => {
        if (event.key === THEME_KEY && event.newValue) {
            applyTheme(event.newValue);
        }
    });
})();

// ============================================================
// ELEMENTS
// ============================================================

const farmerName = document.getElementById("farmerName");
const welcomeName = document.getElementById("welcomeName");
const logoutButton = document.getElementById("logoutButton");
const todayLabel = document.getElementById("todayLabel");
const mainContent = document.querySelector(".main-content");

const logoutDefaultHTML = logoutButton?.innerHTML || "";

const state = {
    user: null,
    profile: null,
    avatarPath: null,
    avatarRequest: 0,
    permissions: new Map()
};

// ============================================================
// FARMER PERMISSIONS
// ============================================================

const FARMER_PAGE_PERMISSIONS = {
    "farmer-dashboard.html": "dashboard.view",
    "activities.html": "activities.view",
    "plantings.html": "plantings.view",
    "recommendations.html": "recommendations.view",
    "harvest-records.html": "harvest_records.view"
};

function getCurrentPage() {
    return window.location.pathname
        .split("/")
        .pop()
        .toLowerCase();
}

function getPermissionForPage(page) {
    return FARMER_PAGE_PERMISSIONS[page] || null;
}

async function hasFarmerPermission(permissionKey) {
    if (!permissionKey) return false;

    if (state.permissions.has(permissionKey)) {
        return state.permissions.get(permissionKey);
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

        state.permissions.set(permissionKey, allowed);

        return allowed;

    } catch (error) {
        console.error(
            `Farmer permission check failed (${permissionKey}):`,
            error
        );

        state.permissions.set(permissionKey, false);

        return false;
    }
}

export { hasFarmerPermission };

async function loadFarmerPermissions() {
    const entries = Object.entries(FARMER_PAGE_PERMISSIONS);

    const results = await Promise.all(
        entries.map(async ([page, permission]) => ({
            page,
            allowed: await hasFarmerPermission(permission)
        }))
    );

    const permissionMap = new Map(
        results.map(item => [item.page, item.allowed])
    );

    document.querySelectorAll(
        ".navigation a.nav-link[href], " +
        ".quick-access a.access-card[href]"
    ).forEach(link => {
        const href = link.getAttribute("href");

        if (!href) return;

        const page = href
            .split("?")[0]
            .split("#")[0]
            .split("/")
            .pop()
            .toLowerCase();

        if (!(page in FARMER_PAGE_PERMISSIONS)) return;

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

// ============================================================
// PROFILE AVATAR
// ============================================================

function getFarmerInitials(name) {
    return (name || "Farmer")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(part => part[0])
        .slice(0, 2)
        .join("")
        .toUpperCase();
}

function getFarmerAvatarElements() {
    return document.querySelectorAll(
        "#farmerAvatar, [data-farmer-avatar]"
    );
}

function getFarmerAvatarCacheKey(userId, avatarPath) {
    return `farmer_avatar_${userId}_${avatarPath}`;
}

function styleFarmerAvatar(avatar) {
    if (!avatar) return;

    Object.entries({
        position: "relative",
        display: "inline-flex",
        boxSizing: "border-box",
        width: "40px",
        minWidth: "40px",
        maxWidth: "40px",
        height: "40px",
        minHeight: "40px",
        maxHeight: "40px",
        flex: "0 0 40px",
        aspectRatio: "1 / 1",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        padding: "0",
        margin: "0",
        borderRadius: "50%",
        clipPath: "circle(50%)",
        lineHeight: "1"
    }).forEach(([property, value]) => {
        avatar.style.setProperty(
            property.replace(
                /[A-Z]/g,
                letter => `-${letter.toLowerCase()}`
            ),
            value,
            "important"
        );
    });
}

function setFarmerAvatarFallback(avatar, initials, fullName) {
    if (!avatar) return;

    styleFarmerAvatar(avatar);

    avatar.replaceChildren(
        document.createTextNode(initials)
    );

    avatar.setAttribute("aria-label", `${fullName} profile`);
    avatar.setAttribute("title", fullName);
}

function createFarmerAvatarImage(signedUrl, fullName) {
    const image = document.createElement("img");

    image.src = signedUrl;
    image.alt = `${fullName} profile picture`;
    image.loading = "eager";
    image.decoding = "async";
    image.draggable = false;

    Object.entries({
        position: "absolute",
        inset: "0",
        display: "block",
        width: "100%",
        minWidth: "100%",
        maxWidth: "100%",
        height: "100%",
        minHeight: "100%",
        maxHeight: "100%",
        objectFit: "cover",
        objectPosition: "center 20%",
        borderRadius: "50%",
        margin: "0",
        padding: "0"
    }).forEach(([property, value]) => {
        image.style.setProperty(
            property.replace(
                /[A-Z]/g,
                letter => `-${letter.toLowerCase()}`
            ),
            value,
            "important"
        );
    });

    return image;
}

function getFarmerCachedAvatar(userId, avatarPath) {
    if (!userId || !avatarPath) return null;

    const cacheKey = getFarmerAvatarCacheKey(
        userId,
        avatarPath
    );

    try {
        const cached = sessionStorage.getItem(cacheKey);

        if (!cached) return null;

        const parsed = JSON.parse(cached);

        if (
            parsed.url &&
            parsed.expiresAt &&
            Date.now() < parsed.expiresAt
        ) {
            return parsed.url;
        }

        sessionStorage.removeItem(cacheKey);

    } catch {
        // Generate a new signed URL.
    }

    return null;
}

function saveFarmerCachedAvatar(userId, avatarPath, signedUrl) {
    if (!userId || !avatarPath || !signedUrl) return;

    try {
        sessionStorage.setItem(
            getFarmerAvatarCacheKey(userId, avatarPath),
            JSON.stringify({
                url: signedUrl,
                expiresAt: Date.now() + PROFILE_CACHE_TTL
            })
        );
    } catch (error) {
        console.warn(
            "Unable to cache Farmer profile picture:",
            error
        );
    }
}

function clearFarmerCachedAvatar(userId, avatarPath) {
    if (!userId || !avatarPath) return;

    try {
        sessionStorage.removeItem(
            getFarmerAvatarCacheKey(userId, avatarPath)
        );
    } catch {
        // Ignore storage errors.
    }
}

async function getFarmerAvatarUrl(userId, avatarPath) {
    if (!userId || !avatarPath) return null;

    const cachedUrl = getFarmerCachedAvatar(
        userId,
        avatarPath
    );

    if (cachedUrl) return cachedUrl;

    try {
        const { data, error } = await supabase.storage
            .from(PROFILE_BUCKET)
            .createSignedUrl(
                avatarPath,
                PROFILE_SIGNED_URL_TTL
            );

        if (error) throw error;

        const signedUrl = data?.signedUrl || null;

        if (signedUrl) {
            saveFarmerCachedAvatar(
                userId,
                avatarPath,
                signedUrl
            );
        }

        return signedUrl;

    } catch (error) {
        console.error(
            "Failed to load Farmer profile picture:",
            error
        );

        return null;
    }
}

async function renderProfileAvatar(profile) {
    const userId = profile?.user_id;
    const avatarPath = profile?.avatar_path || null;

    if (!userId) return;

    const requestId = ++state.avatarRequest;

    const fullName =
        profile.full_name ||
        profile.user_metadata?.full_name ||
        profile.user_metadata?.fullName ||
        profile.email?.split("@")[0] ||
        "Farmer";

    const initials = getFarmerInitials(fullName);
    const avatars = getFarmerAvatarElements();

    if (!avatars.length) return;

    avatars.forEach(avatar => {
        styleFarmerAvatar(avatar);
        avatar.setAttribute("aria-label", `${fullName} profile`);
        avatar.setAttribute("title", fullName);
    });

    if (!avatarPath) {
        avatars.forEach(avatar => {
            setFarmerAvatarFallback(
                avatar,
                initials,
                fullName
            );
        });

        return;
    }

    const signedUrl = await getFarmerAvatarUrl(
        userId,
        avatarPath
    );

    if (requestId !== state.avatarRequest) return;

    if (!signedUrl) {
        avatars.forEach(avatar => {
            setFarmerAvatarFallback(
                avatar,
                initials,
                fullName
            );
        });

        return;
    }

    avatars.forEach(avatar => {
        const image = createFarmerAvatarImage(
            signedUrl,
            fullName
        );

        image.addEventListener("error", () => {
            clearFarmerCachedAvatar(userId, avatarPath);

            setFarmerAvatarFallback(
                avatar,
                initials,
                fullName
            );
        }, { once: true });

        avatar.replaceChildren(image);
    });
}

// ============================================================
// PROFILE REFRESH
// ============================================================

async function refreshFarmerAvatar(newAvatarPath = null) {
    if (!state.user?.id) return;

    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error) throw error;

        if (!user || user.id !== state.user.id) return;

        const previousPath = state.avatarPath;

        const latestPath =
            newAvatarPath ||
            user.user_metadata?.avatar_path ||
            null;

        state.user = user;
        state.avatarPath = latestPath;

        const fullName =
            user.user_metadata?.full_name ||
            user.user_metadata?.fullName ||
            user.email?.split("@")[0] ||
            "Farmer";

        const profile = {
            user_id: user.id,
            full_name: fullName,
            email: user.email,
            avatar_path: latestPath,
            user_metadata: user.user_metadata
        };

        state.profile = profile;

        if (previousPath && previousPath !== latestPath) {
            clearFarmerCachedAvatar(
                user.id,
                previousPath
            );
        }

        await renderProfileAvatar(profile);

    } catch (error) {
        console.error(
            "Unable to refresh Farmer avatar:",
            error
        );
    }
}

window.refreshFarmerAvatar = refreshFarmerAvatar;

// ============================================================
// ACCESS CONTROL
// ============================================================

function showAccessDenied() {
    if (!mainContent) return;

    mainContent.innerHTML = `
        <section class="information-section">
            <div>
                <h2>Access Restricted</h2>
                <p>You don't have permission for this.</p>
            </div>
        </section>
    `;
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function requireFarmer() {
    const {
        data: { user },
        error: authError
    } = await supabase.auth.getUser();

    if (authError || !user) {
        window.location.replace("../../login.html");
        return null;
    }

    const {
        data: profile,
        error: profileError
    } = await supabase
        .from("profiles")
        .select("id, role, status")
        .eq("id", user.id)
        .maybeSingle();

    if (profileError) throw profileError;

    if (
        !profile ||
        profile.role !== FARMER_ROLE ||
        !ACTIVE_STATUSES.includes(profile.status)
    ) {
        await supabase.auth.signOut();
        window.location.replace("../../login.html");
        return null;
    }

    return {
        user_id: user.id,
        full_name:
            user.user_metadata?.full_name ||
            user.user_metadata?.fullName ||
            user.email?.split("@")[0] ||
            "Farmer",
        email: user.email,
        avatar_path: user.user_metadata?.avatar_path || null,
        user_metadata: user.user_metadata,
        role: profile.role,
        status: profile.status
    };
}

// ============================================================
// NOTICE MODAL
// ============================================================

function noticeModal(title, message) {
    if (document.querySelector(".modal-overlay")) return;

    const previouslyFocused = document.activeElement;

    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";

    overlay.innerHTML = `
        <div
            class="modal-box"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="notice-modal-title"
        >
            <h3 id="notice-modal-title"></h3>
            <p class="modal-message"></p>
            <div class="modal-actions">
                <button type="button" class="btn">OK</button>
            </div>
        </div>
    `;

    overlay.querySelector("h3").textContent = title;
    overlay.querySelector(".modal-message").textContent = message;

    const okButton = overlay.querySelector("button");

    const close = () => {
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        previouslyFocused?.focus?.();
    };

    const onKey = event => {
        if (event.key === "Escape") close();
    };

    okButton.addEventListener("click", close);

    overlay.addEventListener("click", event => {
        if (event.target === overlay) close();
    });

    document.addEventListener("keydown", onKey);
    document.body.append(overlay);

    okButton.focus();
}

// ============================================================
// AUTH AUDIT LOGGING
// ============================================================

async function writeFarmerAuthAudit(action, userId) {
    if (!userId) return;

    const { error } = await supabase.rpc(
        "write_auth_audit",
        {
            p_action: action,
            p_target_user_id: userId,
            p_old_data: {},
            p_new_data: {
                role: FARMER_ROLE,
                event: action === "logout"
                    ? "Farmer logged out"
                    : action
            }
        }
    );

    if (error) {
        console.error(
            "Farmer auth audit logging failed:",
            error
        );
    }
}

// ============================================================
// LOGOUT
// ============================================================

async function logout() {
    if (!state.user || !logoutButton || logoutButton.disabled) {
        return;
    }

    logoutButton.disabled = true;
    logoutButton.textContent = "Logging out...";

    try {
        try {
            await writeFarmerAuthAudit(
                "logout",
                state.user.id
            );
        } catch (auditError) {
            console.error(
                "Farmer logout audit request failed:",
                auditError
            );
        }

        const { error } = await supabase.auth.signOut();

        if (error) throw error;

        window.location.replace("../../login.html");

    } catch (error) {
        console.error("Farmer logout failed:", error);

        logoutButton.disabled = false;
        logoutButton.innerHTML = logoutDefaultHTML;

        noticeModal(
            "Logout failed",
            "Unable to log out. Please try again."
        );
    }
}

logoutButton?.addEventListener("click", logout);

// ============================================================
// COMING SOON
// ============================================================

document.querySelectorAll("[data-coming-soon]").forEach(link => {
    link.addEventListener("click", event => {
        event.preventDefault();

        noticeModal(
            "Coming Soon",
            "This feature is not yet available."
        );
    });
});

// ============================================================
// INITIALIZATION
// ============================================================

async function boot() {
    document.body.classList.add("permissions-loading");

    try {
        const profile = await requireFarmer();

        if (!profile) return;

        state.profile = profile;
        state.user = {
            id: profile.user_id,
            email: profile.email,
            user_metadata: profile.user_metadata
        };
        state.avatarPath = profile.avatar_path;

        if (farmerName) {
            farmerName.textContent = profile.full_name;
        }

        if (welcomeName) {
            welcomeName.textContent = profile.full_name
                .trim()
                .split(/\s+/)[0];
        }

        if (todayLabel) {
            todayLabel.textContent = new Date().toLocaleDateString(
                "en-PH",
                {
                    weekday: "long",
                    year: "numeric",
                    month: "long",
                    day: "numeric"
                }
            );
        }

        const avatarReady = renderProfileAvatar(profile);

        const permissionMap = await loadFarmerPermissions();

        const currentPage = getCurrentPage();
        const currentPermission = getPermissionForPage(currentPage);

        if (
            currentPermission &&
            permissionMap.get(currentPage) !== true
        ) {
            showAccessDenied();
            return;
        }

        await avatarReady;

    } catch (error) {
        console.error(
            "Farmer initialization failed:",
            error
        );

        if (mainContent) {
            mainContent.innerHTML = `
                <div class="error-message">
                    <h2>Unable to load this page</h2>
                    <p>
                        Please refresh the page or log in again.
                    </p>
                </div>
            `;
        }

    } finally {
        document.body.classList.remove("permissions-loading");
    }
}

boot();