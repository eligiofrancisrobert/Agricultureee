
import { supabase } from '../connection.js';
import { h, pageHead, select, toast } from './ui.js';

let root = null;
let catalog = [];
let accounts = [];
let roleDefaults = [];
let overrides = [];
let draftOverrides = new Map();

let selectedRole = 'farm_manager';
let selectedUserId = '';
let currentUserId = null;

let currentUser = null;
let currentProfile = null;

let loading = false;
let saving = false;
let accountsLoading = false;
let searchTerm = '';

let loadRequestId = 0;
let accountRequestId = 0;

// System Backup state
let backupHistory = [];
let backupLoading = false;
let backupCreating = false;
let backupDownloadingId = null;
let backupLoadError = '';
let backupPollTimer = null;
let backupPollInFlight = false;

const BACKUP_POLL_INTERVAL = 4000;

// System Recovery state
let restoreHistory = [];
let restoreLoading = false;
let restoreLoadError = '';
let restoreCreating = false;
let restorePollTimer = null;
let restorePollInFlight = false;
let selectedRestoreBackupId = '';
let restoreConfirming = false;

const RESTORE_POLL_INTERVAL = 4000;

// Automatic Backup Schedule state
let backupSchedule = {
    enabled: false,
    backup_time: '02:00:00',
    timezone: 'Asia/Manila',
};

let backupScheduleLoading = false;
let backupScheduleSaving = false;
let backupScheduleLoaded = false;

let passwordChanging = false;

// Admin profile picture
const PROFILE_BUCKET = 'change-profile';
const PROFILE_MAX_SIZE = 3 * 1024 * 1024;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;
const PROFILE_SIGNED_URL_TTL = 3600;
const PROFILE_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

let adminProfileImageUrl = null;
let adminProfileImagePath = '';
let profileModalOpen = false;
let profileUploading = false;

const PROFILE = [
    'dashboard.view',
    'profile.view',
    'profile.edit',
];

const ROLE_PERMISSIONS = {
    farm_manager: new Set([
        ...PROFILE,
        'farms.view', 'farms.edit',
        'staff.view',
        'farm_actions.view', 'farm_actions.create',
        'farm_actions.approve', 'farm_actions.edit',
        'plantings.view', 'plantings.create',
        'plant_now.view', 'plant_now.create',
        'crops.view', 'crops.create', 'crops.edit', 'crops.delete',
        'harvests.view',
        'reports.view', 'reports.export',
        'products.view',
        'shopping_cart.view', 'shopping_cart.create',
        'shopping_cart.edit', 'shopping_cart.delete',
        'purchase_orders.view', 'purchase_orders.create',
        'purchase_orders.edit',
        'deliveries.view', 'deliveries.edit',
    ]),

    warehouse_officer: new Set([
        ...PROFILE,
        'inventory.view', 'inventory.manage', 'supplies.issue',
        'fertilizer_inventory.view', 'fertilizer_inventory.create',
        'fertilizer_inventory.edit', 'fertilizer_inventory.delete',
        'fertilizer.manage',
        'pesticide_inventory.view', 'pesticide_inventory.create',
        'pesticide_inventory.edit', 'pesticide_inventory.delete',
        'pesticide.manage',
        'harvest_inventory.view', 'harvest_inventory.edit',
        'equipment.view',
        'deliveries.view', 'deliveries.edit',
        'purchase_orders.view', 'purchase_orders.create',
        'purchase_orders.edit',
        'produce_records.view',
        'reports.view',
    ]),

    agricultural_technician: new Set([
        ...PROFILE,
        'assigned_farms.view', 'assigned_farms.edit',
        'crops.view',
        'plantings.view',
        'crop_assessments.view', 'crop_assessments.create',
        'crop_assessments.edit',
        'crop_monitoring.view', 'crop_monitoring.create',
        'crop_monitoring.edit',
        'field_inspections.view', 'field_inspections.create',
        'field_inspections.edit',
        'monitoring_reports.view',
        'recommendations.view',
        'activities.view', 'activities.create',
        'farm_actions.view', 'farm_actions.create',
    ]),

    accountant: new Set([
        ...PROFILE,
        'produce_records.view',
        'sales_records.view',
        'payment_history.view',
        'reports.view',
        'settings.view',
    ]),

    farmer: new Set([
        'dashboard.view',
        'activities.view',
        'activities.edit',
        'plantings.view',
        'plantings.edit',
        'recommendations.view',
        'recommendations.edit',
        'harvest_records.view',
        'harvest_records.edit',
    ]),

    buyer: new Set([
        'produce.view',
        'cart.view',
        'cart.create',
        'cart.edit',
        'cart.delete',
        'orders.create',
        'orders.view',
        'orders.cancel',
        'order_history.view',
        'profile.edit',
        'profile.password',
    ]),

    supplier: new Set([
        ...PROFILE,
        'products.view',
        'inventory.view',
        'purchase_orders.view', 'purchase_orders.edit',
        'deliveries.view', 'deliveries.edit',
        'invoices.view', 'invoices.create',
        'payment_history.view',
    ]),
};

const ROLES = [
    { key: 'farm_manager', label: 'Farm Manager', source: 'staff' },
    { key: 'warehouse_officer', label: 'Warehouse Officer', source: 'staff' },
    { key: 'agricultural_technician', label: 'Agricultural Technician', source: 'staff' },
    { key: 'accountant', label: 'Accountant', source: 'staff' },
    { key: 'farmer', label: 'Farmer', source: 'profile' },
    { key: 'buyer', label: 'Buyer', source: 'profile' },
    { key: 'supplier', label: 'Supplier', source: 'profile' },
];

const PROFILE_ROLE_VALUES = {
    farmer: 'farmer',
    buyer: 'buyer',
    supplier: 'supplier',
};

const ACTION_LABELS = {
    view: 'View',
    create: 'Create',
    edit: 'Edit',
    delete: 'Delete',
    approve: 'Approve',
    review: 'Review',
    manage: 'Manage',
    export: 'Export',
    assign: 'Assign',
    issue: 'Issue',
    track: 'Track',
    hide: 'Hide',
    reject: 'Reject',
    request_revision: 'Request Revision',
};

const $ = (selector) => root?.querySelector(selector);

function normalizeRole(value) {
    return String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-zA-Z0-9]+/g, '_');
}

function getSelectedRole() {
    return ROLES.find((role) => role.key === selectedRole);
}

function getRoleLabel() {
    return getSelectedRole()?.label || selectedRole;
}

function permissionLabel(permission) {
    return ACTION_LABELS[permission.action_name]
        || String(permission.action_name || '')
            .replaceAll('_', ' ')
            .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function getRoleCatalog() {
    const allowedKeys = ROLE_PERMISSIONS[selectedRole];
    if (!allowedKeys) return [];

    return catalog.filter((permission) =>
        allowedKeys.has(permission.permission_key)
    );
}

function getVisibleCatalog() {
    return getRoleCatalog().filter((permission) => {
        if (!searchTerm) return true;

        const search = searchTerm.toLowerCase();

        return (
            permission.module_name?.toLowerCase().includes(search)
            || permission.permission_key.toLowerCase().includes(search)
            || permission.action_name?.toLowerCase().includes(search)
        );
    });
}

function getRoleDefault(permissionKey) {
    return roleDefaults.find(
        (item) => item.permission_key === permissionKey
    )?.is_allowed ?? false;
}

function getIndividualOverride(permissionKey) {
    return overrides.find(
        (item) => item.permission_key === permissionKey
    );
}

function getPermissionState(permissionKey) {
    if (draftOverrides.has(permissionKey)) {
        const draftValue = draftOverrides.get(permissionKey);
        return draftValue !== null ? draftValue : getRoleDefault(permissionKey);
    }

    const override = getIndividualOverride(permissionKey);
    return override ? Boolean(override.is_allowed) : getRoleDefault(permissionKey);
}

function getPermissionSource(permissionKey) {
    if (draftOverrides.has(permissionKey)) {
        return draftOverrides.get(permissionKey) === null
            ? 'Role default'
            : 'Unsaved individual change';
    }

    return getIndividualOverride(permissionKey)
        ? 'Individual override'
        : 'Role default';
}

function setPermissionState(permissionKey, allowed) {
    const roleDefault = getRoleDefault(permissionKey);

    draftOverrides.set(
        permissionKey,
        allowed === roleDefault ? null : allowed
    );

    render();
}

function hasUnsavedChanges() {
    return draftOverrides.size > 0;
}

function getSelectedAccount() {
    return accounts.find(
        (account) => account.user_id === selectedUserId
    ) || null;
}

// ----------------------------------------
// GENERAL HELPERS
// ----------------------------------------

function formatBackupDate(value) {
    if (!value) return 'Not available';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Not available';

    return date.toLocaleString('en-PH', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    });
}

