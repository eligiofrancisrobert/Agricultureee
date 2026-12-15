
import { supabase } from '../connection.js';
import { h, toast } from '../admin/ui.js';

import {
    initializeOnlineIndicator,
    cleanupOnlineIndicator
} from '../shared/online-status.js';
import {
    initNotifications,
    cleanupNotifications
} from '../shared/notifications.js';

const WAREHOUSE_OFFICER_ROLE_ID = 2;
const ACTIVE_STATUS_ID = 1;

const PROFILE_BUCKET = 'change-profile';
const PROFILE_SIGNED_URL_TTL = 3600;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;

const TITLES = {
    dashboard: 'Dashboard',
    'harvest-records': 'Harvest Records',
    'fertilizer-inventory': 'Fertilizer Inventory',
    'pesticide-inventory': 'Pesticide Inventory',
    equipment: 'Equipment',
    'harvest-inventory': 'Harvest Inventory',
    deliveries: 'Deliveries',
    settings: 'Settings'
};

const ROUTE_PERMISSIONS = {
    dashboard: 'dashboard.view',
    'harvest-records': 'harvests.view',
    'harvest-inventory': 'harvests.view',
    'fertilizer-inventory': 'inventory.view',
    'pesticide-inventory': 'inventory.view',
    equipment: 'inventory.view',
    deliveries: 'inventory.view',
    settings: 'settings.view'
};

const root = document.getElementById('view');
const search = document.getElementById('woSearch');
const logoutButton = document.getElementById('logoutButton');
const html = document.documentElement;

const ctx = {
    query: '',
    staff: null
};

let authorized = false;
let checking = false;
let activeViewModule = null;
let permissionState = new Map();

// ============================================================
// PROFILE AVATAR
// ============================================================

function getProfileCacheKey(userId, avatarPath) {
    return `wo_avatar_${userId}_${avatarPath}`;
}

function getCachedProfileImageUrl(userId, avatarPath) {
    if (!userId || !avatarPath) return null;

    try {
        const cached = sessionStorage.getItem(
            getProfileCacheKey(userId, avatarPath)
        );

        if (!cached) return null;

        const parsed = JSON.parse(cached);

        if (
            !parsed.url ||
            !parsed.timestamp ||
            Date.now() - parsed.timestamp > PROFILE_CACHE_TTL
        ) {
            sessionStorage.removeItem(
                getProfileCacheKey(userId, avatarPath)
            );

            return null;
        }

        return parsed.url;
    } catch (error) {
        console.warn('Unable to read WO avatar cache:', error);
        return null;
    }
}

function cacheProfileImageUrl(userId, avatarPath, url) {
    if (!userId || !avatarPath || !url) return;

    try {
        sessionStorage.setItem(
            getProfileCacheKey(userId, avatarPath),
            JSON.stringify({
                url,
                timestamp: Date.now()
            })
        );
    } catch (error) {
        console.warn('Unable to cache WO avatar:', error);
    }
}

function getProfileInitials(fullName) {
    return (fullName || 'WO')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((part) => part[0])
        .slice(0, 2)
        .join('')
        .toUpperCase();
}

function styleProfileAvatar(avatar, imageUrl, initials) {
    if (!avatar) return;

    avatar.replaceChildren();
    avatar.textContent = initials;

    avatar.style.backgroundImage = '';
    avatar.style.backgroundSize = '';
    avatar.style.backgroundPosition = '';
    avatar.style.backgroundRepeat = '';

    if (!imageUrl) return;

    const image = document.createElement('img');

    image.src = imageUrl;
    image.alt = 'Profile picture';
    image.loading = 'eager';
    image.decoding = 'async';

    image.style.width = '100%';
    image.style.height = '100%';
    image.style.objectFit = 'cover';
    image.style.borderRadius = 'inherit';
    image.style.display = 'block';

    image.onerror = () => {
        image.remove();
        avatar.textContent = initials;
    };

    avatar.replaceChildren(image);
}

async function renderProfileAvatar(staff) {
    const avatar = document.getElementById('woAvatar');

    if (!avatar || !staff) return;

    const initials = getProfileInitials(staff.full_name);
    const userId = staff.user_id;
    const avatarPath = staff.avatar_path;

    if (!userId || !avatarPath) {
        styleProfileAvatar(avatar, null, initials);
        return;
    }

    const cachedUrl = getCachedProfileImageUrl(
        userId,
        avatarPath
    );

    if (cachedUrl) {
        styleProfileAvatar(avatar, cachedUrl, initials);
        return;
    }

    styleProfileAvatar(avatar, null, initials);

    try {
        const { data, error } = await supabase.storage
            .from(PROFILE_BUCKET)
            .createSignedUrl(
                avatarPath,
                PROFILE_SIGNED_URL_TTL
            );

        if (error) throw error;

        if (!data?.signedUrl) return;

        cacheProfileImageUrl(
            userId,
            avatarPath,
            data.signedUrl
        );

        styleProfileAvatar(
            avatar,
            data.signedUrl,
            initials
        );
    } catch (error) {
        console.error(
            'Failed to load Warehouse Officer profile image:',
            error
        );

        styleProfileAvatar(avatar, null, initials);
    }
}

