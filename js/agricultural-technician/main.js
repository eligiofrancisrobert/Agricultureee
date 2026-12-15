
import { supabase } from '../connection.js';
import { h, toast } from '../admin/ui.js';
import { initSidebarMenu } from './responsive.js';
import {
    initializeOnlineIndicator,
    cleanupOnlineIndicator
} from '../shared/online-status.js';
import {
    loadPermissions,
    hasPermission,
    clearPermissions
} from './permissions.js';

const AGRICULTURAL_TECHNICIAN_ROLE_ID = 3;
const ACTIVE_STATUS_ID = 1;

const PROFILE_BUCKET = 'change-profile';
const PROFILE_SIGNED_URL_TTL = 3600;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;

const TITLES = {
    dashboard: 'Dashboard',
    'assigned-farms': 'Assigned Farms',
    'crop-monitoring': 'Crop Monitoring',
    'field-inspections': 'Field Inspections',
    'crop-assessments': 'Crop Assessments',
    'monitoring-reports': 'Monitoring Reports',
    settings: 'Settings'
};

const ROUTE_PERMISSIONS = {
    dashboard: 'dashboard.view',
    'assigned-farms': 'assigned_farms.view',
    'crop-monitoring': 'crop_monitoring.view',
    'field-inspections': 'field_inspections.view',
    'crop-assessments': 'crop_assessments.view',
    'monitoring-reports': 'monitoring_reports.view',
    settings: 'profile.view'
};

const root = document.getElementById('view');
const search = document.getElementById('atSearch');
const logoutButton = document.getElementById('logoutButton');
const html = document.documentElement;

const ctx = {
    query: '',
    staff: null,
    hasPermission
};

let authorized = false;
let checking = false;
let activeViewModule = null;
let viewRequest = 0;

// ============================================================
// AUTH AUDIT
// ============================================================

async function writeAuthAudit(action, userId, newData = {}) {
    if (!userId) {
        console.error('Auth audit skipped: User ID is unavailable.');
        return;
    }

    const { error } = await supabase.rpc('write_auth_audit', {
        p_action: action,
        p_target_user_id: userId,
        p_old_data: {},
        p_new_data: newData
    });

    if (error) {
        console.error('Agricultural Technician auth audit failed:', {
            action,
            error
        });
    }
}

// ============================================================
// PROFILE
// ============================================================

function getInitials(name) {
    return (name || 'AT')
        .split(/\s+/)
        .filter(Boolean)
        .map(part => part[0])
        .slice(0, 2)
        .join('')
        .toUpperCase();
}

function styleProfileAvatar(avatar) {
    if (!avatar) return;

    const styles = {
        position: 'relative',
        display: 'inline-flex',
        boxSizing: 'border-box',
        width: '40px',
        minWidth: '40px',
        maxWidth: '40px',
        height: '40px',
        minHeight: '40px',
        maxHeight: '40px',
        flex: '0 0 40px',
        aspectRatio: '1 / 1',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        padding: '0',
        margin: '0',
        borderRadius: '50%',
        clipPath: 'circle(50%)',
        lineHeight: '1'
    };

    Object.entries(styles).forEach(([property, value]) => {
        avatar.style.setProperty(
            property.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`),
            value,
            'important'
        );
    });
}

function setProfileAvatarInitial(avatar, initials, staffName) {
    if (!avatar) return;

    styleProfileAvatar(avatar);

    avatar.replaceChildren(
        document.createTextNode(initials)
    );

    avatar.setAttribute('aria-label', 'Open Settings');
    avatar.setAttribute('title', staffName || 'Settings');
}

function getProfileCacheKey(userId, avatarPath) {
    return `at_avatar_${userId}_${avatarPath}`;
}

function saveProfileImageCache(userId, avatarPath, signedUrl) {
    if (!userId || !avatarPath || !signedUrl) return;

    try {
        sessionStorage.setItem(
            getProfileCacheKey(userId, avatarPath),
            JSON.stringify({
                url: signedUrl,
                expiresAt: Date.now() + PROFILE_CACHE_TTL
            })
        );
    } catch (error) {
        console.warn('Unable to save profile image cache:', error);
    }
}

function clearProfileImageCache(userId, avatarPath) {
    if (!userId || !avatarPath) return;

    try {
        sessionStorage.removeItem(
            getProfileCacheKey(userId, avatarPath)
        );
    } catch (error) {
        console.warn('Unable to clear profile image cache:', error);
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
            console.error('Failed to create profile image URL:', error);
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
        console.error('Profile image URL request failed:', error);
        return null;
    }
}

async function renderProfileAvatar(staff) {
    const avatar = document.getElementById('atAvatar');

    if (!avatar) return;

    const staffName = staff?.full_name || 'Agricultural Technician';
    const initials = getInitials(staffName);
    const avatarPath = staff?.avatar_path;

    styleProfileAvatar(avatar);

    if (!avatarPath) {
        setProfileAvatarInitial(avatar, initials, staffName);
        return;
    }

    const signedUrl = await getCachedProfileImageUrl(
        staff.user_id,
        avatarPath
    );

    // Prevent an older request from replacing a newer picture.
    if (ctx.staff?.avatar_path !== avatarPath) return;

    if (!signedUrl) {
        setProfileAvatarInitial(avatar, initials, staffName);
        return;
    }

    const image = document.createElement('img');

    image.src = signedUrl;
    image.alt = 'Profile picture';
    image.loading = 'eager';
    image.decoding = 'async';
    image.draggable = false;

    Object.entries({
        position: 'absolute',
        inset: '0',
        display: 'block',
        width: '100%',
        minWidth: '100%',
        maxWidth: '100%',
        height: '100%',
        minHeight: '100%',
        maxHeight: '100%',
        objectFit: 'cover',
        objectPosition: 'center 20%',
        borderRadius: '50%',
        margin: '0',
        padding: '0'
    }).forEach(([property, value]) => {
        image.style.setProperty(
            property.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`),
            value,
            'important'
        );
    });

    image.addEventListener('error', () => {
        clearProfileImageCache(staff.user_id, avatarPath);
        setProfileAvatarInitial(avatar, initials, staffName);
    }, { once: true });

    avatar.replaceChildren(image);
}