function formatBackupSize(bytes) {
    const size = Number(bytes);
    if (!Number.isFinite(size) || size <= 0) return '0 B';

    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const index = Math.min(
        Math.floor(Math.log(size) / Math.log(1024)),
        units.length - 1
    );

    return `${(size / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
}

function formatBackupStatus(status) {
    const value = String(status || 'unknown').trim().toLowerCase();
    return value.charAt(0).toUpperCase() + value.slice(1);
}

function getBackupStatusClass(status) {
    const value = String(status || 'unknown').toLowerCase();

    if (['completed', 'success', 'successful'].includes(value)) return 'completed';
    if (['failed', 'cancelled'].includes(value)) return 'failed';
    if (['pending', 'running'].includes(value)) return 'pending';

    return 'pending';
}

function isRestoreActive(restore) {
    return ['pending', 'running'].includes(
        String(restore?.status || '').toLowerCase()
    );
}

function hasActiveRestore() {
    return restoreHistory.some(isRestoreActive);
}

function getSelectedRestoreBackup() {
    return backupHistory.find(
        (backup) => backup.id === selectedRestoreBackupId
    ) || null;
}

function isBackupRestorable(backup) {
    return Boolean(
        backup
        && String(backup.status || '').toLowerCase() === 'completed'
        && String(backup.database_status || '').toLowerCase() === 'completed'
        && backup.workflow_run_id
        && backup.artifact_name
    );
}

// ----------------------------------------
// PROFILE
// ----------------------------------------

function formatProfileDate(value) {
    if (!value) return 'Not available';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Not available';

    return date.toLocaleDateString('en-PH', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
    });
}

function formatProfileDateTime(value) {
    if (!value) return 'Not available';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Not available';

    return date.toLocaleString('en-PH', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    });
}

function getProfileName() {
    return (
        currentProfile?.full_name
        || currentUser?.user_metadata?.full_name
        || currentUser?.user_metadata?.fullName
        || currentUser?.email?.split('@')[0]
        || 'Administrator'
    );
}

function getProfileInitials(name) {
    return String(name || 'A')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join('');
}

function getProfileCacheKey(userId, path) {
    return `admin_avatar_${userId}_${path}`;
}

function cacheProfileImage(userId, path, signedUrl) {
    if (!userId || !path || !signedUrl) return;

    try {
        sessionStorage.setItem(
            getProfileCacheKey(userId, path),
            JSON.stringify({
                url: signedUrl,
                expiresAt: Date.now() + PROFILE_CACHE_TTL,
            })
        );
    } catch (error) {
        console.warn('Unable to cache admin profile picture:', error);
    }
}

function clearProfileImageCache(userId, path) {
    if (!userId || !path) return;

    try {
        sessionStorage.removeItem(getProfileCacheKey(userId, path));
    } catch (error) {
        console.warn('Unable to clear admin profile picture cache:', error);
    }
}

async function getProfileSignedUrl(path, userId = currentUserId) {
    if (!path) return null;

    if (userId) {
        try {
            const cached = sessionStorage.getItem(
                getProfileCacheKey(userId, path)
            );

            if (cached) {
                const parsed = JSON.parse(cached);

                if (
                    parsed?.url
                    && Number(parsed.expiresAt) > Date.now() + 60_000
                ) {
                    return parsed.url;
                }
            }
        } catch (error) {
            console.warn('Unable to read admin profile picture cache:', error);
        }
    }

    const { data, error } = await supabase.storage
        .from(PROFILE_BUCKET)
        .createSignedUrl(path, PROFILE_SIGNED_URL_TTL);

    if (error) {
        console.error('Admin profile signed URL failed:', error);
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

    if (!imageUrl) {
        avatar.textContent = getProfileInitials(name);
        return;
    }

    const image = document.createElement('img');
    image.src = imageUrl;
    image.alt = 'Administrator profile picture';
    image.loading = 'eager';
    image.decoding = 'async';

    Object.assign(image.style, {
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        objectPosition: 'center 20%',
        borderRadius: 'inherit',
        display: 'block',
    });

    image.addEventListener('error', () => {
        avatar.replaceChildren(
            document.createTextNode(getProfileInitials(name))
        );
    }, { once: true });

    avatar.append(image);
}

async function loadAdminProfilePicture() {
    const path = currentUser?.user_metadata?.avatar_path || '';

    adminProfileImagePath = path;
    adminProfileImageUrl = path
        ? await getProfileSignedUrl(path, currentUserId)
        : null;

    const name = getProfileName();

    const profileAvatar = $('.admin-profile-avatar');
    const headerAvatar = document.getElementById('adminAvatar');

    setProfileAvatar(profileAvatar, name, adminProfileImageUrl);
    setProfileAvatar(headerAvatar, name, adminProfileImageUrl);
}

function updateAdminProfilePicture(path, signedUrl) {
    adminProfileImagePath = path;
    adminProfileImageUrl = signedUrl;

    const name = getProfileName();

    setProfileAvatar($('.admin-profile-avatar'), name, signedUrl);
    setProfileAvatar(document.getElementById('adminAvatar'), name, signedUrl);
}

function openAdminProfilePictureModal() {
    if (profileModalOpen || profileUploading || !currentUserId) return;

    profileModalOpen = true;

    const previousFocus = document.activeElement;
    const overlay = h('div', {
        class: 'app-modal admin-profile-picture-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'admin-profile-picture-title',
    });

    const fileInput = h('input', {
        type: 'file',
        accept: PROFILE_ALLOWED_TYPES.join(','),
        'aria-label': 'Choose profile picture',
    });

    fileInput.hidden = true;

    const preview = h('div', {
        class: 'admin-profile-picture-preview',
    });

    Object.assign(preview.style, {
        width: '144px',
        height: '144px',
        margin: '18px auto',
        borderRadius: '50%',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: '42px',
        fontWeight: '700',
        background: 'var(--surface-secondary, #e9edf0)',
    });

    const message = h('p', {
        class: 'app-modal-message',
        'aria-live': 'polite',
    });

    const chooseButton = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary',
        },
        'Choose Image'
    );

    const cancelButton = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary',
        },
        'Cancel'
    );

    const saveButton = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-primary',
            disabled: true,
        },
        'Save Picture'
    );

    let selectedFile = null;
    let previewUrl = null;
    let submitting = false;

    const clearPreviewUrl = () => {
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
            previewUrl = null;
        }
    };

    const showCurrentPicture = () => {
        preview.replaceChildren();

        if (adminProfileImageUrl) {
            const image = document.createElement('img');
            image.src = adminProfileImageUrl;
            image.alt = 'Current administrator profile picture';

            Object.assign(image.style, {
                width: '100%',
                height: '100%',
                objectFit: 'cover',
            });

            preview.append(image);
        } else {
            preview.textContent = getProfileInitials(getProfileName());
        }
    };

    const close = () => {
        if (submitting) return;

        document.removeEventListener('keydown', onKeydown, true);
        clearPreviewUrl();
        overlay.remove();
        profileModalOpen = false;
        previousFocus?.focus?.();
    };

    const onKeydown = (event) => {
        if (event.key === 'Escape' && !submitting) {
            event.preventDefault();
            close();
        }
    };

    showCurrentPicture();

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

        clearPreviewUrl();

        selectedFile = file;
        previewUrl = URL.createObjectURL(file);

        const image = document.createElement('img');
        image.src = previewUrl;
        image.alt = 'New profile picture preview';

        Object.assign(image.style, {
            width: '100%',
            height: '100%',
            objectFit: 'cover',
        });

        preview.replaceChildren(image);
        message.textContent = file.name;
        saveButton.disabled = false;
    });

    chooseButton.addEventListener('click', () => {
        if (!submitting) fileInput.click();
    });

    cancelButton.addEventListener('click', close);

    overlay.addEventListener('mousedown', (event) => {
        if (event.target === overlay) close();
    });

    saveButton.addEventListener('click', async () => {
        if (!selectedFile || submitting) return;

        const extensions = {
            'image/jpeg': 'jpg',
            'image/png': 'png',
            'image/webp': 'webp',
        };

        const extension = extensions[selectedFile.type];

        if (!extension) {
            toast('Unsupported image format.');
            return;
        }

        submitting = true;
        profileUploading = true;

        chooseButton.disabled = true;
        cancelButton.disabled = true;
        saveButton.disabled = true;
        saveButton.textContent = 'Uploading...';
        message.textContent = 'Uploading your profile picture...';

        let uploadedPath = null;
        let metadataUpdated = false;

        try {
            const {
                data: userResult,
                error: userError,
            } = await supabase.auth.getUser();

            if (userError) throw userError;

            const authenticatedUser = userResult?.user;

            if (
                !authenticatedUser
                || authenticatedUser.id !== currentUserId
            ) {
                throw new Error('Authenticated administrator could not be verified.');
            }

            const previousPath =
                authenticatedUser.user_metadata?.avatar_path || '';

            const newPath =
                `${authenticatedUser.id}/profile-${Date.now()}.${extension}`;

            const { error: uploadError } = await supabase.storage
                .from(PROFILE_BUCKET)
                .upload(newPath, selectedFile, {
                    cacheControl: '3600',
                    contentType: selectedFile.type,
                    upsert: false,
                });

            if (uploadError) throw uploadError;

            uploadedPath = newPath;

            const updatedMetadata = {
                ...(authenticatedUser.user_metadata || {}),
                avatar_path: newPath,
            };

            const {
                data: updateResult,
                error: updateError,
            } = await supabase.auth.updateUser({
                data: updatedMetadata,
            });

            if (updateError) throw updateError;

            if (!updateResult?.user) {
                throw new Error('Profile picture metadata could not be confirmed.');
            }

            metadataUpdated = true;
            currentUser = updateResult.user;

            const signedUrl = await getProfileSignedUrl(
                newPath,
                currentUserId
            );

            if (!signedUrl) {
                throw new Error(
                    'Picture was saved, but its display URL could not be generated.'
                );
            }

            updateAdminProfilePicture(newPath, signedUrl);

            if (previousPath && previousPath !== newPath) {
                clearProfileImageCache(currentUserId, previousPath);

                const { error: removeError } = await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([previousPath]);

                if (removeError) {
                    console.warn(
                        'Previous administrator profile picture could not be removed:',
                        removeError
                    );
                }
            }

            // Automatically close the modal after a successful update.
            document.removeEventListener('keydown', onKeydown, true);
            clearPreviewUrl();
            overlay.remove();
            profileModalOpen = false;

            toast('Profile picture updated successfully.');
        } catch (error) {
            console.error('Admin profile picture upload failed:', error);

            if (uploadedPath && !metadataUpdated) {
                const { error: cleanupError } = await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([uploadedPath]);

                if (cleanupError) {
                    console.warn(
                        'Uploaded profile picture cleanup failed:',
                        cleanupError
                    );
                }
            }

            message.textContent =
                error?.message || 'Unable to update profile picture.';

            toast(error?.message || 'Could not upload profile picture.');
        } finally {
            profileUploading = false;

            if (overlay.isConnected) {
                submitting = false;
                chooseButton.disabled = false;
                cancelButton.disabled = false;
                saveButton.disabled = !selectedFile;
                saveButton.textContent = 'Save Picture';
            }
        }
    });

    const card = h(
        'div',
        { class: 'app-modal-card admin-profile-picture-card' },

        h('h3', { id: 'admin-profile-picture-title' }, 'Change Profile Picture'),

        h(
            'p',
            { class: 'app-modal-message' },
            'Choose a JPG, PNG, or WEBP image. Maximum file size is 3 MB.'
        ),

        preview,
        fileInput,
        message,

        h(
            'div',
            { class: 'app-modal-actions' },
            chooseButton,
            cancelButton,
            saveButton
        )
    );

    overlay.append(card);

    document.addEventListener('keydown', onKeydown, true);
    document.body.append(overlay);
    cancelButton.focus();
}

function renderProfileField(label, value) {
    return h(
        'div',
        { class: 'admin-profile-field' },
        h('small', {}, label),
        h('strong', {}, value || 'Not available')
    );
}

/*
 * Sends a recovery OTP to the administrator's registered email.
 * The Supabase recovery email template must use {{ .Token }}.
 * The entered OTP is verified before allowing the password update.
 */
async function changePasswordWithOtp() {
    if (passwordChanging) return;

    const email = currentUser?.email || currentProfile?.email;

    if (!email) {
        toast('Your account email address is unavailable.');
        return;
    }

    const confirmed = await appModal({
        title: 'Change Password',
        message: 'A six-digit password reset OTP will be sent to your registered email address.',
        detail: email,
        confirmText: 'Send OTP',
    });

    if (!confirmed) return;

    passwordChanging = true;
    render();

    try {
        const { error } = await supabase.auth.resetPasswordForEmail(email);

        if (error) throw error;

        toast('Password reset OTP sent to your email.');

        await showPasswordOtpModal(email);
    } catch (error) {
        console.error('Password reset OTP request failed:', error);
        toast(error.message || 'Unable to send password reset OTP.');
    } finally {
        passwordChanging = false;
        render();
    }
}

function showPasswordOtpModal(email) {
    return new Promise((resolve) => {
        const previousFocus = document.activeElement;

        const overlay = h('div', {
            class: 'app-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'password-otp-title',
        });

        const otpInput = h('input', {
            type: 'text',
            class: 'form-control',
            inputmode: 'numeric',
            autocomplete: 'one-time-code',
            maxlength: '6',
            placeholder: 'Enter 6-digit OTP',
            'aria-label': 'Six-digit OTP',
        });

        const passwordInput = h('input', {
            type: 'password',
            class: 'form-control',
            autocomplete: 'new-password',
            placeholder: 'New password',
            'aria-label': 'New password',
        });

        const confirmPasswordInput = h('input', {
            type: 'password',
            class: 'form-control',
            autocomplete: 'new-password',
            placeholder: 'Confirm new password',
            'aria-label': 'Confirm new password',
        });

        const confirmButton = h(
            'button',
            {
                type: 'button',
                class: 'btn btn-primary',
                disabled: true,
            },
            'Verify OTP & Change Password'
        );

        const cancelButton = h(
            'button',
            {
                type: 'button',
                class: 'btn btn-secondary',
            },
            'Cancel'
        );

        const updateButtonState = () => {
            const otp = otpInput.value.trim();
            const password = passwordInput.value;
            const confirmation = confirmPasswordInput.value;

            confirmButton.disabled = !(
                /^\d{6}$/.test(otp)
                && password.length >= 8
                && confirmation.length >= 8
            );
        };

        otpInput.addEventListener('input', () => {
            otpInput.value = otpInput.value.replace(/\D/g, '').slice(0, 6);
            updateButtonState();
        });

        passwordInput.addEventListener('input', updateButtonState);
        confirmPasswordInput.addEventListener('input', updateButtonState);

        const card = h(
            'div',
            { class: 'app-modal-card' },
            h('h3', { id: 'password-otp-title' }, 'Verify Password Reset OTP'),
            h(
                'p',
                { class: 'app-modal-message' },
                `Enter the six-digit OTP sent to ${email}, then enter your new password.`
            ),
            h(
                'div',
                { class: 'app-modal-field' },
                h('label', {}, 'Six-digit OTP'),
                otpInput
            ),
            h(
                'div',
                { class: 'app-modal-field' },
                h('label', {}, 'New Password'),
                passwordInput
            ),
            h(
                'div',
                { class: 'app-modal-field' },
                h('label', {}, 'Confirm New Password'),
                confirmPasswordInput
            ),
            h(
                'small',
                { class: 'backup-note' },
                'Your password must contain at least 8 characters.'
            ),
            h(
                'div',
                { class: 'app-modal-actions' },
                cancelButton,
                confirmButton
            )
        );

        overlay.appendChild(card);

        let submitting = false;

        const close = (result) => {
            document.removeEventListener('keydown', onKeydown, true);
            overlay.remove();
            previousFocus?.focus?.();
            resolve(result);
        };

        const onKeydown = (event) => {
            if (event.key === 'Escape' && !submitting) {
                event.preventDefault();
                close(false);
            }
        };

        cancelButton.addEventListener('click', () => {
            if (!submitting) close(false);
        });

        confirmButton.addEventListener('click', async () => {
            if (submitting) return;

            const token = otpInput.value.trim();
            const password = passwordInput.value;
            const confirmation = confirmPasswordInput.value;

            if (!/^\d{6}$/.test(token)) {
                toast('Enter a valid six-digit OTP.');
                return;
            }

            if (password.length < 8) {
                toast('Password must contain at least 8 characters.');
                return;
            }

            if (password !== confirmation) {
                toast('Passwords do not match.');
                return;
            }

            submitting = true;
            confirmButton.disabled = true;
            confirmButton.textContent = 'Verifying OTP...';
            cancelButton.disabled = true;

            try {
                const { error: verifyError } = await supabase.auth.verifyOtp({
                    email,
                    token,
                    type: 'recovery',
                });

                if (verifyError) throw verifyError;

                const { error: updateError } = await supabase.auth.updateUser({
                    password,
                });

                if (updateError) throw updateError;

                // Universal auth audit log: record only after password update succeeds.
                const { error: auditError } = await supabase.rpc(
                    'write_auth_audit',
                    {
                        p_action: 'password_changed',
                        p_target_user_id: currentUserId,
                        p_old_data: {},
                        p_new_data: {
                            event: 'Administrator password changed successfully',
                            method: 'email_otp',
                        },
                    }
                );

                if (auditError) {
                    console.error('Password change audit logging failed:', auditError);
                }

                toast('Password changed successfully.');
                close(true);
            } catch (error) {
                console.error('Password change failed:', error);
                toast(error.message || 'Invalid OTP or unable to change password.');

                submitting = false;
                confirmButton.disabled = false;
                confirmButton.textContent = 'Verify OTP & Change Password';
                cancelButton.disabled = false;
            }
        });

        document.addEventListener('keydown', onKeydown, true);
        document.body.appendChild(overlay);
        otpInput.focus();
    });
}

function renderProfileSection() {
    const name = getProfileName();
    const email = currentUser?.email || currentProfile?.email || '';
    const role = currentProfile?.role || 'admin';
    const status = currentProfile?.status || 'Active';

    const avatar = h(
        'button',
        {
            type: 'button',
            class: 'admin-profile-avatar',
            title: 'Change profile picture',
            'aria-label': 'Change administrator profile picture',
            onclick: openAdminProfilePictureModal,
        },
        getProfileInitials(name)
    );

    setProfileAvatar(avatar, name, adminProfileImageUrl);

    const copyButton = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary admin-profile-copy',
            disabled: !email,
            onclick: async () => {
                try {
                    await navigator.clipboard.writeText(email);
                    toast('Email copied successfully.');
                } catch (error) {
                    console.error('Failed to copy email:', error);
                    toast('Unable to copy email.');
                }
            },
        },
        'Copy Email'
    );

    const changePasswordButton = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary admin-profile-password',
            disabled: passwordChanging || !email,
            onclick: changePasswordWithOtp,
        },
        passwordChanging ? 'Sending OTP...' : 'Change Password'
    );

    return h(
        'section',
        { class: 'admin-profile-section' },

        h(
            'div',
            { class: 'admin-profile-header' },
            h(
                'div',
                {},
                h('h2', {}, 'Profile'),
                h('p', {}, 'View your administrator account information.')
            ),
            h('span', { class: 'admin-profile-role' }, 'Administrator')
        ),

        h(
            'div',
            { class: 'admin-profile-card' },

            h(
                'div',
                { class: 'admin-profile-identity' },
                avatar,
                h(
                    'div',
                    { class: 'admin-profile-identity-info' },
                    h('h3', {}, name),
                    h('p', {}, email || 'No email available')
                ),
                copyButton,
                changePasswordButton
            ),

            h(
                'div',
                { class: 'admin-profile-details' },
                renderProfileField('Full Name', name),
                renderProfileField('Email Address', email),
                renderProfileField(
                    'Role',
                    String(role)
                        .replaceAll('_', ' ')
                        .replace(/\b\w/g, (letter) => letter.toUpperCase())
                ),
                renderProfileField('Account ID', currentUser?.id),
                renderProfileField(
                    'Account Status',
                    String(status).replace(/\b\w/g, (letter) => letter.toUpperCase())
                ),
                renderProfileField(
                    'Member Since',
                    formatProfileDate(currentUser?.created_at)
                ),
                renderProfileField(
                    'Last Sign In',
                    formatProfileDateTime(currentUser?.last_sign_in_at)
                )
            )
        )
    );
}

async function loadCurrentProfile() {
    if (!currentUserId) return;

    const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, email, role, status')
        .eq('id', currentUserId)
        .maybeSingle();

    if (error) {
        console.error('Failed to load admin profile:', error);
        currentProfile = null;
        return;
    }

    currentProfile = data || null;
}

// ----------------------------------------
// GENERIC MODAL
// ----------------------------------------

function appModal({
    title = 'Confirm',
    message = '',
    detail = '',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    showCancel = true,
    danger = false,
    requireText = null,
    inputLabel = '',
} = {}) {
    return new Promise((resolve) => {
        const previousFocus = document.activeElement;

        const overlay = h('div', {
            class: 'app-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'app-modal-title',
        });

        let input = null;

        const confirmBtn = h(
            'button',
            {
                type: 'button',
                class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
            },
            confirmText
        );

        const cancelBtn = showCancel
            ? h(
                'button',
                { type: 'button', class: 'btn btn-secondary' },
                cancelText
            )
            : null;

        if (requireText !== null) {
            confirmBtn.disabled = true;

            input = h('input', {
                type: 'text',
                class: 'form-control',
                autocomplete: 'off',
                spellcheck: 'false',
                'aria-label': inputLabel || 'Confirmation',
                oninput: () => {
                    confirmBtn.disabled =
                        input.value.trim() !== String(requireText);
                },
            });
        }

        const card = h(
            'div',
            { class: `app-modal-card ${danger ? 'is-danger' : ''}` },
            h('h3', { id: 'app-modal-title' }, title),
            message ? h('p', { class: 'app-modal-message' }, message) : null,
            detail ? h('code', { class: 'app-modal-detail' }, detail) : null,
            input
                ? h(
                    'div',
                    { class: 'app-modal-field' },
                    inputLabel ? h('label', {}, inputLabel) : null,
                    input
                )
                : null,
            h(
                'div',
                { class: 'app-modal-actions' },
                cancelBtn,
                confirmBtn
            )
        );

        overlay.appendChild(card);

        const close = (result) => {
            document.removeEventListener('keydown', onKeydown, true);
            overlay.remove();
            previousFocus?.focus?.();
            resolve(result);
        };

        const onKeydown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close(false);
                return;
            }

            if (event.key === 'Enter' && !confirmBtn.disabled) {
                event.preventDefault();
                close(true);
                return;
            }

            if (event.key === 'Tab') {
                const focusable = [
                    ...card.querySelectorAll('button:not(:disabled), input'),
                ];

                if (focusable.length === 0) return;

                const first = focusable[0];
                const last = focusable[focusable.length - 1];

                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first.focus();
                }
            }
        };

        confirmBtn.addEventListener('click', () => close(true));
        cancelBtn?.addEventListener('click', () => close(false));

        overlay.addEventListener('mousedown', (event) => {
            if (event.target === overlay && showCancel) close(false);
        });

        document.addEventListener('keydown', onKeydown, true);
        document.body.appendChild(overlay);

        (input || cancelBtn || confirmBtn).focus();
    });
}

// ----------------------------------------
// SYSTEM BACKUP HELPERS
// ----------------------------------------

async function loadBackupHistory({ silent = false } = {}) {
    if (backupPollInFlight) return;

    backupPollInFlight = true;

    if (!silent) {
        backupLoading = true;
        backupLoadError = '';
        render();
    }

    try {
        const { data, error } = await supabase
            .from('system_backup_logs')
            .select(`
                id,
                backup_type,
                status,
                database_status,
                storage_status,
                workflow_run_url,
                workflow_run_id,
                artifact_name,
                database_file_name,
                storage_archive_name,
                database_size_bytes,
                storage_size_bytes,
                total_size_bytes,
                error_message,
                started_at,
                completed_at,
                created_at
            `)
            .order('created_at', { ascending: false })
            .limit(10);

        if (error) throw error;

        backupHistory = data || [];
        backupLoadError = '';

        if (
            !selectedRestoreBackupId
            || !backupHistory.some((backup) => backup.id === selectedRestoreBackupId)
        ) {
            const latestRestorable = backupHistory.find(isBackupRestorable);
            selectedRestoreBackupId = latestRestorable?.id || '';
        }
    } catch (error) {
        console.error('Failed to load backup history:', error);

        if (!silent) {
            backupLoadError = error.message || 'Failed to load backup history.';
        }
    } finally {
        backupPollInFlight = false;

        if (!silent) backupLoading = false;

        render();
        syncBackupPolling();
    }
}

function hasActiveBackup() {
    return backupHistory.some((backup) =>
        ['pending', 'running'].includes(String(backup.status || '').toLowerCase())
    );
}

function stopBackupPolling() {
    if (backupPollTimer) {
        clearInterval(backupPollTimer);
        backupPollTimer = null;
    }
}

function syncBackupPolling() {
    if (hasActiveBackup()) {
        if (backupPollTimer) return;

        backupPollTimer = setInterval(() => {
            loadBackupHistory({ silent: true });
        }, BACKUP_POLL_INTERVAL);

        return;
    }

    stopBackupPolling();
}

async function createSystemBackup() {
    if (backupCreating) return;

    backupCreating = true;
    render();

    try {
        const { data, error } = await supabase.functions.invoke(
            'admin-system-backup',
            { body: { backupType: 'manual' } }
        );

        if (error) {
            throw new Error(error.message || 'Could not start the backup workflow.');
        }

        if (!data?.success || !data?.backupId) {
            throw new Error(data?.error || 'The backup service returned an unexpected response.');
        }

        toast('Backup successfully queued.');
        await loadBackupHistory();
        syncBackupPolling();
    } catch (error) {
        console.error('Failed to create system backup:', error);
        toast(error.message || 'Failed to create system backup.');
    } finally {
        backupCreating = false;
        render();
    }
}

function showBackupDownloadModal() {
    hideBackupDownloadModal();

    const modal = document.createElement('div');
    modal.id = 'backup-download-modal';
    modal.className = 'backup-download-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'backup-download-modal-title');

    const card = document.createElement('div');
    card.className = 'backup-download-modal-card';

    const spinner = document.createElement('div');
    spinner.className = 'backup-download-spinner';
    spinner.setAttribute('aria-hidden', 'true');

    const title = document.createElement('h3');
    title.id = 'backup-download-modal-title';
    title.textContent = 'Preparing Backup Download';

    const message = document.createElement('p');
    message.textContent =
        'Please wait while Tanikala retrieves and verifies your backup ZIP file. Do not close this page.';

    card.append(spinner, title, message);
    modal.appendChild(card);
    document.body.appendChild(modal);
}

function hideBackupDownloadModal() {
    document.getElementById('backup-download-modal')?.remove();
}

async function downloadSystemBackup(backup) {
    if (backupDownloadingId) return;

    if (
        String(backup.status || '').toLowerCase() !== 'completed'
        || !backup.workflow_run_id
        || !backup.artifact_name
    ) {
        toast('This backup is not available for download.');
        return;
    }

    backupDownloadingId = backup.id;
    render();
    showBackupDownloadModal();

    try {
        const { data: sessionData, error: sessionError } =
            await supabase.auth.getSession();

        if (sessionError) throw sessionError;

        const accessToken = sessionData?.session?.access_token;

        if (!accessToken) {
            throw new Error('Your session has expired. Please sign in again.');
        }

        const response = await fetch(
            `${supabase.supabaseUrl}/functions/v1/admin-system-backup`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${accessToken}`,
                    'apikey': supabase.supabaseKey,
                },
                body: JSON.stringify({
                    action: 'download',
                    backupId: backup.id,
                }),
            }
        );

        if (!response.ok) {
            const responseText = await response.text();
            let errorMessage = `Download failed (${response.status}).`;

            try {
                const errorData = JSON.parse(responseText);
                errorMessage = errorData.error || errorData.message || errorMessage;
            } catch {
                if (responseText) errorMessage = responseText.slice(0, 500);
            }

            throw new Error(errorMessage);
        }

        const blob = await response.blob();

        if (!blob || blob.size === 0) {
            throw new Error('The downloaded backup file is empty.');
        }

        const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());

        if (
            signature.length < 4
            || signature[0] !== 0x50
            || signature[1] !== 0x4B
        ) {
            throw new Error(
                'The server response is not a valid ZIP archive. Check the Edge Function download response.'
            );
        }

        const filename = `tanikala-system-backup-${backup.id}.zip`;
        const downloadBlob = new Blob([blob], { type: 'application/zip' });
        const downloadUrl = URL.createObjectURL(downloadBlob);

        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = filename;

        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);

        toast('Backup download started.');
    } catch (error) {
        console.error('Backup download failed:', error);
        toast(error.message || 'Failed to download system backup.');
    } finally {
        hideBackupDownloadModal();
        backupDownloadingId = null;
        render();
    }
}