// ============================================================
// AUTH AUDIT
// ============================================================

async function writeAuthAudit(
    action,
    targetUserId,
    oldData = {},
    newData = {}
) {
    if (!targetUserId) {
        console.warn('WO auth audit skipped: missing user ID.');
        return;
    }

    try {
        const { error } = await supabase.rpc('write_auth_audit', {
            p_action: action,
            p_target_user_id: targetUserId,
            p_old_data: oldData,
            p_new_data: newData
        });

        if (error) {
            console.error('WO auth audit failed:', {
                action,
                error
            });
        }
    } catch (error) {
        console.error('WO auth audit exception:', {
            action,
            error
        });
    }
}

const route = () => {
    const name = location.hash.slice(1).split('/')[0];
    return TITLES[name] ? name : 'dashboard';
};

// ============================================================
// AUTHENTICATION
// ============================================================

async function requireWarehouseOfficer() {
    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error || !user) {
        console.error('WO authentication failed:', error);
        return null;
    }

    const { data: staff, error: staffError } = await supabase
        .from('staff_accounts')
        .select('staff_id, user_id, full_name, role_id, status_id')
        .eq('user_id', user.id)
        .maybeSingle();

    if (staffError || !staff) {
        console.error('WO staff account validation failed:', staffError);
        return null;
    }

    if (
        Number(staff.role_id) !== WAREHOUSE_OFFICER_ROLE_ID ||
        Number(staff.status_id) !== ACTIVE_STATUS_ID
    ) {
        console.error('WO role or status validation failed.');
        return null;
    }

    return {
        ...staff,
        user_id: user.id,
        avatar_path: user.user_metadata?.avatar_path || null
    };
}

// ============================================================
// PERMISSIONS
// ============================================================

async function loadPermissions() {
    permissionState.clear();

    const permissionKeys = [
        ...new Set(Object.values(ROUTE_PERMISSIONS))
    ];

    const results = await Promise.all(
        permissionKeys.map(async (permissionKey) => {
            const { data, error } = await supabase.rpc(
                'has_tanikala_permission',
                {
                    p_permission_key: permissionKey
                }
            );

            if (error) {
                console.error(
                    `WO permission check failed: ${permissionKey}`,
                    error
                );

                return [permissionKey, false];
            }

            return [permissionKey, data === true];
        })
    );

    permissionState = new Map(results);
}

function hasPermission(permissionKey) {
    return permissionState.get(permissionKey) === true;
}

function canAccessRoute(routeKey) {
    const permissionKey = ROUTE_PERMISSIONS[routeKey];

    if (!permissionKey) return false;

    return hasPermission(permissionKey);
}

function applyNavigationPermissions() {
    document.querySelectorAll('.nav > a').forEach((anchor) => {
        const viewKey = anchor.dataset.view;
        const permissionKey = ROUTE_PERMISSIONS[viewKey];

        if (!permissionKey) {
            anchor.hidden = true;
            return;
        }

        anchor.hidden = !hasPermission(permissionKey);
    });
}

function showAccessDenied() {
    root.replaceChildren(
        h(
            'div',
            { class: 'msg error' },
            'You do not have permission to access this page. Contact your administrator if you need access.'
        )
    );
}

// ============================================================
// PAGE ROUTING
// ============================================================