// ============================================================
// GLOBAL PROFILE REFRESH
// Called by Settings after a successful picture upload.
// ============================================================

async function refreshAgriculturalTechnicianAvatar(newAvatarPath = null) {
    if (!ctx.staff?.user_id) return;

    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error) {
        console.error('Unable to refresh profile metadata:', error);
        return;
    }

    if (!user || user.id !== ctx.staff.user_id) return;

    const previousPath = ctx.staff.avatar_path;

    const latestPath =
        newAvatarPath ||
        user.user_metadata?.avatar_path ||
        null;

    ctx.staff = {
        ...ctx.staff,
        avatar_path: latestPath
    };

    // Remove the previous cached URL.
    if (previousPath && previousPath !== latestPath) {
        clearProfileImageCache(
            ctx.staff.user_id,
            previousPath
        );
    }

    // Render the latest image immediately.
    await renderProfileAvatar(ctx.staff);
}

// Allow the Settings module to refresh the top-right avatar.
window.refreshAgriculturalTechnicianAvatar =
    refreshAgriculturalTechnicianAvatar;

// ============================================================
// ROUTING
// ============================================================

const route = () => {
    const name = location.hash.slice(1).split('/')[0];
    return TITLES[name] ? name : 'dashboard';
};

function canAccessRoute(key) {
    const permission = ROUTE_PERMISSIONS[key];
    return Boolean(permission && hasPermission(permission));
}

function getFirstAllowedRoute() {
    return Object.keys(TITLES).find(canAccessRoute) || null;
}

// ============================================================
// SIDEBAR PERMISSIONS
// ============================================================

function updateSidebarPermissions() {
    document.querySelectorAll('.nav a[data-view]').forEach(anchor => {
        const key = anchor.dataset.view;
        const allowed = canAccessRoute(key);

        anchor.hidden = !allowed;
        anchor.style.display = allowed ? '' : 'none';
        anchor.setAttribute('aria-hidden', String(!allowed));
        anchor.tabIndex = allowed ? 0 : -1;

        if (!allowed) {
            anchor.classList.remove('active');
            anchor.removeAttribute('aria-current');
        }
    });
}

// ============================================================
// AUTHENTICATION AND ROLE VALIDATION
// ============================================================

async function requireAgriculturalTechnician() {
    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error || !user) return null;

    const { data: staff, error: staffError } = await supabase
        .from('staff_accounts')
        .select('staff_id, full_name, email, role_id, status_id')
        .eq('user_id', user.id)
        .maybeSingle();

    if (staffError) {
        console.error(
            'Failed to load Agricultural Technician account:',
            staffError
        );
        return null;
    }

    if (!staff) return null;

    if (
        Number(staff.role_id) !== AGRICULTURAL_TECHNICIAN_ROLE_ID ||
        Number(staff.status_id) !== ACTIVE_STATUS_ID
    ) {
        return null;
    }

    return {
        ...staff,
        user_id: user.id,
        avatar_path: user.user_metadata?.avatar_path || null
    };
}

