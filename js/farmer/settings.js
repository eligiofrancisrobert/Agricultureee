
import { supabase } from '../connection.js';

const MIN_PASSWORD_LENGTH = 15;
const OTP_LENGTH = 6;
const OTP_COOLDOWN = 60;
const THEME_KEY = 'theme';

const PROFILE_BUCKET = 'change-profile';
const PROFILE_MAX_SIZE = 3 * 1024 * 1024;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;

const PROFILE_ALLOWED_TYPES = [
    'image/jpeg',
    'image/png',
    'image/webp'
];

const FARMER_NAVIGATION_PERMISSIONS = {
    'farmer-dashboard.html': 'dashboard.view',
    'activities.html': 'activities.view',
    'plantings.html': 'plantings.view',
    'recommendations.html': 'recommendations.view',
    'harvest-records.html': 'harvest_records.view'
};

/* ---------- Elements ---------- */
const settingsRoot = document.getElementById('settingsRoot');
const farmerNameElement = document.getElementById('farmerName');
const farmerAvatarElement = document.getElementById('farmerAvatar');
const logoutButton = document.getElementById('logoutButton');
const logoutLabel = document.getElementById('logoutLabel');
const todayLabel = document.getElementById('todayLabel');

/* ---------- State ---------- */
let currentUser = null;
let currentProfile = null;
let themeSwitch = null;
let cooldownTimer = null;

const permissionCache = new Map();

/* ---------- Small UI helpers ---------- */

function stopCooldownTimer() {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
}

/** Build a DOM element: h('div', { class: 'x', onclick }, child, child). */
function h(tag, attrs = {}, ...children) {
    const element = document.createElement(tag);

    for (const [key, value] of Object.entries(attrs || {})) {
        if (value === null || value === undefined || value === false) continue;

        if (key === 'class') {
            element.className = value;
        } else if (key.startsWith('on') && typeof value === 'function') {
            element.addEventListener(key.slice(2), value);
        } else {
            element.setAttribute(key, value === true ? '' : value);
        }
    }

    children.flat().forEach(child => {
        if (child === null || child === undefined || child === false || child === '') {
            return;
        }

        element.append(
            child instanceof Node ? child : document.createTextNode(String(child))
        );
    });

    return element;
}

/** Small message that disappears after a few seconds. */
function toast(message) {
    let region = document.getElementById('farmerToastRegion');

    if (!region) {
        region = h('div', {
            class: 'farmer-toast-region',
            id: 'farmerToastRegion',
            'aria-live': 'polite'
        });

        document.body.append(region);
    }

    const item = h('div', { class: 'farmer-toast' }, message);

    region.append(item);

    setTimeout(() => item.remove(), 3200);
}

/* ---------- Theme ---------- */

function readSavedTheme() {
    try {
        return (
            localStorage.getItem(THEME_KEY) ||
            localStorage.getItem('tanikala-theme')
        );
    } catch {
        return null;
    }
}

function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';

    document.documentElement.setAttribute('data-theme', next);

    if (themeSwitch) themeSwitch.checked = next === 'dark';
}

(function initializeTheme() {
    applyTheme(readSavedTheme());

    const toggle = document.getElementById('themeToggle');

    toggle?.addEventListener('click', event => {
        event.stopImmediatePropagation();

        const next =
            document.documentElement.getAttribute('data-theme') === 'dark'
                ? 'light'
                : 'dark';

        applyTheme(next);

        try {
            localStorage.setItem(THEME_KEY, next);
        } catch {
            // Ignore blocked storage.
        }
    });

    window.addEventListener('storage', event => {
        if (event.key === THEME_KEY && event.newValue) {
            applyTheme(event.newValue);
        }
    });
})();

/* ---------- Permissions (sidebar only) ---------- */

async function hasPermission(permissionKey) {
    if (permissionCache.has(permissionKey)) {
        return permissionCache.get(permissionKey);
    }

    try {
        const { data, error } = await supabase.rpc(
            'has_tanikala_permission',
            { p_permission_key: permissionKey }
        );

        if (error) throw error;

        const allowed = data === true;
        permissionCache.set(permissionKey, allowed);

        return allowed;

    } catch (error) {
        console.error(`Permission check failed (${permissionKey}):`, error);

        permissionCache.set(permissionKey, false);
        return false;
    }
}

/**
 * Hides sidebar links the Farmer is not allowed to open.
 * Settings is an account page, so it needs no permission of its own.
 */