function renderBackupHistoryItem(backup) {
    const statusClass = getBackupStatusClass(backup.status);
    const isActive = ['pending', 'running'].includes(
        String(backup.status || '').toLowerCase()
    );

    const isCompleted = String(backup.status || '').toLowerCase() === 'completed';
    const isDownloading = backupDownloadingId === backup.id;

    const details = h(
        'div',
        { class: 'backup-history-details' },
        h(
            'div',
            {},
            h('strong', {}, formatBackupStatus(backup.status)),
            h('small', {}, `${String(backup.backup_type || 'manual').toUpperCase()} backup`)
        ),
        h(
            'div',
            {},
            h('strong', {}, formatBackupDate(backup.created_at)),
            h(
                'small',
                {},
                `Database: ${formatBackupStatus(backup.database_status)} · Storage: ${formatBackupStatus(backup.storage_status)}`
            )
        ),
        h(
            'div',
            {},
            h('strong', {}, formatBackupSize(backup.total_size_bytes)),
            h('small', {}, 'Total backup size')
        )
    );

    const links = [];

    if (isCompleted && backup.workflow_run_id && backup.artifact_name) {
        links.push(
            h(
                'button',
                {
                    type: 'button',
                    class: 'btn btn-primary backup-download-button',
                    disabled: Boolean(backupDownloadingId),
                    onclick: () => downloadSystemBackup(backup),
                },
                isDownloading ? 'Preparing Download...' : 'Download Backup'
            )
        );
    }

    if (backup.workflow_run_url) {
        links.push(
            h(
                'a',
                {
                    href: backup.workflow_run_url,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    class: 'backup-history-link',
                },
                'View GitHub Actions run'
            )
        );
    }

    if (backup.error_message) {
        links.push(
            h('small', { class: 'backup-history-error' }, backup.error_message)
        );
    }

    return h(
        'div',
        { class: 'backup-history-item' },
        h(
            'div',
            { class: 'backup-history-heading' },
            h('strong', {}, `Backup ${String(backup.id).slice(0, 8)}`),
            h(
                'span',
                { class: `backup-status ${statusClass}` },
                formatBackupStatus(backup.status)
            )
        ),
        isActive
            ? h(
                'div',
                { class: 'backup-progress-indicator' },
                h('span', { class: 'backup-spinner' }),
                h('span', {}, 'Backup is in progress. Status updates automatically.')
            )
            : null,
        details,
        h(
            'div',
            { class: 'backup-history-components' },
            h('span', {}, `Database: ${formatBackupSize(backup.database_size_bytes)}`),
            h('span', {}, `Storage: ${formatBackupSize(backup.storage_size_bytes)}`)
        ),
        ...links
    );
}

