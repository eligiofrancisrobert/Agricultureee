
import { supabase } from "../connection.js";

/* ============================================================
   BUYER - SHARED MODULE
   Authentication, permissions, theme, logout and formatters.
   ============================================================ */

const THEME_KEY = "theme";
const LOGIN_URL = "../../login.html";
const BUYER_ROLE = "buyer";

const PROFILE_BUCKET = "change-profile";
const PROFILE_SIGNED_URL_EXPIRY = 3600;

let currentPermissions = new Map();
let permissionsLoaded = false;
let sessionGuardReady = false;
let onlineIndicatorInitialized = false;

/* ============ THEME ============ */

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

function initializeTheme() {
    applyTheme(readSavedTheme());

    const toggle = document.getElementById("themeToggle");

    if (toggle && toggle.dataset.themeInitialized !== "true") {
        toggle.dataset.themeInitialized = "true";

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
}

/* ============ HELPERS ============ */

export function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, ch => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[ch]));
}

export function formatPeso(amount) {
    return new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP"
    }).format(Number(amount) || 0);
}

export function formatDate(value) {
    if (!value) return "-";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "-";

    return date.toLocaleDateString("en-PH", {
        year: "numeric",
        month: "short",
        day: "numeric"
    });
}

export function showToast(message, type = "success") {
    const stack = document.getElementById("toastStack");

    if (!stack) return;

    const toast = document.createElement("div");

    toast.className =
        `toast${type === "error" ? " toast--error" : ""}`;

    toast.setAttribute(
        "role",
        type === "error" ? "alert" : "status"
    );

    toast.textContent = message;
    stack.appendChild(toast);

    setTimeout(() => toast.remove(), 4000);
}

/* ============ AUTH AUDIT LOG ============ */

async function writeAuthAudit(action, userId, newData = {}) {
    if (!userId) return false;

    try {
        const { error } = await supabase.rpc("write_auth_audit", {
            p_action: action,
            p_target_user_id: userId,
            p_old_data: {},
            p_new_data: {
                role: BUYER_ROLE,
                ...newData
            }
        });

        if (error) {
            console.error("Buyer auth audit failed:", {
                action,
                error
            });

            return false;
        }

        return true;

    } catch (error) {
        console.error("Buyer auth audit exception:", {
            action,
            error
        });

        return false;
    }
}

/* ============ PERMISSIONS ============ */

async function loadBuyerPermissions(userId) {
    const [roleResult, userResult] = await Promise.all([
        supabase
            .from("role_permissions")
            .select("permission_key, is_allowed")
            .eq("role_key", BUYER_ROLE),

        supabase
            .from("user_permissions")
            .select("permission_key, is_allowed")
            .eq("user_id", userId)
    ]);

    if (roleResult.error) {
        throw roleResult.error;
    }

    if (userResult.error) {
        throw userResult.error;
    }

    const roleDefaults = new Map(
        (roleResult.data || []).map(item => [
            item.permission_key,
            Boolean(item.is_allowed)
        ])
    );

    const individualOverrides = new Map(
        (userResult.data || []).map(item => [
            item.permission_key,
            Boolean(item.is_allowed)
        ])
    );

    currentPermissions = new Map(roleDefaults);

    for (const [key, allowed] of individualOverrides) {
        currentPermissions.set(key, allowed);
    }

    permissionsLoaded = true;

    console.log("Buyer permissions loaded:", {
        roleDefaults: roleDefaults.size,
        individualOverrides: individualOverrides.size,
        effectivePermissions: currentPermissions.size
    });

    return currentPermissions;
}

export function hasPermission(permissionKey) {
    if (!permissionsLoaded || !permissionKey) {
        return false;
    }

    return currentPermissions.get(permissionKey) === true;
}

export function hasAnyPermission(permissionKeys = []) {
    return permissionKeys.some(key => hasPermission(key));
}

export function hasAllPermissions(permissionKeys = []) {
    return permissionKeys.every(key => hasPermission(key));
}

export function getBuyerPermissions() {
    return new Map(currentPermissions);
}

export function requirePermission(permissionKey) {
    if (hasPermission(permissionKey)) {
        return true;
    }

    showToast(
        "You do not have permission to perform this action.",
        "error"
    );

    return false;
}

export function applyPermissionVisibility(container = document) {
    const elements = [];

    if (container.matches?.("[data-permission]")) {
        elements.push(container);
    }

    elements.push(
        ...container.querySelectorAll("[data-permission]")
    );

    elements.forEach(element => {
        const permissionKey = element.dataset.permission;
        const action = element.dataset.permissionAction || "hide";
        const allowed = hasPermission(permissionKey);

        if (action === "disable") {
            element.disabled = !allowed;
            element.setAttribute("aria-disabled", String(!allowed));
        } else {
            element.hidden = !allowed;
        }
    });
}

