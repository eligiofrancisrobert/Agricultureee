
import { supabase } from '../connection.js';
import { h, toast } from '../admin/ui.js';

const MIN_PASSWORD_LENGTH = 15;
const OTP_LENGTH = 6;
const OTP_COOLDOWN = 60;
const FM_ROLE = 'farm_manager';

const PROFILE_BUCKET = 'change-profile';
const PROFILE_MAX_SIZE = 3 * 1024 * 1024;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;

const PROFILE_ALLOWED_TYPES = [
    'image/jpeg',
    'image/png',
    'image/webp'
];

let cooldownTimer = null;

const stopCooldownTimer = () => {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
};

/* ============================================================
   DATA
   ============================================================ */

async function loadAccount() {
    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error) throw error;

    if (!user) {
        throw new Error('No authenticated user found.');
    }

    return {
        id: user.id,
        email: user.email || '',
        createdAt: user.created_at || '',
        lastSignIn: user.last_sign_in_at || '',
        avatarPath: user.user_metadata?.avatar_path || ''
    };
}

/* ============================================================
   AUTH AUDIT LOG
   ============================================================ */

async function writeAuthAudit(action, userId, newData = {}) {
    if (!userId) return false;

    try {
        const { error } = await supabase.rpc('write_auth_audit', {
            p_action: action,
            p_target_user_id: userId,
            p_old_data: {},
            p_new_data: {
                role: FM_ROLE,
                ...newData
            }
        });

        if (error) {
            console.error('Farm Manager auth audit failed:', {
                action,
                error
            });

            return false;
        }

        return true;

    } catch (error) {
        console.error('Farm Manager auth audit exception:', {
            action,
            error
        });

        return false;
    }
}

/* ============================================================
   HELPERS
   ============================================================ */

const initials = name =>
    (name || 'FM')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map(part => part[0].toUpperCase())
        .join('');

const formatDay = value => {
    const date = new Date(value);

    return value && !Number.isNaN(date.getTime())
        ? date.toLocaleDateString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        })
        : '';
};