// ----------------------------------------
// AUTOMATIC BACKUP SCHEDULE
// ----------------------------------------

async function loadBackupSchedule() {
    if (backupScheduleLoading) return;

    backupScheduleLoading = true;
    backupScheduleLoaded = false;
    render();

    try {
        const { data, error } = await supabase
            .from('backup_schedule_settings')
            .select('id, enabled, backup_time, timezone')
            .eq('id', 1)
            .maybeSingle();

        if (error) throw error;
        if (!data) throw new Error('Backup schedule settings record was not found.');

        backupSchedule = {
            enabled: Boolean(data.enabled),
            backup_time: String(data.backup_time || '02:00:00').slice(0, 5),
            timezone: data.timezone || 'Asia/Manila',
        };

        backupScheduleLoaded = true;
    } catch (error) {
        console.error('Failed to load backup schedule:', error);
        toast(error.message || 'Failed to load automatic backup schedule.');
    } finally {
        backupScheduleLoading = false;
        render();
    }
}

function updateBackupSchedule(field, value) {
    if (backupScheduleSaving || backupScheduleLoading) return;

    backupSchedule = {
        ...backupSchedule,
        [field]: value,
    };

    render();

    const control = $(`[data-backup-schedule="${field}"]`);
    if (control) control.focus();
}