async function show() {
    if (!authorized) return;

    const key = route();

    if (!canAccessRoute(key)) {
        if (activeViewModule?.cleanup) {
            activeViewModule.cleanup();
        }

        activeViewModule = null;

        document.querySelectorAll('.nav > a').forEach((anchor) => {
            anchor.classList.remove('active');
        });

        showAccessDenied();
        return;
    }

    if (activeViewModule?.cleanup) {
        activeViewModule.cleanup();
    }

    activeViewModule = null;

    document.querySelectorAll('.nav > a').forEach((anchor) => {
        anchor.classList.toggle(
            'active',
            anchor.dataset.view === key
        );
    });

    document.title = `${TITLES[key]} | Tanikala Warehouse Officer`;

    root.replaceChildren(
        h('p', { class: 'muted' }, 'Loading...')
    );

    try {
        const view = await import(`./${key}.js`);

        if (typeof view.render !== 'function') {
            throw new Error(
                `${key}.js must export an async render(root, ctx) function.`
            );
        }

        if (!authorized || !canAccessRoute(key)) {
            showAccessDenied();
            return;
        }

        activeViewModule = view;

        root.replaceChildren();

        await view.render(root, ctx);
    } catch (error) {
        console.error('Failed to load Warehouse Officer page:', error);

        root.replaceChildren(
            h(
                'p',
                { class: 'msg error' },
                'This page could not load. Refresh and try again.'
            )
        );
    }
}

// ============================================================
// NOTIFICATIONS AND ONLINE STATUS
// ============================================================

async function setupNotifications() {
    cleanupNotifications();

    try {
        await initNotifications(supabase);
    } catch (error) {
        console.error(
            'Failed to initialize Warehouse Officer notifications:',
            error
        );
    }
}

// ============================================================
// BOOT
// ============================================================

async function boot() {
    if (checking) return;

    checking = true;
    authorized = false;

    html.classList.remove('wo-authorized');

    cleanupNotifications();
    cleanupOnlineIndicator();

    permissionState.clear();

    try {
        const staff = await requireWarehouseOfficer();

        if (!staff) {
            await supabase.auth.signOut();
            location.replace('../../login.html');
            return;
        }

        ctx.staff = staff;

        // Load the saved profile image without modifying its storage.
        await renderProfileAvatar(staff);

        await loadPermissions();

        applyNavigationPermissions();

        authorized = true;

        html.classList.add('wo-authorized');

        await initializeOnlineIndicator();

        await setupNotifications();

        await show();
    } catch (error) {
        console.error(
            'Warehouse Officer initialization failed:',
            error
        );

        authorized = false;
        permissionState.clear();

        html.classList.remove('wo-authorized');

        cleanupNotifications();
        cleanupOnlineIndicator();

        toast('Unable to initialize your account. Please refresh.');
    } finally {
        checking = false;
    }
}

// ============================================================
// TOPBAR AND EVENT LISTENERS
// ============================================================

function setupChrome() {
    const todayLabel = document.getElementById('todayLabel');
    const themeToggle = document.getElementById('themeToggle');

    if (todayLabel) {
        todayLabel.textContent = new Date().toLocaleDateString(
            'en-PH',
            {
                weekday: 'long',
                month: 'short',
                day: 'numeric'
            }
        );
    }

    if (themeToggle) {
        themeToggle.addEventListener('click', () => {
            const next =
                html.dataset.theme === 'dark' ? 'light' : 'dark';

            html.dataset.theme = next;

            localStorage.setItem('theme', next);
        });
    }

    let timer;

    if (search) {
        search.addEventListener('input', () => {
            clearTimeout(timer);

            timer = setTimeout(() => {
                ctx.query = search.value.trim().toLowerCase();

                if (route() === 'dashboard' && ctx.query) {
                    location.hash = 'harvest-records';
                } else {
                    show();
                }
            }, 200);
        });
    }

    window.addEventListener('hashchange', show);

    window.addEventListener('pageshow', (event) => {
        if (event.persisted) {
            boot();
        }
    });

    if (logoutButton) {
        logoutButton.addEventListener('click', async () => {
            if (logoutButton.disabled) return;

            logoutButton.disabled = true;
            logoutButton.textContent = 'Logging out...';

            try {
                // Audit before ending the authenticated session.
                await writeAuthAudit(
                    'logout',
                    ctx.staff?.user_id,
                    {},
                    {
                        role: 'warehouse_officer'
                    }
                );

                if (activeViewModule?.cleanup) {
                    activeViewModule.cleanup();
                }

                cleanupNotifications();
                cleanupOnlineIndicator();

                const { error } = await supabase.auth.signOut();

                if (error) throw error;

                authorized = false;
                checking = false;
                activeViewModule = null;
                permissionState.clear();

                html.classList.remove('wo-authorized');

                // Do not delete avatar_path, profile metadata,
                // cached profile data, or the Storage image.
                location.replace('../../login.html');
            } catch (error) {
                console.error('Logout failed:', error);

                logoutButton.disabled = false;
                logoutButton.textContent = 'Log out';

                if (authorized) {
                    await initializeOnlineIndicator();
                    await setupNotifications();
                }

                toast('Logout failed. Please try again.');
            }
        });
    }
}

setupChrome();
boot();