const formatDateTime = value => {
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

function passwordStrength(password) {
    const points = [
        password.length >= MIN_PASSWORD_LENGTH,
        password.length >= 20,
        /[a-z]/.test(password) && /[A-Z]/.test(password),
        /\d/.test(password),
        /[^A-Za-z0-9]/.test(password)
    ].filter(Boolean).length;

    if (points <= 1) {
        return {
            label: 'Weak',
            color: 'var(--error)',
            percent: 25
        };
    }

    if (points <= 3) {
        return {
            label: 'Fair',
            color: 'var(--warning)',
            percent: 55
        };
    }

    if (points === 4) {
        return {
            label: 'Good',
            color: 'var(--success)',
            percent: 80
        };
    }

    return {
        label: 'Strong',
        color: 'var(--success)',
        percent: 100
    };
}

const field = (label, value) =>
    h(
        'div',
        { class: 'fm-settings-field' },
        h('small', {}, label),
        h('b', {}, value || 'Not set')
    );

const panelHeader = (title, subtitle, extra = '') =>
    h(
        'div',
        { class: 'fm-settings-panel-header' },
        h(
            'div',
            {},
            h('h3', {}, title),
            h('p', {}, subtitle)
        ),
        extra
    );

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
    return `fm_avatar_${userId}_${path}`;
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
        try {
            const cached = sessionStorage.getItem(
                getProfileCacheKey(userId, path)
            );

            if (cached) {
                const parsed = JSON.parse(cached);

                if (
                    parsed?.url &&
                    parsed?.expiresAt > Date.now()
                ) {
                    return parsed.url;
                }

                clearProfileImageCache(userId, path);
            }
        } catch (error) {
            console.warn('Unable to read profile picture cache:', error);
        }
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

function renderAvatar(element, name, imageUrl) {
    if (!element) return;

    const fallback = initials(name);

    element.replaceChildren();

    if (!imageUrl) {
        element.textContent = fallback;
        return;
    }

    const image = document.createElement('img');

    image.src = imageUrl;
    image.alt = 'Profile picture';
    image.loading = 'eager';
    image.decoding = 'async';

    image.style.width = '100%';
    image.style.height = '100%';
    image.style.objectFit = 'cover';
    image.style.objectPosition = 'center 20%';
    image.style.borderRadius = 'inherit';
    image.style.display = 'block';

    image.addEventListener('error', () => {
        element.replaceChildren(
            document.createTextNode(fallback)
        );
    }, { once: true });

    element.appendChild(image);
}

async function refreshFarmManagerAvatar(path, name, userId) {
    const headerAvatar = document.getElementById('fmAvatar');

    if (!headerAvatar) return;

    try {
        const signedUrl = path
            ? await getProfileSignedUrl(path, userId)
            : null;

        renderAvatar(headerAvatar, name, signedUrl);

    } catch (error) {
        console.error(
            'Unable to refresh Farm Manager avatar:',
            error
        );

        renderAvatar(headerAvatar, name, null);
    }
}

/* ============================================================
   CHANGE PROFILE PICTURE MODAL
   ============================================================ */

function openProfilePictureModal({
    user,
    name,
    currentPath,
    onSaved
}) {
    if (!user?.id) {
        toast('Unable to identify your account.');
        return;
    }

    const existingModal = document.querySelector(
        '.fm-profile-modal'
    );

    if (existingModal) existingModal.remove();

    let selectedFile = null;
    let previewUrl = null;
    let saving = false;

    const fileInput = h('input', {
        type: 'file',
        accept: PROFILE_ALLOWED_TYPES.join(',')
    });

    fileInput.hidden = true;

    const preview = h(
        'div',
        { class: 'fm-profile-modal-preview' },
        initials(name)
    );

    const fileName = h(
        'p',
        { class: 'fm-profile-modal-file-name' },
        'No image selected'
    );

    const message = h(
        'p',
        {
            class: 'fm-profile-modal-message fm-settings-msg error',
            'aria-live': 'polite'
        }
    );

    message.hidden = true;

    const chooseButton = h(
        'button',
        {
            type: 'button',
            class: 'fm-button fm-button-secondary'
        },
        'Choose image'
    );

    const cancelButton = h(
        'button',
        {
            type: 'button',
            class: 'fm-button fm-button-secondary'
        },
        'Cancel'
    );

    const saveButton = h(
        'button',
        {
            type: 'button',
            class: 'fm-button',
            disabled: true
        },
        'Save picture'
    );

    const closeButton = h(
        'button',
        {
            type: 'button',
            class: 'fm-profile-modal-close',
            'aria-label': 'Close'
        },
        '×'
    );

    const modalContent = h(
        'div',
        {
            class: 'fm-profile-modal-content',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'fmProfileModalTitle'
        },

        h(
            'div',
            { class: 'fm-profile-modal-header' },
            h(
                'h3',
                { id: 'fmProfileModalTitle' },
                'Change profile picture'
            ),
            closeButton
        ),

        h(
            'p',
            { class: 'fm-profile-modal-description' },
            'Choose a JPG, PNG, or WEBP image (maximum 3 MB).'
        ),

        preview,
        fileName,
        fileInput,
        message,

        h(
            'div',
            { class: 'fm-profile-modal-actions' },
            chooseButton,
            cancelButton,
            saveButton
        )
    );

    const modal = h(
        'div',
        {
            class: 'fm-profile-modal'
        },
        modalContent
    );

    const clearPreview = () => {
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
            previewUrl = null;
        }
    };

    const showError = text => {
        message.textContent = text;
        message.hidden = false;
        message.classList.add('error');
    };

    const clearError = () => {
        message.textContent = '';
        message.hidden = true;
    };

    const closeModal = () => {
        if (saving) return;

        clearPreview();
        document.removeEventListener('keydown', handleEscape);
        modal.remove();
    };

    const handleEscape = event => {
        if (event.key === 'Escape' && modal.isConnected) {
            closeModal();
        }
    };

    chooseButton.addEventListener('click', () => {
        if (!saving) fileInput.click();
    });

    fileInput.addEventListener('change', () => {
        clearError();

        const file = fileInput.files?.[0];

        if (!file) return;

        if (!PROFILE_ALLOWED_TYPES.includes(file.type)) {
            fileInput.value = '';
            selectedFile = null;
            saveButton.disabled = true;
            fileName.textContent = 'No image selected';

            showError(
                'Please choose a JPG, PNG, or WEBP image.'
            );

            return;
        }

        if (file.size > PROFILE_MAX_SIZE) {
            fileInput.value = '';
            selectedFile = null;
            saveButton.disabled = true;
            fileName.textContent = 'No image selected';

            showError('Image must not exceed 3 MB.');

            return;
        }

        clearPreview();

        selectedFile = file;
        previewUrl = URL.createObjectURL(file);

        const image = document.createElement('img');

        image.src = previewUrl;
        image.alt = 'New profile picture preview';
        image.style.width = '100%';
        image.style.height = '100%';
        image.style.borderRadius = 'inherit';
        image.style.objectFit = 'cover';
        image.style.objectPosition = 'center';

        preview.replaceChildren(image);

        fileName.textContent = file.name;
        saveButton.disabled = false;
    });

    cancelButton.addEventListener('click', closeModal);
    closeButton.addEventListener('click', closeModal);

    modal.addEventListener('click', event => {
        if (event.target === modal) {
            closeModal();
        }
    });

    document.addEventListener('keydown', handleEscape);

    saveButton.addEventListener('click', async () => {
        if (saving) return;

        clearError();

        if (!selectedFile) {
            showError('Please choose an image first.');
            return;
        }

        const extension = getProfileExtension(selectedFile);

        if (!extension) {
            showError('Unsupported image format.');
            return;
        }

        saving = true;

        chooseButton.disabled = true;
        cancelButton.disabled = true;
        closeButton.disabled = true;
        saveButton.disabled = true;
        saveButton.textContent = 'Uploading...';

        message.hidden = false;
        message.textContent = 'Uploading your profile picture...';

        let uploadedPath = null;
        let metadataUpdated = false;

        try {
            const {
                data: currentUserResult,
                error: currentUserError
            } = await supabase.auth.getUser();

            if (currentUserError) throw currentUserError;

            const currentUser = currentUserResult?.user;

            if (!currentUser || currentUser.id !== user.id) {
                throw new Error(
                    'Authenticated account could not be verified.'
                );
            }

            const previousPath =
                currentUser.user_metadata?.avatar_path || currentPath || '';

            const filePath =
                `${user.id}/profile-${Date.now()}.${extension}`;

            const { error: uploadError } = await supabase.storage
                .from(PROFILE_BUCKET)
                .upload(filePath, selectedFile, {
                    cacheControl: '3600',
                    contentType: selectedFile.type,
                    upsert: false
                });

            if (uploadError) throw uploadError;

            uploadedPath = filePath;

            const updatedMetadata = {
                ...(currentUser.user_metadata || {}),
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

            const signedUrl = await getProfileSignedUrl(
                filePath,
                user.id
            );

            onSaved?.({
                path: filePath,
                signedUrl
            });

            renderAvatar(
                document.getElementById('fmAvatar'),
                name,
                signedUrl
            );

            if (
                typeof window.refreshFarmManagerAvatar === 'function'
            ) {
                await window.refreshFarmManagerAvatar(
                    filePath,
                    name,
                    user.id
                );
            }

            if (previousPath && previousPath !== filePath) {
                clearProfileImageCache(user.id, previousPath);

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

            toast(
                signedUrl
                    ? 'Profile picture updated successfully.'
                    : 'Profile picture saved. Refresh the page if it does not appear.'
            );

            clearPreview();
            document.removeEventListener('keydown', handleEscape);
            modal.remove();

        } catch (error) {
            console.error('Profile picture update failed:', error);

            if (uploadedPath && !metadataUpdated) {
                const { error: cleanupError } = await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([uploadedPath]);

                if (cleanupError) {
                    console.warn(
                        'Unable to clean up failed profile upload:',
                        cleanupError
                    );
                }
            }

            showError(
                error?.message ||
                'Could not update your profile picture. Please try again.'
            );

            saving = false;

            chooseButton.disabled = false;
            cancelButton.disabled = false;
            closeButton.disabled = false;
            saveButton.disabled = !selectedFile;
            saveButton.textContent = 'Save picture';
        }
    });

    document.body.appendChild(modal);
    cancelButton.focus();
}

/* ============================================================
   PROFILE PANEL
   ============================================================ */

function profilePanel(staff, farm, account) {
    const name = staff?.full_name?.trim() || 'Farm Manager';
    const isActive = Number(staff?.status_id) === 1;

    let currentAvatarPath = account.avatarPath || '';
    let currentSignedUrl = null;

    const profileAvatar = h(
        'span',
        {
            class: 'fm-profile-avatar',
            role: 'button',
            tabindex: '0',
            title: 'Change profile picture',
            'aria-label': 'Change profile picture'
        },
        initials(name)
    );

    profileAvatar.style.cursor = 'pointer';

    const openChangePicture = () => {
        openProfilePictureModal({
            user: { id: account.id },
            name,
            currentPath: currentAvatarPath,

            onSaved: ({ path, signedUrl }) => {
                currentAvatarPath = path;
                currentSignedUrl = signedUrl;

                renderAvatar(
                    profileAvatar,
                    name,
                    signedUrl
                );

                renderAvatar(
                    document.getElementById('fmAvatar'),
                    name,
                    signedUrl
                );
            }
        });
    };

    profileAvatar.addEventListener(
        'click',
        openChangePicture
    );

    profileAvatar.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openChangePicture();
        }
    });

    const copyEmail = account.email
        ? h(
            'button',
            {
                class: 'fm-button fm-button-secondary',
                type: 'button',
                onclick: async () => {
                    try {
                        await navigator.clipboard.writeText(account.email);
                        toast('Email copied.');
                    } catch (error) {
                        console.error('Copy failed:', error);
                        toast('Could not copy the email.');
                    }
                }
            },
            'Copy email'
        )
        : '';

    if (currentAvatarPath) {
        getProfileSignedUrl(
            currentAvatarPath,
            account.id
        )
            .then(signedUrl => {
                if (!signedUrl) return;

                currentSignedUrl = signedUrl;

                renderAvatar(
                    profileAvatar,
                    name,
                    signedUrl
                );

                renderAvatar(
                    document.getElementById('fmAvatar'),
                    name,
                    signedUrl
                );
            })
            .catch(error => {
                console.error(
                    'Unable to load profile picture:',
                    error
                );
            });
    } else {
        renderAvatar(profileAvatar, name, null);
        renderAvatar(
            document.getElementById('fmAvatar'),
            name,
            null
        );
    }

    return h(
        'section',
        { class: 'fm-settings-panel' },

        panelHeader(
            'Profile',
            'Your account details',
            h('span', { class: 'fm-pill' }, 'Farm Manager')
        ),

        h(
            'div',
            { class: 'fm-profile-head' },

            profileAvatar,

            h(
                'div',
                { class: 'fm-profile-main' },
                h('b', {}, name),
                h('small', {}, account.email || 'No email on file'),
                h(
                    'small',
                    { class: 'muted' },
                    'Click your profile picture to change it.'
                )
            ),

            copyEmail
        ),

        h(
            'div',
            { class: 'fm-settings-fields' },

            field('Full name', name),
            field('Email', account.email),
            field('Role', 'Farm Manager'),
            field('Staff ID', staff?.staff_id),
            field('Account status', isActive ? 'Active' : 'Inactive'),
            field('Assigned farm', farm?.farm_name),
            field('Farm location', farm?.farm_location),
            field('Member since', formatDay(account.createdAt)),
            field('Last sign-in', formatDateTime(account.lastSignIn))
        )
    );
}