async function saveBackupSchedule() {
    if (
        backupScheduleSaving
        || backupScheduleLoading
        || !backupScheduleLoaded
    ) return;

    const time = String(backupSchedule.backup_time || '').trim();
    const timezone = String(backupSchedule.timezone || '').trim();

    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
        toast('Please enter a valid backup time.');
        return;
    }

    if (!timezone) {
        toast('Please enter a valid timezone.');
        return;
    }

    backupScheduleSaving = true;
    render();

    try {
        const { data, error } = await supabase
            .from('backup_schedule_settings')
            .update({
                enabled: Boolean(backupSchedule.enabled),
                backup_time: `${time}:00`,
                timezone,
                updated_by: currentUserId,
                updated_at: new Date().toISOString(),
            })
            .eq('id', 1)
            .select('id, enabled, backup_time, timezone')
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            throw new Error(
                'Schedule was not saved. Check the admin update permission for backup_schedule_settings.'
            );
        }

        backupSchedule = {
            enabled: Boolean(data.enabled),
            backup_time: String(data.backup_time || '02:00:00').slice(0, 5),
            timezone: data.timezone || 'Asia/Manila',
        };

        toast('Automatic backup schedule saved successfully.');
    } catch (error) {
        console.error('Failed to save backup schedule:', error);
        toast(error.message || 'Failed to save automatic backup schedule.');
    } finally {
        backupScheduleSaving = false;
        render();
    }
}

// ----------------------------------------
// SYSTEM RECOVERY
// ----------------------------------------

function stopRestorePolling() {
    if (restorePollTimer) {
        clearInterval(restorePollTimer);
        restorePollTimer = null;
    }
}

function syncRestorePolling() {
    if (hasActiveRestore()) {
        if (restorePollTimer) return;

        restorePollTimer = setInterval(() => {
            loadRestoreHistory({ silent: true });
        }, RESTORE_POLL_INTERVAL);

        return;
    }

    stopRestorePolling();
}

async function loadRestoreHistory({ silent = false } = {}) {
    if (restorePollInFlight) return;

    restorePollInFlight = true;

    if (!silent) {
        restoreLoading = true;
        restoreLoadError = '';
        render();
    }

    try {
        const { data, error } = await supabase
            .from('system_restore_logs')
            .select(`
                id,
                backup_id,
                requested_by,
                status,
                database_status,
                storage_status,
                workflow_run_id,
                workflow_run_url,
                error_message,
                details,
                started_at,
                completed_at,
                created_at,
                updated_at
            `)
            .order('created_at', { ascending: false })
            .limit(10);

        if (error) throw error;

        restoreHistory = data || [];
        restoreLoadError = '';
    } catch (error) {
        console.error('Failed to load restore history:', error);

        if (!silent) {
            restoreLoadError = error.message || 'Failed to load recovery history.';
        }
    } finally {
        restorePollInFlight = false;

        if (!silent) restoreLoading = false;

        render();
        syncRestorePolling();
    }
}

async function startSystemRestore() {
    if (restoreCreating || hasActiveRestore()) return;

    const backup = getSelectedRestoreBackup();

    if (!isBackupRestorable(backup)) {
        toast(
            'Select a completed backup with a completed database backup and available GitHub artifact.'
        );
        return;
    }

    const idConfirmed = await appModal({
        title: 'Confirm Production Recovery',
        message:
            'WARNING: This operation will restore the production database and overwrite current public database records. Records created after this backup may be lost.',
        detail: backup.id,
        inputLabel: 'To continue, type the complete Backup ID exactly',
        requireText: backup.id,
        confirmText: 'Continue',
        danger: true,
    });

    if (!idConfirmed) return;

    const finalConfirmed = await appModal({
        title: 'Final Confirmation',
        message: 'Start production database recovery using this backup?',
        confirmText: 'Start Recovery',
        danger: true,
    });

    if (!finalConfirmed) return;

    restoreCreating = true;
    restoreConfirming = true;
    render();

    try {
        const { data, error } = await supabase.functions.invoke(
            'admin-system-restore',
            {
                body: {
                    backupId: backup.id,
                    confirmation: backup.id,
                },
            }
        );

        if (error) {
            throw new Error(
                data?.error || error.message || 'Could not start the recovery workflow.'
            );
        }

        if (!data?.success || !data?.restoreId) {
            throw new Error(
                data?.error || 'The recovery service returned an unexpected response.'
            );
        }

        toast('Production recovery successfully queued.');
        await loadRestoreHistory();
        syncRestorePolling();
    } catch (error) {
        console.error('Failed to start system recovery:', error);
        toast(error.message || 'Failed to start production database recovery.');
        await loadRestoreHistory({ silent: true });
    } finally {
        restoreCreating = false;
        restoreConfirming = false;
        render();
    }
}