async function applyNavigationPermissions() {
    const entries = Object.entries(FARMER_NAVIGATION_PERMISSIONS);

    const results = await Promise.all(
        entries.map(async ([page, permissionKey]) => ({
            page,
            allowed: await hasPermission(permissionKey)
        }))
    );

    const permissionMap = new Map(
        results.map(result => [result.page, result.allowed])
    );

    document.querySelectorAll(
        '.navigation a.nav-link[href], ' +
        '.quick-access a.access-card[href]'
    ).forEach(link => {
        const href = link.getAttribute('href');

        if (!href) return;

        let page;

        try {
            page = new URL(href, window.location.href)
                .pathname
                .split('/')
                .pop()
                .toLowerCase();
        } catch {
            return;
        }

        if (!Object.hasOwn(FARMER_NAVIGATION_PERMISSIONS, page)) return;

        const allowed = permissionMap.get(page) === true;

        link.hidden = !allowed;
        link.style.display = allowed ? '' : 'none';

        if (allowed) {
            link.removeAttribute('aria-hidden');
            link.removeAttribute('tabindex');
        } else {
            link.setAttribute('aria-hidden', 'true');
            link.setAttribute('tabindex', '-1');
        }
    });
}

/* ---------- Data ---------- */

function getFarmerDisplayName(user) {
    return (
        user.user_metadata?.full_name ||
        user.user_metadata?.fullName ||
        user.email?.split('@')[0] ||
        'Farmer'
    );
}

/* ============================================================
   PROFILE PICTURE HELPERS
   ============================================================ */

function getProfileExtension(file) {
    const extensions = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp'
    };

    return extensions[file.type] || null;
}

function getProfileCacheKey(userId, path) {
    return `farmer_avatar_${userId}_${path}`;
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
        console.warn('Unable to cache profile picture:', error);
    }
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
        console.warn('Unable to read profile picture cache:', error);
        return null;
    }
}

function clearProfileImageCache(userId, path) {
    if (!userId || !path) return;

    try {
        sessionStorage.removeItem(
            getProfileCacheKey(userId, path)
        );
    } catch (error) {
        console.warn('Unable to clear profile picture cache:', error);
    }
}

async function getProfileSignedUrl(path, userId = null) {
    if (!path) return null;

    if (userId) {
        const cachedUrl = getCachedProfileImage(userId, path);

        if (cachedUrl) return cachedUrl;
    }

    const { data, error } = await supabase.storage
        .from(PROFILE_BUCKET)
        .createSignedUrl(path, 3600);

    if (error) {
        console.error('Profile signed URL failed:', error);
        return null;
    }

    const signedUrl = data?.signedUrl || null;

    if (signedUrl && userId) {
        cacheProfileImage(userId, path, signedUrl);
    }

    return signedUrl;
}

function setProfileAvatar(avatar, name, imageUrl) {
    if (!avatar) return;

    avatar.replaceChildren();

    if (imageUrl) {
        const image = h('img', {
            src: imageUrl,
            alt: 'Account profile picture',
            loading: 'eager',
            decoding: 'async'
        });

        image.style.width = '100%';
        image.style.height = '100%';
        image.style.objectFit = 'cover';
        image.style.objectPosition = 'center 20%';
        image.style.borderRadius = 'inherit';
        image.style.display = 'block';

        image.addEventListener('error', () => {
            avatar.replaceChildren(
                document.createTextNode(initials(name))
            );
        }, { once: true });

        avatar.append(image);
    } else {
        avatar.textContent = initials(name);
    }
}

/** Verify the signed-in user is an active Farmer. */
async function validateFarmerSession() {
    const {
        data: { user },
        error: authError
    } = await supabase.auth.getUser();

    if (authError || !user) {
        window.location.replace('../../login.html');
        return false;
    }

    const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, role, status')
        .eq('id', user.id)
        .maybeSingle();

    if (profileError) {
        console.error('Profile loading error:', profileError);
        throw new Error('Unable to verify your Farmer account.');
    }

    if (
        !profile ||
        profile.role !== 'farmer' ||
        !['active', 'approved'].includes(
            String(profile.status || '').toLowerCase()
        )
    ) {
        await supabase.auth.signOut();
        window.location.replace('../../login.html');
        return false;
    }

    currentUser = user;
    currentProfile = profile;

    const name = getFarmerDisplayName(user);

    if (farmerNameElement) {
        farmerNameElement.textContent = name;
    }

    if (farmerAvatarElement) {
        const avatarPath = user.user_metadata?.avatar_path || '';
        const signedUrl = await getProfileSignedUrl(
            avatarPath,
            user.id
        );

        setProfileAvatar(
            farmerAvatarElement,
            name,
            signedUrl
        );
    }

    return true;
}