/* ============================================================
   APPEARANCE PANEL
   ============================================================ */

function appearancePanel() {
    const html = document.documentElement;

    const toggle = h('input', {
        type: 'checkbox',
        'aria-label': 'Dark mode'
    });

    let savedTheme = html.dataset.theme;

    if (!savedTheme) {
        try {
            savedTheme =
                localStorage.getItem('theme') || 'light';
        } catch (error) {
            console.warn(
                'Unable to read theme preference:',
                error
            );
        }
    }

    toggle.checked = savedTheme === 'dark';

    toggle.addEventListener('change', () => {
        const next = toggle.checked ? 'dark' : 'light';

        html.dataset.theme = next;

        try {
            localStorage.setItem('theme', next);
        } catch (error) {
            console.warn(
                'Unable to save theme preference:',
                error
            );
        }
    });

    return h(
        'section',
        { class: 'fm-settings-panel' },

        panelHeader(
            'Appearance',
            'Choose how the dashboard looks'
        ),

        h(
            'ul',
            { class: 'fm-settings-list' },

            h(
                'li',
                {},

                h(
                    'div',
                    {},
                    h('p', {}, 'Dark mode'),
                    h(
                        'small',
                        {},
                        'Use a darker theme that is easier on the eyes.'
                    )
                ),

                h(
                    'label',
                    { class: 'fm-switch' },
                    toggle,
                    h('span')
                )
            )
        )
    );
}