function renderRestoreHistoryItem(restore) {
    const statusClass = getBackupStatusClass(restore.status);
    const active = isRestoreActive(restore);

    const backup = backupHistory.find(
        (item) => item.id === restore.backup_id
    );

    const elements = [
        h(
            'div',
            { class: 'backup-history-heading' },
            h('strong', {}, `Recovery ${String(restore.id).slice(0, 8)}`),
            h(
                'span',
                { class: `backup-status ${statusClass}` },
                formatBackupStatus(restore.status)
            )
        ),
        h(
            'div',
            { class: 'backup-history-details' },
            h(
                'div',
                {},
                h('strong', {}, 'Backup ID'),
                h(
                    'small',
                    {},
                    backup ? String(backup.id).slice(0, 8) : String(restore.backup_id || 'Not available')
                )
            ),
            h(
                'div',
                {},
                h('strong', {}, formatBackupDate(restore.created_at)),
                h('small', {}, 'Recovery requested')
            ),
            h(
                'div',
                {},
                h('strong', {}, formatBackupStatus(restore.database_status)),
                h('small', {}, 'Database recovery')
            )
        ),
        h(
            'div',
            { class: 'backup-history-components' },
            h('span', {}, `Database: ${formatBackupStatus(restore.database_status)}`),
            h('span', {}, `Storage: ${formatBackupStatus(restore.storage_status)}`)
        ),
    ];

    if (active) {
        elements.push(
            h(
                'div',
                { class: 'backup-progress-indicator' },
                h('span', { class: 'backup-spinner' }),
                h('span', {}, 'Recovery is in progress. Status updates automatically.')
            )
        );
    }

    if (restore.workflow_run_url) {
        elements.push(
            h(
                'a',
                {
                    href: restore.workflow_run_url,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    class: 'backup-history-link',
                },
                'View recovery GitHub Actions run'
            )
        );
    }

    if (restore.error_message) {
        elements.push(
            h('small', { class: 'backup-history-error' }, restore.error_message)
        );
    }

    return h('div', { class: 'backup-history-item' }, ...elements);
}

function renderSystemRecovery() {
    const selectedBackup = getSelectedRestoreBackup();
    const activeRestore = hasActiveRestore();
    const restorableBackups = backupHistory.filter(isBackupRestorable);

    const backupOptions = [
        ['', 'Select a completed backup'],
        ...restorableBackups.map((backup) => [
            backup.id,
            `${formatBackupDate(backup.created_at)} — ${String(backup.backup_type || 'manual').toUpperCase()} — ${formatBackupSize(backup.database_size_bytes)}`,
        ]),
    ];

    const backupSelect = select(
        backupOptions,
        selectedRestoreBackupId,
        (value) => {
            if (restoreCreating || activeRestore) return;
            selectedRestoreBackupId = value;
            render();
        },
        'Select backup'
    );

    backupSelect.className = 'form-control';
    backupSelect.disabled =
        restoreLoading
        || restoreCreating
        || activeRestore
        || restorableBackups.length === 0;

    const selectedBackupDetails = selectedBackup
        ? h(
            'div',
            { class: 'backup-overview' },
            h(
                'div',
                { class: 'backup-overview-card' },
                h('span', {}, 'Selected Backup'),
                h('strong', {}, formatBackupDate(selectedBackup.created_at)),
                h('small', {}, `ID: ${selectedBackup.id}`)
            ),
            h(
                'div',
                { class: 'backup-overview-card' },
                h('span', {}, 'Database Status'),
                h('strong', {}, formatBackupStatus(selectedBackup.database_status)),
                h('small', {}, `Database size: ${formatBackupSize(selectedBackup.database_size_bytes)}`)
            ),
            h(
                'div',
                { class: 'backup-overview-card' },
                h('span', {}, 'Backup Type'),
                h('strong', {}, String(selectedBackup.backup_type || 'manual').toUpperCase()),
                h('small', {}, `Backup status: ${formatBackupStatus(selectedBackup.status)}`)
            )
        )
        : h(
            'p',
            { class: 'backup-history-empty' },
            'Select a completed database backup to prepare recovery.'
        );

    const historyContent = restoreLoading
        ? h('div', { class: 'backup-history-empty' }, 'Loading recovery history...')
        : restoreLoadError
            ? h('div', { class: 'backup-history-empty' }, restoreLoadError)
            : restoreHistory.length > 0
                ? h(
                    'div',
                    { class: 'backup-history-list' },
                    ...restoreHistory.map(renderRestoreHistoryItem)
                )
                : h(
                    'div',
                    { class: 'backup-history-empty' },
                    'No recovery operations have been recorded.'
                );

    return h(
        'div',
        { class: 'backup-panel backup-recovery-panel' },
        h('h3', {}, 'System Recovery'),
        h(
            'p',
            {},
            'Restore the production database using a previously completed database backup.'
        ),
        h(
            'div',
            { class: 'backup-warning' },
            'WARNING: Production recovery overwrites existing public database records with the selected backup. Records created after that backup may be lost. Only proceed after verifying the selected backup.'
        ),
        h(
            'div',
            { class: 'backup-schedule-field' },
            h('label', {}, 'Select Backup'),
            backupSelect
        ),
        selectedBackupDetails,
        activeRestore
            ? h(
                'div',
                { class: 'backup-active-notice' },
                h('span', { class: 'backup-spinner' }),
                h(
                    'div',
                    {},
                    h('strong', {}, 'A recovery operation is active'),
                    h(
                        'small',
                        {},
                        'Another production recovery cannot be started while the current operation is pending or running.'
                    )
                )
            )
            : null,
        h(
            'button',
            {
                type: 'button',
                class: 'btn btn-danger',
                disabled:
                    restoreLoading
                    || restoreCreating
                    || activeRestore
                    || !isBackupRestorable(selectedBackup),
                onclick: startSystemRestore,
            },
            restoreCreating
                ? 'Starting Recovery...'
                : activeRestore
                    ? 'Recovery in Progress...'
                    : 'Restore Selected Backup'
        ),
        h(
            'small',
            { class: 'backup-note' },
            'You must enter the complete Backup ID and confirm the operation before the production recovery workflow can start.'
        ),
        h(
            'div',
            { class: 'backup-history-header' },
            h(
                'div',
                {},
                h('h3', {}, 'Recovery History'),
                h(
                    'p',
                    {},
                    'Monitor previous and ongoing production recovery operations.'
                )
            ),
            h(
                'button',
                {
                    type: 'button',
                    class: 'btn btn-secondary',
                    disabled: restoreLoading,
                    onclick: loadRestoreHistory,
                },
                restoreLoading ? 'Refreshing...' : 'Refresh'
            )
        ),
        historyContent
    );
}

// ----------------------------------------
// PERMISSION RENDERING
// ----------------------------------------

function renderPermissionCard(permission) {
    const key = permission.permission_key;
    const allowed = getPermissionState(key);
    const source = getPermissionSource(key);

    const toggle = h(
        'button',
        {
            type: 'button',
            class: `permission-toggle ${allowed ? 'is-allowed' : 'is-denied'}`,
            role: 'switch',
            'aria-checked': String(allowed),
            'aria-label': `${permission.module_name}: ${permissionLabel(permission)}`,
            disabled: loading || saving,
            onclick: () => setPermissionState(key, !allowed),
        },
        h(
            'span',
            { class: 'permission-toggle-track' },
            h('span', { class: 'permission-toggle-thumb' })
        )
    );

    return h(
        'div',
        { class: 'permission-item' },
        h(
            'div',
            { class: 'permission-item-info' },
            h('strong', {}, permissionLabel(permission)),
            h('small', {}, key),
            h('small', { class: 'permission-source' }, source)
        ),
        h(
            'div',
            { class: 'permission-item-control' },
            h(
                'span',
                { class: `permission-state ${allowed ? 'allowed' : 'denied'}` },
                allowed ? 'Allowed' : 'Denied'
            ),
            toggle
        )
    );
}

function renderModule(moduleName, modulePermissions) {
    const allowedCount = modulePermissions.filter(
        (item) => getPermissionState(item.permission_key)
    ).length;

    return h(
        'section',
        { class: 'permission-module' },
        h(
            'div',
            { class: 'permission-module-head' },
            h('h3', {}, moduleName),
            h('span', { class: 'permission-module-count' }, `${allowedCount}/${modulePermissions.length} allowed`)
        ),
        h(
            'div',
            { class: 'permission-list' },
            modulePermissions.map(renderPermissionCard)
        )
    );
}

