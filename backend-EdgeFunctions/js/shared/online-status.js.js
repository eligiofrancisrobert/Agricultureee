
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
    const profile = document.querySelector(
        "[data-user-profile], #profileSettingsLink, .profile"
    );

    if (!profile) {
        console.warn("Online indicator: Profile element not found.");
        return;
    }

    let indicator = document.getElementById(INDICATOR_ID);

    if (indicator) {
        updateIndicator();
        return;
    }

    indicator = document.createElement("span");
    indicator.id = INDICATOR_ID;

    indicator.style.cssText = `
        display: inline-block;
        flex: 0 0 9px;
        width: 9px;
        height: 9px;
        min-width: 9px;
        border-radius: 50%;
        background-color: #9ca3af;
        border: 2px solid var(--card-bg, #ffffff);
        box-sizing: content-box;
        margin-left: 8px;
        vertical-align: middle;
        position: relative;
        z-index: 10;
        transition: background-color 0.2s ease, box-shadow 0.2s ease;
    `;

    indicator.setAttribute("role", "status");
    indicator.setAttribute("aria-label", "Checking status");
    indicator.title = "Checking status";

    profile.appendChild(indicator);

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