/* ============================================================
   SECURITY PANEL
   OTP-BASED PASSWORD RECOVERY
   ============================================================ */

function securityPanel(account) {
    const email = account.email;
    const userId = account.id;

    const message = h(
        'p',
        { class: 'fm-settings-msg error' }
    );

    message.hidden = true;

    const newPassword = h('input', {
        class: 'fm-form-input',
        id: 'fmNewPassword',
        type: 'password',
        autocomplete: 'new-password',
        placeholder: `At least ${MIN_PASSWORD_LENGTH} characters`
    });

    const confirmPassword = h('input', {
        class: 'fm-form-input',
        id: 'fmConfirmPassword',
        type: 'password',
        autocomplete: 'new-password',
        placeholder: 'Re-enter the new password'
    });

    const submit = h(
        'button',
        {
            class: 'fm-button',
            type: 'submit'
        },
        'Send OTP'
    );

    const strengthFill = h(
        'div',
        { class: 'fm-strength-fill' }
    );

    const strengthText = h('small', {});

    const strength = h(
        'div',
        {
            class: 'fm-strength',
            'aria-live': 'polite'
        },
        h(
            'div',
            { class: 'fm-strength-bar' },
            strengthFill
        ),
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
        strengthText.textContent =
            `Password strength: ${result.label}`;
    });

    const showToggle = h('input', {
        type: 'checkbox',
        id: 'fmShowPasswords'
    });

    showToggle.addEventListener('change', () => {
        const type = showToggle.checked ? 'text' : 'password';

        newPassword.type = type;
        confirmPassword.type = type;
    });

    let otpSent = false;
    let verified = false;
    let submitting = false;

    const otpInput = h('input', {
        class: 'fm-form-input',
        id: 'fmOtp',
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
            class: 'fm-button fm-button-secondary',
            type: 'button'
        },
        'Resend code'
    );

    const otpBox = h(
        'div',
        { class: 'fm-settings-form-field' },
        h('label', { for: 'fmOtp' }, 'Verification code (OTP)'),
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

    const showError = text => {
        message.textContent = text;
        message.hidden = false;
    };

    const clearError = () => {
        message.textContent = '';
        message.hidden = true;
    };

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

    const sendOtp = async () => {
        if (!email) {
            throw new Error(
                'Your account email address is unavailable.'
            );
        }

        const { error } =
            await supabase.auth.resetPasswordForEmail(email);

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
            console.error(
                'Recovery OTP verification failed:',
                error
            );

            throw new Error(
                'Wrong or expired verification code. Please try again.'
            );
        }

        verified = true;
        otpInput.disabled = true;

        toast('Verification successful.');
    };

    const updatePassword = async () => {
        if (!verified) {
            throw new Error(
                'Please verify your email code first.'
            );
        }

        const {
            data: userResult,
            error: userError
        } = await supabase.auth.getUser();

        if (userError) throw userError;

        if (
            !userResult?.user?.id ||
            userResult.user.id !== userId
        ) {
            throw new Error(
                'Authenticated account could not be verified. Please refresh and try again.'
            );
        }

        const { error } = await supabase.auth.updateUser({
            password: newPassword.value
        });

        if (error) throw error;

        await writeAuthAudit(
            'password_changed',
            userId,
            {
                method: 'email_otp_recovery'
            }
        );
    };

    const form = h(
        'form',
        {
            class: 'fm-settings-form',
            novalidate: ''
        },

        h(
            'div',
            { class: 'fm-settings-form-field' },
            h('label', { for: 'fmNewPassword' }, 'New password'),
            newPassword
        ),

        strength,

        h(
            'div',
            { class: 'fm-settings-form-field' },
            h('label', { for: 'fmConfirmPassword' }, 'Confirm new password'),
            confirmPassword
        ),

        h(
            'label',
            {
                for: 'fmShowPasswords',
                class: 'fm-show-passwords'
            },
            showToggle,
            'Show passwords'
        ),

        otpBox,
        message,

        h(
            'div',
            { class: 'fm-settings-actions' },
            submit
        )
    );

    resend.addEventListener('click', async () => {
        if (submitting || resend.disabled) return;

        clearError();
        resend.disabled = true;

        try {
            await sendOtp();
            submit.textContent = buttonText();

        } catch (error) {
            console.error(
                'Resend recovery OTP failed:',
                error
            );

            resend.disabled = false;

            showError(
                error?.message ||
                'Could not resend the verification code.'
            );
        }
    });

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
            console.error(
                'Password recovery failed:',
                error
            );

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
        { class: 'fm-settings-panel' },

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
    const message = h(
        'p',
        { class: 'fm-settings-msg error' }
    );

    message.hidden = true;

    const button = h(
        'button',
        {
            class: 'fm-button fm-button-secondary',
            type: 'button'
        },
        'Sign out other devices'
    );

    let resetTimer = null;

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

            await writeAuthAudit(
                'logout_others',
                userId
            );

            toast('Signed out of all other devices.');

        } catch (error) {
            console.error(
                'Sign out of other devices failed:',
                error
            );

            message.textContent =
                error?.message ||
                'Could not sign out other devices. Please try again.';

            message.hidden = false;

        } finally {
            button.disabled = false;
            button.textContent = 'Sign out other devices';
        }
    });

    return h(
        'section',
        { class: 'fm-settings-panel' },

        panelHeader(
            'Sessions',
            'Sign out anywhere else your account is signed in'
        ),

        h(
            'div',
            { class: 'fm-settings-form' },
            message,

            h(
                'div',
                { class: 'fm-settings-actions' },
                button
            )
        )
    );
}

