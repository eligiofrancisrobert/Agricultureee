
import { supabase } from "../connection.js";

let authSubscription = null;
let initialized = false;
let currentSession = null;
let visibilityHandler = null;

const INDICATOR_ID = "accountOnlineIndicator";

function isOnline() {
    return Boolean(currentSession?.user) && navigator.onLine;
}

function updateIndicator() {
    const indicator = document.getElementById(INDICATOR_ID);

    if (!indicator) return;

    const online = isOnline();

    indicator.style.backgroundColor = online ? "#22c55e" : "#ef4444";
    indicator.style.boxShadow = online
        ? "0 0 0 2px rgba(34, 197, 94, 0.15)"
        : "0 0 0 2px rgba(239, 68, 68, 0.15)";

    indicator.title = online ? "Online" : "Offline";
    indicator.setAttribute("aria-label", online ? "Online" : "Offline");
}

function createIndicator() {
    const avatar = document.querySelector(
        ".profile .avatar, [data-user-avatar], #userInitial"
    );

    if (!avatar) {
        console.warn("Online indicator: Avatar element not found.");
        return;
    }

    let indicator = document.getElementById(INDICATOR_ID);

    if (indicator) {
        updateIndicator();
        return;
    }

    if (getComputedStyle(avatar).position === "static") {
        avatar.style.position = "relative";
    }

    indicator = document.createElement("span");
    indicator.id = INDICATOR_ID;

    indicator.style.cssText = `
        position: absolute;
        width: 10px;
        height: 10px;
        right: -2px;
        bottom: -2px;
        border-radius: 50%;
        border: 2px solid var(--card-bg, #ffffff);
        box-sizing: border-box;
        z-index: 20;
        display: block;
    `;

    indicator.setAttribute("role", "status");
    indicator.setAttribute("aria-label", "Checking status");
    indicator.title = "Checking status";

    avatar.appendChild(indicator);
    updateIndicator();
}

async function refreshSession() {
    try {
        const {
            data: { session },
            error
        } = await supabase.auth.getSession();

        if (error) {
            currentSession = null;
            updateIndicator();
            return;
        }

        currentSession = session;
        updateIndicator();
    } catch (error) {
        console.error("Online status check failed:", error);
        currentSession = null;
        updateIndicator();
    }
}

function handleOnline() {
    refreshSession();
}

function handleOffline() {
    updateIndicator();
}

export async function initializeOnlineIndicator() {
    createIndicator();

    if (initialized) {
        await refreshSession();
        return;
    }

    initialized = true;

    await refreshSession();

    const {
        data: { subscription }
    } = supabase.auth.onAuthStateChange((event, session) => {
        currentSession = event === "SIGNED_OUT" ? null : session;
        updateIndicator();
    });

    authSubscription = subscription;

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    visibilityHandler = () => {
        if (!document.hidden) {
            refreshSession();
        }
    };

    document.addEventListener("visibilitychange", visibilityHandler);
}

export function cleanupOnlineIndicator() {
    if (authSubscription) {
        authSubscription.unsubscribe();
        authSubscription = null;
    }

    window.removeEventListener("online", handleOnline);
    window.removeEventListener("offline", handleOffline);

    if (visibilityHandler) {
        document.removeEventListener("visibilitychange", visibilityHandler);
        visibilityHandler = null;
    }

    currentSession = null;
    initialized = false;

    document.getElementById(INDICATOR_ID)?.remove();
}