function render() {
    if (!root) return;

    const visible = getVisibleCatalog();

    const grouped = visible.reduce((groups, permission) => {
        const moduleName = permission.module_name || 'Other';
        (groups[moduleName] ||= []).push(permission);
        return groups;
    }, {});

    const roleSelect = select(
        ROLES.map((role) => [role.key, role.label]),
        selectedRole,
        (value) => {
            if (saving || value === selectedRole) return;
            changeRole(value);
        },
        'Select role'
    );

    roleSelect.className = 'form-control permission-role-select';
    roleSelect.disabled = loading || saving || accountsLoading;

    const accountOptions = [
        ['', 'Select user/staff'],
        ...accounts.map((account) => [
            account.user_id,
            `${account.full_name} — ${account.email}`,
        ]),
    ];

    const accountSelect = select(
        accountOptions,
        selectedUserId,
        (value) => {
            if (saving || value === selectedUserId) return;
            changeAccount(value);
        },
        'Select user/staff'
    );

    accountSelect.className = 'form-control permission-user-select';
    accountSelect.disabled = loading || saving || accountsLoading || accounts.length === 0;

    const search = h('input', {
        type: 'search',
        class: 'form-control permission-search',
        placeholder: 'Search modules or permissions...',
        value: searchTerm,
        disabled: loading || saving || !selectedUserId,
        oninput: (event) => {
            searchTerm = event.target.value;
            const cursorPosition = event.target.selectionStart;

            render();

            const box = $('.permission-search');
            if (box) {
                box.focus();
                box.setSelectionRange(cursorPosition, cursorPosition);
            }
        },
        'aria-label': 'Search permissions',
    });

    const allowedCount = visible.filter(
        (item) => getPermissionState(item.permission_key)
    ).length;

    const summary = h(
        'div',
        { class: 'permission-summary' },
        h(
            'div',
            {},
            h('strong', {}, allowedCount),
            h('span', {}, 'Allowed')
        ),
        h(
            'div',
            {},
            h('strong', {}, visible.length - allowedCount),
            h('span', {}, 'Denied')
        ),
        h(
            'div',
            {},
            h('strong', {}, visible.length),
            h('span', {}, 'Total Permissions')
        )
    );

    const selectedAccount = getSelectedAccount();

    const saveButton = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-primary',
            disabled:
                saving
                || loading
                || accountsLoading
                || !selectedUserId
                || !hasUnsavedChanges(),
            onclick: savePermissions,
        },
        saving ? 'Saving...' : 'Save Changes'
    );

    const content = h(
        'div',
        { class: 'role-permissions' },

        renderProfileSection(),

        h(
            'div',
            { class: 'permission-toolbar' },
            h(
                'div',
                { class: 'permission-role-field' },
                h('label', {}, 'Select Role'),
                roleSelect
            ),
            h(
                'div',
                { class: 'permission-user-field' },
                h('label', {}, 'Select User/Staff'),
                accountSelect
            ),
            h(
                'div',
                { class: 'permission-search-field' },
                h('label', {}, 'Find Permission'),
                search
            )
        ),

        selectedAccount
            ? h(
                'div',
                { class: 'permission-selected-account' },
                h('strong', {}, selectedAccount.full_name),
                h('span', {}, selectedAccount.email)
            )
            : null,

        accountsLoading
            ? h('p', { class: 'empty' }, 'Loading users/staff...')
            : null,

        !accountsLoading && accounts.length === 0
            ? h('p', { class: 'empty' }, 'No active accounts found for this role.')
            : null,

        selectedUserId ? summary : null,

        selectedUserId
            ? h(
                'div',
                { class: 'permission-notice' },
                'Changes apply only to the selected account. Individual overrides take priority over role defaults. Permissions without an individual override follow the role default.'
            )
            : h(
                'p',
                { class: 'empty' },
                'Select a role and user/staff account to display permissions.'
            ),

        loading
            ? h('p', { class: 'empty' }, 'Loading permissions...')
            : selectedUserId
                ? h(
                    'div',
                    { class: 'permission-modules' },
                    ...Object.entries(grouped)
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([name, items]) =>
                            renderModule(
                                name,
                                [...items].sort((a, b) =>
                                    String(a.action_name || '').localeCompare(
                                        String(b.action_name || '')
                                    )
                                )
                            )
                        )
                )
                : null,

        !loading && selectedUserId && visible.length === 0
            ? h('p', { class: 'empty' }, 'No permissions configured for this role.')
            : null,

        h(
            'div',
            { class: 'permission-footer' },
            h(
                'span',
                {},
                selectedAccount
                    ? `Editing: ${selectedAccount.full_name}`
                    : `Role: ${getRoleLabel()}`
            ),
            saveButton
        ),

        renderBackupSection()
    );

    root.replaceChildren(
        pageHead(
            'Individual Permissions',
            'Manage module and action access for specific users and staff accounts.'
        ),
        content
    );

    // Re-apply the current signed image whenever the profile section is re-rendered.
    const profileAvatar = $('.admin-profile-avatar');
    if (profileAvatar) {
        setProfileAvatar(profileAvatar, getProfileName(), adminProfileImageUrl);
    }
}

// ----------------------------------------
// ROLE AND ACCOUNT MANAGEMENT
// ----------------------------------------

async function changeRole(roleKey) {
    selectedRole = roleKey;
    selectedUserId = '';

    accounts = [];
    roleDefaults = [];
    overrides = [];
    draftOverrides.clear();

    searchTerm = '';
    loading = false;

    render();
    await loadAccounts();
}

async function changeAccount(userId) {
    selectedUserId = userId;

    roleDefaults = [];
    overrides = [];
    draftOverrides.clear();
    searchTerm = '';

    if (!userId) {
        loading = false;
        render();
        return;
    }

    await loadSelectedPermissions();
}

async function loadAccounts() {
    const requestId = ++accountRequestId;
    const role = getSelectedRole();

    if (!role) return;

    accountsLoading = true;
    accounts = [];
    selectedUserId = '';
    render();

    try {
        let result;

        if (role.source === 'staff') {
            const { data: roleData, error: roleError } = await supabase
                .from('staff_roles')
                .select('role_id, role_name');

            if (roleError) throw roleError;

            const staffRole = (roleData || []).find(
                (item) => normalizeRole(item.role_name) === role.key
            );

            if (!staffRole) {
                throw new Error(`Staff role not found: ${role.label}`);
            }

            result = await supabase
                .from('staff_accounts')
                .select('staff_id, user_id, full_name, email, status_id')
                .eq('role_id', staffRole.role_id)
                .eq('status_id', 1)
                .not('user_id', 'is', null)
                .order('full_name');
        } else {
            const profileRole = PROFILE_ROLE_VALUES[role.key];

            if (!profileRole) {
                throw new Error(`Profile role mapping not found: ${role.label}`);
            }

            result = await supabase
                .from('profiles')
                .select('id, full_name, email, role, status')
                .eq('role', profileRole)
                .is('deleted_at', null)
                .in('status', ['active', 'approved'])
                .order('full_name');
        }

        if (result.error) throw result.error;
        if (requestId !== accountRequestId) return;

        accounts = (result.data || [])
            .map((item) => ({
                user_id: item.user_id || item.id,
                full_name: item.full_name,
                email: item.email,
            }))
            .filter((item) => item.user_id);
    } catch (error) {
        if (requestId !== accountRequestId) return;

        console.error('Failed to load accounts:', error);
        toast(error.message || 'Failed to load users/staff.');
    } finally {
        if (requestId === accountRequestId) {
            accountsLoading = false;
            render();
        }
    }
}

async function loadSelectedPermissions() {
    if (!selectedUserId) return;

    const requestId = ++loadRequestId;
    const userId = selectedUserId;
    const roleKey = selectedRole;

    loading = true;
    roleDefaults = [];
    overrides = [];
    draftOverrides.clear();

    render();

    try {
        const [defaultsResult, overridesResult] = await Promise.all([
            supabase
                .from('role_permissions')
                .select('permission_key, is_allowed')
                .eq('role_key', roleKey),

            supabase
                .from('user_permissions')
                .select('user_id, permission_key, is_allowed')
                .eq('user_id', userId),
        ]);

        if (defaultsResult.error) throw defaultsResult.error;
        if (overridesResult.error) throw overridesResult.error;

        if (
            requestId !== loadRequestId
            || userId !== selectedUserId
            || roleKey !== selectedRole
        ) return;

        roleDefaults = (defaultsResult.data || []).map((item) => ({
            ...item,
            is_allowed: Boolean(item.is_allowed),
        }));

        overrides = (overridesResult.data || []).map((item) => ({
            ...item,
            is_allowed: Boolean(item.is_allowed),
        }));
    } catch (error) {
        if (requestId !== loadRequestId) return;

        console.error('Failed to load individual permissions:', error);
        toast(error.message || 'Failed to load individual permissions.');
    } finally {
        if (requestId === loadRequestId) {
            loading = false;
            render();
        }
    }
}

async function savePermissions() {
    if (
        saving
        || loading
        || !selectedUserId
        || !hasUnsavedChanges()
    ) return;

    const userId = selectedUserId;
    const roleKey = selectedRole;
    const changes = [...draftOverrides.entries()];

    saving = true;
    render();

    try {
        const rowsToUpsert = changes
            .filter(([, value]) => value !== null)
            .map(([permissionKey, allowed]) => ({
                user_id: userId,
                permission_key: permissionKey,
                is_allowed: allowed,
                updated_by: currentUserId,
                updated_at: new Date().toISOString(),
            }));

        const keysToDelete = changes
            .filter(([, value]) => value === null)
            .map(([permissionKey]) => permissionKey);

        if (rowsToUpsert.length > 0) {
            const { error } = await supabase
                .from('user_permissions')
                .upsert(rowsToUpsert, {
                    onConflict: 'user_id,permission_key',
                });

            if (error) throw error;
        }

        if (keysToDelete.length > 0) {
            const { error } = await supabase
                .from('user_permissions')
                .delete()
                .eq('user_id', userId)
                .in('permission_key', keysToDelete);

            if (error) throw error;
        }

        if (selectedUserId !== userId || selectedRole !== roleKey) return;

        toast('Individual permissions saved successfully.');
        await loadSelectedPermissions();
    } catch (error) {
        console.error('Failed to save individual permissions:', error);
        toast(error.message || 'Failed to save individual permissions.');
    } finally {
        saving = false;
        render();
    }
}

// ----------------------------------------
// SYSTEM BACKUP SECTION
// ----------------------------------------