/** Best-effort lookup of the farms linked to this Farmer's activities. */
async function loadFarms() {
    try {
        const { data: actions, error } = await supabase
            .from('farm_actions')
            .select('farm_id')
            .eq('farmer_id', currentUser.id)
            .not('farm_id', 'is', null);

        if (error) throw error;

        const farmIds = [
            ...new Set((actions || []).map(action => action.farm_id))
        ];

        if (!farmIds.length) return [];

        const { data: farms, error: farmError } = await supabase
            .from('farmer_farms')
            .select('id, farm_name, farm_location')
            .in('id', farmIds);

        if (farmError) throw farmError;

        return farms || [];

    } catch (error) {
        console.error('Failed to load farms:', error);
        return [];
    }
}

/** Read the current Supabase Auth email and account timestamps. */
async function loadAccount() {
    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error) throw error;

    return {
        id: user?.id || null,
        name: getFarmerDisplayName(user),
        email: user?.email || '',
        createdAt: user?.created_at || '',
        lastSignIn: user?.last_sign_in_at || '',
        status: String(currentProfile?.status || '').toLowerCase(),
        avatarPath: user?.user_metadata?.avatar_path || ''
    };
}

/* ---------- Helpers ---------- */

const initials = (name) =>
    (name || 'F')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0].toUpperCase())
        .join('');

const formatDay = (value) => {
    const date = new Date(value);

    return value && !Number.isNaN(date.getTime())
        ? date.toLocaleDateString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        })
        : '';
};

const formatDateTime = (value) => {
    const date = new Date(value);

    return value && !Number.isNaN(date.getTime())
        ? date.toLocaleString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit'
        })
        : '';
};

// Advisory only: it never blocks saving a password that meets the minimum.
/** Calculate the advisory password meter score and presentation values. */
function passwordStrength(password) {
    const points = [
        password.length >= MIN_PASSWORD_LENGTH,
        password.length >= 20,
        /[a-z]/.test(password) && /[A-Z]/.test(password),
        /\d/.test(password),
        /[^A-Za-z0-9]/.test(password)
    ].filter(Boolean).length;

    if (points <= 1) return { label: 'Weak', color: 'var(--error)', percent: 25 };
    if (points <= 3) return { label: 'Fair', color: 'var(--warning)', percent: 55 };
    if (points === 4) return { label: 'Good', color: 'var(--success)', percent: 80 };

    return { label: 'Strong', color: 'var(--success)', percent: 100 };
}

const field = (label, value) =>
    h(
        'div',
        { class: 'farmer-settings-field' },
        h('small', {}, label),
        h('b', {}, value || 'Not set')
    );

const panelHeader = (title, subtitle, extra = '') =>
    h(
        'div',
        { class: 'farmer-settings-panel-header' },
        h('div', {}, h('h3', {}, title), h('p', {}, subtitle)),
        extra
    );

/* ---------- Auth Audit Logging ---------- */

/**
 * Best-effort authentication audit logging.
 * Does not block password updates or session actions.
 */
async function writeFarmerAuthAudit(action, userId, newData = {}) {
    if (!userId) return;

    try {
        const { error } = await supabase.rpc(
            'write_auth_audit',
            {
                p_action: action,
                p_target_user_id: userId,
                p_old_data: {},
                p_new_data: {
                    role: 'farmer',
                    ...newData
                }
            }
        );

        if (error) {
            console.error(
                `Farmer auth audit failed (${action}):`,
                error
            );
        }
    } catch (error) {
        console.error(
            `Farmer auth audit request failed (${action}):`,
            error
        );
    }
}

/* ============================================================
   PROFILE PANEL
   CHANGE PROFILE PICTURE MODAL
   ============================================================ */

