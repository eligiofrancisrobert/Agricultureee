
import { supabase } from "../connection.js";
import {
    initializeOnlineIndicator,
    cleanupOnlineIndicator
} from "../shared/online-status.js";

/* =========================================================
   SUPPLIER CONFIGURATION
========================================================= */

const SUPPLIER_ROLE = "supplier";

const PROFILE_BUCKET = "change-profile";
const PROFILE_SIGNED_URL_TTL = 3600;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;

const PAGE_TITLES = {
    dashboard: "Dashboard",
    products: "My Products",
    orders: "Purchase Orders",
    deliveries: "Deliveries",
    profile: "My Profile",
    settings: "Settings",
    invoices: "Invoices",
};

const PAGE_MODULES = {
    dashboard: () => import("./dashboard.js"),
    products: () => import("./product.js"),
    orders: () => import("./orders.js"),
    deliveries: () => import("./deliveries.js"),
    profile: () => import("./profile.js"),
    settings: () => import("./settings.js"),
    invoices: () => import("./invoices.js"),
};

const root = document.getElementById("view");
const logoutButton = document.getElementById("logoutButton");
const html = document.documentElement;

export let currentUser = null;
export let currentSupplier = null;

const ctx = {
    user: null,
    supplier: null,
};

let authorized = false;
let checking = false;
let activeViewModule = null;
let navigationRequest = 0;

/* =========================================================
   HELPERS
========================================================= */

async function writeAuthAudit(action, targetUserId, oldData = {}, newData = {}) {
    if (!targetUserId) {
        console.warn("Auth audit skipped: missing target user ID.");
        return;
    }

    try {
        const { error } = await supabase.rpc("write_auth_audit", {
            p_action: action,
            p_target_user_id: targetUserId,
            p_old_data: oldData,
            p_new_data: newData,
        });

        if (error) {
            console.error("Supplier auth audit failed:", {
                action,
                error,
            });
        }
    } catch (error) {
        console.error("Supplier auth audit exception:", {
            action,
            error,
        });
    }
}

function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
    })[character]);
}

export function formatCurrency(value) {
    return new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP",
    }).format(Number(value) || 0);
}

export function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "—";
    }

    return date.toLocaleDateString("en-PH", {
        year: "numeric",
        month: "short",
        day: "numeric",
    });
}

export function showToast(message, type = "success") {
    const toast = document.getElementById("toast");

    if (!toast) {
        console[type === "error" ? "error" : "log"](message);
        return;
    }

    toast.textContent = message;
    toast.className = `toast toast-${type}`;
    toast.hidden = false;

    clearTimeout(toast._hideTimeout);

    toast._hideTimeout = setTimeout(() => {
        toast.hidden = true;
    }, 3500);
}

function showPageError(title, message) {
    if (!root) return;

    root.innerHTML = `
        <div class="page-error">
            <i class="fa-solid fa-circle-exclamation"></i>
            <h2>${escapeHTML(title)}</h2>
            <p>${escapeHTML(message)}</p>
        </div>
    `;
}

/* =========================================================
   PROFILE AVATAR
========================================================= */

function getInitials(name) {
    return (name || "User")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(part => part[0])
        .slice(0, 2)
        .join("")
        .toUpperCase();
}