// ============================================================
// VIEW CLEANUP
// ============================================================

async function cleanupCurrentView() {
    if (activeViewModule?.cleanup) {
        try {
            await activeViewModule.cleanup();
        } catch (error) {
            console.error('View cleanup failed:', error);
        }
    }

    activeViewModule = null;
}

// ============================================================
// PAGE ROUTING
// ============================================================

async function show() {
    if (!authorized) return;

    const requestId = ++viewRequest;
    let key = route();

    if (!canAccessRoute(key)) {
        const fallback = getFirstAllowedRoute();

        if (!fallback) {
            await cleanupCurrentView();

            root.replaceChildren(
                h(
                    'section',
                    { class: 'at-access-denied' },
                    h('h2', {}, 'Access Restricted'),
                    h(
                        'p',
                        {},
                        'You do not have permission to access any available section. Please contact your administrator.'
                    )
                )
            );

            return;
        }

        key = fallback;
        history.replaceState(null, '', `#${fallback}`);
    }

    await cleanupCurrentView();

    if (requestId !== viewRequest) return;

    document.querySelectorAll('.nav a[data-view]').forEach(anchor => {
        const active = anchor.dataset.view === key;

        anchor.classList.toggle('active', active);

        if (active) {
            anchor.setAttribute('aria-current', 'page');
        } else {
            anchor.removeAttribute('aria-current');
        }
    });

    document.title = `${TITLES[key]} | Tanikala Agricultural Technician`;

    root.replaceChildren(
        h('p', { class: 'muted' }, 'Loading...')
    );

    try {
        const view = await import(`./${key}.js`);

        if (requestId !== viewRequest) return;

        if (typeof view.render !== 'function') {
            throw new Error(
                `${key}.js must export an async render(root, ctx) function.`
            );
        }

        activeViewModule = view;

        root.replaceChildren();

        await view.render(root, ctx);

    } catch (err) {
        if (requestId !== viewRequest) return;

        console.error(
            `Failed to load Agricultural Technician page (${key}):`,
            err
        );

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
// AUTHORIZATION BOOT
// ============================================================

async function boot() {
    if (checking) return;

    checking = true;
    authorized = false;

    html.classList.remove('at-authorized');

    try {
        const staff = await requireAgriculturalTechnician();

        if (!staff) {
            cleanupOnlineIndicator();
            clearPermissions();
            await supabase.auth.signOut().catch(() => {});
            location.replace('../../login.html');
            return;
        }

        ctx.staff = staff;

        const avatarReady = renderProfileAvatar(staff);

        await loadPermissions(true);
        await avatarReady;

        console.log(
            'Dashboard permission:',
            hasPermission('dashboard.view')
        );

        updateSidebarPermissions();

        authorized = true;
        html.classList.add('at-authorized');

        await initializeOnlineIndicator();

        const firstAllowed = getFirstAllowedRoute();

        if (!firstAllowed) {
            await show();
            return;
        }

        if (!canAccessRoute(route())) {
            history.replaceState(null, '', `#${firstAllowed}`);
        }

        await show();

    } catch (error) {
        console.error(
            'Agricultural Technician initialization failed:',
            error
        );

        html.classList.add('at-authorized');

        root.replaceChildren(
            h(
                'p',
                { class: 'msg error' },
                'Unable to initialize your account permissions. Check the browser console for details.'
            )
        );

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
                    const target = canAccessRoute('assigned-farms')
                        ? 'assigned-farms'
                        : getFirstAllowedRoute();

                    if (target) {
                        location.hash = target;
                    }
                } else if (authorized) {
                    show();
                }
            }, 200);
        });
    }

    window.addEventListener('hashchange', show);

    window.addEventListener('pageshow', event => {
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
                await cleanupCurrentView();

                await writeAuthAudit(
                    'logout',
                    ctx.staff?.user_id,
                    {
                        role: 'agricultural_technician'
                    }
                );

                cleanupOnlineIndicator();

                const { error } = await supabase.auth.signOut();

                if (error) throw error;

                authorized = false;
                clearPermissions();

                html.classList.remove('at-authorized');

                location.replace('../../login.html');

            } catch (err) {
                console.error('Logout failed:', err);

                logoutButton.disabled = false;
                logoutButton.textContent = 'Log out';

                toast('Logout failed. Please try again.');
            }
        });
    }
}

// ============================================================
// INITIALIZATION
// ============================================================

initSidebarMenu({
    breakpoint: 900,
    swipeDistance: 60
});

setupChrome();
boot();
