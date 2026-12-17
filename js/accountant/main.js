
import { supabase } from "../connection.js";

/* ============================================================
   ACCOUNTANT - MAIN MODULE
   Authentication, permissions, theme, logout and formatters.
   ============================================================ */

const THEME_KEY = "theme";
const LOGIN_URL = "../../login.html";
const ACCOUNTANT_ROLE = "accountant";
const IDLE_LIMIT_MS = 15 * 60 * 1000;
const ACTIVITY_KEY = "acc-last-activity";

let currentPermissions = new Map();
let permissionsLoaded = false;
let currentAccountantUserId = null;

/* ============ THEME ============ */

function readSavedTheme() {
    try {
        return localStorage.getItem(THEME_KEY)
            || localStorage.getItem("tanikala-theme");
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
    let stack = document.getElementById("toastStack");

    if (!stack) {
        stack = document.createElement("div");
        stack.id = "toastStack";
        stack.style.cssText =
            "position:fixed;right:24px;bottom:24px;z-index:9999";
        document.body.appendChild(stack);
    }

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

/* ============ AUDIT LOGGING ============ */

async function writeAccountantAuthAudit(
    action,
    userId = currentAccountantUserId,
    details = {}
) {
    if (!userId) {
        console.error("Audit logging skipped: missing accountant user ID.");
        return false;
    }

    try {
        const { error } = await supabase.rpc(
            "accountant_write_auth_audit",
            {
                p_action: action,
                p_target_user_id: userId,
                p_old_data: {},
                p_new_data: {
                    role: ACCOUNTANT_ROLE,
                    ...details,
                    recorded_at: new Date().toISOString()
                }
            }
        );

        if (error) throw error;

        console.info("Accountant audit recorded:", action);
        return true;

    } catch (error) {
        console.error(
            `Unable to record accountant audit (${action}):`,
            error
        );
        return false;
    }
}

/* ============ PERMISSIONS ============ */

async function loadAccountantPermissions(userId) {
    const [roleResult, userResult] = await Promise.all([
        supabase
            .from("role_permissions")
            .select("permission_key, is_allowed")
            .eq("role_key", ACCOUNTANT_ROLE),

        supabase
            .from("user_permissions")
            .select("permission_key, is_allowed")
            .eq("user_id", userId)
    ]);

    if (roleResult.error) throw roleResult.error;
    if (userResult.error) throw userResult.error;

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

    console.log("Accountant permissions loaded:", {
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

export function getAccountantPermissions() {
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
    container.querySelectorAll("[data-permission]").forEach(element => {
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

/* ============ HEADER ============ */

function setupHeader(user) {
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

    const fullName =
        user.user_metadata?.full_name ||
        user.user_metadata?.fullName ||
        user.email?.split("@")[0] ||
        "Accountant";

    const userName = document.getElementById("userName");
    const userInitial = document.getElementById("userInitial");

    if (userName) {
        userName.textContent = fullName;
    }

    if (userInitial) {
        userInitial.textContent =
            fullName.trim().charAt(0).toUpperCase();
    }
}

/* ============ CACHE PROTECTION ============ */

function disablePageCaching() {
    const meta = document.createElement("meta");

    meta.httpEquiv = "Cache-Control";
    meta.content = "no-store, no-cache, must-revalidate, private";

    document.head.appendChild(meta);

    const pragma = document.createElement("meta");
    pragma.httpEquiv = "Pragma";
    pragma.content = "no-cache";

    document.head.appendChild(pragma);

    const expires = document.createElement("meta");
    expires.httpEquiv = "Expires";
    expires.content = "0";

    document.head.appendChild(expires);
}

/* ============ LOGOUT ============ */

let logoutInProgress = false;

async function performLogout(type = "manual") {
    if (logoutInProgress) return;

    logoutInProgress = true;

    try {
        await writeAccountantAuthAudit(
            type === "manual" ? "logout" : "idle_logout",
            currentAccountantUserId,
            {
                logout_type: type === "manual"
                    ? "manual"
                    : "idle_timeout"
            }
        );

        const { error } = await supabase.auth.signOut({
            scope: "local"
        });

        if (error) throw error;

    } catch (error) {
        console.error("Logout failed:", error);

        logoutInProgress = false;
        throw error;

    } finally {
        if (logoutInProgress) {
            currentPermissions.clear();
            permissionsLoaded = false;
            currentAccountantUserId = null;

            window.location.replace(LOGIN_URL);
        }
    }
}

function setupLogout() {
    const button = document.getElementById("logoutBtn");

    if (!button || button.dataset.logoutInitialized === "true") {
        return;
    }

    button.dataset.logoutInitialized = "true";

    button.addEventListener("click", async () => {
        if (button.disabled || logoutInProgress) return;

        button.disabled = true;
        button.textContent = "Logging out...";

        try {
            await performLogout("manual");
        } catch {
            button.disabled = false;
            button.textContent = "Logout";

            showToast(
                "Unable to log out. Please try again.",
                "error"
            );
        }
    });
}

/* ============ SESSION GUARD ============ */

let sessionGuardReady = false;
let sessionCheckInProgress = false;

function redirectToLogin() {
    currentPermissions.clear();
    permissionsLoaded = false;
    currentAccountantUserId = null;

    if (window.location.pathname.endsWith("/login.html")) {
        return;
    }

    window.location.replace(LOGIN_URL);
}

async function validateAccountantSession() {
    if (sessionCheckInProgress || logoutInProgress) return;

    sessionCheckInProgress = true;

    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error || !user) {
            redirectToLogin();
            return false;
        }

        const { data: profile, error: profileError } = await supabase
            .from("profiles")
            .select("id, role, status")
            .eq("id", user.id)
            .maybeSingle();

        if (profileError || !profile) {
            redirectToLogin();
            return false;
        }

        const role = String(profile.role ?? "")
            .trim()
            .toLowerCase();

        const status = String(profile.status ?? "")
            .trim()
            .toLowerCase();

        if (
            role !== ACCOUNTANT_ROLE ||
            !["active", "approved"].includes(status)
        ) {
            redirectToLogin();
            return false;
        }

        return true;

    } catch (error) {
        console.error("Session validation failed:", error);
        redirectToLogin();
        return false;

    } finally {
        sessionCheckInProgress = false;
    }
}

function setupSessionGuard() {
    if (sessionGuardReady) return;

    sessionGuardReady = true;

    window.addEventListener("pageshow", async event => {
        // Revalidate even when the browser restores a cached page.
        if (event.persisted) {
            await validateAccountantSession();
            return;
        }

        await validateAccountantSession();
    });

    window.addEventListener("pagehide", () => {
        // Clear sensitive rendered state when leaving the page.
        currentPermissions.clear();
        permissionsLoaded = false;
    });

    supabase.auth.onAuthStateChange(event => {
        if (event === "SIGNED_OUT") {
            redirectToLogin();
        }
    });
}

/* ============ IDLE TIMEOUT ============ */

let idleTimer = null;

function setupIdleTimeout(user) {
    if (idleTimer) return true;

    const readStored = () => {
        try {
            return Number(localStorage.getItem(ACTIVITY_KEY)) || 0;
        } catch {
            return 0;
        }
    };

    let lastActivity = Date.parse(user.last_sign_in_at) || Date.now();

    const isExpired = () =>
        Date.now() - Math.max(lastActivity, readStored()) >= IDLE_LIMIT_MS;

    const save = () => {
        lastActivity = Date.now();

        try {
            localStorage.setItem(ACTIVITY_KEY, String(lastActivity));
        } catch {
            // Ignore blocked storage.
        }
    };

    const logout = async () => {
        if (logoutInProgress) return;

        clearInterval(idleTimer);
        idleTimer = null;

        try {
            await performLogout("idle_timeout");
        } catch (error) {
            console.error("Idle logout failed:", error);
            redirectToLogin();
        }
    };

    if (isExpired()) {
        logout();
        return false;
    }

    save();

    ["click", "keydown", "mousemove", "scroll", "touchstart"].forEach(name => {
        window.addEventListener(name, () => {
            if (isExpired()) {
                logout();
            } else if (Date.now() - lastActivity > 5000) {
                save();
            }
        }, { capture: true, passive: true });
    });

    idleTimer = setInterval(() => {
        if (isExpired()) logout();
    }, 10000);

    return true;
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
            <button onclick="location.replace('../../login.html')">
                Return to Login
            </button>
        </main>
    `;
}

/* ============ PAGE INIT ============ */

export async function initAccountantPage() {
    disablePageCaching();
    initializeTheme();
    setupLogout();
    setupSessionGuard();

    currentPermissions.clear();
    permissionsLoaded = false;
    currentAccountantUserId = null;

    try {
        const {
            data: { user },
            error: authError
        } = await supabase.auth.getUser();

        if (authError || !user) {
            redirectToLogin();
            return null;
        }

        currentAccountantUserId = user.id;

        const { data: profile, error: profileError } = await supabase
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
            role === ACCOUNTANT_ROLE &&
            ["active", "approved"].includes(status);

        if (!authorized) {
            console.error("Accountant access denied:", {
                userId: user.id,
                role,
                status
            });

            showAccessDenied();
            return null;
        }

        if (!setupIdleTimeout(user)) return null;

        await loadAccountantPermissions(user.id);

        setupHeader(user);

        return {
            user,
            profile,
            permissions: getAccountantPermissions()
        };

    } catch (error) {
        console.error("Accountant initialization failed:", error);

        showAccessDenied(
            "Unable to verify your account permissions. Please contact the administrator."
        );

        return null;
    }
}