function styleProfileAvatar(avatar) {
    if (!avatar) return;

    avatar.style.setProperty("position", "relative");
    avatar.style.setProperty("overflow", "hidden");
    avatar.style.setProperty("border-radius", "50%");
    avatar.style.setProperty("aspect-ratio", "1 / 1");
    avatar.style.setProperty("flex-shrink", "0");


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
        lineHeight: "1",
    };

    Object.entries(styles).forEach(([property, value]) => {
        avatar.style.setProperty(
            property.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`),
            value,
            "important"
        );
    });
}

function setProfileAvatarInitial(avatar, initials, staffName) {
    if (!avatar) return;

    styleProfileAvatar(avatar);

    avatar.replaceChildren(
        document.createTextNode(initials)
    );

    avatar.setAttribute("aria-label", "Open Settings");
    avatar.setAttribute("title", staffName || "Settings");
}

function getProfileCacheKey(userId, avatarPath) {
    return `supplier_avatar_${userId}_${avatarPath}`;
}

function saveProfileImageCache(userId, avatarPath, signedUrl) {
    if (!userId || !avatarPath || !signedUrl) return;

    try {
        sessionStorage.setItem(
            getProfileCacheKey(userId, avatarPath),
            JSON.stringify({
                url: signedUrl,
                expiresAt: Date.now() + PROFILE_CACHE_TTL,
            })
        );
    } catch (error) {
        console.warn("Unable to save supplier profile image cache:", error);
    }
}

function clearProfileImageCache(userId, avatarPath) {
    if (!userId || !avatarPath) return;

    try {
        sessionStorage.removeItem(
            getProfileCacheKey(userId, avatarPath)
        );
    } catch (error) {
        console.warn("Unable to clear supplier profile image cache:", error);
    }
}

async function getCachedProfileImageUrl(userId, avatarPath) {
    if (!userId || !avatarPath) return null;

    const cacheKey = getProfileCacheKey(userId, avatarPath);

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
                PROFILE_SIGNED_URL_TTL
            );

        if (error) {
            console.error("Failed to create supplier profile image URL:", error);
            return null;
        }

        const signedUrl = data?.signedUrl || null;

        if (signedUrl) {
            saveProfileImageCache(
                userId,
                avatarPath,
                signedUrl
            );
        }

        return signedUrl;

    } catch (error) {
        console.error("Supplier profile image request failed:", error);
        return null;
    }
}

async function renderSupplierAvatar(supplier = currentSupplier) {
    const avatar = document.getElementById("supplierAvatar");

    if (!avatar) return;

    const staffName = supplier?.full_name || "Supplier";
    const initials = getInitials(staffName);
    const avatarPath = supplier?.avatar_path || null;
    const userId = supplier?.user_id || currentUser?.id;

    styleProfileAvatar(avatar);

    if (!avatarPath || !userId) {
        setProfileAvatarInitial(avatar, initials, staffName);
        return;
    }

    const signedUrl = await getCachedProfileImageUrl(
        userId,
        avatarPath
    );

    if (
        currentSupplier?.avatar_path !== avatarPath ||
        currentSupplier?.user_id !== userId
    ) {
        return;
    }

    if (!signedUrl) {
        setProfileAvatarInitial(avatar, initials, staffName);
        return;
    }

    const image = document.createElement("img");

    image.src = signedUrl;
    image.alt = "Profile picture";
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
        padding: "0",
    }).forEach(([property, value]) => {
        image.style.setProperty(
            property.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`),
            value,
            "important"
        );
    });

    image.addEventListener("error", () => {
        clearProfileImageCache(userId, avatarPath);
        setProfileAvatarInitial(avatar, initials, staffName);
    }, { once: true });

    avatar.replaceChildren(image);
}

/* =========================================================
   GLOBAL PROFILE REFRESH
   Called by Settings after successful picture upload.
========================================================= */

async function refreshSupplierAvatar(newAvatarPath = null) {
    if (!currentUser?.id || !currentSupplier) return;

    const {
        data: { user },
        error,
    } = await supabase.auth.getUser();

    if (error) {
        console.error("Unable to refresh supplier profile metadata:", error);
        return;
    }

    if (!user || user.id !== currentUser.id) return;

    const previousPath = currentSupplier.avatar_path;

    const latestPath =
        newAvatarPath ||
        user.user_metadata?.avatar_path ||
        null;

    currentUser = user;
    ctx.user = user;

    currentSupplier = {
        ...currentSupplier,
        avatar_path: latestPath,
    };

    ctx.supplier = currentSupplier;

    if (previousPath && previousPath !== latestPath) {
        clearProfileImageCache(
            currentUser.id,
            previousPath
        );
    }

    if (latestPath) {
        clearProfileImageCache(
            currentUser.id,
            latestPath
        );
    }

    await renderSupplierAvatar(currentSupplier);
}

window.refreshSupplierAvatar = refreshSupplierAvatar;

/* =========================================================
   ROUTING
========================================================= */

function route() {
    const name = location.hash.slice(1).split("/")[0];

    return PAGE_MODULES[name] ? name : "dashboard";
}

export async function navigateTo(page) {
    if (!PAGE_MODULES[page]) {
        page = "dashboard";
    }

    if (location.hash !== `#${page}`) {
        location.hash = page;
        return;
    }

    await show();
}

 /* =========================================================
    THEME
 ========================================================= */