async function profilePanel(account, farms) {
    const name = account.name?.trim() || 'Farmer';
    const isActive = ['active', 'approved'].includes(account.status);

    const farmNames = farms
        .map(farm => farm.farm_name)
        .filter(Boolean)
        .join(', ');

    const farmLocations = farms
        .map(farm => farm.farm_location)
        .filter(Boolean)
        .join(', ');

    let avatarPath = account.avatarPath || '';
    let initialSignedUrl = await getProfileSignedUrl(
        avatarPath,
        account.id
    );

    const avatar = h(
        'span',
        {
            class: 'farmer-profile-avatar',
            role: 'button',
            tabindex: '0',
            title: 'Change profile picture',
            'aria-label': 'Change profile picture'
        },
        initials(name)
    );

    setProfileAvatar(avatar, name, initialSignedUrl);

    if (farmerAvatarElement) {
        setProfileAvatar(
            farmerAvatarElement,
            name,
            initialSignedUrl
        );
    }

    avatar.style.cursor = 'pointer';

    /* ---------- File Input ---------- */

    const fileInput = h('input', {
        type: 'file',
        accept: PROFILE_ALLOWED_TYPES.join(','),
        'aria-label': 'Choose profile picture'
    });

    fileInput.hidden = true;

    let previewUrl = null;
    let selectedFile = null;
    let uploading = false;

    /* ---------- Modal ---------- */

    const modal = h('div', {
        class: 'farmer-profile-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'farmerProfileModalTitle'
    });

    modal.hidden = true;

    const modalPreview = h(
        'div',
        { class: 'farmer-profile-modal-preview' },
        initials(name)
    );

    const modalMessage = h('p', {
        class: 'farmer-profile-modal-message',
        'aria-live': 'polite'
    });

    const chooseButton = h(
        'button',
        {
            class: 'farmer-button farmer-button-secondary',
            type: 'button'
        },
        'Choose image'
    );

    const cancelButton = h(
        'button',
        {
            class: 'farmer-button farmer-button-secondary',
            type: 'button'
        },
        'Cancel'
    );

    const saveButton = h(
        'button',
        {
            class: 'farmer-button',
            type: 'button',
            disabled: true
        },
        'Save picture'
    );

    /* ---------- Modal Helpers ---------- */

    const clearPreview = () => {
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
            previewUrl = null;
        }
    };

    const resetModal = () => {
        selectedFile = null;
        fileInput.value = '';

        clearPreview();

        modalMessage.textContent = '';
        saveButton.disabled = true;
        saveButton.textContent = 'Save picture';

        chooseButton.disabled = false;
        cancelButton.disabled = false;

        setProfileAvatar(
            avatar,
            name,
            initialSignedUrl
        );
    };

    const closeModal = () => {
        if (uploading) return;

        modal.hidden = true;
        resetModal();
    };

    const openModal = () => {
        if (uploading) return;

        modal.hidden = false;

        selectedFile = null;
        fileInput.value = '';

        modalMessage.textContent = '';
        saveButton.disabled = true;

        clearPreview();

        modalPreview.replaceChildren(
            document.createTextNode(initials(name))
        );

        const currentImage = avatar.querySelector('img');

        if (currentImage?.src) {
            const image = document.createElement('img');

            image.src = currentImage.src;
            image.alt = 'Current profile picture';

            modalPreview.replaceChildren(image);
        }

        cancelButton.focus();
    };

    avatar.addEventListener('click', openModal);

    avatar.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openModal();
        }
    });

    chooseButton.addEventListener('click', () => {
        if (!uploading) {
            fileInput.click();
        }
    });

    /* ---------- File Selection ---------- */

    fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];

        if (!file) return;

        if (!PROFILE_ALLOWED_TYPES.includes(file.type)) {
            toast('Only JPG, PNG, and WEBP images are allowed.');

            fileInput.value = '';
            selectedFile = null;
            saveButton.disabled = true;

            return;
        }

        if (file.size > PROFILE_MAX_SIZE) {
            toast('Profile picture must not exceed 3 MB.');

            fileInput.value = '';
            selectedFile = null;
            saveButton.disabled = true;

            return;
        }

        clearPreview();

        selectedFile = file;
        previewUrl = URL.createObjectURL(file);

        const image = document.createElement('img');

        image.src = previewUrl;
        image.alt = 'New profile picture preview';

        modalPreview.replaceChildren(image);

        modalMessage.textContent = file.name;
        saveButton.disabled = false;
    });

    cancelButton.addEventListener('click', closeModal);

    modal.addEventListener('click', event => {
        if (event.target === modal) {
            closeModal();
        }
    });

    const handleEscape = event => {
        if (event.key === 'Escape' && !modal.hidden) {
            closeModal();
        }
    };

    document.addEventListener('keydown', handleEscape);

    /* ---------- Save Profile Picture ---------- */

    saveButton.addEventListener('click', async () => {
        if (!selectedFile || uploading) return;

        const extension = getProfileExtension(selectedFile);

        if (!extension) {
            toast('Unsupported image format.');
            return;
        }

        uploading = true;

        chooseButton.disabled = true;
        cancelButton.disabled = true;
        saveButton.disabled = true;
        saveButton.textContent = 'Uploading...';

        modalMessage.textContent = 'Uploading your profile picture...';

        let uploadedPath = null;
        let metadataUpdated = false;

        try {
            const {
                data: currentUserResult,
                error: currentUserError
            } = await supabase.auth.getUser();

            if (currentUserError) throw currentUserError;

            const authenticatedUser = currentUserResult?.user;

            if (
                !authenticatedUser ||
                authenticatedUser.id !== account.id
            ) {
                throw new Error(
                    'Authenticated account could not be verified.'
                );
            }

            const previousPath =
                authenticatedUser.user_metadata?.avatar_path || '';

            const filePath =
                `${account.id}/profile-${Date.now()}.${extension}`;

            // Upload the new image.
            const { error: uploadError } = await supabase.storage
                .from(PROFILE_BUCKET)
                .upload(filePath, selectedFile, {
                    cacheControl: '3600',
                    contentType: selectedFile.type,
                    upsert: false
                });

            if (uploadError) throw uploadError;

            uploadedPath = filePath;

            // Update Supabase Auth metadata.
            const updatedMetadata = {
                ...(authenticatedUser.user_metadata || {}),
                avatar_path: filePath
            };

            const {
                data: updateResult,
                error: updateError
            } = await supabase.auth.updateUser({
                data: updatedMetadata
            });

            if (updateError) throw updateError;

            if (!updateResult?.user) {
                throw new Error(
                    'Profile picture metadata could not be confirmed.'
                );
            }

            metadataUpdated = true;

            // Generate the signed URL for the uploaded image.
            const signedUrl = await getProfileSignedUrl(
                filePath,
                account.id
            );

            if (!signedUrl) {
                throw new Error(
                    'Picture saved, but its display URL could not be generated.'
                );
            }

            // Update the current profile image.
            avatarPath = filePath;
            initialSignedUrl = signedUrl;

            // Update the Profile panel avatar.
            setProfileAvatar(
                avatar,
                name,
                signedUrl
            );

            // Update the top-right Farmer avatar immediately.
            if (farmerAvatarElement) {
                setProfileAvatar(
                    farmerAvatarElement,
                    name,
                    signedUrl
                );
            }

            // Keep the new signed URL in the session cache.
            cacheProfileImage(
                account.id,
                filePath,
                signedUrl
            );

            // Clear the previous cached image.
            if (previousPath && previousPath !== filePath) {
                clearProfileImageCache(
                    account.id,
                    previousPath
                );
            }

            // Remove the previous image only after metadata succeeds.
            if (previousPath && previousPath !== filePath) {
                const { error: removeError } = await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([previousPath]);

                if (removeError) {
                    console.warn(
                        'Previous profile picture could not be removed:',
                        removeError
                    );
                }
            }

            // Automatically close the modal after successful update.
            modal.hidden = true;
            resetModal();

            toast('Profile picture updated successfully.');

        } catch (error) {
            console.error('Profile picture upload failed:', error);

            // Remove incomplete uploads only when metadata was not updated.
            if (uploadedPath && !metadataUpdated) {
                const { error: cleanupError } = await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([uploadedPath]);

                if (cleanupError) {
                    console.warn(
                        'Uploaded profile cleanup failed:',
                        cleanupError
                    );
                }
            }

            modalMessage.textContent =
                error?.message || 'Unable to update profile picture.';

            toast(
                error?.message || 'Could not upload profile picture.'
            );

        } finally {
            uploading = false;

            if (!modal.hidden) {
                chooseButton.disabled = false;
                cancelButton.disabled = false;
                saveButton.disabled = !selectedFile;
                saveButton.textContent = 'Save picture';
            }
        }
    });

    /* ---------- Modal Content ---------- */

    modal.append(
        h(
            'div',
            { class: 'farmer-profile-modal-content' },

            h(
                'h3',
                { id: 'farmerProfileModalTitle' },
                'Change profile picture'
            ),

            h(
                'p',
                {},
                'Choose a JPG, PNG, or WEBP image (maximum 3 MB).'
            ),

            modalPreview,
            fileInput,
            modalMessage,

            h(
                'div',
                { class: 'farmer-profile-modal-actions' },
                chooseButton,
                cancelButton,
                saveButton
            )
        )
    );

    document.body.append(modal);

    /* ---------- Copy Email ---------- */

    const copyEmail = account.email
        ? h(
            'button',
            {
                class: 'farmer-button farmer-button-secondary',
                type: 'button',
                onclick: async () => {
                    try {
                        await navigator.clipboard.writeText(account.email);
                        toast('Email copied.');
                    } catch (err) {
                        console.error('Copy failed:', err);
                        toast('Could not copy the email.');
                    }
                }
            },
            'Copy email'
        )
        : '';

    return h(
        'section',
        { class: 'farmer-settings-panel' },
        panelHeader(
            'Profile',
            'Your account details',
            h('span', { class: 'farmer-pill' }, 'Farmer')
        ),
        h(
            'div',
            { class: 'farmer-profile-head' },
            avatar,
            h(
                'div',
                { class: 'farmer-profile-main' },
                h('b', {}, name),
                h('small', {}, account.email || 'No email on file')
            ),
            copyEmail
        ),
        h(
            'div',
            { class: 'farmer-settings-fields' },
            field('Full name', name),
            field('Email', account.email),
            field('Role', 'Farmer'),
            field('Account status', isActive ? 'Active' : 'Inactive'),
            field('Farm', farmNames),
            field('Farm location', farmLocations),
            field('Member since', formatDay(account.createdAt)),
            field('Last sign-in', formatDateTime(account.lastSignIn))
        )
    );
}