/* ============================================================
   PAGE RENDER
   ============================================================ */

export async function render(root, ctx) {
    if (!root) {
        throw new Error(
            'Farm Manager Settings requires a root element.'
        );
    }

    stopCooldownTimer();

    const page = h(
        'section',
        { class: 'fm-settings' }
    );

    const heading = h(
        'div',
        { class: 'fm-page-heading' },
        h('h1', {}, 'Settings'),
        h(
            'p',
            { class: 'muted' },
            'Manage your profile and how the dashboard looks.'
        )
    );

    const holder = h('div');

    page.append(heading, holder);
    root.replaceChildren(page);

    const load = async () => {
        holder.replaceChildren(
            h(
                'p',
                { class: 'muted' },
                'Loading settings...'
            )
        );

        try {
            const account = await loadAccount();

            holder.replaceChildren(
                h(
                    'div',
                    { class: 'fm-settings-grid' },

                    profilePanel(
                        ctx?.staff,
                        ctx?.assignedFarm || ctx?.farm,
                        account
                    ),

                    h(
                        'div',
                        { class: 'fm-settings-stack' },

                        appearancePanel(),
                        securityPanel(account),
                        sessionsPanel(account.id)
                    )
                )
            );

        } catch (error) {
            console.error(
                'Failed to load Farm Manager settings:',
                error
            );

            holder.replaceChildren(
                h(
                    'p',
                    { class: 'fm-settings-msg error' },
                    'Could not load your settings.'
                ),

                h(
                    'button',
                    {
                        class: 'fm-button fm-button-secondary',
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

/* ============================================================
   CLEANUP
   ============================================================ */

export function cleanup() {
    stopCooldownTimer();

    const modal = document.querySelector('.fm-profile-modal');

    if (modal) modal.remove();
}