function updateThemeIcon(theme) {
    const button = document.getElementById("themeToggle");
    const icon = button?.querySelector("i");

    if (icon) {
        icon.className = theme === "dark"
            ? "fa-solid fa-sun"
            : "fa-solid fa-moon";
    }

    button?.setAttribute(
        "aria-label",
        theme === "dark"
            ? "Switch to light theme"
            : "Switch to dark theme"
    );
}

function setupTheme() {
    const savedTheme =
        localStorage.getItem("tanikala-theme") ||
        localStorage.getItem("theme") ||
        "light";

    html.setAttribute("data-theme", savedTheme);
    updateThemeIcon(savedTheme);

    const themeToggle = document.getElementById("themeToggle");

    themeToggle?.addEventListener("click", () => {
        const next =
            html.getAttribute("data-theme") === "dark"
                ? "light"
                : "dark";

        html.setAttribute("data-theme", next);

        localStorage.setItem("tanikala-theme", next);
        localStorage.setItem("theme", next);

        updateThemeIcon(next);
    });
}

/* =========================================================
   HEADER
========================================================= */

function setupHeader() {
    const todayLabel = document.getElementById("todayLabel");

    if (todayLabel) {
        todayLabel.textContent = new Date().toLocaleDateString(
            "en-PH",
            {
                weekday: "long",
                year: "numeric",
                month: "long",
                day: "numeric",
            }
        );
    }

    renderSupplierAvatar(currentSupplier);
}

/* =========================================================
   SIDEBAR
========================================================= */

function setupSidebar() {
    const sidebarToggle = document.getElementById("sidebarToggle");
    const sidebar = document.getElementById("supplierSidebar");

    sidebarToggle?.addEventListener("click", () => {
        sidebar?.classList.toggle("sidebar-open");
    });

    document.querySelectorAll(".nav a[data-view]").forEach(anchor => {
        anchor.addEventListener("click", event => {
            const page = anchor.dataset.view;

            if (!PAGE_MODULES[page]) return;

            event.preventDefault();

            sidebar?.classList.remove("sidebar-open");

            if (route() !== page) {
                location.hash = page;
            } else {
                show();
            }
        });
    });
}

/* =========================================================
   AUTHENTICATION
========================================================= */

async function requireSupplier() {
    try {
        const {
            data: { user },
            error: authError,
        } = await supabase.auth.getUser();

        if (authError || !user) {
            console.error(
                "Supplier authentication failed:",
                authError
            );

            return null;
        }

        const {
            data: supplier,
            error: supplierError,
        } = await supabase
            .from("supplier_details")
            .select(`
                user_id,
                business_name,
                business_address
            `)
            .eq("user_id", user.id)
            .maybeSingle();

        if (supplierError || !supplier) {
            console.error(
                "Supplier account verification failed:",
                supplierError
            );

            return null;
        }

        const {
            data: profile,
            error: profileError,
        } = await supabase
            .from("profiles")
            .select("full_name")
            .eq("id", user.id)
            .maybeSingle();

        if (profileError) {
            console.error(
                "Supplier profile lookup failed:",
                profileError
            );

            return null;
        }

        const supplierAccount = {
            ...supplier,
            user_id: user.id,
            full_name:
                profile?.full_name ||
                user.user_metadata?.full_name ||
                user.email,
            avatar_path: user.user_metadata?.avatar_path || null,
        };

        return {
            user,
            supplier: supplierAccount,
        };

    } catch (error) {
        console.error("Supplier verification error:", error);
        return null;
    }
}

/* =========================================================
   PAGE CLEANUP
========================================================= */

async function cleanupCurrentPage() {
    if (activeViewModule?.cleanup) {
        try {
            await activeViewModule.cleanup();
        } catch (error) {
            console.error(
                "Supplier page cleanup failed:",
                error
            );
        }
    }

    activeViewModule = null;
}

/* =========================================================
   PAGE ROUTING
========================================================= */