function appearancePanel() {
    const toggle = h('input', {
        type: 'checkbox',
        'aria-label': 'Dark mode'
    });

    toggle.checked =
        document.documentElement.getAttribute('data-theme') === 'dark';

    toggle.addEventListener('change', () => {
        const next = toggle.checked ? 'dark' : 'light';

        applyTheme(next);

        try {
            localStorage.setItem(THEME_KEY, next);
        } catch {
            // Ignore blocked storage.
        }
    });

    themeSwitch = toggle;

    return h(
        'section',
        { class: 'farmer-settings-panel' },
        panelHeader('Appearance', 'Choose how the dashboard looks'),
        h(
            'ul',
            { class: 'farmer-settings-list' },
            h(
                'li',
                {},
                h(
                    'div',
                    {},
                    h('p', {}, 'Dark mode'),
                    h('small', {}, 'Use a darker theme that is easier on the eyes.')
                ),
                h('label', { class: 'farmer-switch' }, toggle, h('span'))
            )
        )
    );
}

/* ============================================================
   SECURITY PANEL
   OTP-BASED PASSWORD RECOVERY
   ============================================================ */

function securityPanel(email, userId) {
    const message = h('p', { class: 'farmer-settings-msg error' });
    message.hidden = true;

    const newPassword = h('input', {
        class: 'farmer-form-input',
        id: 'farmerNewPassword',
        type: 'password',
        autocomplete: 'new-password',
        placeholder: `At least ${MIN_PASSWORD_LENGTH} characters`
    });

    const confirmPassword = h('input', {
        class: 'farmer-form-input',
        id: 'farmerConfirmPassword',
        type: 'password',
        autocomplete: 'new-password',
        placeholder: 'Re-enter the new password'
    });

    const submit = h(
        'button',
        { class: 'farmer-button', type: 'submit' },
        'Send OTP'
    );

    const strengthFill = h('div', { class: 'farmer-strength-fill' });
    const strengthText = h('small', {});

    const strength = h(
        'div',
        { class: 'farmer-strength', 'aria-live': 'polite' },
        h('div', { class: 'farmer-strength-bar' }, strengthFill),
        strengthText
    );

    strength.hidden = true;

    newPassword.addEventListener('input', () => {
        if (!newPassword.value) {
            strength.hidden = true;
            return;
        }

        const result = passwordStrength(newPassword.value);

        strength.hidden = false;
        strengthFill.style.width = `${result.percent}%`;
        strengthFill.style.background = result.color;
        strengthText.textContent = `Password strength: ${result.label}`;
    });

    const showToggle = h('input', {
        type: 'checkbox',
        id: 'farmerShowPasswords'
    });

    showToggle.addEventListener('change', () => {
        const type = showToggle.checked ? 'text' : 'password';

        newPassword.type = type;
        confirmPassword.type = type;
    });

    /* ---------- OTP State ---------- */

    let otpSent = false;
    let verified = false;
    let submitting = false;

    const otpInput = h('input', {
        class: 'farmer-form-input',
        id: 'farmerOtp',
        type: 'text',
        inputmode: 'numeric',
        autocomplete: 'one-time-code',
        maxlength: String(OTP_LENGTH),
        placeholder: `Enter your ${OTP_LENGTH}-digit verification code`
    });

    otpInput.addEventListener('input', () => {
        otpInput.value = otpInput.value
            .replace(/\D/g, '')
            .slice(0, OTP_LENGTH);
    });

    const resend = h(
        'button',
        {
            class: 'farmer-button farmer-button-secondary',
            type: 'button'
        },
        'Resend code'
    );

    const otpBox = h(
        'div',
        { class: 'farmer-settings-form-field' },
        h('label', { for: 'farmerOtp' }, 'Verification code (OTP)'),
        otpInput,
        resend
    );

    otpBox.hidden = true;
    resend.hidden = true;

    const buttonText = () => {
        if (!otpSent) return 'Send OTP';
        if (verified) return 'Change password';
        return 'Verify and change password';
    };

    /* ---------- Message Helper ---------- */

    const showError = text => {
        message.textContent = text;
        message.hidden = false;
    };

    const clearError = () => {
        message.textContent = '';
        message.hidden = true;
    };

    /* ---------- Cooldown ---------- */

    const resetResend = () => {
        stopCooldownTimer();

        resend.disabled = false;
        resend.textContent = 'Resend code';
    };

    const startCooldown = () => {
        let seconds = OTP_COOLDOWN;

        stopCooldownTimer();

        resend.disabled = true;
        resend.textContent = `Resend code (${seconds}s)`;

        cooldownTimer = setInterval(() => {
            seconds -= 1;

            if (seconds <= 0) {
                resetResend();
                return;
            }

            resend.textContent = `Resend code (${seconds}s)`;
        }, 1000);
    };

    /* ---------- Send Recovery OTP ---------- */

    const sendOtp = async () => {
        if (!email) {
            throw new Error('Your account email address is unavailable.');
        }

        const { error } = await supabase.auth.resetPasswordForEmail(
            email
        );

        if (error) throw error;

        otpSent = true;
        verified = false;

        otpBox.hidden = false;
        resend.hidden = false;

        otpInput.value = '';
        otpInput.disabled = false;

        startCooldown();

        toast('Verification code sent to your email.');
    };

    /* ---------- Verify Recovery OTP ---------- */

    const verifyRecoveryOtp = async () => {
        const code = otpInput.value.trim();

        if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)) {
            throw new Error(
                `Enter the valid ${OTP_LENGTH}-digit verification code.`
            );
        }

        const { error } = await supabase.auth.verifyOtp({
            email,
            token: code,
            type: 'recovery'
        });

        if (error) {
            console.error('Recovery OTP verification failed:', error);

            throw new Error(
                'Wrong or expired verification code. Please try again.'
            );
        }

        verified = true;
        otpInput.disabled = true;

        toast('Verification successful.');
    };

    /* ---------- Update Password ---------- */

    const updatePassword = async () => {
        if (!verified) {
            throw new Error('Please verify your email code first.');
        }

        const { data: userResult, error: userError } =
            await supabase.auth.getUser();

        if (userError) throw userError;

        if (!userResult?.user?.id || userResult.user.id !== userId) {
            throw new Error(
                'Authenticated account could not be verified. Please refresh and try again.'
            );
        }

        const { error } = await supabase.auth.updateUser({
            password: newPassword.value
        });

        if (error) throw error;

        // Record only after Supabase confirms the password update.
        await writeFarmerAuthAudit(
            'password_changed',
            userId,
            {
                method: 'email_otp_recovery',
                event: 'Farmer password changed'
            }
        );
    };

    /* ---------- Form ---------- */

    const form = h(
        'form',
        { class: 'farmer-settings-form', novalidate: '' },

        h(
            'div',
            { class: 'farmer-settings-form-field' },
            h('label', { for: 'farmerNewPassword' }, 'New password'),
            newPassword
        ),

        strength,

        h(
            'div',
            { class: 'farmer-settings-form-field' },
            h('label', { for: 'farmerConfirmPassword' }, 'Confirm new password'),
            confirmPassword
        ),

        h(
            'label',
            { for: 'farmerShowPasswords', class: 'farmer-show-passwords' },
            showToggle,
            'Show passwords'
        ),

        otpBox,

        message,

        h('div', { class: 'farmer-settings-actions' }, submit)
    );

    /* ---------- Resend OTP ---------- */

    resend.addEventListener('click', async () => {
        if (submitting || resend.disabled) return;

        clearError();

        resend.disabled = true;

        try {
            await sendOtp();
            submit.textContent = buttonText();
        } catch (error) {
            console.error('Resend recovery OTP failed:', error);

            resend.disabled = false;

            showError(
                error?.message || 'Could not resend the verification code.'
            );
        }
    });

    /* ---------- Submit ---------- */

    form.addEventListener('submit', async event => {
        event.preventDefault();

        if (submitting) return;

        clearError();

        if (newPassword.value.length < MIN_PASSWORD_LENGTH) {
            showError(
                `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
            );
            return;
        }

        if (newPassword.value !== confirmPassword.value) {
            showError('Passwords do not match.');
            return;
        }

        submitting = true;
        submit.disabled = true;

        try {
            if (!otpSent) {
                submit.textContent = 'Sending OTP...';

                await sendOtp();

                return;
            }

            if (!verified) {
                submit.textContent = 'Verifying...';

                await verifyRecoveryOtp();
            }

            submit.textContent = 'Updating password...';

            await updatePassword();

            form.reset();

            otpSent = false;
            verified = false;

            otpInput.disabled = false;
            otpBox.hidden = true;
            resend.hidden = true;

            resetResend();

            strength.hidden = true;

            newPassword.type = 'password';
            confirmPassword.type = 'password';

            showToggle.checked = false;

            clearError();

            toast('Password updated successfully.');

        } catch (error) {
            console.error('Password recovery failed:', error);

            showError(
                error?.message ||
                'Could not complete password recovery. Please try again.'
            );

        } finally {
            submitting = false;
            submit.disabled = false;
            submit.textContent = buttonText();
        }
    });

    return h(
        'section',
        { class: 'farmer-settings-panel' },

        panelHeader(
            'Security',
            'Change the password you use to sign in'
        ),

        form
    );
}

/* ============================================================
   SESSIONS PANEL
   ============================================================ */

function sessionsPanel(userId) {
    const message = h('p', { class: 'farmer-settings-msg error' });
    message.hidden = true;

    const button = h(
        'button',
        { class: 'farmer-button farmer-button-secondary', type: 'button' },
        'Sign out other devices'
    );

    let resetTimer;

    button.addEventListener('click', async () => {
        if (button.dataset.confirm !== 'true') {
            button.dataset.confirm = 'true';
            button.textContent = 'Click again to confirm';

            resetTimer = setTimeout(() => {
                delete button.dataset.confirm;
                button.textContent = 'Sign out other devices';
            }, 4000);

            return;
        }

        clearTimeout(resetTimer);
        delete button.dataset.confirm;

        message.hidden = true;
        button.disabled = true;
        button.textContent = 'Signing out...';

        try {
            const { error } = await supabase.auth.signOut({
                scope: 'others'
            });

            if (error) throw error;

            await writeFarmerAuthAudit(
                'logout_others',
                userId,
                {
                    event: 'Farmer signed out other sessions'
                }
            );

            toast('Signed out of all other devices.');

        } catch (error) {
            console.error('Sign out of other devices failed:', error);

            message.textContent =
                error?.message ||
                'Could not sign out other devices. Please try again.';

            message.hidden = false;

        } finally {
            button.disabled = false;
            button.textContent = 'Sign out of other devices';
        }
    });

    return h(
        'section',
        { class: 'farmer-settings-panel' },

        panelHeader(
            'Sessions',
            'Sign out anywhere else your account is signed in'
        ),

        h(
            'div',
            { class: 'farmer-settings-form' },
            message,
            h('div', { class: 'farmer-settings-actions' }, button)
        )
    );
}

/* ---------- Page ---------- */

/** Render profile, appearance, security, and session settings panels. */
async function renderSettings() {
    if (!settingsRoot) return;

    const load = async () => {
        stopCooldownTimer();

        settingsRoot.replaceChildren(
            h('p', { class: 'muted' }, 'Loading settings...')
        );

        try {
            const [account, farms] = await Promise.all([
                loadAccount(),
                loadFarms()
            ]);

            const profile = await profilePanel(account, farms);

            settingsRoot.replaceChildren(
                h(
                    'div',
                    { class: 'farmer-settings-grid' },
                    profile,
                    h(
                        'div',
                        { class: 'farmer-settings-stack' },
                        appearancePanel(),
                        securityPanel(account.email, account.id),
                        sessionsPanel(account.id)
                    )
                )
            );

        } catch (err) {
            console.error('Failed to load settings:', err);

            settingsRoot.replaceChildren(
                h(
                    'p',
                    { class: 'farmer-settings-msg error' },
                    'Could not load your settings.'
                ),
                h(
                    'button',
                    {
                        class: 'farmer-button farmer-button-secondary',
                        type: 'button',
                        onclick: load
                    },
                    'Retry'
                )
            );
        }
    };

    await load();
}

/* ---------- Logout ---------- */

function initializeLogout() {
    if (!logoutButton) return;

    logoutButton.addEventListener('click', async () => {
        if (!currentUser || logoutButton.disabled) return;

        if (logoutLabel) logoutLabel.textContent = 'Logging out...';

        logoutButton.disabled = true;

        try {
            await writeFarmerAuthAudit(
                'logout',
                currentUser.id,
                {
                    event: 'Farmer logged out'
                }
            );

            const { error } = await supabase.auth.signOut();

            if (error) throw error;

            window.location.replace('../../login.html');

        } catch (error) {
            console.error('Logout error:', error);

            if (logoutLabel) logoutLabel.textContent = 'Log out';

            logoutButton.disabled = false;
            toast('Unable to log out. Please try again.');
        }
    });
}

/* ---------- Initialization ---------- */

async function initializeSettingsPage() {
    document.body.classList.add('permissions-loading');

    try {
        initializeLogout();

        document.querySelectorAll('[data-coming-soon]').forEach(link => {
            link.addEventListener('click', event => {
                event.preventDefault();
                toast('This feature is coming soon.');
            });
        });

        if (todayLabel) {
            todayLabel.textContent = new Date().toLocaleDateString('en-PH', {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric'
            });
        }

        const isValidFarmer = await validateFarmerSession();

        if (!isValidFarmer) return;

        await applyNavigationPermissions();
        await renderSettings();

    } catch (error) {
        console.error('Farmer Settings Initialization Error:', error);

        settingsRoot?.replaceChildren(
            h(
                'p',
                { class: 'farmer-settings-msg error' },
                error.message || 'Something went wrong while loading the page.'
            )
        );

    } finally {
        document.body.classList.remove('permissions-loading');
    }
}

initializeSettingsPage();