function renderBackupSection() {
    const latestBackup = backupHistory[0] || null;

    const latestStatus = latestBackup
        ? formatBackupStatus(latestBackup.status)
        : backupLoading
            ? 'Loading...'
            : 'No backup yet';

    const latestDate = latestBackup
        ? formatBackupDate(latestBackup.created_at)
        : 'No backup records available';

    const statusClass = latestBackup
        ? getBackupStatusClass(latestBackup.status)
        : 'pending';

    const latestIsActive = latestBackup
        && ['pending', 'running'].includes(String(latestBackup.status || '').toLowerCase());

    const historyContent = backupLoading
        ? h('div', { class: 'backup-history-empty' }, 'Loading backup history...')
        : backupLoadError
            ? h('div', { class: 'backup-history-empty' }, backupLoadError)
            : backupHistory.length > 0
                ? h(
                    'div',
                    { class: 'backup-history-list' },
                    ...backupHistory.map(renderBackupHistoryItem)
                )
                : h(
                    'div',
                    { class: 'backup-history-empty' },
                    'No backup history available yet.'
                );

    const scheduleTimeInput = h('input', {
        type: 'time',
        class: 'form-control',
        value: backupSchedule.backup_time,
        disabled: backupScheduleLoading || backupScheduleSaving || !backupScheduleLoaded,
        'data-backup-schedule': 'backup_time',
        oninput: (event) => {
            backupSchedule.backup_time = event.target.value;
        },
    });

    const scheduleTimezoneInput = h('input', {
        type: 'text',
        class: 'form-control',
        value: backupSchedule.timezone,
        placeholder: 'Asia/Manila',
        disabled: backupScheduleLoading || backupScheduleSaving || !backupScheduleLoaded,
        'data-backup-schedule': 'timezone',
        oninput: (event) => {
            backupSchedule.timezone = event.target.value;
        },
    });

    const scheduleEnabledInput = h('input', {
        type: 'checkbox',
        checked: backupSchedule.enabled,
        disabled: backupScheduleLoading || backupScheduleSaving || !backupScheduleLoaded,
        'data-backup-schedule': 'enabled',
        onchange: (event) => {
            backupSchedule.enabled = event.target.checked;
            render();
        },
    });

    return h(
        'section',
        { class: 'system-backup' },
        h(
            'div',
            { class: 'system-backup-header' },
            h(
                'div',
                {},
                h('h2', {}, 'System Backup & Recovery'),
                h(
                    'p',
                    {},
                    'Manage system backups and recovery operations to protect Tanikala data.'
                )
            ),
            h('span', { class: `backup-status ${statusClass}` }, latestStatus)
        ),
        latestIsActive
            ? h(
                'div',
                { class: 'backup-active-notice' },
                h('span', { class: 'backup-spinner' }),
                h(
                    'div',
                    {},
                    h('strong', {}, 'System backup is in progress'),
                    h(
                        'small',
                        {},
                        'Backup status refreshes automatically. Please wait while the database and uploaded files are being backed up.'
                    )
                )
            )
            : null,
        h(
            'div',
            { class: 'backup-overview' },
            h(
                'div',
                { class: 'backup-overview-card' },
                h('span', {}, 'Latest Backup'),
                h('strong', {}, latestDate),
                h(
                    'small',
                    {},
                    latestBackup
                        ? `Backup ID: ${String(latestBackup.id).slice(0, 8)}`
                        : 'No completed backup information yet'
                )
            ),
            h(
                'div',
                { class: 'backup-overview-card' },
                h('span', {}, 'Backup Status'),
                h('strong', {}, latestStatus),
                h(
                    'small',
                    {},
                    latestBackup
                        ? `Database: ${formatBackupStatus(latestBackup.database_status)} · Storage: ${formatBackupStatus(latestBackup.storage_status)}`
                        : 'Backup service connected'
                )
            ),
            h(
                'div',
                { class: 'backup-overview-card' },
                h('span', {}, 'Latest Backup Size'),
                h(
                    'strong',
                    {},
                    latestBackup ? formatBackupSize(latestBackup.total_size_bytes) : 'Not available'
                ),
                h(
                    'small',
                    {},
                    latestBackup
                        ? `Database: ${formatBackupSize(latestBackup.database_size_bytes)} · Storage: ${formatBackupSize(latestBackup.storage_size_bytes)}`
                        : 'No backup size available'
                )
            )
        ),
        h(
            'div',
            { class: 'backup-panel' },
            h('h3', {}, 'Create System Backup'),
            h(
                'p',
                {},
                'Create a protected copy of Tanikala database records and uploaded files.'
            ),
            h(
                'button',
                {
                    type: 'button',
                    class: 'btn btn-primary',
                    disabled: backupCreating || backupLoading || latestIsActive,
                    onclick: createSystemBackup,
                },
                backupCreating
                    ? 'Starting Backup...'
                    : latestIsActive
                        ? 'Backup in Progress...'
                        : 'Create Backup'
            ),
            h(
                'small',
                { class: 'backup-note' },
                'The backup will run securely through the configured GitHub Actions workflow. You can monitor its progress in Backup History.'
            )
        ),
        h(
            'div',
            { class: 'backup-panel' },
            h('h3', {}, 'Automatic Backup Schedule'),
            h(
                'p',
                {},
                'Configure the daily automatic backup time. The scheduler checks this setting every minute.'
            ),
            backupScheduleLoading
                ? h('p', { class: 'backup-note' }, 'Loading automatic backup settings...')
                : null,
            h(
                'div',
                { class: 'backup-schedule-controls' },
                h(
                    'label',
                    { class: 'backup-schedule-toggle' },
                    scheduleEnabledInput,
                    'Enable automatic daily backup'
                ),
                h(
                    'div',
                    { class: 'backup-schedule-field' },
                    h('label', {}, 'Daily Backup Time'),
                    scheduleTimeInput
                ),
                h(
                    'div',
                    { class: 'backup-schedule-field' },
                    h('label', {}, 'Timezone'),
                    scheduleTimezoneInput
                ),
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'btn btn-primary',
                        disabled:
                            backupScheduleLoading
                            || backupScheduleSaving
                            || !backupScheduleLoaded,
                        onclick: saveBackupSchedule,
                    },
                    backupScheduleSaving ? 'Saving Schedule...' : 'Save Schedule'
                )
            ),
            h(
                'small',
                { class: 'backup-note' },
                'The automatic scheduler uses the saved time and timezone. Disabling this option stops future automatic backups without affecting manual backups.'
            )
        ),
        h(
            'div',
            { class: 'backup-panel' },
            h(
                'div',
                { class: 'backup-history-header' },
                h(
                    'div',
                    {},
                    h('h3', {}, 'Backup History'),
                    h(
                        'p',
                        {},
                        'Review previous backup operations and their status.'
                    )
                ),
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'btn btn-secondary',
                        disabled: backupLoading,
                        onclick: loadBackupHistory,
                    },
                    backupLoading ? 'Refreshing...' : 'Refresh'
                )
            ),
            historyContent
        ),
        renderSystemRecovery()
    );
}

// ----------------------------------------
// INITIALIZATION
// ----------------------------------------

async function init() {
    if (!root) return;

    loading = true;
    render();

    try {
        const { data: userData, error: userError } =
            await supabase.auth.getUser();

        if (userError) throw userError;

        currentUser = userData?.user || null;
        currentUserId = currentUser?.id || null;

        if (!currentUserId) {
            throw new Error('Unable to verify administrator account.');
        }

        const { data: admin, error: adminError } = await supabase
            .from('admin_users')
            .select('user_id')
            .eq('user_id', currentUserId)
            .maybeSingle();

        if (adminError) throw adminError;

        if (!admin) {
            root.replaceChildren(
                h(
                    'p',
                    { class: 'empty' },
                    'You are not authorized to manage individual permissions.'
                )
            );
            return;
        }

        await loadCurrentProfile();

        // Load the saved administrator avatar from Auth user_metadata.
        await loadAdminProfilePicture();

        const { data: catalogData, error: catalogError } = await supabase
            .from('permission_catalog')
            .select('permission_key, module_name, action_name, description')
            .order('module_name')
            .order('action_name');

        if (catalogError) throw catalogError;

        catalog = catalogData || [];

        for (const [roleKey, permissionSet] of Object.entries(ROLE_PERMISSIONS)) {
            ROLE_PERMISSIONS[roleKey] = new Set(
                [...permissionSet].filter((key) =>
                    catalog.some((item) => item.permission_key === key)
                )
            );
        }

        loading = false;
        render();

        await Promise.all([
            loadAccounts(),
            loadBackupHistory(),
            loadBackupSchedule(),
            loadRestoreHistory(),
        ]);
    } catch (error) {
        console.error('Admin Settings initialization failed:', error);
        loading = false;

        root.replaceChildren(
            h(
                'p',
                { class: 'empty' },
                error.message || 'Failed to load Individual Permissions.'
            )
        );
    }
}

// ----------------------------------------
// VIEW ENTRY POINT
// ----------------------------------------

async function renderView(viewRoot) {
    stopBackupPolling();
    stopRestorePolling();

    root = viewRoot || document.getElementById('view');

    catalog = [];
    accounts = [];
    roleDefaults = [];
    overrides = [];
    draftOverrides = new Map();

    selectedRole = 'farm_manager';
    selectedUserId = '';
    currentUserId = null;

    currentUser = null;
    currentProfile = null;

    adminProfileImageUrl = null;
    adminProfileImagePath = '';
    profileModalOpen = false;
    profileUploading = false;

    loading = false;
    saving = false;
    accountsLoading = false;
    searchTerm = '';

    passwordChanging = false;

    backupHistory = [];
    backupLoading = false;
    backupCreating = false;
    backupDownloadingId = null;
    backupLoadError = '';
    backupPollInFlight = false;

    restoreHistory = [];
    restoreLoading = false;
    restoreLoadError = '';
    restoreCreating = false;
    restorePollInFlight = false;
    selectedRestoreBackupId = '';
    restoreConfirming = false;

    backupSchedule = {
        enabled: false,
        backup_time: '02:00:00',
        timezone: 'Asia/Manila',
    };

    backupScheduleLoading = false;
    backupScheduleSaving = false;
    backupScheduleLoaded = false;

    loadRequestId++;
    accountRequestId++;

    await init();
}

export { renderView as render };