/* ============ HEADER IDENTITY ============ */

function getBuyerDisplayName(user) {
    const metadata = user.user_metadata || {};

    const fullName =
        metadata.full_name ||
        metadata.fullName ||
        metadata.name ||
        user.email?.split("@")[0] ||
        "Buyer";

    return String(fullName).trim() || "Buyer";
}

function getBuyerInitial(fullName) {
    return String(fullName || "Buyer")
        .trim()
        .charAt(0)
        .toLocaleUpperCase("en") || "B";
}

/* Force the header avatar to remain a circle on every Buyer page. */
function styleBuyerHeaderAvatar(avatar) {
    if (!avatar) return;

    const styles = {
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
    };

    Object.entries(styles).forEach(([property, value]) => {
        avatar.style.setProperty(
            property.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`),
            value,
            "important"
        );
    });
}

function hideBuyerHeaderName() {
    const userName = document.getElementById("userName");

    if (userName) {
        userName.style.setProperty("display", "none", "important");
    }

    const profile = document.querySelector("a.profile");

    if (profile) {
        const textContainer = userName?.parentElement;

        if (textContainer && textContainer !== profile) {
            textContainer.style.setProperty(
                "display",
                "none",
                "important"
            );
        }
    }
}

function setHeaderInitial(avatar, initial, fullName) {
    if (!avatar) return;

    styleBuyerHeaderAvatar(avatar);

    avatar.replaceChildren(
        document.createTextNode(initial)
    );

    avatar.setAttribute("aria-label", `${fullName}'s profile`);
    avatar.setAttribute("title", fullName);
}

/* ============ PROFILE PICTURE ============ */

async function getBuyerProfileImageUrl(user) {
    const avatarPath = user?.user_metadata?.avatar_path;

    if (!avatarPath || typeof avatarPath !== "string") {
        return null;
    }

    const cacheKey = `buyer_avatar_${user.id}_${avatarPath}`;

    // Reuse the signed URL when navigating between Buyer pages.
    try {
        const cached = sessionStorage.getItem(cacheKey);

        if (cached) {
            const parsed = JSON.parse(cached);

            if (
                parsed.url &&
                parsed.expiresAt &&
                Date.now() < parsed.expiresAt
            ) {
                return parsed.url;
            }

            sessionStorage.removeItem(cacheKey);
        }
    } catch {
        // Continue with a fresh signed URL.
    }

    try {
        const { data, error } = await supabase.storage
            .from(PROFILE_BUCKET)
            .createSignedUrl(
                avatarPath,
                PROFILE_SIGNED_URL_EXPIRY
            );

        if (error) {
            console.error("Buyer profile image URL failed:", error);
            return null;
        }

        const imageUrl = data?.signedUrl || null;

        if (imageUrl) {
            try {
                sessionStorage.setItem(
                    cacheKey,
                    JSON.stringify({
                        url: imageUrl,
                        expiresAt: Date.now() + (55 * 60 * 1000)
                    })
                );
            } catch {
                // Ignore storage errors.
            }
        }

        return imageUrl;

    } catch (error) {
        console.error("Buyer profile image exception:", error);
        return null;
    }
}

function displayHeaderProfileImage(avatar, imageUrl, initial, fullName) {
    if (!avatar) return;

    styleBuyerHeaderAvatar(avatar);

    if (!imageUrl) {
        setHeaderInitial(avatar, initial, fullName);
        return;
    }

    const img = document.createElement("img");

    img.src = imageUrl;
    img.alt = `${fullName} profile picture`;
    img.draggable = false;

    const imageStyles = {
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
        objectPosition: "center",
        borderRadius: "50%",
        margin: "0",
        padding: "0"
    };

    Object.entries(imageStyles).forEach(([property, value]) => {
        img.style.setProperty(
            property.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`),
            value,
            "important"
        );
    });

    img.onerror = () => {
        setHeaderInitial(avatar, initial, fullName);
    };

    avatar.replaceChildren(img);
    avatar.setAttribute("aria-label", `${fullName} profile picture`);
    avatar.title = fullName;
}

async function setupHeader(user) {
    const todayLabel = document.getElementById("todayLabel");

    if (todayLabel) {
        todayLabel.textContent = new Date().toLocaleDateString(
            "en-PH",
            {
                weekday: "short",
                month: "short",
                day: "numeric"
            }
        );
    }

    const fullName = getBuyerDisplayName(user);
    const initial = getBuyerInitial(fullName);
    const userInitial = document.getElementById("userInitial");

    hideBuyerHeaderName();

    if (!userInitial) {
        console.warn("Buyer header avatar element not found.");
        return;
    }

    // Reserve the circular avatar space immediately.
    styleBuyerHeaderAvatar(userInitial);

    // Do not show a temporary initial while loading the image.
    userInitial.replaceChildren();
    userInitial.setAttribute("aria-label", `${fullName}'s profile`);
    userInitial.setAttribute("title", fullName);

    const imageUrl = await getBuyerProfileImageUrl(user);

    displayHeaderProfileImage(
        userInitial,
        imageUrl,
        initial,
        fullName
    );

    console.log("Buyer header initialized:", {
        avatarElementFound: true,
        profileImageFound: Boolean(imageUrl)
    });
}

/* ============ ONLINE INDICATOR ============ */

async function setupOnlineIndicator() {
    if (onlineIndicatorInitialized) return;

    try {
        const module = await import("../shared/online-status.js");

        if (typeof module.initializeOnlineIndicator !== "function") {
            console.warn(
                "initializeOnlineIndicator() was not found."
            );
            return;
        }

        await module.initializeOnlineIndicator();

        onlineIndicatorInitialized = true;

    } catch (error) {
        console.error(
            "Buyer online indicator unavailable:",
            error
        );
    }
}

/* ============ LOGOUT ============ */

function setupLogout(user) {
    const button = document.getElementById("logoutBtn");

    if (!button || button.dataset.logoutInitialized === "true") {
        return;
    }

    button.dataset.logoutInitialized = "true";

    const defaultHTML = button.innerHTML;

    button.addEventListener("click", async () => {
        if (button.disabled) return;

        button.disabled = true;
        button.textContent = "Logging out...";

        try {
            await writeAuthAudit("logout", user.id, {
                email: user.email || null
            });

            const { error } = await supabase.auth.signOut();

            if (error) throw error;

            window.location.replace(LOGIN_URL);

        } catch (error) {
            console.error("Buyer logout failed:", error);

            button.disabled = false;
            button.innerHTML = defaultHTML;

            showToast(
                "Unable to log out. Please try again.",
                "error"
            );
        }
    });
}

/* ============ SESSION GUARD ============ */

function setupSessionGuard() {
    if (sessionGuardReady) return;

    sessionGuardReady = true;

    window.addEventListener("pageshow", async () => {
        try {
            const {
                data: { session },
                error
            } = await supabase.auth.getSession();

            if (error || !session) {
                window.location.replace(LOGIN_URL);
            }
        } catch (error) {
            console.error("Buyer session validation failed:", error);
            window.location.replace(LOGIN_URL);
        }
    });

    supabase.auth.onAuthStateChange(event => {
        if (event === "SIGNED_OUT") {
            currentPermissions.clear();
            permissionsLoaded = false;

            window.location.replace(LOGIN_URL);
        }
    });
}

/* ============ ACCESS DENIED ============ */

function showAccessDenied(
    message = "Your account is not authorized to access this page."
) {
    currentPermissions.clear();
    permissionsLoaded = false;

    document.body.innerHTML = `
        <main style="padding:40px;text-align:center">
            <h2>Access Denied</h2>
            <p>${escapeHtml(message)}</p>
            <button id="returnToLogin">
                Return to Login
            </button>
        </main>
    `;

    document
        .getElementById("returnToLogin")
        ?.addEventListener("click", () => {
            window.location.replace(LOGIN_URL);
        });
}

/* ============ PAGE INIT ============ */

export async function initBuyerPage() {

    hideBuyerHeaderName();

    styleBuyerHeaderAvatar(
        document.getElementById("userInitial")
    );
    initializeTheme();
    setupSessionGuard();

    currentPermissions.clear();
    permissionsLoaded = false;

    try {
        const {
            data: { user },
            error: authError
        } = await supabase.auth.getUser();

        if (authError || !user) {
            window.location.replace(LOGIN_URL);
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

        if (profileError) {
            throw profileError;
        }

        const role = String(profile?.role ?? "")
            .trim()
            .toLowerCase();

        const status = String(profile?.status ?? "")
            .trim()
            .toLowerCase();

        const authorized =
            Boolean(profile) &&
            role === BUYER_ROLE &&
            ["active", "approved"].includes(status);

        if (!authorized) {
            console.error("Buyer access denied:", {
                userId: user.id,
                role,
                status
            });

            showAccessDenied();
            return null;
        }

        // Start loading the avatar immediately.
        const headerReady = setupHeader(user);

        // Load permissions while the avatar is loading.
        await loadBuyerPermissions(user.id);

        await headerReady;

        setupLogout(user);
        applyPermissionVisibility();

        // Optional module: never block Buyer page initialization.
        setupOnlineIndicator();

        return {
            user,
            profile,
            permissions: getBuyerPermissions()
        };

    } catch (error) {
        console.error("Buyer initialization failed:", error);

        showAccessDenied(
            "Unable to verify your account permissions. Please contact the administrator."
        );

        return null;
    }
}

/* ============ AUTOMATIC INITIALIZATION ============ */

export const buyerReady = initBuyerPage();