async function show() {
    if (!authorized || !root) return;

    const requestId = ++navigationRequest;

    await cleanupCurrentPage();

    if (!authorized || requestId !== navigationRequest) {
        return;
    }

    const key = route();

    document.querySelectorAll(".nav a[data-view]").forEach(anchor => {
        const active = anchor.dataset.view === key;

        anchor.classList.toggle("active", active);

        if (active) {
            anchor.setAttribute("aria-current", "page");
        } else {
            anchor.removeAttribute("aria-current");
        }
    });

    const pageTitle = document.getElementById("pageTitle");

    if (pageTitle) {
        pageTitle.textContent = PAGE_TITLES[key];
    }

    document.title = `${PAGE_TITLES[key]} | Tanikala Supplier`;

    root.innerHTML = `
        <div class="page-loading">
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Loading...</span>
        </div>
    `;

    try {
        const module = await PAGE_MODULES[key]();

        if (requestId !== navigationRequest) return;

        if (typeof module.render !== "function") {
            throw new Error(
                `${key}.js must export a render() function.`
            );
        }

        activeViewModule = module;

        root.replaceChildren();

        await module.render({
            supabase,
            user: currentUser,
            supplier: currentSupplier,
            view: root,
            escapeHTML,
            formatCurrency,
            formatDate,
            showToast,
        });

        if (requestId !== navigationRequest) {
            await cleanupCurrentPage();
        }

    } catch (error) {
        if (requestId !== navigationRequest) return;

        console.error(
            `Failed to load Supplier ${key}:`,
            error
        );

        showPageError(
            `Unable to load ${PAGE_TITLES[key]}`,
            error.message || "An unexpected error occurred."
        );
    }
}

/* =========================================================
   LOGOUT
========================================================= */

async function handleLogout() {
    if (!logoutButton || logoutButton.disabled) return;

    logoutButton.disabled = true;
    logoutButton.textContent = "Logging out...";

    try {
        authorized = false;
        navigationRequest++;

        await cleanupCurrentPage();

        await writeAuthAudit(
            "logout",
            currentUser?.id,
            {},
            {
                role: SUPPLIER_ROLE,
            }
        );

        cleanupOnlineIndicator();

        const { error } = await supabase.auth.signOut();

        if (error) {
            throw error;
        }

        currentUser = null;
        currentSupplier = null;

        ctx.user = null;
        ctx.supplier = null;

        html.classList.remove("supplier-authorized");

        location.replace("../../login.html");

    } catch (error) {
        console.error("Supplier logout failed:", error);

        logoutButton.disabled = false;
        logoutButton.textContent = "Log out";

        if (authorized) {
            showToast(
                error.message || "Unable to log out.",
                "error"
            );
        }
    }
}

/* =========================================================
   SESSION RESTORATION
========================================================= */

function setupSessionGuard() {
    window.addEventListener("pageshow", event => {
        if (event.persisted) {
            boot();
        }
    });
}

/* =========================================================
   TOPBAR AND EVENT LISTENERS
========================================================= */

function setupChrome() {
    setupTheme();
    setupSidebar();
    setupSessionGuard();

    if (logoutButton) {
        logoutButton.addEventListener("click", handleLogout);
    }

    window.addEventListener("hashchange", show);
}

/* =========================================================
   BOOT
========================================================= */

async function boot() {
    if (checking) return;

    checking = true;
    authorized = false;

    navigationRequest++;

    html.classList.remove("supplier-authorized");

    try {
        await cleanupCurrentPage();

        const result = await requireSupplier();

        if (!result) {
            cleanupOnlineIndicator();

            await supabase.auth.signOut().catch(error => {
                console.error("Supplier sign-out error:", error);
            });

            location.replace("../../login.html");
            return;
        }

        currentUser = result.user;
        currentSupplier = result.supplier;

        ctx.user = currentUser;
        ctx.supplier = currentSupplier;

        console.log("Supplier authenticated:", {
            userId: currentUser.id,
            accountName: currentSupplier.full_name,
            businessName: currentSupplier.business_name,
        });

        setupHeader();

        authorized = true;

        html.classList.add("supplier-authorized");

        await initializeOnlineIndicator();

        await show();

    } catch (error) {
        console.error("Supplier initialization failed:", error);

        cleanupOnlineIndicator();

        html.classList.remove("supplier-authorized");

        showPageError(
            "Unable to initialize Supplier dashboard",
            error.message || "Please refresh and try again."
        );

    } finally {
        checking = false;
    }
}

/* =========================================================
   INITIALIZATION
========================================================= */

setupChrome();
boot();
